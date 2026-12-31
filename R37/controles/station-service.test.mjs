import {test} from "node:test";
import assert from "node:assert/strict";
import {Duplex} from "node:stream";
import {syncBuiltinESMExports} from "node:module";
import fs, {readFileSync} from "node:fs";
import net from "node:net";
import {randomUUID} from "node:crypto";
import {setImmediate as tick} from "node:timers/promises";
import {stationForSite,inputPath} from "../HMI/hmi/n9-station-io.mjs";
import {attachStation} from "../HMI/tools/station-service.mjs";
const manifest=JSON.parse(readFileSync(new URL("../HMI/hmi/r37-host/dist/manifest.json",import.meta.url)));
const at=()=>Number(process.hrtime.bigint())/1e6;
const stream=get=>new Duplex({read(){},write(data,_,cb){get().push(Buffer.from(data));cb();}});
import {mkdtempSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {localWielandOwner} from "../HMI/hmi/n9-wieland-owner.mjs";
import {N9FieldCommands} from "../HMI/hmi/n9-field-commands.mjs";
import {n9Controls} from "../HMI/hmi/n9-operation-session.mjs";
import {readWieland} from "../HMI/hmi/wieland-reader.mjs";
import {ModbusTcpClient} from "../HMI/hmi/modbus-client.mjs";

function setup(t,cabinet=false){
  // Replace only the OS socket and its stat in this test process.
  const a=stream(()=>b),b=stream(()=>a);
  const known=fs.lstatSync;
  t.mock.method(fs,"lstatSync",(path,...args)=>path===inputPath?
    {isSocket:()=>true,nlink:1,uid:0,gid:process.getgid(),mode:0o660,dev:1,ino:2,ctimeMs:3}:known(path,...args));
  t.mock.method(net,"createConnection",path=>{
    assert.equal(path,inputPath);
    queueMicrotask(()=>a.emit("connect"));
    return a;
  });
  syncBuiltinESMExports();
  const life=new AbortController();
  t.after(()=>{life.abort();a.destroy();b.destroy();t.mock.restoreAll();syncBuiltinESMExports();});
  const identity={pid:process.pid,uid:123,gid:456,invocation:"1".repeat(32)};
  const policy={program:manifest.program,revision:2,crc:"74600eeb",review:"test",stopImage:[0,0,0,0,0]};
  const key={session:randomUUID(),invocation:identity.invocation,program:policy.program,
    revision:2,crc:policy.crc,review:policy.review};
  const cell={sourceRevision:7,counter:42,stopImage:[...policy.stopImage],exclusive:true,
    externalStartBlocked:true,motionBlocked:true,airIsolated:true,fr5Isolated:true,fr5Stopped:false,
    powerOffConfirmed:true,cycleRunning:false,doorControl:true,lockAreaClear:false,programControl:false,
    productionApproved:false,s0Ok:true};
  const state={cell,owner:null,sends:0,programState:1,current:true};
  const source={signal:life.signal,fixture:false,
    subscribe(k,publish){assert.deepEqual(k,key);state.publish=publish;return ()=>{state.closed=true;};},
    read(){return {at:at(),fixture:false,cell,owner:state.owner};},
    requestStart(q){
      assert.ok(q.current());state.sends++;
      return {sent:true,ticket:q.ticket,orderId:q.orderId};
    }};
  const server=attachStation({peer:b,identity,policy,source,current:()=>state.current});
  const socket={destroyed:false,writable:true,readable:true};
  if(cabinet){
    const directory=mkdtempSync(tmpdir()+"/r37-door-");
    t.after(()=>rmSync(directory,{recursive:true,force:true}));
    const owner=localWielandOwner({cfg:{...policy,version:2,maintenance:"closedCell"},directory,
      invocation:key.invocation,station(k,signal){key.session=k.session;return stationForSite(k,signal,()=>undefined);},
      supervision:()=>undefined,current:()=>false,pauseQueries(){throw Error("Geen voeding");},
      readStopped(){throw Error("Geen FR5-verzoek");},checkStart(){throw Error("Geen start");},controller:()=>undefined});
    t.after(()=>owner.cancel());
    return Object.assign(state,{local:owner,server,key,source});
  }
  const client=stationForSite(key,life.signal,()=>({at:performance.now(),programState:state.programState,fault:false,socket}));
  client.bindProgramRequest(handle=>{state.handle=handle;});
  return Object.assign(state,{client,server,key,source});
}
function production(s){
  Object.assign(s.cell,{motionBlocked:false,airIsolated:false,fr5Isolated:false,fr5Stopped:true,
    powerOffConfirmed:false,doorControl:false,programControl:true,productionApproved:true});
  s.owner={program:manifest.program,loadedSha:manifest.bundleSha,tableName:manifest.tableName,
    tableSha:manifest.tableSha,masterVerified:true,slaveVerified:true,m31Current:true,
    registerOwner:true,clockOwner:true,singleWriter:true,clockAddress:103,clockAlias:manifest.clockAlias,
    socketId:0,timeoutMs:1800,motionApi:"FR-3.9.5",motionResult:"one-number",frameStep:1,AO:"one",
    DO:"one",M:"true",toleranceDeg:0.02,segmentTimeoutMs:3000,maxFrameAgeMs:200,
    points:Array.from({length:110},(_,i)=>"R37P"+String(i+1).padStart(3,"0")),
    orderId:"order-7",target:15,permittedOrderId:null,motionPermit:false};
}
test("Stationsdienst · de HMI ontvangt gewijzigde slotzone en herkent verlies van de bron",async t=>{
  const s=setup(t);await tick();
  assert.equal(s.client.read(),undefined);
  s.publish("measurement");await tick();
  assert.equal(s.client.read().doorControl,true);
  assert.equal(s.client.read().lockAreaClear,false);
  s.cell.lockAreaClear=true;s.publish("measurement");await tick();
  assert.equal(s.client.read().lockAreaClear,true);
  s.current=false;s.publish("measurement");await tick();
  assert.ok(s.closed);assert.ok(s.server.signal.aborted);
});
for(const fault of ["stopbeeld","Lua","tabel","dubbele bediening","ontbrekend punt"])
  test("Stationsdienst weigert overdracht · "+fault,async t=>{
    const s=setup(t);await tick();production(s);
    if(fault==="stopbeeld")s.cell.stopImage[2]=1;
    if(fault==="Lua")s.owner.loadedSha="0".repeat(64);
    if(fault==="tabel")s.owner.tableSha="0".repeat(64);
    if(fault==="dubbele bediening")s.cell.doorControl=true;
    if(fault==="ontbrekend punt")s.owner.points.pop();
    s.publish("transfer");await tick();
    assert.ok(s.server.signal.aborted);assert.equal(s.handle,undefined);assert.equal(s.sends,0);
  });
test("Stationsdienst · overdracht, vers meetbericht en precies één ordergebonden aanvraag",async t=>{
  const s=setup(t);await tick();production(s);
  s.publish("transfer");await tick();await tick();
  assert.equal(s.handle.read().points.size,110);
  assert.equal(s.sends,0);
  s.programState=2;
  s.owner.motionPermit=true;s.owner.permittedOrderId=s.owner.orderId;
  s.publish("measurement");await tick();
  const req={session:s.key.session,signal:s.handle.signal,current:()=>true,ticket:randomUUID(),
    revision:7,counter:s.cell.counter,orderId:"order-7",target:15};
  assert.throws(()=>s.handle.requestStart({...req,target:16}));
  const receipt=s.handle.requestStart(req);
  await tick();assert.equal(s.sends,0);
  s.publish("measurement");
  assert.deepEqual(await receipt,{ticket:req.ticket,sent:true,orderId:"order-7"});
  assert.throws(()=>s.handle.requestStart(req));
  assert.equal(s.sends,1);
});

test("Koude deurroute · stationsdienst via de HMI-keuze naar DO11, I8, KU, I13, S1 en afzonderlijk vergrendelen",async t=>{
  const s=setup(t,true);await tick();
  const view=await (await import("./paneel-model.mjs")).paneel(t);
  const mac="02:00:00:aa:bb:01",client=new ModbusTcpClient({host:"unused.invalid"});
  const writes=[],socket={};
  const words=v=>Buffer.from([3,v.length*2,...v.flatMap(n=>[n>>8,n&255])]);
  const stamp=()=>({connected:true,checkedAt:performance.now(),measuredAt:Date.now()});
  let m,w,level=false,last=-Infinity,clock=0;
  client.ensureConnected=async()=>socket;
  client.requestOnSocket=async(sock,pdu)=>{
    assert.equal(sock,socket);
    const code=pdu[0],addr=pdu.readUInt16BE(1),value=pdu.readUInt16BE(3);
    if(code===3)return words(({13010:[0],13510:[0],0x7534:[0x0200,0x00aa,0xbb01],0x7586:[1,0,0,0]})[addr]);
    if(code===2)return Buffer.from([2,4,0,0,0,0]);
    if(code===1)return Buffer.from([1,2,0,level?4:0]);
    assert.deepEqual([code,addr],[5,10]);
    writes.push(value);last=performance.now();level=value===0xff00;return Buffer.from(pdu);
  };
  const io={client,expectedMac:mac,restart:{observe(){},reset(){},remaining:()=>0},
    readM31:async()=>m={mac,...stamp(),doReadback:Array.from({length:16},(_,i)=>i===10&&level),
      di:Array(32).fill(false),health:[1,0,0,0]},
    readWieland:async()=>{
      const diff=performance.now()-last;
      const [bits,inputs,outputs]=level?(diff>=5100?[0x0e08,0x6ebb,64]:[0x0708,0x7ebf,0])
        :diff<300?[0x0208,0x6e3b,0]:[0x8308,0x7e3f,0];
      clock^=2;
      const reading=await readWieland(async p=>words(({1099:[bits|clock,42,inputs,outputs],
        1199:[0x7460,0x0eeb],1299:[65535]})[p.readUInt16BE(1)]),"74600eeb",true,true,true);
      return w={...reading,...stamp(),stopIdle:true};
    },status:()=>({m31:m,wieland:w})};
  const op=new N9FieldCommands(io,s.local);
  async function poll(){
    await io.readM31();await io.readWieland();op.observe(m,w);
    return n9Controls({m31:m,wieland:w,motionReleased:false,busy:false,simulated:false},
      op,s.local,true,"off",{stopHeld:false,programControl:false});
  }
  view(await poll(),"access",false);
  s.publish("measurement");await tick();
  const timer=setInterval(()=>s.publish("measurement"),120);
  t.after(()=>clearInterval(timer));
  const ready=await poll();
  assert.ok(ready.permitted.access,JSON.stringify(ready.n9Operation));
  assert.equal(ready.permitted.lock,false);
  view(ready,"access",true);
  const a=ready.n9Operation.offers.access.ticket;
  assert.equal((await op.issue("access",a,()=>true)).phase,"unlockObserved");
  view(await poll(),"lock",false);
  await assert.rejects(op.issue("access",a,()=>true));
  s.cell.lockAreaClear=true;s.publish("measurement");await tick();
  const lock=await poll();
  assert.ok(lock.permitted.lock,JSON.stringify(lock.n9Operation));
  view(lock,"lock",true);
  assert.equal((await op.issue("lock",lock.n9Operation.offers.lock.ticket,()=>true)).phase,"relocked");
  assert.equal((await poll()).n9Operation.phase,"cold");
  assert.deepEqual(writes,[0xff00,0]);
});
