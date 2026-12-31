// One local cabinet. Dry control and supervised pneumatic service are exclusive. The display, HTTP request, Power
// profile and a previously recorded EI test cannot grant this authority.
// The ordinary stopped-FR5 checks and the live N9 transactions still run.
import {stationLink,doorAction} from "./n9-station.mjs";
import {guardedAir,localAirProof} from "./n9-air-owner.mjs";
import {stopProcessImage} from "./n9-cabinet.mjs";
import {localPowerOwner} from "./n9-local-power.mjs";
import {cabinetJournal} from "./n9-cabinet-journal.mjs";
import {cabinetPolicy} from "./n9-local-source.mjs";
import {cabinet as C,inputs as I} from "./m31-map.generated.mjs";
import {requireCondition as check,maxAge} from "./m31-reader.mjs";
// DI12 observes the supply before V1. Only a stop reserved by this owner
// may observe both values. Neither the browser nor an external owner can
// declare a completed stop or use this as a permit for Start or reset.
const accessClaims=new WeakSet(),resets=new WeakSet();
export const attendedAccess=cap=>accessClaims.has(cap) && !cap.signal.aborted && !!cap.current();
const owners=new WeakSet(), stops=new WeakSet(), starts=new WeakSet();
export const localAirOwner=owner=>owners.has(owner) && !!owner.valves;
export function localAirPermit(cap,action){
  if(action==="reset")return resets.has(cap) && !cap.signal.aborted && !!cap.current();
  if(!(action==="newStart"?starts:stops).has(cap) || cap.request.action!==action || cap.signal.aborted)return false;
  return localAirProof(cap.current(),cap.request.session,cap.request.counter);
}
export const localStopOwner=owner=>owners.has(owner);
export const localStopPermit=cap=>stops.has(cap) && !cap.signal.aborted && !!cap.current();
const controlled=(a,p)=>a==="newStart" && p==="powered" || a==="releaseStop" && p==="released"
  || a==="reset" && p==="held";
const live=(x,t)=>x?.connected===true && Number.isFinite(x.checkedAt) &&
  x.checkedAt<=t && t-x.checkedAt<maxAge;
export function localWielandOwner(options) {
  const {checkStart,controller,supervision,readStopped,directory,invocation}=options;
  const cfg=cabinetPolicy(options.cfg);
  check([checkStart,controller,supervision].every(f=>typeof f==="function"),
    "Wieland-bediening vereist de plaatselijke dienst");
  const power=localPowerOwner(options);
  const {session,signal,cancel,program}=power;
  const seen=new Set();
  let active,m,w,onLoss;
  // Only for the wording on the protected local terminal, never a permit.
  if(cfg.maintenance==="closedCell")supervision.displaySupply?.(()=>{
    const now=performance.now();
    if(signal.aborted || !live(m,now) || !live(w,now) || !Number.isInteger(w.eventCounter))return;
    const di12=m.di?.[I.DI_AIR_PRESSURE_OK];
    if(typeof di12==="boolean")return {di12,counter:w.eventCounter};
  });
  const air=guardedAir(options,cfg,power,()=>{
    const now=performance.now();
    return !active && live(m,now) && live(w,now) && w.s0Ok && !w.fault && w.activeLocked &&
      w.passiveClosed && !w.access && !w.unlockCommand && w.si && w.act && w.ei &&
      w.stopIdle===true && !w.stopEcho && !w.stopLatched && m.di?.[I.DI_AIR_PRESSURE_OK]===true ? w : undefined;
  });
  function takeProduction(facts,proof){
    const t=performance.now();
    return !active && live(m,t) && live(w,t) && w.eventCounter===facts.counter &&
      w.stopIdle===true && !w.stopLatched && !w.stopEcho && w.activeLocked && w.passiveClosed &&
      !w.access && !w.unlockCommand && w.ei && w.si && w.act && !w.fault && w.s0Ok &&
      m.di?.[I.DI_AIR_PRESSURE_OK]===true && stopProcessImage(m.doReadback)===0 &&
      options.canTransfer?.(facts.counter)===true && air?.transfer(facts.counter,proof.toleranceDeg)===true;
  }
  const station=stationLink({...options,takeProduction,
    site:{cfg,supervision,controller,readBank:()=>({m,w}),canTransfer:options.canTransfer,
      runtime:options.productionRuntime}},power,
    ()=>!!active || !!(air?.engaged && !air.transferred) || !!air?.busy || !!air?.unresolved);
  let openedBy;
  function localDoor(req){
    return req.action==="access" && req.phase==="held" || req.action==="lock" && req.phase==="openAttended";
  }
  function postStopProof(req){
    const reset=req.action==="reset" && req.phase==="held";
    const pulsing=reset && active?.req===req;
    const t=performance.now(),locking=req.action==="lock";
    if((!localDoor(req) && !reset) || active?.lost || signal.aborted || station?.reserved ||
       !live(m,t) || !live(w,t) || w.eventCounter!==req.counter || w.stopIdle!==true ||
       w.stopEcho || (!pulsing && !w.stopLatched) || w.fault || !w.s0Ok || !w.ei || w.si || w.act ||
       (w.inputWord&0x6c00)!==0x6c00 || (!pulsing && w.resetInput) || w.i9 ||
       (reset && (!w.activeLocked || !w.passiveClosed || w.access || w.unlockCommand)) ||
       m.di?.[I.DI_AIR_PRESSURE_OK]!==true || m.doReadback?.length!==16 ||
       !Array.from(m.doReadback).every((v,i)=>(pulsing && i===C.DO_MONITORED_RESET || !reset && i===C.DO_ACCESS_REQUEST) ?
          typeof v==="boolean" : v===(i===C.DO_ROBOT_POWER)))return;
    const peer=station?.sample();
    if(signal.aborted || (peer && (peer.programControl!==false || peer.doorControl!==false)))return;
    const p=air?.afterStop(req.counter,w.s0Ok);
    if(!p || (locking ? openedBy!==p.operator : openedBy!==undefined))return;
    // Once reserved the exchange itself checks the transitional door images.
    if(!active && (!w.passiveClosed || w.activeLocked===locking || w.access!==locking ||
         w.unlockCommand!==locking || m.doReadback[C.DO_ACCESS_REQUEST]!==locking))return;
    return p;
  }
  function withdraw(){
    air?.withdraw();
    if(active)active.lost=true;
    onLoss?.();
  }
  supervision.onWithdrawal?.(withdraw);
  function observe(remote,plc) {
    if(remote)m=remote;
    if(plc)w=plc;
    supervision.checkDisplay?.();
    power.observe();
    station?.sample();
    if(active){
      const p=proof(active.req),before=active.stopReference;
      if(!p)active.lost=true;
      // Loss of the reference never suppresses a Stop in progress.
      if(before && (!p || p.operator!==before.operator || p.rest?.epoch!==before.rest.epoch ||
         before.rest.q.some((v,i)=>Math.abs(v-p.rest.q[i])>0.02) ||
         m.di?.[I.DI_AIR_PRESSURE_OK]!==true || stopProcessImage(m.doReadback)!==0))
        active.stopReference=undefined;
    }
  }
  function issue(s,starting=false) {
    const now=performance.now();
    if(signal.aborted || active?.lost)return "Onderbroken. Controleer de installatie.";
    if(!live(m,now) || !live(w,now) || w.eventCounter!==s.counter || !w.s0Ok ||
      w.fault || !w.activeLocked || !w.passiveClosed || w.access || w.unlockCommand)
      return "Controleer de actuele Wieland- en M31-terugmelding.";
    const supply=m.di?.[I.DI_AIR_PRESSURE_OK];
    if(typeof supply!=="boolean")return "Toevoermelding DI12 onbekend.";
    const maintenance=air?.engaged;
    if(maintenance && (s.action==="newStart" && (!supply || air.busy) ||
       s.action!=="newStart" && s.action!=="releaseStop"))
      return "Onderhoud vereist een aparte Start met toevoer of een afzonderlijke Stop.";
    if(!maintenance && supply && s.action!=="releaseStop")return cfg.maintenance==="closedCell" && starting
      ? "DI12 hoog. Lokaal toezicht voor Onderhoud ontbreekt."
      : "Geen drukloze kastbediening mogelijk.";
    if(s.action==="releaseStop" && (stopProcessImage(m.doReadback)===null ||
       (s.ticket!==undefined && s.processImage!==stopProcessImage(m.doReadback))))
      return "De M31-uitgangen zijn gewijzigd. Controleer de actuele stand.";
    if(starting && air?.unresolved)return "Eerdere ventielopdracht onbevestigd.";
    if(starting && w.stopIdle!==true)return "Stopwoorden wijken af. Geen vrijgave.";
    if(maintenance){
      const p=air.evidence(s.action,s.counter,w.s0Ok);
      if(!p || (active && active.operator!==p.operator))return cfg.maintenance==="closedCell"
        ? "Controleer lokaal toezicht, FR5-handmodus, stilstand, aandrijvingen en wachtrij."
        : "Onafhankelijke onderhoudsmeting of FR5-stilstand ontbreekt.";
      return p;
    }
    if(active?.operator)return "Onderhoudssessie ingetrokken.";
    const att=supervision();
    if(!att || !["exclusive","motionBlocked","airIsolated","externalStartBlocked"].every(k=>att[k]===true))
      return "Wieland vereist lokaal toezicht. Open het Wieland-venster op de MiniPC.";
    const r=controller();
    if(r?.cycleRunning!==false || r?.fr5Stopped!==true)
      return "Wacht op de stilstaande FR5 met R37 en inactieve opdrachten.";
    return {exclusive:att.exclusive,motionBlocked:att.motionBlocked,airIsolated:att.airIsolated,
      externalStartBlocked:att.externalStartBlocked,cycleRunning:r.cycleRunning,
      fr5Stopped:r.fr5Stopped,counter:w.eventCounter,s0Ok:w.s0Ok};
  }
  function proof(s) {
    if(localDoor(s) || s.action==="reset" && s.phase==="held" && air?.engaged)return postStopProof(s);
    const result=issue(s,s.action==="newStart");
    return typeof result==="string"?undefined:result;
  }
  function available(action,s) {
    if(active || air?.busy || signal.aborted || s?.busy)return false;
    if(doorAction(action)){
      const req={action,phase:s.phase,counter:s.counter};
      return localDoor(req) ? !!postStopProof(req) : station?.permits(action,s)===true;
    }
    if(air?.transferred && station?.orderPanel && action==="releaseStop"){
      return s.phase==="released" && station.handBack(s.counter) && air.returnForStop(s.counter) &&
        !!proof({action,phase:s.phase,counter:s.counter});
    }
    if(station?.reserved && action!=="releaseStop")return false;
    if(controlled(action,s?.phase))return !!proof({action,phase:s.phase,counter:s.counter});
    return !air?.engaged && power.available(action,s);
  }
  const owner=Object.freeze({session,signal,cancel,program,fixture:false,localWieland:true,
    enclosed:cfg.maintenance==="closedCell",
    lostFrames(){if(cfg.maintenance==="closedCell" && air?.engaged && !air.transferred)withdraw();},
    stopImage:cfg.stopImage,checkStart,readStopped,observe,available,
    stationStatus(s){return station?.status(s)??{connected:false,issue:"Stationsdienst ontbreekt."};},
    consoleStatus(){
      const p=supervision();
      return !p?"absent":p.airIsolated===true?"isolated":p.source==="closedCell"?"attended":"unknown";
    },
    get doorBound(){return station?.doorBound===true;},
    get productionBound(){return station?.programBound===true;},
    get transferActive(){return !!air?.transferred && !!station?.lease && !station.lease.signal.aborted;},
    get orderPanel(){return station?.orderPanel;},
    get programSource(){return station?.program;},
    get productionLease(){return station?.lease;},
    programControl:state=>!!station?.program && state.productionAir===true && !state.supplyLost &&
      !state.pressureIssue && !state.interrupted && station.hasProduction(state),
    ...(air?{valves:air.valves}:{}),
    get airMode(){return air?.engaged===true && !air.transferred;},
    get airStarted(){return air?.started===true;},
    get airCycle(){return air?.cycle;},
    endMaintenance(counter){
      const t=performance.now();
      if(active || signal.aborted || station?.reserved || !live(m,t) || !live(w,t) ||
          w.eventCounter!==counter || !w.stopLatched || w.stopEcho || w.stopIdle!==true ||
          !w.activeLocked || !w.passiveClosed || !w.s0Ok || w.fault || !w.ei || w.si || w.act ||
          w.access || w.unlockCommand || m.di?.[I.DI_AIR_PRESSURE_OK]!==false ||
          stopProcessImage(m.doReadback)!==0)return false;
      const r=controller();
      return r?.cycleRunning===false && r.fr5Stopped===true && air?.endMaintenance()===true;
    },
    onWithdrawal(f){check(!onLoss && typeof f==="function","Dubbele afnemer");onLoss=f;},
    get issue(){return power.issue;},
    reason(s) {
      if(s.busy || !["powered","released","held"].includes(s.phase))return "";
      if(s.phase==="held" && air?.engaged){
        if(s.processIssue)return s.processIssue;
        if(!s.supplyLost && postStopProof({action:"access",phase:"held",counter:s.counter}))
          return "Wieland Stop bevestigd. Kies Toegang of afzonderlijk Reset. EI en de voedingsopdracht blijven aan.";
        if(air.unresolved)return "Ventielopdracht onbevestigd. Controleer het lokale logboek.";
        if(m?.di?.[I.DI_AIR_PRESSURE_OK]!==false)return "Controleer het oorspronkelijke toezicht, FR5-stilstand en het stopbeeld.";
        return "Stop bevestigd. Bevestig de fysieke isolatie opnieuw via het lokale bedienvenster. Wacht op FR5-stilstand.";
      }
      const result=issue({...s,action:s.phase==="released"?"releaseStop":s.phase==="powered"?"newStart":"reset"},s.phase==="powered");
      if(typeof result==="string")return result;
      if(s.phase==="released" && air?.engaged && !air.started && !s.processIssue &&
         !s.processRevision && !s.supplyLost && !air.unresolved)
        return "Bestaande vrijgave. Kies Wieland Stop. Na bevestiging controleert de HMI Toegang en Reset opnieuw.";
      return "";
    },
    consume(req) {
      check(!active && Object.isFrozen(req) && req.session===session && available(req.action,req),
        "De keuze voor de kast is verlopen");
      if(doorAction(req.action) && !localDoor(req))return station.claim(req);
      if(!controlled(req.action,req.phase) && !localDoor(req))return power.consume(req);
      if(req.action==="releaseStop" && air?.transferred && station?.orderPanel){
        check(station.handBack(req.counter,true) && air.returnForStop(req.counter,true),
          "Teruggave aan de bewaakte Stop is vervallen");
      }
      const current=proof(req);
      check(current,"Uitgangsbeeld of toezicht gewijzigd");
      const attended=localAirProof(current,session,req.counter) || localDoor(req) || req.action==="reset" && !!air?.engaged;
      if(attended && req.action==="newStart")air.begin(current);
      const stopReference=req.initialRelease===true && req.action==="releaseStop" &&
        attended && !station?.reserved && (!station || station.orderPanel) &&
        stopProcessImage(m?.doReadback)===0 ? air.stopReference(current,req.counter) : undefined;
      check(!seen.has(req.ticket),"Opdracht al gebruikt");
      seen.add(req.ticket);
      const record=new AbortController();
      const journal=cabinetJournal(directory,record.signal,"wieland");
      const {ticket,counter,phase,action}=req;
      const ref={session,program,revision:cfg.revision,counter};
      const append=(type,more={})=>journal.append({...ref,type,action,phase,ticket,checkedAt:performance.now(),...more});
      if(!journal.claim({...ref,purpose:"wieland",stopImage:cfg.stopImage,review:cfg.review,commandId:ticket,
        invocation,checkedAt:performance.now()}) || !append("reserve")) {
        cancel();throw Error("Geen exclusieve registratie voor Wieland");
      }
      active={req,append,record,stopReference,operator:attended?current.operator:undefined};
      const cap=Object.freeze({request:req,signal,current:()=>active?.req===req?proof(req):undefined});
      if(localDoor(req))accessClaims.add(cap);
      if(attended && action==="reset")resets.add(cap);
      if(action==="releaseStop" && phase==="released")stops.add(cap);
      if(attended && action==="newStart" && phase==="powered")starts.add(cap);
      return cap;
    },
    finish(req,result,reason,step){
      if(doorAction(req.action) && !localDoor(req))return station.finish(req,result);
      if(!controlled(req.action,req.phase) && !localDoor(req))return power.finish(req,result);
      const a=active;
      if(a?.req!==req){cancel();return false;}
      active=undefined;
      const ok=a.append("settle",{result,...(reason?{reason,step}:{})});
      a.record.abort();
      if(localDoor(req)){
        if(ok && result==="observed")openedBy=req.action==="access"?a.operator:undefined;
      }else if(a.operator)air.finish(req.action,ok?result:"uncertain",a.operator,a.stopReference,w?.s0Ok);
      if(!ok || result==="uncertain")cancel();
      return ok;
    }});
  owners.add(owner);
  return owner;
}
