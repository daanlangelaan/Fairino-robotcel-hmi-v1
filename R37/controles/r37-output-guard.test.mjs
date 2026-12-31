import test from "node:test";
import assert from "node:assert/strict";
import {outputGuard} from "../HMI/hmi/r37-output-guard.mjs";
import {R36Selection} from "../HMI/hmi/r36-selection.mjs";
import {r37AllProgram} from "../HMI/hmi/r36-product.mjs";
import {createFieldBus} from "../HMI/hmi/cell-io.mjs";
import {ModbusTcpClient} from "../HMI/hmi/modbus-client.mjs";
function rig(){
  let t=0,m,attempts=0,selection;
  const socket={};
  const guard=outputGuard(()=>selection.invalidateOffer(),()=>t);
  const sample=(bits=[],dt=100)=>{
    t+=dt;
    m={connected:true,checkedAt:t,doReadback:Array.from({length:16},(_,i)=>bits.includes(i+1)||i===15)};
    guard.observe(m);
  };
  selection=new R36Selection({valid:()=>true,create:()=>{attempts++;throw Error("unexpected send")}},
    ()=>guard.check(m),()=>t,r37AllProgram);
  function robot(){
    selection.observe(t,{program:r37AllProgram,programState:2,comms:true,fault:false,running:false,
      glue:false,requested:false,otherRequest:false,state:30,lua:t,hmi:t,recipe:0,target:0},socket);
  }
  sample();robot();sample();robot();
  const view=()=>selection.view();
  const ticket=view().orderTicket;
  assert.ok(ticket);
  return {guard,sample,robot,view,ticket,stale:()=>t+=1500,
    async reject(){
      await assert.rejects(selection.submit({name:"HMI_BATCH_TARGET",value:1,product:"F1V1",orderTicket:ticket}),/verlopen/);
      assert.equal(attempts,0);
    }};
}
test("Alle zes procesbits trekken een open keuze in, ook tussen twee HMI-uitlezingen",async()=>{
  for(const n of [1,2,3,6,7,8]){
    const r=rig();
    r.sample([n]);
    assert.match(r.guard.reason,new RegExp("DO"+n+"$"));
    assert.equal(r.view().selectable,false);
    r.sample();
    await r.reject();
    assert.notEqual(r.view().orderTicket,r.ticket);
    assert.ok(r.view().selectable);
  }
  const r=rig();
  r.sample([8]);r.sample();await r.reject();
});
test("M31-uitval en ontbrekende data blijven geblokkeerd na herstel",async()=>{
  for(const fail of [r=>r.guard.observe({connected:false}),r=>r.guard.observe({connected:true,
    checkedAt:200,doReadback:Array(16)}),r=>r.sample([],1500),r=>{r.stale();r.view()}]){
    const r=rig();
    fail(r);r.sample();r.robot();r.sample();r.robot();
    assert.match(r.guard.reason,/onderbroken/);
    assert.equal(r.view().selectable,false);
    await r.reject();
  }
});
test("M31-lampen worden geen procesuitgang en ontbrekende eerste meting geeft geen rechten",()=>{
  const g=outputGuard(()=>{},()=>15);
  assert.equal(g.check(undefined),false);
  const r=rig();r.sample([9,10,13,15]);
  assert.equal(r.view().orderTicket,r.ticket);
});
test("Ook verlies van de M31-socket tussen twee geslaagde metingen trekt de orderkeuze in",async t=>{
  let client,latest,polls=0,revocations=0;
  const guard=outputGuard(()=>{revocations++;});
  t.mock.method(ModbusTcpClient.prototype,"runExclusive",async function(){
    polls++;
    client=this;
    return {di:Array(32).fill(false),doReadback:Array(16).fill(false)};
  });
  const bus=createFieldBus({M31_REMOTE_IO_HOST:"127.0.0.1"},undefined,true,
    undefined,undefined,undefined,undefined,false,m=>{latest=m;guard.observe(m);});
  try{
    await bus.refresh();
    assert.equal(guard.check(latest),true);
    const socket=client.socket={};
    client.handleSocketFailure(socket,new Error("tussen twee metingen"));
    assert.equal(polls,1);
    assert.equal(revocations,1);
    assert.equal(latest.connected,false);
    assert.match(guard.reason,/onderbroken/);
    await bus.refresh();
    assert.equal(latest.connected,true);
    assert.equal(guard.check(latest),false);
    assert.equal(polls,2);
  }finally{bus.close();}
});
test("Een onderbreking tijdens verzenden maakt de uitkomst onzeker en wordt niet herhaald",async()=>{
  let t=10,m,n=0,selection;
  const socket={};
  const g=outputGuard(()=>selection.invalidateOffer(),()=>t);
  const sample=()=>{
    m={connected:true,checkedAt:t,doReadback:Array(16).fill(false)};
    g.observe(m);
    selection.observe(t,{program:r37AllProgram,programState:2,comms:true,fault:false,running:false,
      glue:false,requested:false,otherRequest:false,state:30,lua:t,hmi:t,recipe:0,target:0},socket);
  };
  selection=new R36Selection({valid:()=>true,create:()=>({state:"sending",async submit(){
    n++;g.observe({connected:false});return "waiting";
  }})},()=>g.check(m),()=>t,r37AllProgram);
  sample();t+=100;sample();
  const body={name:"HMI_BATCH_TARGET",value:1,product:"F1V1",orderTicket:selection.view().orderTicket};
  await assert.rejects(selection.submit(body),/onzeker/);
  t+=100;sample();
  assert.equal(selection.view().orderState,"uncertain");
  await assert.rejects(selection.submit(body),/verlopen/);
  assert.equal(n,1);
});
