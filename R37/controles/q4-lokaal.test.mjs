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
