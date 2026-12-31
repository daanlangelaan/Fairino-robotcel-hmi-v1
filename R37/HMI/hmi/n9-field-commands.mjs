// Operator transactions on the existing two Modbus clients. No sockets,
// identity discovery, rights from an env flag, start-on-connect or recovery
// actions. The owner supplies a separate local, single-use authorization.
// A sampled output is never a K1 contact or a safety permission.
import {reasonCode,eventDescription} from "./n9-command-status.mjs";
import {n9Cabinet,stopProcessImage,processChannels} from "./n9-cabinet.mjs";
import {localAirProof} from "./n9-air-owner.mjs";
import {attendedAccess,localStopOwner,localAirOwner,localAirPermit} from "./n9-wieland-owner.mjs";
import {fixturePressure,acceptsFixturePressure,supplyChoice,maintenanceEvidence} from "./n9-pressure.mjs";
import { randomUUID } from "node:crypto";
import {automaticProgram} from "./r36-product.mjs";
import { cabinet as C, inputs as I, outputs as O } from "./m31-map.generated.mjs";
import { requireCondition as check, maxAge } from "./m31-reader.mjs";
import { n9BootImage } from "./n9-startup.mjs";
import { takeEiResult } from "./n9-ei-test.mjs";
import { settledK1 } from "./n9-k1-observation.mjs";
const observationOnly=Symbol("finished EI measurement");
// A raw {counter,m,w}, a previous log row or a fixture cannot mint this.
// Only a completion taken from the live EiAttempt may cross this boundary.
const deliveries=new WeakSet();
export const takeEiDelivery=receipt=>deliveries.delete(receipt);
import { n9StopStatus } from "./wieland-profile.mjs";
import { ProgramEnd } from "./program-end.mjs";
import { runN9PowerExchange } from "./n9-power-exchange.mjs";
import { isSupplyPermit } from "./n9-local-power.mjs";
import { runN9DoorExchange } from "./n9-door-exchange.mjs";
import { runN9ModuleExchange } from "./n9-pulse-exchange.mjs";
import { runN9StopExchange } from "./n9-stop-exchange.mjs";

const transitions = Object.freeze({
  cold: {reset:"ei",access:"openCold"},
  openCold: {lock:"cold"},
  ei: {power:"powered"},
  powered: {newStart:"released",powerOff:"ei"},
  released: {releaseStop:"held"},
  held: {reset:"powered",powerOff:"offAfterStop",access:"openAttended"},
  openAttended: {lock:"held"},
  offAfterStop: {access:"openMaintenance",reset:"ei"},
  openMaintenance: {lock:"relocked"},
  relocked: {reset:"ei"},
});
const hi = phase=>["powered","released","held","openAttended"].includes(phase);
const open = phase=>["openCold","openMaintenance","openAttended"].includes(phase);
const held = phase=>["held","offAfterStop","relocked","openMaintenance","openAttended"].includes(phase);
const live = (v,now)=>v?.connected===true && Number.isFinite(v.checkedAt)
  && v.checkedAt<=now && now-v.checkedAt<maxAge;
const valid = t=>typeof t==="string" && t.length>0;
const single = t=>Number.isInteger(t) && t>=0 && t<=0xffff;

const processBits=new Set([O.DO_GRIPPER_CLOSE,O.DO_CLAMP_CLOSE,O.DO_CHECK_VALVE_2_FEED,
  O.DO_CHECK_VALVE_PRESS,O.DO_CHECK_VALVE_FEED,O.DO_GLUE_TRIGGER]);

function consistent(phase,m,w,model=false,observingProcess=false,localStop=false) {
  const now=performance.now();
  if (!live(m,now) || !live(w,now) || !single(w.eventCounter)
    || !(m.di?.[I.DI_AIR_PRESSURE_OK]===false ||
      (((model && hi(phase)) || (localStop && (phase==="released" || phase==="held"))) &&
        m.di?.[I.DI_AIR_PRESSURE_OK]===true))
    || m.doReadback?.length!==16
    || (localStop && (phase==="released" || phase==="held")
      ? stopProcessImage(m.doReadback)===null
      : !Array.from(m.doReadback).every((v,i)=>observingProcess && model && phase==="released" && processBits.has(i)
        ? typeof v==="boolean" : v===(i===C.DO_ROBOT_POWER && hi(phase) || i===C.DO_ACCESS_REQUEST && open(phase))))) return false;
  const stop=n9StopStatus(w).phase;
  if(phase==="openAttended" && (!model || w.stopIdle!==true || m.di[I.DI_AIR_PRESSURE_OK]!==true))return false;
  if (open(phase)) return stop==="access" && w.access && w.unlockCommand && !w.si && !w.act
    && !w.resetRequired && !w.resetReleased && !w.startLowSeen
    && !w.activeLocked && Boolean(w.inputWord & 16)===w.passiveClosed
    && (w.inputWord|16)===(held(phase)?0x6cbb:0x6ebb)
    && !w.stopEcho && w.stopLatched===held(phase)
    && w.ei===held(phase) && !w.resetInput && !(w.inputWord & 0x1100);
  if (held(phase)) return stop==="held";
  if (phase==="released") return stop==="idle";
  return n9BootImage(w)===(phase==="cold"?"cold":"ei");
}

// The supervisor is an in-process dependency. It must own the physical
// authorizations and journal *before* admitting a command. A browser cannot
// supply it, the receipt, the dataset image or the FR5 observations.
export class N9FieldCommands {
  #phase="cold";
  #count;
  #session;
  #abort=new AbortController();
  #used=new Set();
  #busy=false;
  #io;
  #authority;
  #pressure;
  #airConflict=false;
  #watchSupply=false;
  #supplyLost=false;
  #image=0;
  #imageRevision=0;
  #initialRelease=false;
  #custodyRevision=0;
  #siteAir(){return localAirOwner(this.#authority) && this.#authority.airMode===true;}
  #transferred(){
    return this.#phase==="released" && localAirOwner(this.#authority) && this.#authority.transferActive===true;
  }
  #supplySupported(){return this.#model() || this.#siteAir() || this.#transferred();}
  #valveScope(){
    return this.#model() && !!this.#authority?.valves && this.#authority.program===automaticProgram;
  }
  #tracksImage(phase=this.#phase) {
    return this.#localStop(phase) || (this.#valveScope() && (phase==="released" || phase==="held"));
  }
  get valveIO(){
    return this.#valveScope() || localAirOwner(this.#authority) ? this.#io : undefined;
  }
  #retained=false;
  #interrupted;
  #observeImage(m) {
    if(!this.#tracksImage())return;
    const image=stopProcessImage(m.doReadback);
    if(image!==this.#image){
      this.#pending=undefined;
      this.#imageRevision++;
      this.#image=image;
    }
    if(this.#phase==="held" && image)this.#retained=true;
  }
  #localStop(phase=this.#phase) {
    return localStopOwner(this.#authority) && (phase==="released" || phase==="held");
  }
  #supplyChoice(action,m) {
    if((this.#phase==="held" && (action==="access" || action==="reset" && this.#siteAir())) || this.#phase==="openAttended")
      return this.#siteAir() && !this.#retained && !this.#image && !this.#supplyLost &&
        m?.di?.[I.DI_AIR_PRESSURE_OK]===true && (this.#phase==="held" || action==="lock");
    if(this.#siteAir()){
      if(this.#phase==="powered")return !this.#supplyLost && action==="newStart" &&
        m?.di?.[I.DI_AIR_PRESSURE_OK]===true && stopProcessImage(m.doReadback)===0;
      return this.#phase==="released" && action==="releaseStop" && stopProcessImage(m?.doReadback)===this.#image;
    }
    if(this.#valveScope() && this.#phase==="powered" && action==="newStart" &&
       !maintenanceEvidence(this.#authority.valves.read(),this.#session,this.#count))return false;
    if(this.#valveScope() && this.#phase==="released")
      return action==="releaseStop" && stopProcessImage(m?.doReadback)===this.#image;
    if(this.#localStop())return stopProcessImage(m?.doReadback)===this.#image &&
      (action==="releaseStop" || (!this.#retained && !this.#image && !this.#airConflict &&
        m?.di?.[I.DI_AIR_PRESSURE_OK]===false));
    return this.#pressure===undefined || (this.#model() &&
      supplyChoice(this.#phase,action,m?.di?.[I.DI_AIR_PRESSURE_OK]));
  }
  #model() { return acceptsFixturePressure(this.#pressure,this.#io?.client); }
  #last;
  #pending;
  #delivery;
  #confirmPower;
  #handoff;
  #sample;
  programEnd;
  static afterEi(io,attempt,authority) {
    const {counter,m,w,relay}=takeEiResult(attempt);
    // The existing on-site EI-only confirmation cannot become a K1 offer.
    if(relay) {
      try {
        check(authority?.n9Relay===true,"Geen actieve lokale K1-sessie");
        authority.accept(relay,counter);
      } catch(error) {relay.close(); throw error;}
    }
    const handoff=!relay && typeof authority?.receiveEi==="function";
    const op=new N9FieldCommands(io,(relay || handoff) ? authority : observationOnly);
    if(handoff) op.#handoff=Object.freeze({counter,m,w});
    op.#phase="ei";
    op.#count=counter;
    op.#last={m,w};
    const current=io.status();
    op.observe(current.m31,current.wieland);
    return op;
  }
  constructor(io,authority) {
    this.programEnd=ProgramEnd.n9(undefined,authority?.program);
    if(authority===observationOnly) {
      this.#io=io;
      return;
    }
    check(valid(authority?.session) && typeof authority?.consume==="function"
      && typeof authority?.finish==="function" && authority.signal instanceof AbortSignal
      && !authority.signal.aborted, "Geen afzonderlijke N9-sessie");
    this.#session=authority.session;
    this.#pressure=fixturePressure(io,authority);
    check(authority.virtualPressure!==true || this.#pressure!==undefined,
      "Geen passend paar voor de druksimulatie");
    this.#authority=authority;
    this.#io=io;
    if(authority.localWieland)authority.onWithdrawal?.(()=>{
      ++this.#custodyRevision;
      this.discard("newStart");
      this.discard("releaseStop");
      if(this.#phase==="held")this.discard("reset");
    });
    authority.signal.addEventListener("abort",()=>this.interrupt(),{once:true});
  }
  commitEi() {
    const receipt=this.#handoff;
    this.#handoff=undefined;
    const {m31,wieland}=this.#io.status();
    this.observe(m31,wieland);
    check(receipt && !this.#abort.signal.aborted && this.#phase==="ei" &&
      receipt.counter===this.#count && m31.checkedAt>=receipt.m && wieland.checkedAt>=receipt.w,
      "EI-overdracht niet actueel");
    deliveries.add(receipt);
    try { this.#authority.receiveEi(receipt); }
    finally { deliveries.delete(receipt); }
  }
  get busy(){ return this.#busy; }
  get commandOwner(){return !!this.#authority;}
  discard(action){this.#pending?.ids.delete(action);}
  currentPair(){
    const pair=this.#sample, now=performance.now();
    return this.#busy && live(pair?.m,now) && live(pair?.w,now) ? pair : null;
  }
  // A new local session may first observe an already powered cabinet.
  // Show its measured state separately. Never adopt its counter or an
  // operating phase, or substitute a measurement for an uncertain receipt.
  #powerReading(){
    const {m31:m,wieland:w}=this.#io.status();
    const now=performance.now();
    if(!live(m,now) || !live(w,now) || w.stopIdle!==true ||
        n9BootImage(w)!=="ei" || stopProcessImage(m.doReadback)!==0 ||
        n9Cabinet({simulated:false,m31:m,wieland:w}).phase!=="powerCommand")return;
    return {counter:w.eventCounter,di12:m.di[I.DI_AIR_PRESSURE_OK],
      m:m.measuredAt,w:w.measuredAt};
  }
  #maintenanceReady(m,w) {
    return this.#siteAir() && this.#powerReading() && consistent("powered",m,w,true) &&
      m.di[I.DI_AIR_PRESSURE_OK]===true &&
      this.#authority.available("newStart",{phase:"powered",counter:w.eventCounter,busy:false});
  }
  status(){
    const local=this.#authority?.localWieland===true;
    const observing=local && (this.#watchSupply || (this.#count===undefined && this.#phase==="cold"));
    const reading=(observing || (local && this.#phase==="uncertain"))?this.#powerReading():undefined;
    return {...(this.#interrupted?{interrupted:this.#interrupted}:{}),phase:observing?"observing":this.#phase,busy:this.#busy || !!this.#delivery,counter:observing?undefined:this.#count,k1Contact:null,
      ...(this.#watchSupply?{supplyChanged:true}:{}),
      ...(reading?{measuredPower:reading}:{}),
      ...(this.#model()?{virtualPressure:true,supplyLost:this.#supplyLost}:{}),
      ...(this.#transferred()?{productionAir:true,supplyLost:this.#supplyLost}:{}),
      ...(this.#authority?.localWieland?{custodyRevision:this.#custodyRevision}:{}),
      ...(this.#siteAir()?{guardedAir:true,valveSession:this.#authority.airStarted===true,supplyLost:this.#supplyLost}:{}),
      ...(this.#tracksImage()?{...(this.#localStop()?{upstreamStop:true}:{valveSession:true}),processImage:this.#image,processRevision:this.#imageRevision,
        processIssue:this.#image ? processChannels(this.#image)+" hoog. De HMI wist de procesuitgangen niet." :
          this.#retained ? "Procesuitgang na Stop gezien. Geen hervatting." : ""}:{}),
      ...(this.#watchSupply || (this.#airConflict && (this.#siteAir() || this.#transferred())) ? {} : this.#airConflict && this.#localStop() ? {pressureIssue:"DI12 hoog gezien. Alleen de elektrische stop wordt beoordeeld. Geen vervolgopdracht."} :
        this.#airConflict ? {pressureIssue:"DI12 was hoog tijdens de drukloze kastbediening. De eerdere keuze is vervallen."} : {})};
  }
  #noticeAir(m){
    if(this.#supplySupported() && live(m,performance.now())) {
      if(this.#phase==="released" && m.di?.[I.DI_AIR_PRESSURE_OK]===false) this.#supplyLost=true;
      for(const action of this.#pending?.ids.keys()??[])
        if(!this.#supplyChoice(action,m)) this.discard(action);
    }
    if (!this.#supplySupported() && live(m,performance.now()) && m.di?.[I.DI_AIR_PRESSURE_OK]===true)
      this.#airConflict=true;
  }
  // Withhold the following action until the HTTP response was completed.
  // Keep the normal device monitors running. This is not a browser receipt.
  awaitResponse(response) {
    check(!this.#delivery && !this.#busy && !this.#abort.signal.aborted,
      "N9-antwoord al lopend of sessie vervallen");
    this.#delivery=response;
    const complete=()=>{
      if(this.#delivery!==response) return;
      this.#delivery=undefined;
      if(response.statusCode!==200 || !response.writableFinished) return this.interrupt();
      if(this.#confirmPower) {
        const confirm=this.#confirmPower;
        this.#confirmPower=undefined;
        try {
          const pair=this.#io.status();
          check(this.#phase==="powered" && pair.wieland.eventCounter===this.#count &&
            consistent("powered",pair.m31,pair.wieland),"DO16-teruglezing niet meer geldig");
          confirm();
        } catch {this.interrupt();}
      }
    };
    response.once("finish",complete);
    response.once("close",complete);
    if(response.destroyed || response.writableFinished) complete();
  }
  interrupt(){
    if(this.#abort.signal.aborted) return;
    this.#delivery=undefined;
    this.#handoff=undefined;
    this.#sample=undefined;
    this.#watchSupply=false;
    this.#abort.abort();
    this.#confirmPower=undefined;
    this.programEnd.invalidate();
    this.#phase="uncertain";
    this.#pending=undefined;
    this.#io.restart.reset();
    this.#authority?.cancel?.();
  }
  observe(m,w) {
    if(this.#busy || this.#abort.signal.aborted) return;
    if(this.#count!==undefined)this.#noticeAir(m);
    this.#authority?.observe?.(m,w);
    if(this.#abort.signal.aborted) return;
    if(this.#count===undefined) {
      // Admit the powered state only with the separate live maintenance
      // source or the isolated test pair. Never adopt a previous session,
      // an outstanding request or an already released SI/ACT pair.
      if(this.#maintenanceReady(m,w))
        this.#phase="powered";
      else if(this.#valveScope() && this.#powerReading() && consistent("powered",m,w,true) &&
         m.di[I.DI_AIR_PRESSURE_OK]===true &&
         maintenanceEvidence(this.#authority.valves.read(),this.#session,w.eventCounter) &&
         this.#authority.available?.("newStart",{phase:"powered",counter:w.eventCounter,busy:false})===true)
        this.#phase="powered";
      else if((this.#authority?.powerOnly || this.#authority?.localWieland) && consistent("ei",m,w))this.#phase="ei";
      else if((this.#authority?.powerOnly || this.#authority?.localWieland) && consistent("powered",m,w))this.#phase="powered";
      else if(this.#authority?.localWieland && consistent("released",m,w,false,false,this.#localStop("released"))){
        this.#phase="released";
        this.#initialRelease=true;
      }
      else if(!consistent("cold",m,w)) return;
      this.#count=w.eventCounter;
      if(this.#localStop())this.#noticeAir(m);
    }
    // The passive leaf may open after KU has been observed. Keep the
    // request, discard the lock choice and wait for a fresh local decision.
    if(open(this.#phase) && w?.passiveClosed!==true) this.#pending=undefined;
    const last=this.#last;
    // Observations of an already active simulated cycle must survive until
    // CO102 is acknowledged. Never use this exception for an offer, an
    // action, the final check, or the real cabinet.
    const active=this.#model() && this.#phase==="released" && this.#authority.program===automaticProgram &&
      Array.isArray(m?.doReadback) && m.doReadback.some((v,i)=>v===true && processBits.has(i)) &&
      this.#authority.programControl?.(this.status())===true;
    if(active) this.#pending=undefined;
    // A pressure switch edge at rest is not a missing command receipt.
    // Keep observing the same event counter and timestamps. Drop the
    // dry selection. DI12 alone cannot restore it or issue a command.
    const watch=localStopOwner(this.#authority) && this.#phase==="powered" &&
      (this.#watchSupply || (!this.#siteAir() && m?.di?.[I.DI_AIR_PRESSURE_OK]===true));
    if((this.#pressure!==undefined && !this.#model()) ||
      (watch && (this.#delivery || this.#handoff || this.#confirmPower || !this.#powerReading())) ||
      !consistent(this.#phase,m,w,watch || this.#supplySupported(),active,this.#tracksImage()) || this.#count!==w.eventCounter
      || (last && [m.checkedAt-last.m,w.checkedAt-last.w].some(dt=>dt<0 || dt>=maxAge))) {
      this.interrupt();
      return;
    }
    if(watch){
      this.#pending=undefined;
      this.#watchSupply=!this.#maintenanceReady(m,w);
    }
    this.#observeImage(m);
    // No adoption of an existing latch on boot. This phase is reachable only
    // through our observed Stop. A retained output or loss is never cleared.
    if(this.#phase==="held" && this.#siteAir() && !this.#delivery &&
       !this.#retained && this.#image===0 && !this.#supplyLost &&
       this.#authority.endMaintenance(this.#count)){
      this.#pending=undefined;
      ++this.#custodyRevision;
      this.#airConflict=false;
    }
    this.#last={m:m.checkedAt,w:w.checkedAt};
    this.recheckOffers();
  }
  // A local confirmation must not survive the loss and later restoration
  // of a condition between two browser GETs. Never mint an offer here.
  recheckOffers() {
    if(!this.#pending || !this.#authority?.available) return;
    if(this.#localStop() && this.#airConflict && this.#phase==="held")this.#pending=undefined;
    if(!this.#pending)return;
    for(const action of this.#pending.ids.keys())
      if(!this.#authority.available(action,this.status())) this.discard(action);
  }
  #current(action){
    const {m31:m,wieland:w}=this.#io.status();
    return !this.#watchSupply && !!this.#authority && this.#supplyChoice(action,m) && !this.#busy && !this.#handoff && !this.#delivery && !this.#abort.signal.aborted && this.#authority.session===this.#session
      && this.#count!==undefined && this.#count===w.eventCounter && consistent(this.#phase,m,w,this.#supplySupported(),false,this.#tracksImage());
  }
  // An offer binds one user gesture to the observed phase and counter.
  // A stale gesture never initiates the next step, even for the same action.
  offer(action){
    if (!this.#current(action) || !Object.hasOwn(transitions[this.#phase],action)
      || (this.#authority.available && !this.#authority.available(action,this.status()))
      || (action==="lock" && !this.#io.status().wieland.passiveClosed)
      || (action==="power" && this.#io.restart.remaining()!==0)) return null;
    const now=performance.now();
    if (!this.#pending || now>=this.#pending.expires)
      this.#pending={expires:now+5000,ids:new Map()};
    const ids=this.#pending.ids;
    // A dry Start choice cannot carry over into pneumatic maintenance,
    // even if the source change and DI12 arrive in the same scan.
    if(action==="newStart"){
      const air=this.#siteAir();
      if(this.#pending.startWithAir!==air) ids.delete(action);
      this.#pending.startWithAir=air;
    }
    if (!ids.has(action)) ids.set(action,randomUUID());
    return {action,ticket:ids.get(action),phase:this.#phase,counter:this.#count,
      ...(this.#tracksImage() && action==="releaseStop" ?
        {processImage:this.#image,processRevision:this.#imageRevision}:{})};
  }
  async issue(action,ticket,attached) {
    const source=this.#phase, counter=this.#count, authority=this.#authority;
    check(typeof attached==="function" && attached()===true && this.#current(action)
      && Object.hasOwn(transitions[source],action) && valid(ticket)
      && this.#pending?.ids.get(action)===ticket && performance.now()<this.#pending.expires
      && !this.#used.has(ticket), "N9-keuze ontbreekt, is al gebruikt of is verlopen");
    const expires=this.#pending.expires, custody=this.#custodyRevision;
    const startWithAir=this.#pending.startWithAir;
    const attendedReset=source==="held" && action==="reset" && this.#siteAir();
    const attendedDoor=source==="held" && action==="access" || source==="openAttended" && action==="lock";
    this.#used.add(ticket);
    this.#pending=undefined;
    this.#busy=true;
    const {client,gateway,readM31,readWieland,expectedMac,restart}=this.#io;
    // Only the first Stop from a release seen on startup can use this.
    // No browser input, prior Start, retained output or old latch can select it.
    const firstStop=this.#initialRelease && action==="releaseStop" && this.#siteAir() &&
      !this.#supplyLost && this.#image===0 && this.#imageRevision===0;
    this.#initialRelease=false;
    const request=Object.freeze({session:this.#session,action,ticket,phase:source,counter,
      ...(firstStop?{initialRelease:true}:{}),
      ...(this.#tracksImage() && action==="releaseStop" ? {processImage:this.#image}:{})});
    let cap, receipt, outcome="blocked", failure, step="initial";
    try {
      // busy prevents the next periodic scan. Await only a scan already
      // in progress, without queuing a command on a different connection.
      const poll=this.#io.joinPoll?.();
      if(poll) {
        const previous=this.#last;
        await poll;
        const {m31:m,wieland:w}=this.#io.status();
        this.#noticeAir(m);
        if(!this.#supplyChoice(action,m) || !consistent(source,m,w,this.#supplySupported(),false,this.#tracksImage()) || counter!==w.eventCounter || previous &&
           [m.checkedAt-previous.m,w.checkedAt-previous.w].some(dt=>dt<0 || dt>=maxAge)) {
          this.interrupt();
          throw Error("Kasttoestand gewijzigd tijdens de laatste meting");
        }
        authority.observe?.(m,w);
        check(!this.#abort.signal.aborted && this.#phase===source && !authority.signal.aborted &&
          attached()===true && performance.now()<expires,"N9-keuze vervallen tijdens de meting");
      }
      check(custody===this.#custodyRevision,"Toezicht gewijzigd tijdens de bevestiging");
      check(action!=="newStart" || startWithAir===this.#siteAir(),"Onderhoudskeuze gewijzigd");
      cap=authority.consume(request);
      check(cap?.request===request && typeof cap.current==="function"
        && cap.signal instanceof AbortSignal,"Geen afzonderlijke bevestiging voor deze opdracht");
      const signal=AbortSignal.any([cap.signal,this.#abort.signal,authority.signal]);
      const supply=isSupplyPermit(cap,request);
      const allowed=()=>{
        if(signal.aborted || custody!==this.#custodyRevision || this.#phase!==source || attached()!==true || authority.session!==this.#session) return false;
        if(this.#pressure!==undefined && !this.#model())return false;
        if(supply)return cap.current()===true;
        if(attendedReset)return this.#siteAir() && localAirPermit(cap,action);
        if(attendedDoor)return this.#siteAir() && attendedAccess(cap);
        const proof=cap.current();
        if (this.#siteAir()){
          return (action==="newStart" || action==="releaseStop") &&
            localAirPermit(cap,action) && localAirProof(proof,this.#session,counter);
        }
        if (this.#valveScope() && (action==="newStart" || action==="releaseStop")) {
          // A separate stop never needs cylinder end positions or a high DI12.
          return maintenanceEvidence(proof,this.#session,counter) &&
            (action==="releaseStop" || maintenanceEvidence(authority.valves.read(),this.#session,counter));
        }
        if (proof?.exclusive!==true || proof.motionBlocked!==true || proof.airIsolated!==true
          || proof.cycleRunning!==false || proof.counter!==counter || proof.s0Ok!==true) return false;
        if (action==="newStart" || action==="releaseStop" || (source==="held" && action==="reset"))
          return proof.fr5Stopped===true && proof.externalStartBlocked===true;
        if (proof.fr5Isolated!==true) return false;
        if (action==="lock" && proof.lockAreaClear!==true) return false;
        if (source==="offAfterStop" || source==="openMaintenance" || source==="relocked")
          return proof.powerOffConfirmed===true;
        return true;
      };
      check(allowed(),"N9-opdracht niet beschikbaar voor de actuele toestand");
      // During a long command the regular poller is suspended. Publish the
      // measured pair for display, without extending either monitor lifetime.
      const display=(m,w)=>{
        // During door, power and pulse transactions the command reader
        // owns the M31 socket. Forward its actual time-stamped readings.
        // releaseStop already uses the monitored readM31 path.
        if(action!=="releaseStop")this.#io.observeOutputs?.(m);
        this.#noticeAir(m);
        if(authority.localWieland) authority.observe(m,w);
        if(!signal.aborted && this.#busy && w?.eventCounter===counter) {
          this.#sample={m,w};
          if(action==="access" || action==="lock") restart.observe(m);
        }
      };
      const common={client,expectedMac,counter,authorized:allowed,signal,readWieland,display};
      if(action==="releaseStop") {
        check(typeof authority.readStopped==="function","Actuele FR5-status ontbreekt");
        const readContext=async ({after,signal})=>{
          const [m31,fr5]=await Promise.all([readM31(after),authority.readStopped({signal})]);
          check(allowed(),"Stopbewaking onderbroken");
          if(authority.localWieland) {
            // The first context precedes the first gateway heartbeat. Keep
            // any supply change seen there even when display() is deferred.
            this.#noticeAir(m31);
            authority.observe(m31);
          }
          const p=cap.current();
          check(p,"Lokale stopbewaking vervallen");
          return {session:ticket,expectedMac,m31,fr5,exclusive:p.exclusive,
            cycleRunning:p.cycleRunning,eventCounter:p.counter,s0Ok:p.s0Ok};
        };
        step="stop";
        receipt=await runN9StopExchange({client:gateway,readContext,authorized:allowed,signal,
          image:authority.stopImage,display,pressure:this.#pressure,
          localStop:this.#localStop()?cap:undefined,modelValves:this.#valveScope()?cap:undefined});
      } else if(action==="access" || action==="lock") {
        receipt=await runN9DoorExchange({...common,action,route:attendedDoor?"attendedStop":held(source)?"maintenanceEnd":"cold"});
      } else if(action==="power" || action==="powerOff") {
        receipt=await runN9PowerExchange({...common,level:action==="power",restart,
          ...(supply && action==="powerOff"?{beforeOff:cap.beforeOff}:{}),
          ...(supply && action==="power"?{beforeOn:cap.beforeOn}:{}),
          ...(source==="held"?{route:"held"}:{})});
      } else {
        const starting=action==="newStart";
        const heldReset=!starting && source==="held";
        const checkStart=(starting || heldReset) ? authority.checkStart : undefined;
        if(starting || heldReset) check(typeof checkStart==="function","Afzonderlijke FR5-controle ontbreekt");
        step="pulse";
        receipt=await runN9ModuleExchange({...common,action,powered:hi(source),restart,checkStart,
          pressure:starting?this.#pressure:undefined,
          guarded:(starting || heldReset) && this.#siteAir()?cap:undefined,
          expectedPhase:starting?"ei":held(source)?"held":"cold"});
        step="controller";
        if(starting || heldReset) await checkStart(starting?"newStartFeedback":"heldResetFeedback");
      }
      step="receipt";
      check(allowed() && receipt.counter===counter,"Opdracht afgebroken na verzending");
      const next=transitions[source][action];
      step="final";
      // Refresh both monitors at the boundary, never reuse the samples
      // before a command or count the direct coil echo as contact feedback.
      const at=performance.now();
      const [m,w]=await Promise.all([readM31(at),readWieland(action==="releaseStop")]);
      this.#noticeAir(m);
      if(authority.localWieland)authority.observe(m,w);
      check((!(attendedDoor || attendedReset) || (m.di?.[I.DI_AIR_PRESSURE_OK]===true && w.stopIdle===true)) &&
        allowed() && m.checkedAt>=at && w.checkedAt>=at && w.eventCounter===counter
        && (!this.#siteAir() || action!=="newStart" || m.di?.[I.DI_AIR_PRESSURE_OK]===true)
        && (this.#pressure===undefined || (this.#model() && (action!=="newStart" || m.di?.[I.DI_AIR_PRESSURE_OK]===true)))
        && consistent(next,m,w,this.#supplySupported(),false,action==="releaseStop" && this.#tracksImage()),"N9-eindtoestand onbevestigd");
      restart.observe(m);
      this.#last={m:m.checkedAt,w:w.checkedAt};
      outcome="observed";
      this.#phase=next;
      this.#observeImage(m);
    } catch(error) {
      failure=error;
      const sent=Array.isArray(error.sent)?error.sent.length>0:error.sent!==false;
      if(receipt || (cap && sent) || this.#abort.signal.aborted) {
        this.#interrupted=eventDescription(action,reasonCode(error),step);
        this.interrupt();
        outcome="uncertain";
      }
    } finally {
      try {
        if(cap) check(authority.finish(request,outcome,failure?reasonCode(failure):undefined,step)===true,"Registratie van N9-opdracht mislukt");
        if(cap && action==="power" && outcome==="observed")
          this.#confirmPower=settledK1(authority.signal,request,receipt);
      } catch(error) {
        this.interrupt();
        failure??=error;
      } finally { this.#busy=false; this.#sample=undefined; }
    }
    if(!failure && this.#abort.signal.aborted) failure=new Error("N9-sessie onderbroken");
    if(failure) throw Object.assign(new Error(failure.message,{cause:failure}),
      {statusCode:409,phase:this.#abort.signal.aborted?"uncertain":outcome});
    return receipt;
  }
}
