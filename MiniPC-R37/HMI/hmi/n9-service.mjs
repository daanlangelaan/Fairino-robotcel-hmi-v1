// The ordinary service has no issuer of local permissions. Never manufacture
// an owner from its environment, a diagnostic bit or a past fixture result.
import {AsyncLocalStorage} from "node:async_hooks";
import {attendedSessionHost} from "./n9-session-host.mjs";
import {linkK1Observation} from "./n9-k1-observation.mjs";
import {isEiSite} from "./n9-ei-test.mjs";
import {n9DiagnosticCrc} from "./wieland-profile.mjs";
import {r37AllProgram,r37FirstProgram,matchesLoadedProgram,automaticProgram} from "./r36-product.mjs";
import {requireCondition as check, maxAge} from "./m31-reader.mjs";
import {checkIsolatedM31} from "./n9-cold-guards.mjs";
import {n9StopSample} from "./n9-stop-sample.mjs";
import {robotSampleLifetime} from "./heartbeat-status.mjs";

const service=new AsyncLocalStorage();
// The launcher has verified the root-owned profile and excluded updates,
// diagnostics, outstanding claims and surveys. No HTTP or environment switch.
export async function startPowerService(guard,invocation,start,wieland) {
  check(!service.getStore() && guard===n9DiagnosticCrc+"\n" && typeof start==="function" &&
    typeof invocation==="string" && /^[a-f0-9]{32}$/.test(invocation) && !/^0+$/.test(invocation),
    "Ongeldige dienstbinding voor de robotvoeding");
  if(wieland)check(wieland.cfg?.profile==="wieland" && wieland.cfg.program===automaticProgram &&
    wieland.cfg.crc===n9DiagnosticCrc && typeof wieland.supervision==="function","Geen plaatselijke Wieland-beoordeling");
  const ctx={power:true,invocation,wieland};
  const result=await service.run(ctx,start);
  check(ctx.powerClaimed,"HMI heeft het voedingsprofiel niet overgenomen");
  return result;
}
export function takePowerService(env,root,preview,occupied) {
  const ctx=service.getStore();
  if(!ctx?.power)return false;
  check(!occupied && !ctx.claimed && root==="/opt/fairino-robotcel-hmi/hmi/" &&
    isEiSite(env,preview) && env.INVOCATION_ID===ctx.invocation,"Verkeerde lokale HMI-dienst");
  ctx.claimed=ctx.powerClaimed=true;
  return ctx.wieland??true;
}
export function startN9Diagnostics(guard,survey,start) {
  check(guard===n9DiagnosticCrc+"\n" && typeof survey==="boolean" && !service.getStore(),
    "De N9-diagnosemarkering ontbreekt");
  return service.run({survey},start);
}
// Separate entry for an independent in-process issuer. The normal launcher
// still calls startN9Diagnostics. No environment/HTTP setting selects this.
export async function startN9CabinetService(guard,source,start) {
  const signal=source?.signal, invocation=source?.invocation;
  check(!service.getStore() && guard===n9DiagnosticCrc+"\n" && typeof start==="function" &&
    source?.fixture===false && source.program===automaticProgram && source.afterEi===true &&
    signal instanceof AbortSignal && !signal.aborted &&
    typeof invocation==="string" && /^[a-f0-9]{32}$/.test(invocation) && !/^0+$/.test(invocation),
    "Geen onafhankelijke lokale N9-kastsessie");
  const ctx={source,signal,invocation};
  try {
    const result=await service.run(ctx,start);
    check(ctx.host && !ctx.host.owner.signal.aborted,"Lokale kastsessie niet overgenomen");
    return result;
  } catch(error) { ctx.host?.revoke(); throw error; }
}

// Keep the installed launcher's marker, pending-update and survey guards.
// A normal service, including a restart, always takes the diagnostic branch.
export function startN9ServiceTarget(guard,survey,pending,start) {
  const ctx=service.getStore();
  if(!ctx?.source)return startN9Diagnostics(guard,survey,start);
  check(guard===n9DiagnosticCrc+"\n" && survey===false && pending===false &&
    !ctx.started && !ctx.claimed && !ctx.signal.aborted && typeof start==="function",
    "Kastsessie niet beschikbaar tijdens update of nulmeting");
  ctx.started=true;
  return start();
}

// The server takes this scope exactly once, in place of a diagnostic
// service or a fixture. Refuse collisions before claiming the journal.
export function takeCabinetService(env,root,preview,occupied) {
  const ctx=service.getStore();
  if(!ctx?.source)return;
  const {source,signal,invocation}=ctx;
  check(ctx.started && !ctx.claimed && !occupied && root==="/opt/fairino-robotcel-hmi/hmi/" &&
    isEiSite(env,preview) && env.FAIRINO_PROGRAM_NAME===automaticProgram &&
    env.INVOCATION_ID===invocation && source.invocation===invocation &&
    source.signal===signal && !signal.aborted && source.fixture===false &&
    source.program===automaticProgram && source.afterEi===true,
    "Lokale N9-sessie hoort niet bij deze dienst");
  ctx.claimed=true;
  ctx.host=attendedSessionHost(source);
  linkK1Observation(source,ctx.host.owner);
  if(source.bindObserver!==undefined || source.revoke!==undefined) {
    check(typeof source.bindObserver==="function" && typeof source.revoke==="function",
      "Onvolledige lokale bewaking");
    ctx.host.owner.signal.addEventListener("abort",source.revoke,{once:true});
    source.bindObserver(ctx.host.owner.observe);
  }
  return ctx.host.owner;
}
export function serviceObservation() {
  const request=service.getStore();
  check(!request?.source || request.claimed,"Lokale N9-sessie niet gebonden");
  if(!request || request.claimed) return;
  request.claimed=true;
  return Object.freeze({survey:request.survey});
}

// One optional pass over the existing gateway and M31 clients. No new socket,
// no parallel reader, no reuse of observed words as an approved command image.
export function coldSurvey({gateway,config,m31,blocked,normal,now=()=>performance.now()}) {
  check(gateway && config.WIELAND_CRC_WIRE===n9DiagnosticCrc &&
    config.M31_CABINET_COMMISSIONED==="0" && config.WIELAND_ACCESS_PROFILE==="s0-event-v1" &&
    /^([0-9a-f]{2}:){5}[0-9a-f]{2}$/i.test(config.M31_EXPECTED_MAC) &&
    !/^(00:){5}00$|^(ff:){5}ff$/i.test(config.M31_EXPECTED_MAC) &&
    typeof blocked==="function" && typeof normal==="function","N9-nulmeting vereist het diagnoseprofiel");
  const stop=new AbortController();
  const acquire=n9StopSample(gateway,stop.signal,now);
  let state="waiting",error,observation,first;
  function cancel(reason="Nulmeting onderbroken"){
    if(stop.signal.aborted) return;
    state="invalid";
    error=reason;
    observation=undefined;
    stop.abort();
  }
  function guard() {
    check(!stop.signal.aborted && blocked()===true,"Diagnosevenster onderbroken");
    const m=m31(),t=now();
    check(m?.connected===true && Number.isFinite(m.checkedAt) && t>=m.checkedAt &&
      t-m.checkedAt<maxAge,"Geen actuele M31-waarneming");
    checkIsolatedM31(m,config);
  }
  return Object.freeze({
    cancel,
    async read(request) {
      if(stop.signal.aborted)return normal(request);
      if(state==="waiting" && !m31()?.connected) {
        first??=now();
        if(now()-first>=maxAge) cancel("M31-nulmeting ontbreekt");
        return normal(request);
      }
      try {
        guard();
        state="sampling";
        const w=await acquire(request);
        guard();
        if(w.dataset1) {
          observation=w.dataset1;
          state="recorded";
          stop.abort();
        }
        return w;
      } catch(e) { cancel(e.message); throw e; }
    },
    view() { return {state,error,observation,approved:false}; }
  });
}

// In the old gripper profile only the service's single read is allowed to widen.
// The UI map stays six words. Neither a writer nor a receipt can use this data.
const legacyProgram = "mini_cell_gripper_recovery_hmi_20260821_181858.lua";
export function legacyReadback(configured,robot,socket,now=performance.now()) {
  if(configured!==legacyProgram || !socket || !socket.writable || socket.destroyed ||
    robot?.sampledSocket!==socket || !Number.isFinite(robot?.started) || !Number.isFinite(now) ||
    robot.started>now || now-robot.started>=robotSampleLifetime ||
    robot.results?.length!==4 || Array.from(robot.results).some(x=>x?.status!=="fulfilled"))return false;
  const [mb,error,state,name]=robot.results.map(r=>r.value);
  return [r37AllProgram,"/fruser/"+r37AllProgram].includes(name) &&
    state===1 && error?.mainCode===0 && error.subCode===0 &&
    mb?.running===false && mb.fault===false && mb.glue===false &&
    mb.softwareStop===false && mb.requested===false && mb.otherRequest===false;
}

// Never use cached/cleared UI values in lieu of the acquired words.
export function serviceReport(installation,configured,robot,now=performance.now()) {
  const base={diagnostic:true,sessionOwner:false,commandRights:false,expected:r37AllProgram,
    survey:installation.survey,configured,words:null,canStart:false};
  const first=configured===r37FirstProgram;
  const auto=configured===automaticProgram;
  if(auto || configured===legacyProgram)base.expected=automaticProgram;
  if(first)Object.assign(base,{expected:r37FirstProgram,segmentOnly:true});
  if(!first && !auto && configured!==r37AllProgram) {
    const report={...base,reason:"program-configuration"};
    if(configured===legacyProgram && robot?.results?.[3]?.status==="fulfilled" &&
        matchesLoadedProgram(robot.results[3].value,automaticProgram)){
      const current=serviceReport(installation,automaticProgram,robot,now);
      if(current.words && robot.results[2].value===1){
        report.unboundWords=current.words;report.ageMs=current.ageMs;
      }
      return report;
    }
    if(legacyReadback(configured,robot,robot?.sampledSocket,now)){
      const unbound=robot.results[0].value.unboundInputs;
      if(Array.isArray(unbound) && unbound.length===7 &&
        Array.from(unbound).every(n=>Number.isInteger(n) && n>=0 && n<=65535)){
          report.unboundWords=[...unbound];report.expected=r37AllProgram;
        report.ageMs=now-robot.started;
      }
    }
    return report;
  }
  if(!robot || !Number.isFinite(robot.started) || !Number.isFinite(now) || now<robot.started ||
     now-robot.started>=robotSampleLifetime || robot.results?.length!==4 ||
     !robot.results.every(r=>r?.status==="fulfilled"))return {...base,reason:"fr5-unconfirmed"};
  const [mb,error,state,name]=robot.results.map(r=>r.value);
  if(!matchesLoadedProgram(name,configured))
    return {...base,reason:"program-loaded"};
  if(error?.mainCode!==0 || error.subCode!==0 || ![1,2].includes(state))return {...base,reason:"fr5-status"};
  const words=mb?.observedInputs;
  if(!Array.isArray(words) || words.length!==(first||auto?6:7) ||
     !Array.from(words).every(n=>Number.isInteger(n) && n>=0 && n<=65535))
    return {...base,reason:"input-size"};
  if(first)return {...base,reason:"no-independent-session",segment:{state:words[0],fault:words[1],heartbeat:words[5]},ageMs:now-robot.started};
  return {...base,reason:"no-independent-session",words:[...words],ageMs:now-robot.started};
}
