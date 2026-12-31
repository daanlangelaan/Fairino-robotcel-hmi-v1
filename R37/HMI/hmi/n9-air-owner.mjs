// The existing local cabinet owns the M31. Its operator and the independent
// monitor must remain bound to the same custody session. Neither the cabinet
// configuration nor an HTTP request is a valve or Start authorisation.
import {join} from "node:path";
import {lstatSync} from "node:fs";
import {closedPolicy,closedPresence,verifiedRest} from "./n9-closed-air.mjs";
import {cabinetJournal} from "./n9-cabinet-journal.mjs";
import {maxAge} from "./m31-reader.mjs";

const samples=new WeakMap();
export function localAirProof(p,session,counter){
  const valid=samples.get(p);
  return !!valid && p.session===session && p.counter===counter && valid();
}

export function guardedAir({supervision,controller,invocation,directory},cfg,power,checkState) {
  if(supervision.airInput!==true)return;
  const {session,program,signal}=power;
  const used=new Set();
  const enclosed=closedPolicy(cfg);
  if(!enclosed)return;
  const local=closedPresence;
  let cycle=0,stoppedBy,returning=false;
  let custody,reference,started=false,ended=false,inFlight,broken=false,transferred=false;
  const outstanding=()=>{
    try{return !!lstatSync(join(directory,"n9-74600eeb-valve.pending"),{throwIfNoEntry:false});}
    catch{return true;}
  };
  function sample(counter,s0Ok){
    const p=supervision(),r=controller();
    if(signal.aborted || !local(p) || p.invocation!==invocation ||
       p.program!==program || p.crc!==cfg.crc || p.review!==cfg.review ||
       p.revision!==cfg.revision || !Number.isInteger(counter) ||
       r?.fr5Stopped!==true || r.cycleRunning!==false)return;
    const age=Number(process.hrtime.bigint())/1e6-p.at;
    if(age<0 || age>=maxAge || !Number.isFinite(age))return;
    if(enclosed && (!verifiedRest(r.rest) || !p.otherControlsExcluded || !p.areaClear ||
        !p.exclusive || r.rest.since<p.opened))return;
    return Object.freeze({...p,counter,session,operator:p.session,
      ...(enclosed ? {rest:r.rest} : {}),checkedAt:performance.now()-age,
      fixture:false,airIsolated:false,programControl:false,fr5Stopped:r.fr5Stopped,
      cycleRunning:r.cycleRunning,s0Ok});
  }
  // Normal access after our own attended Stop, with the controller still
  // monitored. This is neither a power-off statement nor an isolation proof.
  function afterStop(counter,s0Ok) {
    if(!ended || started || transferred || broken || inFlight || outstanding() ||
       !custody || custody!==stoppedBy || !reference)return;
    const p=sample(counter,s0Ok);
    if(!p || p.operator!==custody || p.rest.stop!==true || reference.epoch!==p.rest.epoch ||
       reference.q.some((v,i)=>Math.abs(v-p.rest.q[i])>0.02))return;
    return p;
  }
  function evidence(action,counter,s0Ok) {
    const p=sample(counter,s0Ok);
    if(!p || s0Ok!==true || !["newStart","releaseStop","valve"].includes(action))return;
    const start=action==="newStart",stop=action==="releaseStop";
    if(enclosed && !stop) {
      // Only a new start with both SI stops present. The pulse exchange
      // checks their deliberate transition. Valves require both cleared.
      if(start && !custody && !p.rest.stop || !start && p.rest.stop)return;
      if(reference && (reference.epoch!==p.rest.epoch ||
         reference.q.some((x,i)=>Math.abs(x-p.rest.q[i])>0.02)))broken=true;
    }
    if(!stop && (ended || broken || (custody && p.operator!==custody) ||
        (start ? started || outstanding() : !started)))return;
    // A replacement operator may only request Stop, never inherit valve control.
    samples.set(p,()=>{
      const q=sample(counter);
      return !!q && (!enclosed || (p.rest.epoch===q.rest.epoch &&
        (stop || p.rest.q.every((x,i)=>Math.abs(x-q.rest.q[i])<=0.02)))) && p.operator===q.operator && q.source===p.source &&
        performance.now()-p.checkedAt<maxAge && (stop || (!broken && !ended &&
        (!custody || custody===q.operator)));
    });
    return p;
  }
  const valves=Object.freeze({
    read(){
      const n=checkState();
      if(!n || transferred || returning)return;
      return evidence("valve",n.eventCounter,n.s0Ok);
    },
    claim(r) {
      if(!Object.isFrozen(r) || inFlight || used.has(r.ticket) || r.session!==session ||
        !valves.read() || checkState()?.eventCounter!==r.counter || outstanding())return false;
      used.add(r.ticket);
      const record=new AbortController();
      const journal=cabinetJournal(directory,record.signal,"valve");
      const ref={session,program,revision:cfg.revision,counter:r.counter};
      const append=(type,extra={})=>journal.append({...ref,type,ticket:r.ticket,phase:"released",
        action:r.id,value:r.value,checkedAt:performance.now(),...extra});
      if(!journal.claim({...ref,purpose:"valve",invocation,review:cfg.review,stopImage:cfg.stopImage,
        commandId:r.ticket,checkedAt:performance.now()}) || !append("reserve")){
        record.abort();broken=true;return false;
      }
      inFlight={r,record,append};
      return true;
    },
    finish(r,result) {
      if(!inFlight || inFlight.r!==r){broken=true;return false;}
      const {record,append}=inFlight;
      inFlight=undefined;
      const expired=result==="expiredBeforeSend";
      const outcome=result==="readback"?"observed":result==="refused" || expired?"blocked":"uncertain";
      const ok=append("settle",{result:outcome});
      record.abort();
      if(!ok || (!expired && outcome!=="observed") || outstanding())broken=true;
      return ok;
    }
  });
  return Object.freeze({valves,evidence,afterStop,
    get transferred(){return transferred;},
    transfer(counter,tolerance){
      const p=valves.read();
      if(!p || broken || ended || transferred || !started || inFlight || outstanding() ||
        !localAirProof(p,session,counter) || p.rest.stop || !(tolerance>0 && tolerance<=0.02) ||
        ![0,-90,105,0,15,-15].every((v,i)=>Math.abs(p.rest.q[i]-v)<=tolerance))return false;
      transferred=true;
      return true;
    },
    // The existing hand-mode observer is reopened after a clean order.
    // Bind the new epoch only for an explicit stop at the same origin.
    // Valve ownership stays disabled through Stop and Reset.
    returnForStop(counter,consume=false){
      const w=checkState(),p=sample(counter,w?.s0Ok);
      if(!w || w.eventCounter!==counter || !p || p.operator!==custody || !started || !transferred ||
          ended || broken || returning || inFlight || outstanding() || p.rest.stop ||
          ![0,-90,105,0,15,-15].every((v,i)=>Math.abs(p.rest.q[i]-v)<=0.02))return false;
      if(consume){
        reference=p.rest;
        returning=true;
        transferred=false;
      }
      return true;
    },
    get cycle(){return cycle;},
    // A completed attended Stop may be followed by a NEW local declaration.
    // The field operator independently checks held, counter and output history.
    // No action, no reset and no valve ticket is issued by this transition.
    endMaintenance(){
      if(signal.aborted || !ended || started || transferred || inFlight || outstanding() || broken)return false;
      const p=supervision();
      if(!p || typeof p.session!=="string" || !p.session || p.session===stoppedBy ||
         local(p) || p.exclusive!==true || p.airIsolated!==true ||
         p.motionBlocked!==true || p.externalStartBlocked!==true)return false;
      ended=false;
      custody=reference=stoppedBy=undefined;
      return true;
    },
    get busy(){return !!inFlight;},
    get unresolved(){return outstanding();},
    get started(){return started;},
    get engaged(){return started || ended || local(supervision());},
    withdraw(){if(!ended && (started || inFlight || custody))broken=true;},
    begin(p){custody=p.operator;reference=p.rest;},
    // A reference for a newly witnessed Stop only. No Start, valve
    // ownership or order transfer is inferred from an existing release.
    stopReference(p,counter){
      if(cycle || started || ended || broken || custody || reference || stoppedBy || inFlight ||
         transferred || returning || outstanding() || !localAirProof(p,session,counter) ||
         p.rest.stop!==false || checkState()?.eventCounter!==counter)return;
      return p;
    },
    finish(action,result,operator,beforeStop,s0Ok) {
      if(result!=="observed") {broken=true;return;}
      if(action==="reset"){
        ended=false;
        custody=reference=stoppedBy=undefined;
      }
      if(action==="newStart"){started=true;returning=false;cycle++;}
      if(action==="releaseStop"){
        ended=true;started=false;stoppedBy=operator;
        if(beforeStop && !broken && !cycle && !custody && beforeStop.operator===operator){
          custody=operator;
          reference=beforeStop.rest;
          // Require a continuous measured standstill across the exchange.
          if(s0Ok!==true || !afterStop(beforeStop.counter,s0Ok))broken=true;
        }
      }
    }});
}
