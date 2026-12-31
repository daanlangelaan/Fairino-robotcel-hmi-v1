import {test} from "node:test";
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {readFileSync as file} from "node:fs";
import {reviewRoutes,reviewPath} from "../HMI/hmi/r37-path-review.mjs";
import {assemble} from "../HMI/hmi/r37-host/build.mjs";
import {expectedProgram} from "../HMI/hmi/r37-production.mjs";
import {fieldSupply} from "../HMI/hmi/service-observations.mjs";

const dist=name=>file(new URL("../HMI/hmi/r37-host/dist/"+name,import.meta.url));
const sha="0655a126aab9a66aba7f65a4b3a9fc96a3fc614cb0de12ca8a0034fee97c4497";
const code=dist("R37_AUTO.lua");
test("De Q4-bron bouwt exact de uitgelezen FR5-versie met bijbehorend manifest",()=>{
  const built=assemble({socketId:0,timeoutMs:1800});
  assert.equal(createHash("sha256").update(code).digest("hex"),sha);
  assert.equal(expectedProgram.sha,sha);
  assert.deepEqual(Buffer.from(built.code),code);
  assert.deepEqual(built.manifest,JSON.parse(dist("manifest.json")));
});
test("Alle bewegingen en DI13-controles uit de controller staan in het HMI-baanoverzicht",()=>{
  const lua=String(code);
  const routes=[...lua.matchAll(/R36_ROUTES\[(\d)\]\[(\d)\]=\{\n([\s\S]*?)\n\}/g)];
  assert.equal(routes.length,12);
  assert.equal(reviewRoutes.length,12);
  assert.equal([...lua.matchAll(/"check",DI_DRYING_POSITION_OCCUPIED,0/g)].length,37);
  assert.equal([...lua.matchAll(/"check",DI_DRYING_POSITION_OCCUPIED,1/g)].length,24);
  let count=0;
  for(const [,f,v,source] of routes){
    const summary=reviewPath("F"+f+"V"+v);
    assert.equal(summary.sha,sha);
    assert.ok(summary.initial.some(k=>k.startsWith("DI13 ")&&k.endsWith("= 0")));
    const rows=source.trim().split("\n");
    assert.equal(rows.length,summary.steps.length);
    for(const [i,row] of rows.entries()){
      const step=summary.steps[i];
      const moves=[...row.matchAll(/\{"(PTP|Lin)","(R37P\d{3})",(\d+),(-?\d+)\}/g)]
        .map(([,kind,point,speed,blend])=>({kind,point,speed:+speed,blend:+blend}));
      assert.deepEqual(step.moves,moves);
      count+=moves.length;
      const [before,after]=row.split("after=");
      for(const [s,actions] of [[before,step.before],[after,step.after]]){
        const want=[...s.matchAll(/"check",DI_DRYING_POSITION_OCCUPIED,([01])/g)].map(x=>x[1]);
        assert.deepEqual(actions.filter(x=>x.startsWith("DI13 ")).map(x=>x.at(-1)),want);
      }
    }
  }
  assert.equal(count,563);
});
test("Magazijn en droogpositie tonen alleen de bij elkaar horende metingen",()=>{
  const di=Array.from({length:32},(_,i)=>[12,16,19,21].includes(i));
  const snapshot={mode:"modbus",capturedAt:1001,cell:{simulated:false,m31:{connected:true,measuredAt:1000,di}},
    controller:{configuredProgram:"R37_AUTO.lua"},serviceAir:{source:"field",fresh:true,measuredAt:1000,valveInputs:[true,false]}};
  assert.match(fieldSupply(snapshot).filters,/F1 · F4 · F6/);
  assert.match(fieldSupply(snapshot).queue,/DI13 · hoog/);
  di[12]=false;
  assert.match(fieldSupply(snapshot).queue,/DI13 · laag/);
  snapshot.capturedAt=2600;
  assert.doesNotMatch(fieldSupply(snapshot).filters,/F1/);
  assert.doesNotMatch(fieldSupply(snapshot).queue,/hoog|laag/);
});
