// Shared reservation lifecycle. A fixture and an attended source have
// distinct constructors. No conversions, synthetic samples or fallback.
import {maintenanceEvidence} from "./n9-pressure.mjs";
import { attendedCabinet, cabinetSession } from "./n9-cabinet-session.mjs";
import { requireCondition as check, maxAge } from "./m31-reader.mjs";
import { r37AllProgram, automaticProgram } from "./r36-product.mjs";

const used = new WeakSet();
export function offlineSessionHost(input, clock=()=>performance.now()) {
  return host(input,clock,false);
}
export function attendedSessionHost(input) {
  check(input?.fixture===false && input.program===automaticProgram && input.afterEi===true &&
    !("restart" in input) && !("registerLease" in input) && !("orderChannel" in input) &&
    !("claimRelay" in input) && !("n9Relay" in input),"Ongeldige lokale R37-bron");
  return host(input,()=>performance.now(),true);
}
function host(input,clock,attended) {
  const {fixture,session,program,signal,stopImage,read,journal,afterEi,restart}=input??{};
  check(fixture===(attended?false:true) && typeof session==="string" && session.trim() && [r37AllProgram,automaticProgram].includes(program) &&
    signal instanceof AbortSignal && !signal.aborted && typeof read==="function" &&
    Array.isArray(stopImage) && stopImage.length===5 && typeof afterEi==="boolean" &&
    journal && typeof journal.claim==="function" && typeof journal.append==="function" &&
    typeof clock==="function" && !used.has(journal),"Onafhankelijke bron of exclusief log ontbreekt");
  // A journal must atomically refuse a new claim if its previous reservation
  // is incomplete. Never make a fresh journal on reconnect or session loss.
  used.add(journal);
  const local=new AbortController();
  const life=AbortSignal.any([signal,local.signal]);
  const revoke=()=>local.abort();
  const image=Object.freeze(Array.from(stopImage));
  const began=clock(), invocation=input.invocation;
  const claim=journal.claim, save=journal.append;
  const history=new Set();
  let active,revision,counter,checkedAt,ei;
  function guard(ok) {
    if(!ok || life.aborted) { revoke(); throw Error("Lokale kastsessie vervallen"); }
  }
  function append(type,fields) {
    const row=Object.freeze({type,session,program,revision,counter,...fields});
    try { guard(journal.append===save && save.call(journal,row)===true); }
    catch(error) { revoke(); throw error; }
  }
  function sample() {
    try {
      guard(!life.aborted);
      if(attended)guard(input.signal===signal && input.read===read && input.journal===journal &&
        input.session===session && input.program===program && input.fixture===false && input.afterEi===true &&
        input.bindProgramRequest===register && input.invocation===invocation && input.approved!==false && input.kind!=="observation" &&
        input.stopImage===stopImage && stopImage.length===5 && image.every((x,i)=>x===stopImage[i]) &&
        journal.claim===claim && journal.append===save);
      const p=read.call(input);
      const t=clock();
      guard(p?.session===session && p.program===program && p.fixture===fixture &&
        (!attended || (p.invocation===invocation && p.approved!==false && p.kind!=="observation" && (ei || (p.fr5Isolated===true && p.cycleRunning===false)))) &&
        Number.isFinite(t) && Number.isFinite(p.checkedAt) && p.checkedAt>=0 &&
        t>=p.checkedAt && t-p.checkedAt<maxAge &&
        (checkedAt===undefined || (p.checkedAt>=checkedAt && p.checkedAt-checkedAt<maxAge)) &&
        Number.isSafeInteger(p.revision) && p.revision>=0 && (revision===undefined || p.revision===revision) &&
        Number.isInteger(p.counter) && p.counter>=0 && p.counter<=65535 && (counter===undefined || p.counter===counter) &&
        Array.isArray(p.stopImage) && p.stopImage.length===image.length && image.every((x,i)=>x===p.stopImage[i]) &&
        p.exclusive===true && p.motionBlocked===true &&
        (p.airIsolated===true || (!attended && fixture===true && program===automaticProgram &&
          maintenanceEvidence(p,session,p.counter,t))) &&
        p.externalStartBlocked===true && p.s0Ok===true);
      ({checkedAt,revision,counter}=p);
      return Object.freeze({...p,stopImage:image});
    } catch (error) { revoke(); throw error; }
  }
  function reserve(r) {
    sample();
    guard(!active && r.session===session && r.counter===counter && !history.has(r.ticket));
    history.add(r.ticket);
    active=r;
    append("reserve",{ticket:r.ticket,action:r.action,phase:r.phase,checkedAt});
    return true;
  }
  function settle(r,result) {
    guard(active===r && ["observed","uncertain","blocked"].includes(result));
    sample();
    append("settle",{ticket:r.ticket,action:r.action,result,checkedAt});
    active=undefined;
    if(result==="uncertain") revoke();
    return !life.aborted;
  }
  function recordEi(event) {
    const p=sample();
    guard(!active && !ei && event?.session===session && event.program===program &&
      (!attended || (event.m>=began && event.w>=began)) &&
      event.counter===counter && event.revision===revision && p.fr5Isolated===true && p.cycleRunning===false);
    ei=event;
    append("ei",{m:event.m,w:event.w,checkedAt});
    return true;
  }
  // Only a separate, local custodian can register a program request.
  // Never synthesize one from a measurement, journal or browser action.
  const register=attended && input.bindProgramRequest;
  const source={fixture,session,program,signal:life,stopImage:image,
    ...(typeof register==="function"?{bindProgramRequest(handler) {
      guard(input.bindProgramRequest===register && input.signal===signal && input.session===session);
      return register.call(input,lease=>{
        guard(input.bindProgramRequest===register && input.signal===signal && input.session===session);
        return handler(lease);
      });
    }}:{}),
    read:sample,reserve,settle,...(afterEi?{recordEi}:{})};
  const owner=attended ? attendedCabinet(source) : cabinetSession({...source,restart},clock);
  owner.signal.addEventListener("abort",revoke,{once:true});
  // Revocation while reserved leaves the reservation unresolved. No automatic
  // clear, retry, transfer or replacement owner, even on a failed append.
  try {
    sample();
    guard(claim.call(journal,Object.freeze({session,program,revision,counter,checkedAt,
      ...(attended?{invocation,stopImage:image}:{})}))===true);
    if(attended) {
      // No new device polling. Recheck the supplied local observation even
      // when the FR5 is off and its RPC request takes longer than maxAge.
      sample();
      const watch=setInterval(owner.observe,250);
      watch.unref();
      life.addEventListener("abort",()=>clearInterval(watch),{once:true});
    }
  } catch(error) { revoke(); throw error; }
  return Object.freeze({owner,revoke});
}
