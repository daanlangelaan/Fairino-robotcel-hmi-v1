import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {productionRequest,productionInputs,doorStatus} from "../HMI/hmi/r37-production.mjs";
import {readWieland} from "../HMI/hmi/wieland-reader.mjs";
import {stationLink} from "../HMI/hmi/n9-station.mjs";
import {createR37ProgramSession} from "../HMI/hmi/r37-program-session.mjs";
const m=JSON.parse(readFileSync(new URL("../HMI/hmi/r37-host/dist/manifest.json",import.meta.url)));
const yes=()=>true;
const list=obj=>Object.entries(obj).map(([name,value])=>({name,value}));
async function rig(){
 const w=await readWieland(async b=>{
   const v={1199:[0x7460,0x0eeb],1099:[0x7338,42,0x103f,0x15],1299:[65535]}[b.readUInt16BE(1)];
   return Buffer.from([3,2*v.length,...v.flatMap(n=>[n>>8,n&255])]);
 },"74600eeb",true,true,true);
 const signal=new AbortController(),control=new AbortController(),stop=new AbortController();
 const at=performance.now(),time={connected:true,measuredAt:Date.now()};
 const p={at,program:m.program,programControl:true,programState:2,target:3,orderId:"A",permittedOrderId:"A",
   session:"unit",revision:2,motionPermit:true,singleWriter:true,clockOwner:true,registerOwner:true,
   loadedSha:m.bundleSha,tableName:m.tableName,tableSha:m.tableSha,masterVerified:true,slaveVerified:true,
   m31Current:true,fault:false,toleranceDeg:0.02};
 const frame={accepted:true,at,maxAgeMs:1000,stopped:true,drives:1,fault:false,queue:0,tool:0,work:0,
   si0:0,si1:0,joints:[0,-90,105,0,15,-15]};
 const op={fixture:false,programControl:true,phase:"released",productionBound:true,localWieland:true,busy:false,counter:42};
 const s={mode:"modbus",connected:true,product:{automatic:true,program:m.program,preparing:false,hmiFresh:true,luaFresh:true,
     targetEcho:3,confirmed:3},machine:{running:false,faultCode:0},
   cell:{enabled:true,simulated:false,diagnosticOnly:false,busy:false,motionReleased:false,n9Operation:op,
     m31:{...time,di:Array.from({length:32},(_,i)=>[2,3,6,8,11,12,15,17].includes(i+1)),
       health:[1,0,0,0],doReadback:[...Array(15).fill(false),true]},
     wieland:{...w,...time,stopIdle:true}},
   controller:{programState:2,rpcConnected:true,error:{mainCode:0,subCode:0},programMatches:true,
     configuredProgram:m.program,loadedProgram:m.program,loadedProgramKnown:true,r37Session:{phase:"attached"},
     r37Host:{...m,phase:"serving",current:true,lastFrame:frame,lastPoll:{at,hr101:10,ir105:20}}},
   coils:["START","RESET","STOP","AUTO_MODE","ACK","ESTOP"].map(k=>({name:"HMI_"+k+"_REQ",value:false})),
   holdingRegisters:list({HMI_BATCH_TARGET:3,HMI_HEARTBEAT:10}),inputRegisters:list({CELL_BATCH_TARGET_ECHO:3,CELL_BATCH_DONE:0,CELL_FAULT_CODE:0,CELL_CYCLE_COUNT:0,CELL_ROBOT_HEARTBEAT:20,CELL_STATE:30}),
   discreteInputs:list({CELL_RUNNING:false,CELL_FAULT_ACTIVE:false,CELL_GLUE_ACTIVE:false,CELL_BATCH_COMPLETE:false,CELL_COMMS_OK:true})};
 const commands=[];
 const owner={session:p.session,revision:p.revision,signal:signal.signal,fixture:false,read:()=>p,revoke:()=>signal.abort(),
   requestStart(req){assert.ok(req.current());commands.push(req);return {...req,sent:true};}};
 const state={fixture:false,productionApproved:true,programControl:true,sourceRevision:7,counter:42,fr5Isolated:false,cycleRunning:false,
   doorControl:false,externalStartBlocked:true,s0Ok:true,exclusive:true,motionBlocked:false,airIsolated:false,stopImage:[0,0,0,0,0]};
 let on;
 const station=stationLink({cfg:{program:m.program,crc:"74600eeb",revision:1,maintenance:"closedCell",stopImage:state.stopImage},
   invocation:"1".repeat(32),station:key=>({...key,fixture:false,signal:stop.signal,
     read:()=>({...key,...state,checkedAt:performance.now()}),bindProgramRequest(fn){on=fn;return ()=>{on=null;};}})},
   {signal:control.signal,cancel:()=>control.abort(),session:p.session},()=>false);
 const session=createR37ProgramSession({scope:station.program,operation:()=>({...op,programControl:station.hasProduction(op)}),
   attach:async()=>({cancel(){},finished:new Promise(()=>{})})});
 assert.equal(station.hasProduction(op),false);
 assert.equal(session.bind(),true);
 await on(owner);
 assert.ok(station.hasProduction(op));
 const svc=productionRequest(()=>station.lease);
 return {s,p,commands,svc,frame,owner,signal,state,station,op};
}
const body=q=>({ticket:q.ticket,target:q.target,confirmed:true});
test("Orderecho, één expliciete aanvraag en nieuwe terugmelding van de Lua",async()=>{
 const {s,svc,commands}=await rig();
 const q=svc.view(s,true);
 assert.ok(q.ticket,q.message);
 assert.equal(commands.length,0);
 await assert.rejects(svc.submit({...body(q),extra:1},s,yes,yes));
 await svc.submit(body(q),s,yes,yes);
 assert.match(svc.view(s,true).message,/aangevraagd/);
 await assert.rejects(svc.submit(body(q),s,yes,yes));
 s.discreteInputs[0].value=true;
 assert.match(svc.view(s,false).message,/aangevraagd/);
 s.holdingRegisters[1].value=11;s.inputRegisters[4].value=21;
 s.controller.r37Host.lastPoll={hr101:11,ir105:21,at:performance.now()};
 assert.match(svc.view(s,false).message,/actief/);
 assert.equal(commands.length,1);
});
test("Geen start bij afwijking, geen terugkerende eerdere keuze",async()=>{
 for(const bad of [
   r=>r.s.product.confirmed=0,r=>r.s.product.targetEcho=2,r=>r.s.product.luaFresh=false,r=>r.s.product.hmiFresh=false,
   r=>r.s.product.outputIssue="M31",r=>r.p.loadedSha="ander",r=>r.p.permittedOrderId="B",r=>r.p.motionPermit=false,
   r=>r.p.slaveVerified=false,r=>r.signal.abort(),r=>r.s.cell.m31.doReadback[7]=true,r=>r.s.cell.m31.di[11]=false,
   r=>r.s.cell.wieland.connected=false,r=>r.s.cell.wieland.access=true,r=>r.s.cell.wieland.stopLatched=true,
   r=>r.s.cell.wieland.activeLocked=false,r=>r.op.guardedAir=true,r=>r.op.counter++,r=>r.frame.si1=1,
   r=>r.frame.queue=1,r=>r.frame.joints[4]=23,r=>r.s.controller.r37Host.current=false,r=>r.s.coils[2].value=true,
   r=>r.s.cell.m31.di[2]=false,r=>r.s.cell.m31.di[16]=false,r=>r.s.cell.m31.di[1]=false]){
    const r=await rig(),q=r.svc.view(r.s,true);assert.ok(q.ticket,q.message);
    bad(r);
    assert.ok(!r.svc.view(r.s,true).ticket,bad.toString());
    await assert.rejects(r.svc.submit(body(q),r.s,yes,yes));assert.equal(r.commands.length,0);
 }
});
test("Geen productierechten uit onderhoud of een ingetrokken bron",async()=>{
 const {s,op,station,state}=await rig();
 const v=productionRequest(()=>undefined);
 assert.ok(!v.view(s,true).ticket);
 assert.match(doorStatus(s.cell),/SI of ACT/);
 assert.match(doorStatus(s.cell),/DI12/);
 state.sourceRevision++;
 assert.equal(station.hasProduction(op),false);
 state.sourceRevision--;
 assert.equal(station.hasProduction(op),false);
});
test("DI13 vrij bij aanvang en alle twaalf voorraadcombinaties",async()=>{
 const {s}=await rig(),di=s.cell.m31.di;
 di[12]=true;
 assert.match(productionInputs(di)[0],/DI13/);
 di[12]=false;
 assert.deepEqual(productionInputs(di),[]);
 for(let i=16;i<22;i++)for(const k of [1,15]){
   di.fill(false,16,22);di[i]=true;di[1]=di[15]=false;di[k]=true;
   assert.deepEqual(productionInputs(di),[]);
 }
 assert.ok(productionInputs([]).length);
});
async function initiated(){
 const r=await rig();
 await r.svc.submit(body(r.svc.view(r.s,true)),r.s,yes,yes);
 const {s}=r;
 s.discreteInputs[0].value=true;
 const poll=()=>{
   s.holdingRegisters[1].value++;s.inputRegisters[4].value++;
   s.controller.r37Host.lastPoll={hr101:s.holdingRegisters[1].value,ir105:s.inputRegisters[4].value,at:performance.now()};
   return r.svc.view(s,false);
 };
 return {...r,poll};
}
test("Verlies van herkomst of verse meting blijft zichtbaar na terugkeer",async()=>{
 for(const bad of [
   s=>s.controller.loadedProgram="oud.lua",s=>s.controller.r37Host.tableSha="oud",
   s=>s.controller.r37Host.lastPoll.at-=2300,s=>s.controller.r37Host.lastPoll.ir105=undefined,
   s=>s.controller.r37Host.lastPoll.hr101++,s=>s.controller.r37Host.current=false,
   s=>s.cell.m31.connected=false,s=>s.cell.wieland.connected=false,s=>s.cell.n9Operation.programControl=false
 ]){
   const {s,svc,commands,poll}=await initiated();
   const broken=structuredClone(s);bad(broken);
   assert.equal(svc.view(broken,false).phase,"uncertain",bad.toString());
   assert.equal(poll().phase,"uncertain");assert.equal(commands.length,1);
 }
});
test("Afgebroken startbevestiging verzendt niet opnieuw",async()=>{
 const {s,svc,owner,commands}=await rig();
 let here=true;
 const valid=()=>here;
 const orig=commands.push.bind(commands);
 commands.push=q=>{const n=orig(q);here=false;return n;};
 const q=svc.view(s,true);
 await assert.rejects(svc.submit(body(q),s,yes,valid));
 await assert.rejects(svc.submit(body(q),s,yes,yes));
 assert.equal(commands.length,1);
 assert.equal(svc.view(s,false).phase,"uncertain");
});
test("CO102 zonder eigen ontvangst en geen oude tweede meting",async()=>{
 const {s,poll,svc}=await initiated();
 assert.equal(poll().phase,"running");
 s.coils[2].value=true;
 s.discreteInputs[0].value=false;
 s.inputRegisters[0].value=0;
 s.inputRegisters[1].value=s.inputRegisters[3].value=1;
 Object.assign(s.product,{targetEcho:0,confirmed:null,hmiFresh:false,luaFresh:false});
 assert.equal(poll().phase,"ending");
 assert.equal(svc.view(s,false).phase,"ending");
 s.controller.cycleStop="idle";
 assert.equal(poll().phase,"unconfirmed");
 s.controller.cycleStopRequestedHere=true;
 s.controller.cycleStop="waiting";
 assert.equal(poll().phase,"unconfirmed");
 s.controller.cycleStop="idle";
 assert.equal(poll().phase,"cycleStopped");
 s.coils[2].value=false;
 assert.equal(poll().phase,"uncertain");
});
test("Een eigen tweemaal gemeten eindorder blijft zichtbaar na normale sluiting en verleent geen nieuw ticket",async()=>{
 const {s,svc,commands,poll,signal,p}=await initiated();
 assert.equal(poll().phase,"running");
 const completion={session:p.session,revision:p.revision,orderId:p.orderId,target:3,done:3,at:performance.now()};
 signal.abort();svc.finish({phase:"closed",completion},signal.signal);
 const result=svc.view(s,false);
 assert.equal(result.phase,"complete");
 assert.equal(result.historical,true);
 assert.equal(result.ticket,undefined);
 assert.equal(result.done,3);
 assert.equal(commands.length,1);
 await assert.rejects(svc.submit(body(result),s,yes,yes));
});
test("Afbreken, sluiten zonder passende ontvangst, of een andere order tellen niet als gereed",async()=>{
 for(const bad of [
   r=>r.phase="refused",r=>delete r.completion,r=>r.reason="lost",
   r=>r.completion.done=2,r=>r.completion.session="other",r=>r.completion.revision++,
   r=>r.completion.orderId="B",r=>r.completion.at-=2500,r=>r.completion.at+=3000,r=>r.completion.target=2
 ]){
   const {s,svc,poll,signal,p}=await initiated();
   assert.equal(poll().phase,"running");
   const completion={session:p.session,revision:p.revision,orderId:p.orderId,target:3,done:3,at:performance.now()};
   const result={phase:"closed",completion:{...completion}};
   bad(result);
   signal.abort();svc.finish(result,signal.signal);
   svc.finish({phase:"closed",completion},signal.signal);
   assert.equal(svc.view(s,false).phase,"uncertain");
 }
});
