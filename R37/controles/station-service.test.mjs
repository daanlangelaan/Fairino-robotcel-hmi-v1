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
function setup(t){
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
