import test from "node:test";
import assert from "node:assert/strict";
import { ModbusTcpClient } from "../HMI/hmi/modbus-client.mjs";
import { readWieland } from "../HMI/hmi/cell-io.mjs";
import { runN9DoorExchange } from "../HMI/hmi/n9-door-exchange.mjs";

// Real queue, frame helpers and N9 decoder. In-memory PDU endpoint only.
function words(values) {
  const b=Buffer.alloc(2+2*values.length);
  b[0]=3; b[1]=b.length-2;
  values.forEach((v,i)=>b.writeUInt16BE(v,2+i*2));
  return b;
}
function rig(action="access",route="cold") {
  const access=action==="access", attended=route==="attendedStop", maintenance=route==="maintenanceEnd" || attended;
  const ctl=new AbortController(), mac="02:00:00:aa:bb:01";
  const client=new ModbusTcpClient({host:"unused.invalid"});
  const env={now:0,ctl,pressure:attended,other:attended?0x8000:0,commands:[],sockets:[],traces:[],authorized:true,reads:[]};
  const socket={};
  const sent=()=>env.sentAt!==undefined;
  const elapsed=()=>env.now-env.sentAt;
  client.ensureConnected=async()=>{env.sockets.push(socket);return socket;};
  client.requestOnSocket=async (s,pdu)=>{
    assert.equal(s,socket);
    const code=pdu[0],addr=pdu.readUInt16BE(1),value=pdu.readUInt16BE(3);
    env.before?.(code,addr);
    if(code===5) {
      env.commands.push([code,addr,value]);
      env.sentAt=env.now;
      env.afterWrite?.();
      return env.ack ? env.ack(pdu) : Buffer.from(pdu);
    }
    env.reads.push([code,addr,value]);
    if(code===3) {
      const data={13010:[env.mode??0],13510:[env.pulse??0],0x7534:[0x0200,0x00aa,env.identity??0xbb01],
        0x7586:[1,env.fault??0,0,0]}[addr];
      assert.equal(data.length,value);
      return words(data);
    }
    if(code===2) return Buffer.from([2,4,0,env.pressure?8:0,0,0]);
    assert.deepEqual([code,addr,value],[1,0,16]);
    const high=env.high ?? (sent() ? access : !access);
    const mask=(high?1<<10:0) | (env.other??0);
    return Buffer.from([1,2,mask&255,mask>>8]);
  };
  const closed=[0x8308,0x7e3f,0], opened=[0x0e08,0x6ebb,0x40];
  async function fresh() {
    const ms=elapsed();
    let raw;
    if(access) raw=!sent() || ms<100 ? closed : ms<5100 ? [0x0708,0x7ebf,0] :
      ms<5200 ? [0x0f08,0x7ebf,0x40] : ms<5300 ? [0x0f08,0x6ebf,0x40] : opened;
    else raw=!sent() || ms<100 ? opened : ms<200 ? [0x0208,0x6e3b,0] :
      ms<900 ? [0x0208,0x7e3b,0] : ms<1000 ? [0x0308,0x7e3f,0] : closed;
    const clock=env.clock ?? (Math.floor(env.now/250)%2);
    const levels=[raw[0] | (clock<<1) | (maintenance?0x1040:0), 42,
      raw[1] & (maintenance?0xfdff:0xffff),raw[2] | +maintenance];
    env.change?.(levels,ms);
    const decoded=await readWieland(async pdu=>words({
      1199:[0x7460,0x0eeb],1099:levels,1299:[0xffff],
    }[pdu.readUInt16BE(1)]),"74600eeb",true,true);
    const w={...decoded,connected:true,checkedAt:env.now,...(attended?{stopIdle:true}:{})};
    env.edit?.(w,ms);
    env.traces.push([env.now,w.rawWords[0]&~2,w.rawWords[2],w.rawWords[3]]);
    return w;
  }
  env.params={client,expectedMac:mac,readWieland:fresh,authorized:()=>env.authorized,signal:ctl.signal,
    action,counter:42,route,now:()=>env.now,wait:async ms=>{env.now+=ms;env.advance?.(elapsed());}};
  env.run=(extra={})=>runN9DoorExchange({...env.params,...extra});
  return env;
}

async function refused(r,sent,extra={}) {
  await assert.rejects(r.run(extra), {phase:sent?"uncertain":"blocked", sent,statusCode:409});
  assert.deepEqual(r.commands,sent?[[5,10,r.params.action==="access"?0xff00:0]]:[]);
}

for(const route of ["cold","maintenanceEnd","attendedStop"]) for(const action of ["access","lock"]) {
  test("N9 "+route+" · "+action+" uses a single level and observes the separate replies",async()=>{
    const r=rig(action,route), opening=action==="access";
    assert.deepEqual(await r.run(),{phase:opening?"unlockObserved":"relocked",action,route,counter:42,sent:true});
    assert.equal(r.sockets.length,1);
    assert.deepEqual(r.commands,[[5,10,opening?0xff00:0]]);
    assert.deepEqual(r.reads.slice(0,6),[[3,13010,1],[3,13510,1],[3,0x7534,3],[3,0x7586,4],[2,0,32],[1,0,16]]);
    assert.ok(r.sentAt>=250 && r.now-r.sentAt>=(opening?5550:1250));
    const last=r.traces.at(-1).slice(1);
    assert.deepEqual(last,route==="cold" ? opening?[0x0e08,0x6ebb,64]:[0x8308,0x7e3f,0]
      : opening?[0x1e48,0x6cbb,65]:[0x9348,0x7c3f,1]);
  });
}

test("No implicit route, consent, retry, or acquisition of an old level",async()=>{
  for(const action of ["access","lock"]) {
    for(const options of [{signal:undefined},{authorized:null},{authorized:()=>false},{authorized:async()=>true},
      {action:"reset"},{counter:-1},{counter:43},{expectedMac:""},{route:undefined},{route:"maintenanceEnd"}])
      await refused(rig(action),false,options);
    const aborted=rig(action);
    aborted.ctl.abort();
    await refused(aborted,false);
    const old=rig(action);
    old.high=action==="access";
    await refused(old,false);
    const lock=rig(action,"maintenanceEnd");
    await refused(lock,false,{route:"cold"});
    const revoke=rig(action);
    revoke.edit=()=>{if(revoke.now>=250) revoke.authorized=false;};
    await refused(revoke,false);
  }
  const concurrent=rig();
  const first=concurrent.run();
  await assert.rejects(concurrent.run(),{sent:false,phase:"blocked"});
  await first;
  assert.equal(concurrent.commands.length,1);
});

test("M31 mode, pulse, identity, health, pressure and every other DO inhibit a request",async()=>{
  for(const option of [{mode:1},{pulse:1},{identity:1},{fault:1},{pressure:true},
    ...Array.from({length:16},(_,i)=>i).filter(i=>i!==10).map(i=>({other:1<<i}))]) {
    const r=rig();
    Object.assign(r,option);
    await refused(r,false);
  }
});

test("N9 source, clock, counter, feedback and all unrelated inputs must agree",async()=>{
  for(const bad of [{connected:false},{crc:"9ef6a0e3"},{diagnosticWord:0},{si:true},{i9:true},
    {rawWords:[]},{simulated:true},{checkedAt:0},{checkedAt:Infinity}]) {
    const r=rig();
    r.edit=w=>Object.assign(w,bad);
    await refused(r,false);
  }
  for(const [index,flips] of [[0,[0,2,3,4,5,6,7,8,9,10,11,12,13,14,15]],
    [2,Array.from({length:16},(_,i)=>i)],[3,[0,2,4,6,8]]]) {
    for(const b of flips) {
      const r=rig();
      r.change=words=>words[index]^=1<<b;
      await refused(r,false);
    }
  }
  const frozen=rig(); frozen.clock=0;
  await refused(frozen,false);
});

test("Lost reply, changed level, contact loss or revocation never produce a second write",async()=>{
  for(const action of ["access","lock"]) {
    for(const fail of [
      r=>r.ack=()=>{throw Error("socket lost");},
      r=>r.ack=()=>Buffer.alloc(5),
      r=>r.afterWrite=()=>r.ctl.abort(),
      r=>r.afterWrite=()=>r.high=action!=="access",
      r=>r.advance=ms=>{if(ms===200) r.authorized=false;},
      r=>r.advance=ms=>{if(ms===200) r.ctl.abort();},
      r=>r.advance=ms=>{if(ms===200) r.other=1<<15;},
      r=>r.advance=ms=>{if(ms===200) r.pressure=true;},
      r=>r.advance=ms=>{if(ms===200) r.now+=1500;},
      r=>r.change=(words,ms)=>{if(ms===200) words[0]|=0x80;},
      r=>r.change=(words,ms)=>{if(ms===200) words[1]++;},
      r=>r.change=(words,ms)=>{if(ms===200) words[0]^=0x40;},
      r=>r.edit=(w,ms)=>{if(ms===200) w.connected=false;},
      r=>r.edit=(w,ms)=>{if(ms===200) w.checkedAt-=100;},
    ]) {
      const r=rig(action);
      fail(r);
      await refused(r,true);
    }
  }
});

test("Missing, early or regressing I8, KU, relay or S1 ends unconfirmed without correction",async()=>{
  for(const [action,from,until,frame] of [
    ["access",0,Infinity,[0x8308,0x7e3f,0]],
    ["access",100,Infinity,[0x0708,0x7ebf,0]],
    ["access",200,300,[0x0e08,0x6ebb,64]],
    ["access",200,300,[0x8308,0x7e3f,0]],
    ["access",5300,Infinity,[0x0e08,0x7ebb,64]],
    ["access",5400,5500,[0x0708,0x7ebf,0]],
    ["lock",0,Infinity,[0x0e08,0x6ebb,64]],
    ["lock",200,Infinity,[0x0208,0x7e3b,0]],
    ["lock",300,400,[0x0208,0x6e3b,0]],
    ["lock",1100,1200,[0x0208,0x7e3b,0]],
  ]) {
    const r=rig(action);
    r.change=(words,ms)=>{
      if(ms>=from && ms<until) {
        words[0]=frame[0] | (words[0]&2);
        words[2]=frame[1]; words[3]=frame[2];
      }
    };
    await refused(r,true);
  }
});

test("An aborted pending Wieland read never resumes the command, even when it later resolves",async()=>{
  for (const sent of [false,true]) {
    const r=rig();
    let finish;
    const pending=r.run({readWieland:()=>{
      if(Boolean(r.commands.length)!==sent) return r.params.readWieland();
      return new Promise(resolve=>{finish=resolve;queueMicrotask(()=>r.ctl.abort());});
    }});
    await assert.rejects(pending,{phase:sent?"uncertain":"blocked",sent});
    finish(await r.params.readWieland());
    await Promise.resolve();
    assert.equal(r.commands.length, +sent);
  }
});

test("N9 · S2 may open after proven unlock only, never during relock, without DO11 replay",async()=>{
  for (const route of ["cold","maintenanceEnd"]) {
    const s2=(raw)=>{ raw[0]&=~0x200; raw[2]&=~16; };
    const open=rig("access",route);
    open.change=(raw,ms)=>{ if(ms>=5400) s2(raw); };
    assert.equal((await open.run()).phase,"unlockObserved");
    assert.deepEqual(open.commands,[[5,10,65280]]);
    for(const [action,time] of [["access",5100],["access",5300],["lock",200]]) {
      const bad=rig(action,route);
      bad.change=(raw,ms)=>{ if(ms>=time) s2(raw); };
      await refused(bad,true);
    }
    const half=rig("access",route);
    half.change=(raw,ms)=>{ if(ms>=5400) raw[0]&=~0x200; };
    await refused(half,true);
  }
  const delayed=rig();
  delayed.change=(raw,ms)=>{
    if(ms===4900) {raw[0]|=0x800;raw[3]|=64;}
  };
  delayed.edit=(w,ms)=>{if(ms===4900)delayed.now+=110;};
  await refused(delayed,true);
});

import {stationLink} from "../HMI/hmi/n9-station.mjs";
import {n9Controls} from "../HMI/hmi/n9-operation-session.mjs";
import {mkdtempSync,readdirSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
export function site(){
  const power=new AbortController(),lost=new AbortController(),directory=mkdtempSync(join(tmpdir(),"deur-"));
  const cfg={program:"R37_AUTO.lua",crc:"74600eeb",maintenance:"closedCell",stopImage:[0,0,0,0,0],review:"n9",revision:1};
  const p={sourceRevision:1,counter:42,s0Ok:true,airIsolated:true,fr5Isolated:true,exclusive:true,
    motionBlocked:true,externalStartBlocked:true,cycleRunning:false,programControl:false,doorControl:true,
    stopImage:cfg.stopImage,lockAreaClear:false};
  const station=stationLink({directory,cfg,invocation:"1".repeat(32),
    station:key=>({...key,fixture:false,signal:lost.signal,
      read:()=>({...key,fixture:false,checkedAt:performance.now(),...p})})},
    {signal:power.signal,cancel:()=>power.abort(),session:"unit"},()=>false);
  return {p,power,station,directory,lost};
}
for(const route of ["cold","maintenanceEnd"])test("Gewone sessie met expliciete bevestiging, DO11 heen en terug · "+route,async()=>{
  const {p,power,station,directory}=site();
  const after=route==="maintenanceEnd";
  const request=(action,phase)=>Object.freeze({command:action,action,ticket:action,session:"unit",phase,counter:42});
  const access=request("access",after?"offAfterStop":"cold"),lock=request("lock",after?"openMaintenance":"openCold");
  assert.equal(station.permits("lock",lock),false);
  if(after){assert.equal(station.permits("access",access),false);p.powerOffConfirmed=true;}
  for(const r of [access,lock]){
    if(r===lock){assert.equal(station.permits("lock",r),false);p.lockAreaClear=true;}
    const env=rig(r.action,route);
    const op={status:()=>({phase:r.phase,counter:42,busy:false}),offer:n=>n===r.action?r:null,discard(){}};
    const owner={signal:power.signal,fixture:false,enclosed:true,localWieland:true,doorBound:true,reason:()=>"",available:station.permits};
    const state=online=>n9Controls({motionReleased:false},op,owner,true,online,{programControl:false});
    assert.equal(state("stopped").permitted[r.action],false);
    assert.equal(state("off").permitted[r.action],true);
    const cap=station.claim(r);
    const result=await env.run({authorized:()=>!!cap.current(),signal:cap.signal});
    assert.equal(result.phase,r===access?"unlockObserved":"relocked");
    assert.equal(env.commands.length,1);
    assert.equal(station.finish(r,"observed"),true);
    assert.throws(()=>station.claim(r));
  }
  assert.equal(power.signal.aborted,false);
  assert.equal(readdirSync(directory).filter(x=>x.endsWith(".jsonl")).length,2);
});
test("Deursignalen geven zelf geen opdracht en een verdwenen bevestiging komt niet vanzelf terug",async()=>{
  const {p,lost,power,station}=site(),r=Object.freeze({action:"access",phase:"cold",ticket:"test",session:"unit",counter:42});
  for(const k of ["airIsolated","fr5Isolated","motionBlocked","externalStartBlocked","doorControl","exclusive","s0Ok"]){
    p[k]=false;assert.equal(station.permits("access",r),false);p[k]=true;
  }
  p.fr5Stopped=true;
  assert.equal(station.permits("access",r),false);
  delete p.fr5Stopped;
  const cap=station.claim(r),env=rig("access");
  env.advance=t=>{if(t>100)lost.abort();};
  await assert.rejects(env.run({authorized:()=>!!cap.current(),signal:cap.signal}),{phase:"uncertain"});
  assert.equal(env.commands.length,1);
  assert.equal(power.signal.aborted,true);
  assert.equal(!!cap.current(),false);
  assert.equal(station.permits("access",r),false);
});

test("Lokale deur · verkeerde voeding, toevoer, stopwoorden of retour sluiten opdracht uit",async()=>{
  for(const action of ["access","lock"]){
    for(const tweak of [
      r=>r.pressure=false,r=>r.other=0,r=>r.other|=1,
      r=>r.edit=w=>{w.stopIdle=false;},r=>r.edit=w=>{delete w.stopIdle;},
      ...[10,11,13,14].map(i=>r=>r.change=raw=>raw[2]^=1<<i),
      ...[0,6,7,13,14].map(i=>r=>r.change=raw=>raw[0]^=1<<i)
    ]){
      const r=rig(action,"attendedStop");tweak(r);
      await refused(r,false);
    }
  }
});

test("Lokale deur · Stop aan de timergrens, terugval of verlies van toezicht geeft nooit herhaling",async()=>{
  for(const at of [0,4900,5000,5100,5400]){
    for(const change of [
      r=>r.edit=(w,ms)=>{if(ms>=at)w.stopIdle=false;},
      r=>r.change=(raw,ms)=>{if(ms>=at)raw[0]|=0x80;},
      r=>r.advance=ms=>{if(ms>=at)r.authorized=false;},
      r=>r.advance=ms=>{if(ms>=at)r.other=0;},
      r=>r.advance=ms=>{if(ms>=at)r.pressure=false;}
    ]){
      const r=rig("access","attendedStop");change(r);
      await refused(r,true);
    }
  }
});
