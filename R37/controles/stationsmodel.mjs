import assert from "node:assert/strict";
import {Duplex} from "node:stream";
import {syncBuiltinESMExports} from "node:module";
import fs, {readFileSync} from "node:fs";
import net from "node:net";
import {randomUUID} from "node:crypto";
import {stationForSite,inputPath} from "../HMI/hmi/n9-station-io.mjs";
import {attachStation} from "../HMI/tools/station-service.mjs";
const manifest=JSON.parse(readFileSync(new URL("../HMI/hmi/r37-host/dist/manifest.json",import.meta.url)));
const at=()=>Number(process.hrtime.bigint())/1e6;
const stream=get=>new Duplex({read(){},write(data,_,cb){get().push(Buffer.from(data));cb();}});
import {mkdtempSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {localWielandOwner} from "../HMI/hmi/n9-wieland-owner.mjs";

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
      assert.ok(q.current());state.sends++;state.onStart?.(q);
      return {sent:true,ticket:q.ticket,orderId:q.orderId};
    }};
  const server=attachStation({peer:b,identity,policy,source,current:()=>state.current});
  const socket={destroyed:false,writable:true,readable:true};
  if(cabinet==="transfer")return Object.assign(state,{allow:true,station(k,signal){
    key.session=k.session;
    return stationForSite(k,signal,()=>({at:performance.now(),programState:state.programState,fault:false,socket}));
  }});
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
export {setup,production};
