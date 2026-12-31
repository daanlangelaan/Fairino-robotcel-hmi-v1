// All three transports stay in memory, including the readbacks after a command.
import test from "node:test";
import assert from "node:assert/strict";
import {mkdtempSync,rmSync,readFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {randomUUID} from "node:crypto";
import {ModbusTcpClient} from "../HMI/hmi/modbus-client.mjs";
import {readWieland} from "../HMI/hmi/wieland-reader.mjs";
import {localWielandOwner} from "../HMI/hmi/n9-wieland-owner.mjs";
import {N9FieldCommands} from "../HMI/hmi/n9-field-commands.mjs";
import {n9Controls} from "../HMI/hmi/n9-operation-session.mjs";
import {valveService} from "../HMI/hmi/n9-valves.mjs";
import {createServiceAir} from "../HMI/hmi/service-air.mjs";
import {cabinetPolicy} from "../HMI/hmi/n9-local-source.mjs";
import {enclosedConsole,closedFrames} from "../HMI/hmi/n9-closed-air.mjs";
import {checkConfig,checkFiles} from "../HMI/tools/check-install.mjs";
import {stopFrames} from "./frame-voorbeeld.mjs";

const mac="02:00:00:aa:bb:01", crc="74600eeb",program="R37_AUTO.lua";
const policy={version:2,program,crc,maintenance:"closedCell",revision:1,review:"test",stopImage:[0,0,0,0,0]};
const stamp=()=>({connected:true,measuredAt:Date.now(),checkedAt:performance.now()});
const shape=()=>({di:Array.from({length:32},(_,i)=>[2,3,6,8,11,12,15,17].includes(i+1)),
  doReadback:[...Array(15).fill(false),true],health:[1,0,0,0],mac,...stamp()});
const words=v=>Buffer.from([3,v.length*2,...v.flatMap(n=>[n>>8,n&255])]);
function bits(code,v){
  const b=Buffer.alloc(v.length/8+2);
  b[0]=code;b[1]=b.length-2;
  v.forEach((on,i)=>{if(on)b[2+(i>>3)]|=1<<(i%8);});
  return b;
}
function clientFor(reply){
  const c=new ModbusTcpClient({host:"unused.invalid"});
  c.socket={readable:true,writable:true,readyState:"open",remotePort:c.port,destroyed:false};
  c.ensureConnected=async()=>c.socket;
  c.requestOnSocket=async(s,pdu)=>{
    assert.equal(s,c.socket);c.nextTransactionId++;
    return reply(pdu[0],pdu.readUInt16BE(1),pdu.readUInt16BE(3),pdu);
  };
  return c;
}
import {createR37ProgramSession} from "../HMI/hmi/r37-program-session.mjs";
async function bench(t,already=false,external){
  const directory=mkdtempSync(tmpdir()+"/r37-");
  t.after(()=>rmSync(directory,{recursive:true,force:true}));
  const cfg=cabinetPolicy(policy),invocation="1".repeat(32);
  const frames=closedFrames(),writes=[],bank=shape();
  let pair,active=already,held=false,line=0,pulse,alive=0,m,w,seq=0,dry,withdraw;
  const key={session:randomUUID(),invocation,program,crc,revision:1,review:"test"};
  let consoleSession=enclosedConsole(cfg,key);
  const supervision=Object.assign(()=>dry || consoleSession.read(),{airInput:true,onWithdrawal:f=>withdraw=f});
  function tick(){
    if(!dry)consoleSession.accept({...key,type:seq?"present":"closedPresence",sequence:++seq,
      at:Number(process.hrtime.bigint())/1e6,stopImage:cfg.stopImage,supervising:true,exclusive:true,
      areaClear:true,otherControlsExcluded:true});
    pair=stopFrames(!active);
    for(const f of pair){
      if(external){
        [0,-90,105,0,15,-15].forEach((q,i)=>f.writeDoubleLE(q,16+8*i));
        f.writeUInt16LE(f.subarray(0,-2).reduce((a,b)=>a+b,0)&65535,1234);
      }
      frames.frame(f);
    }
  }
  tick();
  const timer=setInterval(tick,36);
  t.after(()=>clearInterval(timer));
  const owner=localWielandOwner({cfg,supervision,invocation,directory,current:()=>true,pauseQueries(){throw Error()},
    station:external?.station,canTransfer:counter=>external?.allow===true && counter===42 && active && !held,
    checkStart:async()=>{},readStopped:async()=>{tick();return {...stamp(),programState:1,mainCode:0,subCode:0,frames:pair};},
    controller:()=>({fr5Stopped:true,cycleRunning:false,rest:frames.read()})});
  t.after(()=>owner.cancel());
  const client=clientFor((code,a,v,pdu)=>{
    if(pulse && performance.now()-pulse.at>=1000){
      bank.doReadback[pulse.channel]=false;
      active=pulse.channel===11;held=false;pulse=undefined;tick();
    }
    if(code===3){
      if(a===0x7534)return words([0x0200,0x00aa,0xbb01]);
      if(a===0x7586)return words([1,0,0,0]);
      for(const i of [11,13]){
        if(a===13000+i||a===11000+i)return words([1]);
        if(a===12500+i)return words([1000]);
        if(a===13500+i)return words([Number(pulse?.channel===i)]);
      }
      if(a===13000)return words([0]);
    }
    if(code===1)return bits(code,bank.doReadback);
    if(code===2)return bits(code,bank.di);
    if(code===6 && [13511,13513].includes(a) && v===1 && !pulse){
      pulse={channel:a-13500,at:performance.now()};bank.doReadback[pulse.channel]=true;
    }else if(code===5 && a===0)bank.doReadback[0]=v!==0;
    else assert.fail("Onverwachte M31-opdracht "+[code,a,v]);
    writes.push([code,a,v]);return Buffer.from(pdu);
  });
  const gateway=clientFor((code,a,v,pdu)=>{
    if(code===16 && a===2099){
      line=pdu[7];active=false;held=true;tick();
      writes.push([code,a,line]);return pdu.subarray(0,5);
    }
    assert.equal(code,3);
    const [status,inputs,outputs]=held ? [(line?0x13c8:0x9348)|(pulse?4:0),0x7c3f|(pulse?64:0),1]
      :active ? [0x7338,0x103f,0x15] : [0x1338,0x7c3f|(pulse?256:0),1];
    alive^=2;
    if(a===1099)return words([status|alive,42,inputs,outputs]);
    if(a===1199)return words([0x7460,0x0eeb]);
    if(a===1299)return words([65535]);
    if(a===2099)return words([line,0,0,0,0]);
    assert.fail("Onbekend register "+a);
  });
  const io={client,gateway,expectedMac:mac,restart:{remaining:()=>0,observe(){},reset(){}},
    readM31:async()=>m={...structuredClone(bank),...stamp()},
    readWieland:async()=>w={...await readWieland(p=>gateway.request(p),crc,true,true,true),...stamp(),stopIdle:!line},
    status:()=>({m31:m,wieland:w})};
  const op=new N9FieldCommands(io,owner),valves=valveService(op,owner);
  async function poll(){
    await io.readM31();await io.readWieland();op.observe(m,w);valves.observe(m,w);
    const cell=n9Controls({m31:m,wieland:w,motionReleased:false,resetFault:false,simulated:false,busy:false,powerUncertain:false},
      op,owner,true,"stopped",{stopHeld:false,programControl:owner.programControl(op.status())});
    const air=valves.view(createServiceAir({mode:"modbus"}).status(cell),cell);
    return {cell,air,tickets:air.items.flatMap(i=>i.actions).filter(a=>a.ticket)};
  }
  async function choose(action){
    const {cell}=await poll();
    assert(cell.permitted[action],action+" · "+JSON.stringify(cell.n9Operation));
    return op.issue(action,cell.n9Operation.offers[action].ticket,()=>true);
  }
  return {poll,choose,bank,writes,owner,op,valves,
    fresh(){withdraw();dry=undefined;seq=0;key.session=randomUUID();
      consoleSession=enclosedConsole(cfg,key);tick();},
    dry(){withdraw();dry={session:randomUUID(),motionBlocked:true,externalStartBlocked:true,exclusive:true,airIsolated:true};}};
}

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
  assert.equal((await b.poll()).cell.permitted.reset,false);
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
