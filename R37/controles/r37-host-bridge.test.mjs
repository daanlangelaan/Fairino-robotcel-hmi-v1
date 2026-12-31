// Network primitives are replaced in process. Run in an isolated namespace.
import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {once,EventEmitter} from "node:events";
import {Duplex} from "node:stream";
import net from "node:net";
import {setTimeout as delay} from "node:timers/promises";
import {startR37Host} from "../HMI/hmi/r37-host-bridge.mjs";
import {decodeAutoRegisters} from "../HMI/hmi/r37-modbus.mjs";
import {ModbusTcpClient} from "../HMI/hmi/modbus-client.mjs";

const m=JSON.parse(readFileSync(new URL("../HMI/hmi/r37-host/dist/manifest.json",import.meta.url)));
const robot="192.168.58.2",localAddress="192.168.58.20";
const target=[0,-90,105,0,15,-15];
const previous=[-61.793853759765625,-90.20188903808594,125.25262451171875,-83.0638198852539,-106.85868072509766,39.57362365722656];
function frame(counter,joints=target){
  const b=Buffer.alloc(1236);
  b.writeUInt16LE(0x5a5a);b[2]=counter;b.writeUInt16LE(1229,3);
  b[5]=2;b[6]=1;b[550]=1;b[771]=1;
  joints.forEach((v,i)=>b.writeDoubleLE(v,16+8*i));
  b.writeUInt16LE(b.subarray(0,-2).reduce((a,v)=>a+v,0)&65535,1234);
  return b;
}
function rig(t){
  const srv=new EventEmitter(),ctrl=new AbortController(),wire=[],links=[],revokes=[];
  const socket=Object.assign(new EventEmitter(),{localAddress,remoteAddress:robot,remotePort:502,
    writable:true,readable:true,destroyed:false});
  const hr={100:0,101:8,103:65535};
  const client=new ModbusTcpClient({host:robot});
  client.socket=socket;
  client.requestOnSocket=async(s,b)=>{
    assert.equal(s,socket);
    const fn=b[0],a=b.readUInt16BE(1),v=b.readUInt16BE(3);
    wire.push([fn,a,v]);
    if(fn===6){assert.equal(a,103);hr[103]=v;return b;}
    if(fn===3&&a===103){assert.equal(v,1);return Buffer.from([3,2,hr[103]>>8,hr[103]&255]);}
    assert.equal(a,100);
    if(fn===1)return Buffer.from([1,1,0]);
    if(fn===2)return Buffer.from([2,2,0,1]);
    const regs=fn===3?[hr[100],hr[101]]:[20,0,0,0,0,32];
    assert.equal(regs.length,v);
    return Buffer.from([fn,v*2,...regs.flatMap(x=>[x>>8,x&255])]);
  };
  Object.assign(srv,{listen(opts,cb){
    assert.deepEqual(opts,{host:localAddress,port:18737,exclusive:true});this.listening=true;cb();
  },close(){this.listening=false;}});
  t.mock.method(net,"createServer",opt=>{assert.equal(opt.pauseOnConnect,true);return srv;});
  t.mock.method(net.Socket.prototype,"connect",function(options){
    assert.deepEqual(options,{host:robot,port:20004,localAddress});
    links.push(this);
    Object.defineProperties(this,{remoteAddress:{value:robot},remotePort:{value:20004},localAddress:{value:localAddress}});
    this.emit("connect");return this;
  });
  const peer=new Duplex({read(){},write(data,enc,done){peer.emit("reply",data.toString());done();}});
  Object.assign(peer,{localAddress,localPort:18737,remoteAddress:robot,setNoDelay(){}});
  const p={at:performance.now(),session:"unit",revision:2,program:m.program,loadedSha:m.bundleSha,programControl:true,
    socketId:0,timeoutMs:1800,tableName:m.tableName,tableSha:m.tableSha,
    points:new Set(Array.from({length:110},(_,i)=>"R37P"+String(i+1).padStart(3,"0"))),
    singleWriter:true,registerOwner:true,fault:false,m31Current:true,
    masterVerified:true,slaveVerified:true,frameStep:2,AO:"one",DO:"one",M:"true",
    motionApi:"FR-3.9.5",motionResult:"one-number",clockOwner:true,clockAlias:"AI3",clockAddress:103,
    motionPermit:false,maxFrameAgeMs:300,toleranceDeg:0.02,segmentTimeoutMs:30000,socket};
  const owner={session:p.session,revision:p.revision,signal:ctrl.signal,read:()=>({...p}),
    revoke(reason){revokes.push(reason);ctrl.abort();}};
  t.after(()=>ctrl.abort());
  const scope={released:true};
  const open=async()=>{
    const h=await startR37Host({client,owner,checkScope:()=>scope.released});
    assert.equal(h.beginPoll(performance.now()),null);
    srv.emit("connection",peer);
    await h.connected;
    return h;
  };
  async function poll(h,alter=()=>{}){
    const pair=h.beginPoll(performance.now());
    const raw=await client.runExclusive(req=>pair.read(req));
    const feedback={...decodeAutoRegisters(raw),matches:true,programState:2};
    const args={socket,feedback,loaded:"/fruser/R37_AUTO.lua",program:2,error:{mainCode:0,subCode:0}};
    alter(args,raw);
    return pair.finish(args);
  }
  return {client,owner,p,ctrl,open,poll,peer,links,hr,wire,revokes,scope};
}
test("one real poll, split frame, +2 wrap, listener B/O, cancel on status end",{timeout:3500},async t=>{
  const r=rig(t),h=await r.open();
  assert.equal(r.links.length,0);
  assert.equal(await r.poll(h),true,h.view().reason);
  assert.deepEqual(r.wire,[[1,100,6],[3,100,2],[2,100,9],[4,100,6]]);
  const s=r.links[0],first=frame(254),greeting=once(r.peer,"reply");
  s.emit("data",first.subarray(0,100));
  await delay(4);
  s.emit("data",first.subarray(100));
  assert.equal(h.view().frames,1);assert.equal(r.wire.length,4);assert.equal(h.view().current,false);
  await delay(3);
  s.emit("data",frame(0));
  const [line]=await greeting;
  assert.match(line,/^B\|[a-f0-9]{32}\|unit\|2\|\d+\|Q4\|AI3\n$/);
  const open=once(r.peer,"reply");
  r.peer.push(Buffer.from("O|1|-|0|"+r.hr[103]+"|Q4|"+line.split("|")[1]+"\n"));
  assert.match((await open)[0],/^O\|1\|unit\|2\|/);
  const v=h.view();
  assert.equal(v.phase,"serving");assert.equal(v.current,true);
  assert.equal(v.bundleSha,m.bundleSha);assert.equal(v.tableSha,m.tableSha);
  assert.equal(v.lastFrame.accepted,true);
  assert.deepEqual([v.lastFrame.programState,v.lastFrame.robotState,v.lastFrame.motionDone,v.lastFrame.si0,v.lastFrame.si1],[2,1,1,0,0]);
  assert.deepEqual(v.lastFrame.joints,target);assert.equal(v.lastPoll.loaded,"/fruser/R37_AUTO.lua");
  assert.equal(v.lastPoll.hr101,8);assert.equal(v.lastPoll.ir105,32);
  assert.ok(v.lastFrame.at>v.lastPoll.at);
  assert.ok(r.wire.filter(([f])=>f===6).length>=2);
  assert.equal(await r.poll(h),true);
  s.emit("end");
  const end=await h.finished;
  assert.equal(end.phase,"refused");assert.equal(end.images,2);
  const n=r.wire.length;await delay(35);
  assert.equal(r.wire.length,n);assert.equal(h.view().current,false);assert.equal(r.revokes.length,1);
});
for(const [name,alter] of Object.entries({
  R2:a=>a.loaded="/fruser/R2_83adf28b.lua",
  path:a=>a.loaded="/other/R37_AUTO.lua",stopped:a=>a.program=1,missing:a=>a.feedback=null,
  rpcFault:a=>a.error.mainCode=5,otherSocket:a=>a.socket={},
  badMatch:a=>a.feedback.matches=false,staleImage:a=>a.feedback.observedInputs[0]++,
  missingAlias:(a,b,r)=>r.p.masterVerified=false,ownerLost:(a,b,r)=>r.p.programControl=false,
  backwards:(a,b,r)=>r.p.at-=1,wrongTable:(a,b,r)=>r.p.tableSha=m.programSha,
  falseIdentity:(a,b,r)=>r.p.loadedSha=m.programSha,missingPoint:(a,b,r)=>r.p.points.delete("R37P001")
})){
  test("Reject "+name+" before 20004 or clock",async t=>{
    const r=rig(t),h=await r.open();
    assert.equal(await r.poll(h,(a,b)=>alter(a,b,r)),false);
    assert.equal((await h.finished).phase,"refused");
    assert.equal(r.links.length,0);assert.equal(r.wire.length,4);
  });
}
for(const what of ["crc","origin","SI","duplicate","same timestamp","changed client","bad second poll","partial end","external revoke"]){
  test("Reject "+what+" before clock",async t=>{
    const r=rig(t),h=await r.open();
    assert.equal(await r.poll(h),true);
    const s=r.links[0];
    if(what==="same timestamp")s.emit("data",Buffer.concat([frame(2),frame(4)]));
    else if(what==="partial end"){s.emit("data",frame(2).subarray(0,12));s.emit("end");}
    else if(what==="external revoke")r.ctrl.abort();
    else if(what==="bad second poll")assert.equal(await r.poll(h,a=>a.feedback=null),false);
    else{
      const data=frame(2,what==="origin"?previous:target);
      if(what==="crc")data[50]=17;
      if(what==="SI"){data[564]=1;data.writeUInt16LE((data.readUInt16LE(1234)+1)&65535,1234);}
      if(what==="changed client")r.client.socket={};
      s.emit("data",data);
      if(what==="duplicate")s.emit("data",data);
    }
    assert.equal(h.view().phase,"refused");assert.equal(r.revokes.length,1);
    if(what==="origin"){
      const v=h.view();
      assert.equal(v.current,false);assert.equal(v.lastFrame.accepted,false);
      assert.deepEqual(v.lastFrame.joints,previous);assert.match(v.reason,/R37P001/);
    }
    assert.equal(r.wire.filter(([f])=>f===6).length,0);
  });
}
test("No owner, no listener",async()=>{
  await assert.rejects(startR37Host({}),/lokale/);
});
test("Withdraw before controller contact without opening the feedback stream",async t=>{
  const r=rig(t);
  const h=await startR37Host({client:r.client,owner:r.owner,checkScope:()=>r.scope.released});
  assert.equal(h.beginPoll(performance.now()),null);
  r.scope.released=false;
  assert.equal(h.beginPoll(performance.now()),null);
  assert.equal((await h.finished).phase,"refused");
  assert.equal(r.links.length,0);assert.equal(r.wire.length,0);assert.equal(r.revokes.length,1);
});
for(const end of ["X","expired owner","RPC lost","HR103 socket closed","N9 withdrawn"]){
  test("Serving then "+end+" without rearm",{timeout:3500},async t=>{
    const r=rig(t),h=await r.open();
    assert.equal(await r.poll(h),true);
    const s=r.links[0],greeting=once(r.peer,"reply");
    s.emit("data",frame(78));
    await delay(4);s.emit("data",frame(80));
    const [line]=await greeting;
    async function ask(req){
      const rx=once(r.peer,"reply");
      r.peer.push(Buffer.from(req+"\n"));
      return (await rx)[0];
    }
    assert.match(await ask("O|1|-|0|"+r.hr[103]+"|Q4|"+line.split("|")[1]),/^O\|1\|unit\|2\|/);
    assert.match(await ask("C|2|unit|2|"+r.hr[103]),/^C\|2\|unit\|2\|/);
    if(end==="X")assert.match(await ask("X|3|unit|2|"+r.hr[103]),/^X\|3\|unit\|2\|[0-9.]+\|1\n$/);
    else if(end==="expired owner"){r.p.at-=2201;s.emit("data",frame(82));}
    else if(end==="RPC lost")assert.equal(await r.poll(h,a=>a.feedback=null),false);
    else if(end==="N9 withdrawn"){r.scope.released=false;s.emit("data",frame(82));}
    else r.client.socket.emit("close");
    assert.equal((await h.finished).phase,end==="X"?"closed":"refused");
    assert.equal(h.beginPoll(performance.now()),null);
    const n=r.wire.length;await delay(35);
    assert.equal(n,r.wire.length);assert.equal(r.revokes.length,1);
    assert.equal(h.view().current,false);assert.equal(r.links.length,1);
    assert.ok(r.wire.every(([f,a])=>[1,2,3,4].includes(f)||(f===6&&a===103)));
  });
}
for(const sample of ["idle","moving","stale pair","bad checksum","lost"]){
 test("Programma-einde op de bestaande FR5-statusstroom · "+sample,{timeout:3500},async t=>{
  const r=rig(t),h=await r.open();
  assert.ok(await r.poll(h));
  const s=r.links[0],greeting=once(r.peer,"reply");
  s.emit("data",frame(250));
  await delay(4);s.emit("data",frame(252));
  const [line]=await greeting,rx=once(r.peer,"reply");
  r.peer.push(Buffer.from("O|1|-|0|"+r.hr[103]+"|Q4|"+line.split("|")[1]+"\n"));
  assert.match((await rx)[0],/^O\|1/);
  let settled=false;
  const pair=h.checkIdle().finally(()=>settled=true);
  await delay(3);
  assert.equal(settled,false);
  s.emit("data",frame(254));await delay(3);assert.equal(settled,false);
  const next=frame(sample==="stale pair"?254:0);
  if(sample==="moving"){next[6]=2;next[550]=0;}
  if(sample==="bad checksum")next[432]=3;
  if(sample==="lost")s.emit("end");else s.emit("data",next);
  if(sample==="idle")await pair;else await assert.rejects(pair);
  assert.equal(r.links.length,1);h.cancel();
 });
}
for(const variant of ["confirmed","running","same owner lost","revoked","other order","no idle pair","socket closed"]){
  test("Eén overdracht bij programma-einde · "+variant,{timeout:3500},async t=>{
    const r=rig(t),h=await r.open();
    assert.ok(await r.poll(h));
    const s=r.links[0],greeting=once(r.peer,"reply");
    s.emit("data",frame(78));
    await delay(4);s.emit("data",frame(80));
    const [line]=await greeting,rx=once(r.peer,"reply");
    r.peer.push(Buffer.from("O|1|-|0|"+r.hr[103]+"|Q4|"+line.split("|")[1]+"\n"));
    assert.match((await rx)[0],/^O\|1/);
    Object.assign(r.p,{orderId:"A",target:3,motionPermit:true,permittedOrderId:"A",programState:2});
    if(variant==="no idle pair"){
      await assert.rejects(h.retire(()=>true));h.cancel();
    }else{
      const idle=h.checkIdle();
      await delay(3);s.emit("data",frame(82));
      await delay(3);s.emit("data",frame(84));await idle;
      if(variant==="revoked" || variant==="other order"){
        await assert.rejects(h.retire(()=>{
          if(variant==="revoked")r.p.motionPermit=false;
          else r.p.orderId="B";
          return true;
        }));
      }else{
        const confirm=await h.retire(()=>true);
        assert.equal(h.beginPoll(performance.now()),null);
        const size=r.wire.length;
        await assert.rejects(h.retire(()=>true));
        await delay(45);
        assert.equal(r.wire.length,size);
        if(variant!=="running")r.p.programState=1;
        if(variant==="same owner lost")r.ctrl.abort();
        if(variant==="socket closed")r.client.socket.emit("close");
        if(variant==="confirmed"){
          confirm();
          assert.throws(confirm);
        }else {assert.throws(confirm);h.cancel();}
      }
    }
    const result=await h.finished;
    assert.equal(result.phase,variant==="confirmed"?"closed":"refused");
    assert.equal(result.stopped?.orderId,variant==="confirmed"?"A":undefined);
    assert.equal(r.links.length,1);assert.equal(r.revokes.length,1);
  });
}
