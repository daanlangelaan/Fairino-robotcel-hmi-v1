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
for(const variant of ["confirmed","running","same owner lost","socket closed"]){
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
        // One already-in-transit Q4 sample arrives after we have handed
        // over to the independent program-state and motion readback.
        let replies=0;
        r.peer.on("reply",()=>replies++);
        r.peer.push(Buffer.from("C|2|unit|2|"+r.hr[103]+"\n"));
        await delay(7);
        assert.equal(replies,0);assert.equal(r.wire.length,size);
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
