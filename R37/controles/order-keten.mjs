// The FR5 transport, power drives and the independent source are simulated.
// Only a pipe joins these two processes. The Lua chunk sees no I/O beyond
// its memory-backed registers, simulated clock, points and valve callbacks.
import test from "node:test";
import assert from "node:assert/strict";
import {spawn} from "node:child_process";
import {once} from "node:events";
import {createInterface} from "node:readline";
import {readFileSync} from "node:fs";
import {setImmediate as tick} from "node:timers/promises";
import {createR37ProgramSession} from "../HMI/hmi/r37-program-session.mjs";
import {productionRequest} from "../HMI/hmi/r37-production.mjs";
import {bench} from "./kastmodel.mjs";
import {setup,production} from "./stationsmodel.mjs";
const bundle=JSON.parse(readFileSync(new URL("../HMI/hmi/r37-host/dist/manifest.json",import.meta.url)));
import {model} from "./lokale-bron.mjs";
const yes=()=>true;

for(const local of [false,true])test((local?"Lokale order en CO100":"Stationsdienst")+" → Wieland Start → overdracht → één bevestiging → Lua → twee eindmetingen",{timeout:12000},async t=>{
  const s=local?model():setup(t,"transfer");
  if(!local)
  Object.assign(s.cell,{doorControl:false,airIsolated:false,fr5Isolated:false,fr5Stopped:true,powerOffConfirmed:false});
  const b=await bench(t,false,s);
  const session=createR37ProgramSession({scope:b.owner.programSource,
    operation:()=>({...b.op.status(),programControl:b.owner.programControl(b.op.status())}),
    attach:async holder=>{
      assert.equal(holder.read().programState,1);
      return {cancel(){},finished:new Promise(()=>{})};
    }});
  assert.ok(session.bind());
  await tick();
  const measure=()=>{if(!local)s.publish("measurement");};
  measure();
  const timer=setInterval(measure,120);
  t.after(()=>clearInterval(timer));
  await tick();
  await b.choose("newStart");
  assert.ok((await b.poll()).tickets.length);
  if(local){
    await assert.rejects(s.line("VRIJ 1"));
    await assert.rejects(s.line("PRODUCTIE 1 one one one"));
    s.badFile=true;
    await assert.rejects(s.line("PRODUCTIE 1 true true true"),/wijkt af/);
    s.badFile=false;
    await s.line("PRODUCTIE 1 true true true");
    s.owner=b.owner.productionLease.read();
    assert.equal(s.owner.startCommitted,false);
    assert.equal(s.owner.motionPermit,false);
    await assert.rejects(s.line("VRIJ 1"));
  }else{
    production(s);
    s.owner.target=1;
    s.publish("transfer");
  }
  await tick();await tick();
  assert.equal(session.status().phase,"attached");
  assert.equal((await b.poll()).tickets.length,0);
  assert.equal(s.sends,0);
  s.programState=2;
  if(local){
    await assert.rejects(s.line("VRIJ 2"));
    s.mode=1;
    await assert.rejects(s.line("VRIJ 1"));
    s.mode=0;
    await s.line("VRIJ 1");
    assert.deepEqual(s.writes,[]);
  }else{
    s.owner.motionPermit=true;
    s.owner.permittedOrderId=s.owner.orderId;
  }
  measure();await tick();
  const svc=productionRequest(()=>b.owner.productionLease);
  const child=spawn("texlua",["controles/lua-proces.lua","--pipe"],{stdio:["pipe","pipe","inherit"]});
  const exit=once(child,"exit");
  t.after(()=>{if(child.exitCode===null)child.kill();});
  const lines=createInterface({input:child.stdout})[Symbol.asyncIterator]();
  s.onStart=q=>{
    assert.equal(q.orderId,s.owner.orderId);
    assert.equal(q.target,1);
    child.stdin.end("START "+q.target+"\n");
  };
  async function snapshot(step){
    const row=await lines.next();
    assert.equal(row.done,false);
    const [stage,...data]=row.value.split(" ");
    assert.equal(stage,step);
    const [hr101,...values]=data.map(Number);
    assert.equal(values.length,11);
    assert.ok(values.every(Number.isSafeInteger));
    const inputRegisters=["ROBOT_HEARTBEAT","BATCH_TARGET_ECHO","BATCH_DONE","FAULT_CODE","CYCLE_COUNT","STATE"]
      .map((name,i)=>({name:"CELL_"+name,value:values[i]}));
    const discreteInputs=["RUNNING","FAULT_ACTIVE","GLUE_ACTIVE","BATCH_COMPLETE","COMMS_OK"]
      .map((name,i)=>({name:"CELL_"+name,value:values[i+6]===1}));
    const {cell}=await b.poll(),at=performance.now();
    const lastFrame={accepted:true,at,maxAgeMs:200,stopped:!values[6],drives:1,fault:false,queue:0,
      tool:0,work:0,si0:0,si1:0,joints:[0,-90,105,0,15,-15]};
    return {cell,mode:"modbus",connected:true,inputRegisters,discreteInputs,
      product:{automatic:true,program:bundle.program,preparing:false,hmiFresh:true,luaFresh:true,
        targetEcho:values[1],confirmed:s.owner.target},machine:{running:!!values[6],faultCode:values[3]},
      controller:{programState:s.programState,rpcConnected:true,error:{mainCode:0,subCode:0},
        programMatches:true,configuredProgram:bundle.program,loadedProgram:bundle.program,loadedProgramKnown:true,
        r37Session:session.status(),r37Host:{...bundle,phase:"serving",current:true,lastFrame,
          lastPoll:{at,hr101,ir105:values[0]}}},
      coils:["START","RESET","STOP","AUTO_MODE","ACK","ESTOP"].map(k=>({name:"HMI_"+k+"_REQ",value:false})),
      holdingRegisters:[{name:"HMI_BATCH_TARGET",value:s.owner.target},{name:"HMI_HEARTBEAT",value:hr101}]};
  }
  const ready=await snapshot("ready");
  const offer=svc.view(ready,true);
  assert.ok(offer.ticket,offer.message);
  assert.equal(s.sends,0);
  const body={target:offer.target,ticket:offer.ticket,confirmed:true};
  const receipt=svc.submit(body,ready,yes,yes);
  measure();await receipt;
  assert.equal(svc.view(ready,false).phase,"requested");
  for(const [sample,result] of [["running","running"],["end1","ending"],["end2","complete"]]){
    const view=svc.view(await snapshot(sample),false);
    assert.equal(view.phase,result,view.message);
  }
  assert.equal((await exit)[0],0);
  await assert.rejects(svc.submit(body,ready,yes,yes));
  assert.equal(s.sends,1);
  if(local){
    assert.deepEqual(s.writes,[65280,0]);
    assert.equal(b.owner.productionLease.read().startCommitted,true);
    b.bank.doReadback[0]=true;
    assert.equal((await b.poll()).cell.n9Operation.programControl,true);
    s.socket.destroyed=true;
    assert.equal(b.owner.programControl(b.op.status()),false);
    assert.ok(b.owner.productionLease.signal.aborted);
  }
});
