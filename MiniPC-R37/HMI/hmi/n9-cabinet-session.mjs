// One attended cabinet session. The source of authority is supplied by the
// host in this process, never by HTTP, a PLC bit or an earlier EI test.
// This module has no network or disk access and does not create permissions.
import {maintenanceEvidence} from "./n9-pressure.mjs";
import { requireCondition as check, maxAge } from "./m31-reader.mjs";
import { r36Program, r37AllProgram, automaticProgram } from "./r36-product.mjs";
import { r2Program } from "./n9-production.mjs";

const sessions=new WeakSet();
const handoffs=new WeakMap();

// Only a separately constructed owner that was expecting this measurement
// can receive it. A console-only grant has no entry in this map.
export function eiReceiver(owner) { return handoffs.get(owner); }
const actionSrc=Object.freeze({
  reset:["cold","held","offAfterStop","relocked"], power:["ei"],
  newStart:["powered"], releaseStop:["released"], powerOff:["powered","held"],
  access:["cold","offAfterStop"], lock:["openCold","openMaintenance"],
});
const online=(action,phase)=>action==="newStart" || action==="releaseStop" ||
  (action==="reset" && phase==="held");

// read() provides a *current* observation of the independent local safety
// arrangements, bound to the session. It cannot be the browser's last GET.
// The owner must revoke signal immediately on loss of physical custody.
// reserve/settle are synchronous callbacks of the existing single writer.
// A previously interrupted reservation cannot be cleared in this module.
export function cabinetSession(source, now=()=>performance.now()) {
  return createOwner(source,now,false);
}

// The R37 site owner has no cold entry, relay grant or test clock. It
// still requires a service binding and the actual in-process EI result.
export function attendedCabinet(source) {
  check(source?.fixture===false && source.program===automaticProgram &&
    typeof source.recordEi==="function","Afzonderlijke R37-overdracht ontbreekt");
  return createOwner(source,()=>performance.now(),true);
}
function createOwner(source, now, attended) {
  const {session,fixture,program,signal,stopImage}=source??{};
  check(typeof session==="string" && session.trim() && typeof fixture==="boolean" &&
    (attended || [r2Program,r36Program].includes(program) || (fixture===true && [r37AllProgram,automaticProgram].includes(program))) && signal instanceof AbortSignal && !signal.aborted &&
    Array.isArray(stopImage) && stopImage.length===5 && !(stopImage[0]&1) &&
    Array.from(stopImage).every(n=>Number.isInteger(n) && n>=0 && n<=65535) &&
    ["read","reserve","settle"].every(k=>typeof source[k]==="function") &&
    !sessions.has(source) && typeof now==="function","Ongeldige of eerder gebruikte lokale kastsessie");
  sessions.add(source);
  const local=new AbortController();
  const life=AbortSignal.any([signal,local.signal]);
  const cancel=()=>local.abort();
  let active,lastAt,counter,revision;
  const receive=source.recordEi;
  check(receive===undefined || typeof receive==="function","Ongeldige EI-ontvanger");
  let ready=!receive;
  const seen=new Set();

  function proof() {
    if(life.aborted) return;
    try {
      const p=source.read(), t=now();
      if(!p || source.signal!==signal || source.session!==session || p.session!==session ||
        source.fixture!==fixture || source.program!==program || source.stopImage!==stopImage ||
        !fixed.every((v,i)=>v===stopImage[i]) || stopImage.length!==fixed.length ||
        !Number.isFinite(t) || !Number.isFinite(p.checkedAt) || p.checkedAt<0 || t<p.checkedAt ||
        t-p.checkedAt>=maxAge || (lastAt!==undefined && (p.checkedAt<lastAt || p.checkedAt-lastAt>=maxAge)) ||
        !Number.isSafeInteger(p.revision) || p.revision<0 ||
        (revision!==undefined && p.revision!==revision) ||
        !Number.isInteger(p.counter) || p.counter<0 || p.counter>65535 ||
        (counter!==undefined && p.counter!==counter) ||
        p.exclusive!==true || p.motionBlocked!==true ||
        (p.airIsolated!==true && (attended || !fixture || program!==automaticProgram ||
          !maintenanceEvidence(p,session,p.counter,t))) ||
        p.s0Ok!==true || p.externalStartBlocked!==true || life.aborted) {
        cancel();
        return;
      }
      lastAt=p.checkedAt;
      revision=p.revision;
      counter=p.counter;
      return p;
    } catch { cancel(); }
  }

  const fixed=Object.freeze([...stopImage]);
  function eligible(action,state) {
    if(!ready || !Object.hasOwn(actionSrc,action) || !actionSrc[action].includes(state?.phase)
      || !Number.isInteger(state.counter)) return;
    const p=proof();
    if(!p || state.counter!==p.counter || p.cycleRunning!==false) return;
    if(p.airIsolated!==true && !["newStart","releaseStop"].includes(action))return;
    if(online(action,state.phase)) {
      if(p.fr5Stopped!==true || p.fr5Isolated!==false) return;
    } else if(p.fr5Isolated!==true) return;
    if(["offAfterStop","openMaintenance","relocked"].includes(state.phase) &&
      p.powerOffConfirmed!==true) return;
    if(action==="lock" && p.lockAreaClear!==true) return;
    return Object.freeze({...p});
  }

  function current(request) {
    if(request!==active || !request) return;
    const p=eligible(request.action,request);
    if(!p) cancel();
    return p;
  }
  const owner=Object.freeze({
    fixture,session,signal:life,program,stopImage:fixed,cancel,
    ...(attended && typeof source.bindProgramRequest==="function"
      ? {bindProgramRequest:source.bindProgramRequest} : {}),
    observe(){ if(active) current(active); else if(attended || lastAt!==undefined) proof(); },
    available(action,state) {
      return !active && !state?.busy && !!eligible(action,state);
    },
    programControl(state) {
      if(!ready || active || state?.phase!=="released" || state.busy!==false) return false;
      const p=proof();
      return !!p && p.programControl===true && p.fr5Isolated===false && p.counter===state.counter;
    },
    consume(request) {
      check(!active && Object.isFrozen(request) && request?.session===session &&
        typeof request.ticket==="string" && request.ticket.length>0 && !seen.has(request.ticket)
        && eligible(request.action,request),"Keuze of terugmelding van de kastsessie vervallen");
      seen.add(request.ticket);
      active=request;
      try {
        check(source.reserve(request)===true && current(request),"Kastopdracht niet afzonderlijk gereserveerd");
      } catch(error) { cancel(); throw error; }
      return Object.freeze({request,signal:life,current:()=>current(request)});
    },
    finish(request,outcome) {
      if(!active || active!==request) { cancel(); return false; }
      try {
        const observed=outcome==="observed" && !!current(request);
        const result=observed?"observed":outcome==="blocked" && !life.aborted?"blocked":"uncertain";
        const ok=source.settle(request,result)===true && !life.aborted;
        if(!ok || result==="uncertain") cancel();
        return ok && result===outcome;
      } catch { cancel(); return false; }
      finally { active=undefined; }
    },
    ...(fixture?{restart:source.restart}:{}),
  });
  if(receive) handoffs.set(owner,measurement=>{
    // A measurement is not a permission. This commits the same-session
    // observation only. The next action still needs a fresh proof, a
    // separate ticket, an explicit button press and its own reservation.
    try {
      const t=now();
      const p=proof();
      check(!ready && !active && p && p.counter===measurement?.counter &&
        p.fr5Isolated===true && p.cycleRunning===false &&
        [measurement.m,measurement.w].every(at=>Number.isFinite(at) && at>=0 &&
          at<=t && t-at<maxAge),"EI-overdracht verlopen");
      const event=Object.freeze({session,revision,program,counter,
        m:measurement.m,w:measurement.w});
      check(receive.call(source,event)===true && proof()?.fr5Isolated===true &&
        now()-Math.min(event.m,event.w)<maxAge,"EI-overdracht niet geregistreerd");
      ready=true;
    } catch(error) { cancel(); throw error; }
  });
  return owner;
}
