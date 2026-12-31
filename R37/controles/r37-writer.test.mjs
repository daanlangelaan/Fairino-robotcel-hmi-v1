import {test} from "node:test";
import assert from "node:assert/strict";
import {r37Writer,r37RegisterPath} from "../HMI/hmi/r37-writer.mjs";
import {r37AllProgram,r37FirstProgram} from "../HMI/hmi/r36-product.mjs";

function rig(watch=false) {
  let at=50;
  const control=new AbortController(),s={writable:true,destroyed:false};
  const p={at,session:"test",program:r37AllProgram,revision:1,registerOwner:true,
    socket:s,singleWriter:true,programState:2,fault:false};
  const register=[0,65535,1],trace=[];
  const request=async b=>{
    const f=b[0],start=b.readUInt16BE(1),value=b.readUInt16BE(3);
    trace.push(f);
    if(f===3){
      assert.deepEqual([start,value],[100,3]);
      return Buffer.from([3,6,...register.flatMap(x=>[x>>8,x&255])]);
    }
    if(f===6){
      assert.equal(start,101); register[1]=value;
      if(p.lost)throw Error("lost FC06");
      if(p.changed)register[0]++;
      if(p.abort)control.abort();
      return b;
    }
    if(f===1)return Buffer.from([1,1,0]);
    if(f===2)return Buffer.from([2,2,0,1]);
    if(f===4)return Buffer.from([4,14,0,20,0,0,0,0,0,0,0,0,0,7,0,0]);
    assert.deepEqual([f,start,value],[16,100,3]);
    register.splice(0,3,...[6,8,10].map(i=>b.readUInt16BE(i)));
    if(p.lost)throw Error("lost FC16");
    return b.subarray(0,5);
  };
  const client={socket:s,unitId:1,runExclusive:async fn=>fn(request)};
  const lease={...p,signal:control.signal,read:()=>p};
  const path=watch && r37RegisterPath(client,lease,()=>at);
  const writer=watch ? path.channel : r37Writer(client,lease,()=>at);
  const exchange=()=>writer.create(()=>({sampleAt:at,current:true,idle:true,program:p.program,
    programState:2,pending:false,fault:false}));
  return {writer,p,trace,client,lease,register,control,exchange,path,clock:t=>at=t};
}
test("R37 explicit single writer preserves HR101 across FC16 and validates receipt on both counters",async()=>{
  const {writer,p,trace,client,lease,register,exchange,clock}=rig();
  assert.throws(()=>r37Writer(client,lease));
  assert.deepEqual(await Promise.all([writer.tick(),writer.tick()]),[true,false]);
  assert.deepEqual(register,[0,0,1]);
  const x=exchange();
  assert.equal(await x.submit({product:"F6V2",target:250,confirmed:true}),"waiting");
  assert.deepEqual(register,[250,0,62]);
  const sample={program:p.program,programState:2,target:250,hmi:0,recipe:62,echo:250,done:0,lua:8,active:62,
    comms:true,fault:false,running:false,requested:false,otherRequest:false,glue:false};
  p.at=150;clock(150);
  assert.equal(x.observe(150,sample),"waiting");
  p.at=850;clock(850);
  await writer.tick();
  assert.deepEqual(register,[250,1,62]);
  assert.equal(x.observe(850,{...sample,hmi:1,lua:9}),"confirmed");
  assert.deepEqual(trace,[3,6,3,1,2,4,3,16,3,3,6,3]);
});
test("R37 ambiguous order or heartbeat can never be repeated",async()=>{
  for(const order of [false,true]){
    const {writer,p,trace,exchange}=rig();
    if(order)await writer.tick();
    p.lost=true;
    await assert.rejects(order?exchange().submit({product:"F1V1",target:1,confirmed:true}):writer.tick(),/lost/);
    const before=[...trace];
    assert.equal(writer.closed,true);
    assert.equal(await writer.tick(),false);
    assert.deepEqual(trace,before);
  }
});
test("R37 second writer, timeout, transport and local revocation close the session",async()=>{
  for(const fail of [r=>r.register[1]++,r=>r.register[0]++,r=>r.register[2]++,r=>r.clock(2250),r=>r.p.changed=true,r=>r.p.abort=true,
    r=>r.p.singleWriter=false,r=>r.p.fault=true,r=>r.p.revision++,r=>r.p.program="R36_M31.lua",
    r=>r.p.registerOwner=false,r=>r.client.socket=null,r=>r.client.socket={...r.client.socket}]){
    const r=rig();
    await r.writer.tick();
    fail(r);
    await assert.rejects(r.writer.tick());
    assert.equal(r.writer.closed,true);
    assert.equal(await r.writer.tick(),false);
  }
});
const sample=()=>({program:r37AllProgram,programState:2,softwareStop:false,state:20,fault:false,
  count:0,echo:0,done:0,lua:100,active:0,observedInputs:[20,0,0,0,0,100,0]});
test("A running interpreter and all seven input words do not create an owner",()=>{
  const socket={writable:true,destroyed:false};
  const path=r37RegisterPath({socket},undefined,()=>100);
  path.observe(50,sample(),socket);
  assert.equal(path.view().interpreterCurrent,false);
  path.observe(100,{...sample(),lua:101,observedInputs:[20,0,0,0,0,101,0]},socket);
  assert.deepEqual(path.view(),{interpreterCurrent:true,owner:false,active:false,canStart:false});
  assert.equal(path.channel,undefined);
});
test("Stop the only writer on RPC loss, stale Lua, program, socket or input change",async()=>{
  for(const d of [{programState:1},{program:"mini_cell_gripper_recovery_hmi_20260821_181858.lua"},
    {observedInputs:[20,0,0,0,0,100]}, {observedInputs:[20,0,0,0,0,100,11]}, {fault:true},
    {softwareStop:true}, null, "socket","held"]){
    const r=rig(true);
    assert.equal(await r.writer.tick(),false);
    r.path.observe(50,{...sample(),lua:99,observedInputs:[20,0,0,0,0,99,0]},r.client.socket);
    assert.equal(await r.writer.tick(),false);
    assert.deepEqual(r.trace,[]);
    r.p.at=100;r.clock(100);
    r.path.observe(100,sample(),r.client.socket);
    assert.equal(await r.writer.tick(),true);
    assert.deepEqual(r.trace,[3,6,3]);
    for(const t of d==="held"?[1150,2300]:[750]){
      r.p.at=t;r.clock(t);
      r.path.observe(t,d===null?null:{...sample(),...d},d==="socket"?{}:r.client.socket);
    }
    assert.equal(r.path.view().owner,false);
    r.p.at=2400;r.clock(2400);
    r.path.observe(2400,sample(),r.client.socket);
    assert.equal(await r.writer.tick(),false);
    assert.deepEqual(r.trace,[3,6,3]);
  }
});
test("Separate FIRST profile can only advance HR101 and cannot issue a recipe", async()=>{
  const s={writable:true,destroyed:false},trace=[],signal=new AbortController().signal;
  let hb=32767;
  const client={socket:s,unitId:1,runExclusive:async fn=>fn(async b=>{
    trace.push([b[0],b.readUInt16BE(1)]);
    assert.equal(b.readUInt16BE(1),101);
    if(b[0]===6){hb=b.readUInt16BE(3);return b;}
    assert.equal(b.readUInt16BE(3),1);
    return Buffer.from([3,2,hb>>8,hb&255]);
  })};
  const p={at:1,session:"test",program:r37FirstProgram,socket:s,revision:0,registerOwner:true,singleWriter:true};
  const lease={...p,signal,read:()=>p};
  assert.throws(()=>r37RegisterPath(client,lease));
  const path=r37RegisterPath(client,lease,()=>p.at,r37FirstProgram);
  path.observe(0,{...sample(),program:r37FirstProgram,lua:99,observedInputs:[20,0,9,9,9,99]},s);
  assert.equal(await path.channel.tick(),false);
  assert.deepEqual(trace,[]);
  path.observe(1,{...sample(),program:r37FirstProgram,observedInputs:[20,0,9,9,9,100]},s);
  assert.equal(await path.channel.tick(),true);
  assert.equal(hb,32768);
  assert.throws(()=>path.channel.create(()=>({})),/HR101/);
  assert.deepEqual(trace,[[3,101],[6,101],[3,101]]);
});
