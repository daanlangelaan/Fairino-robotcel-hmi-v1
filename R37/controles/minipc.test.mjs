import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {createServiceAir} from "../HMI/hmi/service-air.mjs";
import {checkConfig,checkFiles} from "../HMI/tools/check-install.mjs";
import {createR37ProgramSession} from "../HMI/hmi/r37-program-session.mjs";
import {bench,mac,policy,shape} from "./kastmodel.mjs";

test("Bestaande vrijgave wordt niet als Start overgenomen",async t=>{
  const b=await bench(t,true),s=await b.poll();
  assert.equal(s.cell.n9Operation.phase,"released");
  assert(s.cell.permitted.releaseStop);assert.equal(s.tickets.length,0);
  assert(!s.cell.permitted.access);assert(!s.cell.n9Operation.productionBound);
  assert.deepEqual(b.writes,[]);
});
test("Start, twee grijperopdrachten, Stop, nieuwe lokale verklaring, Reset en nieuwe Start",async t=>{
  const b=await bench(t);
  const view=await (await import("./paneel-model.mjs")).paneel(t);
  view((await b.poll()).cell,"newStart",true);
  await b.choose("newStart");
  const ready=await b.poll();
  assert.equal(ready.tickets.length,4,ready.air.reason);
  view(ready.cell,"releaseStop",true);
  for(const value of [true,false]){
    const {air}=await b.poll();
    const {ticket}=air.items.find(i=>i.id==="gripper").actions.find(a=>a.value===value);
    const body={ticket,id:"gripper",value};
    await b.valves.issue(body,()=>true);
    await assert.rejects(b.valves.issue(body,()=>true));
    assert.equal(b.bank.doReadback[0],value);
  }
  await b.choose("releaseStop");
  assert.equal((await b.poll()).cell.permitted.reset,true);
  b.bank.di[11]=false;
  assert.equal((await b.poll()).cell.permitted.reset,false);
  assert.equal(b.writes.length,5);
  b.dry();
  view((await b.poll()).cell,"reset",true);
  assert.equal((await b.poll()).cell.permitted.reset,true);
  await b.choose("reset");
  assert.equal((await b.poll()).cell.n9Operation.phase,"powered");
  assert.equal(b.owner.airStarted,false);
  assert.deepEqual(b.writes,[[6,13511,1],[5,0,65280],[5,0,0],[16,2099,1],[16,2099,0],[6,13513,1]]);
  b.bank.di[11]=true;
  assert.equal((await b.poll()).cell.permitted.newStart,false);
  b.fresh();
  await b.choose("newStart");
  const next=await b.poll();
  assert.equal(next.tickets.length,4,next.air.reason);
  assert(!next.tickets.some(a=>ready.tickets.some(old=>a.ticket===old.ticket)));
  assert.equal(b.owner.airCycle,2);
  b.bank.di[11]=false;
  assert.equal((await b.poll()).tickets.length,0);
  b.bank.di[11]=true;
  assert.equal((await b.poll()).tickets.length,0);
  assert.equal(b.writes.length,7);
});
test("DI3–DI5 volgen de ingangen inclusief conflict en verlopen meting",()=>{
  const m=shape(),air=createServiceAir({mode:"modbus"});
  const gripper=()=>air.status({simulated:false,m31:m}).items[0];
  assert.equal(gripper().state,"known");assert.equal(gripper().inputs[0].value,true);
  m.di[3]=true;assert.equal(gripper().state,"conflict");
  m.di[2]=m.di[3]=false;assert.equal(gripper().state,"unknown");
  m.measuredAt-=1600;assert.equal(gripper().state,"stale");assert.equal(gripper().inputs[0].value,null);
});
test("Pakket, configuratie, identiteit en voorbeeldadres",async()=>{
  await checkFiles();
  const env=Object.fromEntries(readFileSync(new URL("../HMI/deploy/systemd/r37.env.example",import.meta.url),"utf8")
    .split("\n").filter(x=>x.startsWith("#")===false&&x.includes("=")).map(x=>x.split("=")));
  env.M31_EXPECTED_MAC=mac;
  assert.equal(checkConfig(env,policy,mac).version,2);
  assert.throws(()=>checkConfig(env,policy,"02:00:00:aa:bb:02"));
  for(const bad of ["02:00:00:00:00:01","00:00:00:00:00:00","03:11:22:33:44:55"])
    assert.throws(()=>checkConfig({...env,M31_EXPECTED_MAC:bad},policy,bad));
  assert.throws(()=>checkConfig(env,{...policy,stopImage:[1,0,0,0,0]},mac));
});

test("Klemterugmelding ontbreekt en een oude keuze vervalt",async t=>{
  const b=await bench(t);
  await b.choose("newStart");
  const original=await b.poll();
  b.bank.di[5]=false;
  const changed=await b.poll();
  assert.equal(changed.tickets.length,0);
  assert.match(changed.air.items[0].reason,/DI6/);
  const old=original.air.items[0].actions[1];
  await assert.rejects(b.valves.issue({ticket:old.ticket,id:"gripper",value:true},()=>true));
  assert.equal(b.writes.length,1);
});
test("Een na Stop aangehouden procesuitgang sluit terugkeer naar reset uit",async t=>{
  const b=await bench(t);
  await b.choose("newStart");
  const {air}=await b.poll(),ticket=air.items[0].actions[1].ticket;
  await b.valves.issue({ticket,id:"gripper",value:true},()=>true);
  await b.choose("releaseStop");
  assert.equal((await b.poll()).cell.permitted.access,false);
  b.bank.di[11]=false;
  b.dry();
  assert.equal((await b.poll()).cell.permitted.reset,false);
  b.bank.doReadback[0]=false;
  assert.equal((await b.poll()).cell.permitted.reset,false);
});

test("Lokale Wieland Start en stilstand op P001 · onderhoud draagt de bediening over aan productie",async t=>{
  const loss=new AbortController(),lease=new AbortController();
  const next={fixture:false,programControl:true,productionApproved:true,doorControl:false,sourceRevision:7,
    exclusive:true,s0Ok:true,counter:42,stopImage:policy.stopImage,externalStartBlocked:true,
    fr5Isolated:false,fr5Stopped:true,airIsolated:false,motionBlocked:false,cycleRunning:false};
  let key,transfer,attached=0,commands=0,approved=false;
  const external={allow:true,station(k){
    key=k;
    return {...k,signal:loss.signal,fixture:false,
      read(){return approved?{...k,...next,checkedAt:performance.now()}:undefined;},
      bindProgramRequest(f){transfer=f;return ()=>{transfer=undefined;};}};
  }};
  const b=await bench(t,false,external);
  const session=createR37ProgramSession({scope:b.owner.programSource,
    operation:()=>({...b.op.status(),programControl:b.owner.programControl(b.op.status())}),
    attach:async holder=>{
      assert.equal(holder.read().programState,1);
      attached++;
      return {cancel(){},finished:new Promise(()=>{})};
    }});
  assert.ok(session.bind());
  const offer={session:key.session,fixture:false,revision:7,signal:lease.signal,revoke(){lease.abort();},
    requestStart(){commands++;},read(){return {programState:1,motionPermit:false,toleranceDeg:0.02};}};
  await assert.rejects(transfer(offer));
  await b.choose("newStart");
  const ready=await b.poll();
  assert.ok(ready.tickets.length>0);
  assert.equal(ready.cell.n9Operation.programControl,false);
  approved=true;
  b.bank.doReadback[0]=true;
  await b.poll();
  await assert.rejects(transfer(offer));
  b.bank.doReadback[0]=false;
  await b.poll();
  await transfer(offer);
  const automatic=await b.poll();
  assert.equal(session.status().phase,"attached");
  assert.ok(automatic.cell.n9Operation.productionBound);
  assert.ok(automatic.cell.n9Operation.programControl);
  assert.equal(automatic.tickets.length,0);
  assert.equal(automatic.cell.permitted.access,false);
  assert.equal(attached,1);
  assert.equal(commands,0);
  await assert.rejects(transfer(offer));
  loss.abort();
  assert.equal(b.owner.programControl(b.op.status()),false);
  assert.equal(session.observe(),false);
  assert.equal(commands,0);
});

test("Lokale deur na Stop · geen stationsbron, DO16 en DI12 blijven hoog, S2 vervalt en herstelt",async t=>{
  const b=await bench(t),view=await (await import("./paneel-model.mjs")).paneel(t);
  await b.choose("newStart");
  view((await b.poll()).cell,"access",false);
  await b.choose("releaseStop");
  const stop=await b.poll();
  assert.equal(stop.cell.n9Operation.stationInput.connected,false);
  assert.deepEqual(Object.keys(stop.cell.n9Operation.offers),["access","reset"]);
  view(stop.cell,"access",true);
  const old=stop.cell.n9Operation.offers.access.ticket;
  const receipt=await b.choose("access");
  assert.equal(receipt.route,"attendedStop");
  assert.ok(performance.now()-b.door.at>=5000);
  const open=await b.poll();
  assert.equal(open.cell.n9Operation.phase,"openAttended");
  assert.equal(open.tickets.length,0);
  view(open.cell,"lock",true);
  assert.deepEqual(Object.keys(open.cell.n9Operation.offers),["lock"]);
  assert.equal(open.cell.permitted.reset,false);
  assert.equal(open.cell.permitted.newStart,false);
  const stale=open.cell.n9Operation.offers.lock.ticket;
  b.door.passive=false;
  view((await b.poll()).cell,"lock",false);
  b.door.passive=true;
  const closed=await b.poll();
  view(closed.cell,"lock",true);
  assert.notEqual(closed.cell.n9Operation.offers.lock.ticket,stale);
  await assert.rejects(b.op.issue("lock",stale,()=>true));
  await b.choose("lock");
  const end=await b.poll();
  assert.equal(end.cell.n9Operation.phase,"held");
  assert.equal(end.tickets.length,0);
  assert.ok(b.bank.doReadback[15] && b.bank.di[11]);
  assert.equal(end.cell.n9Operation.k1Contact,null);
  assert.deepEqual(Object.keys(end.cell.n9Operation.offers),["access","reset"]);
  await assert.rejects(b.op.issue("access",old,()=>true));
  assert.deepEqual(b.writes,[[6,13511,1],[16,2099,1],[16,2099,0],[5,10,65280],[5,10,0]]);
  view(end.cell,"reset",true);
  await b.choose("reset");
  const reset=await b.poll();
  assert.equal(reset.cell.n9Operation.phase,"powered");
  assert.ok(reset.cell.wieland.ei && !reset.cell.wieland.si && !reset.cell.wieland.act);
  assert.equal(reset.tickets.length,0);
  assert.equal(b.writes.length,6);
  assert.ok(b.bank.doReadback[15] && b.bank.di[11]);
  view(reset.cell,"newStart",true);
  await b.choose("newStart");
  assert.equal((await b.poll()).tickets.length,4);
  assert.deepEqual(b.writes.slice(5),[[6,13513,1],[6,13511,1]]);
});

test("Een vervangend toezichtvenster erft de deurvraag na Stop niet",async t=>{
  const b=await bench(t);
  await b.choose("newStart");await b.choose("releaseStop");
  const old=(await b.poll()).cell.n9Operation.offers.access.ticket;
  const reset=(await b.poll()).cell.n9Operation.offers.reset.ticket;
  b.fresh();
  assert.equal((await b.poll()).cell.permitted.access,false);
  assert.equal((await b.poll()).cell.permitted.reset,false);
  await assert.rejects(b.op.issue("reset",reset,()=>true));
  await assert.rejects(b.op.issue("access",old,()=>true));
  assert.equal(b.writes.length,3);
});
