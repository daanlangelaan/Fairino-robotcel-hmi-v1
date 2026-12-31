// Real provider, host, queue and session logic. Replace just the network,
// controller signals and the controller peer. No physical I/O.
import test from "node:test";
import {spawn} from "node:child_process";
import {createInterface} from "node:readline";
import assert from "node:assert/strict";
import {once,EventEmitter} from "node:events";
import {randomUUID} from "node:crypto";
import {Duplex} from "node:stream";
import net from "node:net";
import {setTimeout as delay} from "node:timers/promises";
import {bench} from "./kastmodel.mjs";
import {model} from "./lokale-bron.mjs";
import {startR37Host} from "../HMI/hmi/r37-host-bridge.mjs";
import {decodeAutoRegisters} from "../HMI/hmi/r37-modbus.mjs";
import {r37RegisterPath} from "../HMI/hmi/r37-writer.mjs";
import {R36Selection} from "../HMI/hmi/r36-selection.mjs";
import {createR37ProgramSession} from "../HMI/hmi/r37-program-session.mjs";
import {automaticProgram as program} from "../HMI/hmi/r36-product.mjs";
import {station} from "../HMI/hmi/r37-host/host/listen.mjs";
function stream(t){
  let link,id=0;
  const srv=Object.assign(new EventEmitter(),{
    listen(opt,cb){assert.equal(opt.port,station.port);this.listening=true;cb();},
    close(){this.listening=false;}
  });
  t.mock.method(net,"createServer",()=>srv);
  t.mock.method(net.Socket.prototype,"connect",function(options){
    assert.equal(options.port,20004);
    link=this;
    Object.defineProperties(this,{remoteAddress:{value:station.controller},
      remotePort:{value:20004},localAddress:{value:station.host}});
    this.emit("connect");return this;
  });
  const peer=new Duplex({read(){},write(data,enc,done){peer.emit("reply",data.toString());done();}});
  Object.assign(peer,{localAddress:station.host,localPort:station.port,remoteAddress:station.controller,setNoDelay(){}});
  function frame(){
    const b=Buffer.alloc(1236);
    b.writeUInt16LE(0x5a5a);b[2]=++id&255;b.writeUInt16LE(1229,3);
    b[5]=2;b[6]=1;b[550]=1;b[771]=1;
    [0,-90,105,0,15,-15].forEach((v,i)=>b.writeDoubleLE(v,16+8*i));
    b.writeUInt16LE(b.subarray(0,-2).reduce((a,v)=>a+v,0)&65535,1234);
    link.emit("data",b);
  }
  return {srv,peer,frame};
}
for(const early of [true,false])test("Lokale Q4-host met HR100, HR101 en HR103 · "+(early?"vroegtijdige vraag":"start via CO100"),
  {timeout:8000},async t=>{
  const s=model(),b=await bench(t,false,s),{srv,peer,frame}=stream(t);
  const scope=b.owner.programSource,operation=()=>({...b.op.status(),programControl:b.owner.programControl(b.op.status())});
  const session=createR37ProgramSession({scope,operation,attach:async owner=>
    s.bridge=await startR37Host({client:s.client,owner,checkScope:()=>operation().programControl})});
  assert.ok(session.bind());
  await b.choose("newStart");
  await b.poll();
  s.target=8;
  s.maintenance=true;
  await assert.rejects(s.send("prepare"));
  s.maintenance=false;
  await s.send("prepare");
  const h=s.bridge;
  t.after(()=>h.cancel());
  const lease=b.owner.productionLease;
  await s.send("run");
  await assert.rejects(s.send("run"));
  assert.equal(s.calls.filter(a=>a[0]==="ProgramRun").length,1);
  assert.equal(s.sends,0);
  s.programState=2;
  srv.emit("connection",peer);
  await h.connected;
  s.lua=10;
  let path,selection;
  async function poll(){
    await b.poll();
    const at=performance.now(),round=h.beginPoll(at);
    assert.ok(round,h.view().reason);
    ++s.lua;
    const raw=await s.client.runExclusive(req=>round.read(req));
    const feedback={...decodeAutoRegisters(raw),matches:true,programState:2,program};
    assert.ok(round.finish({socket:s.socket,feedback,loaded:program,program:2,
      error:{mainCode:0,subCode:0}}),h.view().reason);
    if(!path && h.view().current){
      path=r37RegisterPath(s.client,{...lease,program},undefined,program);
      selection=new R36Selection(path.channel,()=>h.view().current,undefined,program);
    }
    path?.observe(at,feedback,s.socket);
    selection?.observe(at,feedback,s.socket);
    await path?.channel.tick();
  }
  await poll();
  const greeting=once(peer,"reply");
  frame();
  const timer=setInterval(frame,10);
  t.after(()=>clearInterval(timer));
  const [line]=await greeting;
  let lua,lines;
  if(!early){
    lua=spawn("texlua",["controles/q4-protocol.lua"],{stdio:["pipe","pipe","inherit"]});
    t.after(()=>lua.kill());
    lines=createInterface({input:lua.stdout})[Symbol.asyncIterator]();
  }
  async function transfer(kind){
    const q=(await lines.next()).value;
    assert.equal(q?.split("|")[0],kind,q);
    const reply=once(peer,"reply");
    peer.push(Buffer.from(q+"\n"));
    const [answer]=await reply;
    assert.equal(answer.split("|")[0],kind);
    lua.stdin.write(answer);
  }
  if(early){
    const reply=once(peer,"reply");
    peer.push(Buffer.from("O|1|-|0|"+s.clock+"|Q4|"+line.split("|")[1]+"\n"));
    assert.match((await reply)[0],/^O\|1\|/);
  }else{
    lua.stdin.write(s.clock+"\n"+line);
    await transfer("O");
    lua.stdin.write(s.clock+"\n");
    await transfer("C");
  }
  assert.equal(h.view().phase,"serving");
  assert.ok(h.view().elapsedMs>=0);
  for(let i=0;i<5;i++)await poll();
  assert.ok(selection.view().selectable);
  await selection.submit({name:"HMI_BATCH_TARGET",value:1,orderTicket:selection.view().orderTicket});
  for(let i=0;i<4;i++)await poll();
  assert.equal(s.target,1);
  assert.equal(selection.view().orderState,undefined);
  await s.send("permit");
  const {orderId,session:owner,revision}=lease.read();
  const permit=()=>peer.push(Buffer.from(["P",2,owner,revision,s.clock].join("|")+"\n"));
  if(early){
    permit();
    assert.equal((await h.finished).phase,"refused");
    assert.equal(s.sends,0);return;
  }
  await lease.requestStart({ticket:randomUUID(),orderId,session:owner,revision,counter:42,
    target:1,signal:lease.signal,current:()=>operation().programControl});
  assert.deepEqual(s.writes,[65280,0]);
  assert.ok(s.ticksDuringStart>0,"De klok staat stil tijdens de startopdracht");
  lua.stdin.write(s.clock+"\n");
  await transfer("P");
  assert.equal((await lines.next()).value,"OK");
  s.conflict=true;
  await b.poll();
  assert.equal((await h.finished).phase,"refused");
  assert.ok(lease.signal.aborted);
});
import {productionRequest} from "../HMI/hmi/r37-production.mjs";

// Exercise the real Modbus scheduler, session, clock and completion. Only
// controller I/O, physical cabinet and the wire peer are simulated.
test("Eén lokaal toezicht · vier orders, Stop, deur, reset, nieuwe Start, vijfde order en verlies van toezicht",
  {timeout:30000},async t=>{
  const s=model(),b=await bench(t,true,s),scope=b.owner.programSource;
  const op=()=>({...b.op.status(),programControl:b.owner.programControl(b.op.status())});
  const orders=productionRequest(()=>b.owner.productionLease);
  const session=createR37ProgramSession({scope,operation:op,attach:async owner=>{
    if(s.bridge){
      assert.equal(s.bridge.view().phase,"closed");
      orders.takeNext(owner.signal);
    }
    const h=s.bridge=await startR37Host({client:s.client,owner,checkScope:()=>op().programControl});
    h.finished.then(result=>orders.finish(result,owner.signal));
    return h;
  }});
  assert.ok(session.bind());
  assert.equal((await b.poll()).tickets.length,0);
  assert(!s.panel.view().step);
  await b.choose("releaseStop");
  assert((await b.poll()).cell.permitted.reset);
  assert(!s.panel.view().step);
  await b.choose("reset");
  assert(!s.panel.view().step);
  await b.choose("newStart");
  await b.poll();
  const ids=new Set(),yes=()=>true;
  const view=await (await import("./paneel-model.mjs")).paneel(t);
  let previous,lastStart;
  s.lua=10;s.target=8;
  for(const qty of [1,2,2,1,1]){
    const {srv,peer,frame}=stream(t);
    const step=previous && ids.size!==4?"next":"prepare";
    const offer=s.panel.view();
    assert.equal(offer.step,step,offer.issue);
    await s.send(step,qty);
    const lease=b.owner.productionLease,h=s.bridge;
    t.after(()=>h.cancel());
    if(previous){
      assert.ok(previous.signal.aborted);
      assert.throws(()=>previous.read());
      await assert.rejects(s.panel.submit({...offer,target:qty,confirmed:true},yes));
      assert.equal(previous.session,lease.session);
      assert.notEqual(previous.signal,lease.signal);
    }
    const {orderId,session:owner,revision}=lease.read();
    assert.ok(!ids.has(orderId));
    ids.add(orderId);
    assert.equal(lease.read().motionPermit,false);
    assert.equal(lease.read().startCommitted,false);
    assert.equal(s.sends,ids.size-1);
    await s.send("run",qty);
    assert.equal(s.calls.filter(v=>v[0]==="ProgramRun").length,ids.size);
    s.programState=2;
    srv.emit("connection",peer);
    await h.connected;
    let path,selection;
    async function poll(){
      const {cell}=await b.poll(),at=performance.now(),round=h.beginPoll(at);
      assert.ok(round,h.view().reason);
      ++s.lua;
      const raw=await s.client.runExclusive(req=>round.read(req));
      const d=decodeAutoRegisters(raw);
      const feedback={...d,matches:true,programState:2,program};
      assert.ok(round.finish({socket:s.socket,feedback,loaded:program,program:2,
        error:{mainCode:0,subCode:0}}),h.view().reason);
      if(!path && h.view().current){
        path=r37RegisterPath(s.client,{...lease,program},undefined,program);
        selection=new R36Selection(path.channel,()=>h.view().current,undefined,program);
      }
      path?.observe(at,feedback,s.socket);
      selection?.observe(at,feedback,s.socket);
      await path?.channel.tick();
      const named=(names,values)=>names.map((name,i)=>({name,value:values[i]}));
      return {cell,mode:"modbus",connected:true,machine:{running:d.running,faultCode:0},
        inputRegisters:named(["CELL_STATE","CELL_FAULT_CODE","CELL_CYCLE_COUNT","CELL_BATCH_TARGET_ECHO","CELL_BATCH_DONE","CELL_ROBOT_HEARTBEAT"],raw.input),
        discreteInputs:named(["CELL_RUNNING","CELL_FAULT_ACTIVE","CELL_GLUE_ACTIVE","CELL_BATCH_COMPLETE","CELL_COMMS_OK"],
          [d.running,d.fault,d.glue,d.complete,d.comms]),
        coils:named(["START","RESET","STOP","AUTO_MODE","ACK","ESTOP"].map(k=>"HMI_"+k+"_REQ"),raw.coilBits),
        holdingRegisters:named(["HMI_BATCH_TARGET","HMI_HEARTBEAT"],raw.holding),
        product:{automatic:true,program,preparing:false,hmiFresh:true,luaFresh:true,confirmed:d.target,targetEcho:d.echo},
        controller:{programState:2,rpcConnected:true,error:{mainCode:0,subCode:0},programMatches:true,
          configuredProgram:program,loadedProgram:program,loadedProgramKnown:true,r37Session:session.status(),r37Host:h.view()}};
    }
    await poll();
    const greeting=once(peer,"reply");
    frame();
    const timer=setInterval(frame,10);
    t.after(()=>clearInterval(timer));
    const [line]=await greeting;
    let index=0;
    async function query(kind,...args){
      const response=once(peer,"reply");
      const data=[kind,++index,index===1?"-":owner,index===1?0:revision,s.clock,...args];
      peer.push(Buffer.from(data.join("|")+"\n"));
      const answer=await Promise.race([response,h.finished.then(v=>[v])]);
      assert.equal(typeof answer[0],"string",JSON.stringify(answer));
      return answer[0].trim().split("|").at(-1);
    }
    await query("O","Q4",line.split("|")[1]);
    if(previous)await assert.rejects(s.send("permit",qty));
    s.complete=false;
    for(let i=0;i<5;i++)await poll();
    if(s.target!==qty){
      assert.ok(selection.view().selectable);
      await selection.submit({name:"HMI_BATCH_TARGET",value:qty,orderTicket:selection.view().orderTicket});
      for(let i=0;i<5;i++)await poll();
    }
    await s.send("permit",qty);
    const ready=await poll();
    if(lastStart)await assert.rejects(orders.submit(lastStart,ready,yes,yes));
    const start=orders.view(ready,true);
    assert.ok(start.ticket,start.message);
    lastStart={ticket:start.ticket,target:qty,confirmed:true};
    await orders.submit(lastStart,ready,yes,yes);
    assert.equal(await query("P"),"1");
    s.running=true;
    assert.equal(orders.view(await poll(),false).phase,"running");
    s.running=false;s.complete=true;
    assert.equal(await query("R",qty,qty,s.lua+1),"0");
    assert.equal(orders.view(await poll(),false).phase,"ending");
    assert.equal(await query("R",qty,qty,s.lua+1),"0");
    assert.equal(orders.view(await poll(),false).phase,"complete");
    assert.equal(s.panel.view().step,undefined);
    assert.equal(await query("R",qty,qty,s.lua+1),"1");
    await query("X");
    const result=await h.finished;
    clearInterval(timer);
    path.channel.cancel();
    assert.equal(result.phase,"closed",result.reason);
    assert.ok(result.completion);
    assert.equal(session.status().phase,"bound");
    assert.ok(orders.completed);
    assert.equal(s.panel.view().step,undefined);
    s.programState=1;
    await b.poll();
    s.override={done:qty-1};
    assert.equal(s.panel.view().step,undefined);
    s.override=undefined;
    assert.equal(s.panel.view().step,"next");
    if(ids.size===4){
      const option=s.panel.view();
      const before=b.writes.length;
      s.override={complete:false};
      assert.equal((await b.poll()).cell.permitted.releaseStop,false);
      s.override=undefined;
      b.loseHandFrames();
      assert.equal((await b.poll()).cell.permitted.releaseStop,false);
      assert.equal(b.writes.length,before);
      b.handFrames();
      const stock=b.bank.di.slice(16,22);
      b.bank.di.fill(false,16,22);
      const waiting=await b.poll();
      assert.equal(s.panel.view().step,undefined);
      assert.equal(waiting.tickets.length,0);
      assert.equal(waiting.cell.permitted.access,false);
      assert.equal(waiting.cell.permitted.releaseStop,true);
      view(waiting.cell,"releaseStop",true);
      assert.equal(b.writes.length,before);
      await b.choose("releaseStop");
      assert.ok(lease.signal.aborted);
      assert.equal(b.owner.productionLease,undefined);
      const held=await b.poll();
      assert.equal(held.cell.n9Operation.phase,"held");
      assert.equal(held.cell.permitted.access,true);
      view(held.cell,"access",true);
      assert.equal(held.tickets.length,0);
      assert.deepEqual(b.writes.slice(before),[[16,2099,1],[16,2099,0]]);
      await assert.rejects(s.panel.submit({...option,target:1,confirmed:true},yes));
      await b.choose("access");
      view((await b.poll()).cell,"lock",true);
      b.door.passive=false;
      assert.equal((await b.poll()).cell.permitted.lock,false);
      b.door.passive=true;
      b.bank.di.splice(16,6,...stock);
      await b.choose("lock");
      assert.equal((await b.poll()).cell.n9Operation.phase,"held");
      await b.choose("reset");
      assert.equal((await b.poll()).tickets.length,0);
      await b.choose("newStart");
      assert.ok((await b.poll()).tickets.length);
      assert.equal(s.sends,4);
      assert.equal(s.panel.view().step,"prepare");
    }
    previous=lease;
    assert.equal(s.sends,ids.size);
  }
  assert.deepEqual(s.writes,[65280,0,65280,0,65280,0,65280,0,65280,0]);
  const choice=s.panel.view();
  s.maintenance=true;
  await b.poll();
  await assert.rejects(s.panel.submit({...choice,target:2,confirmed:true},yes));
  assert.equal(s.panel.view().step,undefined);
  assert.equal(s.sends,5);
  assert.ok(previous.signal.aborted);
});
