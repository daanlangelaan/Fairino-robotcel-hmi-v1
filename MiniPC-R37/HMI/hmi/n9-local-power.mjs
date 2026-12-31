// Local operator control, limited to a cold reset and the two directions of
// the supply contactor. No access, motion, program or safety PLC writes.
// The service owns the configuration. An HTTP message can only consume a
// current offer for this exact phase. It cannot supply observations.
import {randomUUID} from "node:crypto";
import {cabinetJournal} from "./n9-cabinet-journal.mjs";
import {automaticProgram} from "./r36-product.mjs";
import {stoppedFrame} from "./fr5-standstill.mjs";
import {maxAge,requireCondition as check} from "./m31-reader.mjs";

const directions=Object.freeze({cold:"reset",ei:"power",powered:"powerOff"});
const permits=new WeakSet();
export function isSupplyPermit(cap,request) {
  return permits.has(cap) && cap.request===request && directions[request.phase]===request.action;
}
export function localPowerOwner({invocation,directory,readStopped,pauseQueries,current}) {
  check(typeof readStopped==="function" && typeof pauseQueries==="function" && typeof current==="function",
    "HMI-voedingsprofiel onvolledig");
  const session=randomUUID(),life=new AbortController(),signal=life.signal;
  let active,lastFault;
  const available=(action,state)=>!signal.aborted && !active && !state?.busy &&
    typeof action==="string" && directions[state?.phase]===action && current(action);
  const cancel=()=>life.abort();
  return Object.freeze({session,signal,cancel,fixture:false,program:automaticProgram,powerOnly:true,
    programControl:()=>false,available,
    observe(){if(active && !active.switchingOn && active.request.action!=="powerOff" &&
      !current(active.request.action))active.invalid=true;},
    get issue(){return lastFault;},
    consume(request) {
      check(Object.isFrozen(request) && request.session===session && available(request.action,request),
        "Actuele keuze voor de robotvoeding ontbreekt");
      const {action,phase,ticket,counter}=request;
      const ref={session,program:automaticProgram,revision:1,counter};
      const record=new AbortController();
      const log=cabinetJournal(directory,record.signal,"power");
      const append=(type,extra={})=>log.append({...ref,type,action,phase,ticket,checkedAt:performance.now(),...extra});
      if(!log.claim({...ref,purpose:"power",commandId:ticket,invocation,checkedAt:performance.now()}) || !append("reserve")) {
        cancel();throw Error("Kastregistratie niet beschikbaar");
      }
      const entry=active={request,record,append,invalid:false};
      lastFault=undefined;
      const valid=()=>!signal.aborted && active===entry && !entry.invalid &&
        (entry.resume ? entry.checkedAt===undefined ||
          performance.now()>=entry.checkedAt && performance.now()-entry.checkedAt<maxAge :
          entry.switchingOn || current(action));
      const permit=Object.freeze({request,signal,current:valid,
        beforeOn(){
          check(valid() && action==="power" && phase==="ei" && !entry.switchingOn,
            "Inschakelkeuze vervallen");
          entry.switchingOn=true;
        },
        async beforeOff(stop) {
          try {
            check(valid() && action==="powerOff" && phase==="powered" && !entry.resume,
              "Uitschakelkeuze vervallen");
            entry.resume=await pauseQueries(stop);
            check(typeof entry.resume==="function" && !stop.aborted,"Statusuitlezing niet onderbroken");
            const start=performance.now();
            const r=await readStopped({signal:stop});
            check(!stop.aborted && r?.connected===true && r.checkedAt>=start && r.checkedAt<=performance.now() &&
              r.programState===1 && r.mainCode===0 && r.subCode===0 && r.frames?.length===2,
              "Actuele stilstand van de FR5 ontbreekt");
            // SI has NOT been released. Both controller inputs must agree
            // across a contiguous pair and match the actual N9 EI state.
            const a=stoppedFrame(r.frames[0],true), b=stoppedFrame(r.frames[1],true);
            check((b-a+256)%256===1,"FR5-status niet aaneengesloten");
            entry.checkedAt=r.checkedAt;
            check(valid(),"Stilstandmelding verlopen");
          } catch(e) {lastFault=e.message;throw e;}
        }});
      permits.add(permit);
      return permit;
    },
    finish(request,result) {
      const entry=active;
      if(!entry || entry.request!==request) {cancel();return false;}
      active=undefined;
      try {
        const ok=entry.append("settle",{result});
        if(!ok || result==="uncertain")cancel();
        return ok;
      } finally {
        entry.record.abort();
        entry.resume?.();
      }
    }});
}
