import test from "node:test";
import assert from "node:assert/strict";
import {EventEmitter} from "node:events";
import {stopFrames} from "./frame-voorbeeld.mjs";
import {originPair,originDisplay} from "../HMI/hmi/r37-origin.mjs";

const home=[0,-90,105,0,15,-15];
const rest=[-61.793201,-90.20254,125.25262,-83.06425,-106.860207,39.57384];
const checksum=f=>f.writeUInt16LE(f.subarray(0,1234).reduce((a,v)=>a+v,0)&65535,1234);
function pair(q=home) {
  const x=stopFrames(true);
  for(const f of x){q.forEach((v,i)=>f.writeDoubleLE(v,16+8*i));checksum(f);}
  return x;
}
test("Huidige stand vraagt herstel, beide frames moeten op R37P001 staan",()=>{
  const result=originPair(...pair(rest));
  assert.equal(result.state,"recovery");assert.equal(result.largestAxis,5);
  assert.equal(result.deviation,121.86);
  assert.deepEqual(result.joints,rest);assert.deepEqual(result.target,home);
  assert.equal(originPair(...pair()).state,"atOrigin");
  const x=pair();
  x[0].writeDoubleLE(.023,16);x[1].writeDoubleLE(.014,16);
  x.forEach(checksum);
  assert.equal(originPair(...x).state,"recovery");
});
test("Noodstop, ongeldige invoer en beweging mogen geen startpositie tonen",()=>{
  for(const fn of [
    f=>f[549]=1,f=>f[550]=0,f=>f[564]=0,f=>f[771]=1,f=>f[6]=2,
    f=>f.writeDoubleLE(NaN,16),f=>f.writeDoubleLE(1,16),f=>f[432]=1,
    f=>f[436]=1,f=>f[555]=1,f=>f[5]=2,f=>f[2]++
  ]) {
    const x=pair();fn(x[1]);checksum(x[1]);assert.throws(()=>originPair(...x));
  }
});
test("Een verbroken reeks geeft onbekend, geen herstart of schrijfactie",()=>{
  const s=new EventEmitter();
  s.setTimeout=()=>s;s.destroy=()=>s.destroyed=true;
  const r=originDisplay("model",({host,port})=>{assert.equal(host,"model");assert.equal(port,20004);return s;});
  const w={connected:true,fault:false,s0Ok:true,ei:true,si:false};
  r.update(true);
  const two=Buffer.concat(pair());
  s.emit("data",two.subarray(0,1260));
  assert.equal(r.view(w).state,"unknown");
  s.emit("data",two.subarray(1260));
  assert.equal(r.view(w).state,"atOrigin");
  for(const change of [{fault:true},{s0Ok:false},{connected:false},{si:true},{ei:false}])
    assert.equal(r.view({...w,...change}).state,"unknown");
  s.emit("close");assert.equal(r.view(w).state,"unknown");
  r.close();
});
test("Een stap van twee houdt alleen een actuele waarschuwing en telt nooit als bevestiging",()=>{
  for(const [joints,wanted] of [[rest,"recovery"],[home,"unknown"]]){
    const s=new EventEmitter();
    s.setTimeout=()=>s;s.destroy=()=>s.destroyed=true;
    const r=originDisplay("model",()=>s);
    const w={connected:true,fault:false,s0Ok:true,ei:true,si:false};
    const [a,b]=pair(joints);
    const f=Buffer.from(b);
    f[2]=(b[2]+2)%256;checksum(f);
    r.update(true);
    s.emit("data",Buffer.concat([a,b,f]));
    assert.throws(()=>originPair(b,f));
    assert.equal(r.view(w).state,wanted);
    const next=Buffer.from(f);next[2]=(f[2]+1)%256;checksum(next);
    s.emit("data",next);
    assert.equal(r.view(w).state,joints===home?"atOrigin":"recovery");
    next[2]=(next[2]+2)%256;next[549]=1;checksum(next);
    s.emit("data",next);
    assert.equal(r.view(w).state,"unknown");
    r.close();
    assert.equal(s.destroyed,true);
  }
});
import {displayAxes,observedOrigin,armReading} from "../HMI/hmi/service-observations.mjs";
test("Vreemde programmanaam geeft alleen assen en geen geldig startpunt of bedienmetingen",()=>{
  const foreign="/fruser/R2_83adf28b.lua";
  let calls=0;
  const s=new EventEmitter();
  s.setTimeout=()=>s;s.destroy=()=>s.destroyed=true;
  const r=originDisplay("model",()=>s,{frame(){calls++;},lost(){}});
  const w={connected:true,fault:false,s0Ok:true,ei:true,si:false,measuredAt:Date.now(),crc:"74600eeb"};
  r.update(true,foreign);
  s.emit("data",Buffer.concat(pair(rest)));
  assert.equal(calls,0);
  assert.equal(r.view(w).state,"unknown");
  assert.equal(r.displayAxes(w,"R37_AUTO.lua"),undefined);
  const a=r.displayAxes(w,foreign);
  assert.deepEqual(a.joints,rest);
  assert.equal(a.target,undefined);
  const snap={mode:"modbus",connected:true,capturedAt:Date.now(),cell:{simulated:false,fr5Axes:a,wieland:w,r37Origin:r.view(w)},
    controller:{rpcConnected:true,programState:1,programMatches:false,loadedProgram:foreign,loadedProgramKnown:true,
      error:{mainCode:0,subCode:0},configuredProgram:"R37_AUTO.lua"}};
  assert.match(armReading(snap).text,/R2_83adf28b.lua gestopt/);
  assert.equal(observedOrigin(snap),undefined);
  for(const bad of [x=>x.cell.wieland.si=true,x=>x.controller.loadedProgram="new",x=>x.controller.rpcConnected=false,x=>x.capturedAt+=250,x=>x.controller.programState=2,x=>x.controller.error.mainCode=5]){
    const x=structuredClone(snap);bad(x);assert.equal(displayAxes(x),undefined);
  }
  r.update(true);
  assert.equal(s.destroyed,true);
  assert.equal(r.displayAxes(w,foreign),undefined);
  assert.equal(r.view(w).state,"unknown");
  s.emit("data",Buffer.concat(pair()));
  assert.equal(calls,0);
});
