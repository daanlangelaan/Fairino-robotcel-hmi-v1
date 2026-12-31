// The same observation layer is used in the existing operator UI for the
// R2 model and N9. No IO, command tickets or inference of safety permission.
import { n9Cabinet, stopProcessImage } from "./n9-cabinet.mjs";
import { n9BootImage } from "./n9-startup.mjs";
import { robotSampleLifetime } from "./heartbeat-status.mjs";
import { n9DiagnosticCrc, n9StopStatus } from "./wieland-profile.mjs";
import { n9Production } from "./r2-first-product.mjs";
import { matchesLoadedProgram,automaticProgram } from "./r36-product.mjs";
import { cabinet as C, outputs as O, inputs as I } from "./m31-map.generated.mjs";

const names = {do14:"DO14",i7:"I7",ei:"EI",i10:"I10",do16:"DO16",
  do12:"DO12",i9:"I9",si:"SI",act:"ACT",i11:"I11",i12:"I12",i14:"I14",i15:"I15",
  stopEcho:"b7",stopLatched:"b6",do11:"DO11",i8:"I8",unlockCommand:"KU",i13:"I13",
  activeLocked:"S1",passiveClosed:"S2",s0Ok:"S0_OK",di12:"DI12",resetRequired:"Reset nodig"};
const m31Keys = new Set(["do11","do12","do14","do16","di12"]);
const bit = b => b === true ? "1" : b === false ? "0" : "–";
const two = (a,b) => bit(a)+"/"+bit(b);
const span = 1500;

// Historical poll outcome only. This log line never asserts a current
// connection, stopped program, or permission to operate the cabinet.
export function robotPollNotice([mb,...rpc],errors) {
  const count=rpc.filter(r=>r.status==="fulfilled").length;
  const status=mb?.status==="fulfilled" ? "Modbus antwoordde, RPC onvolledig"
    : count===3 ? "RPC antwoordde, Modbus niet bevestigd"
    : count ? "RPC gedeeltelijk, Modbus niet bevestigd" : "Geen geldige antwoorden";
  return "FR5 · "+status+" · "+errors;
}

// Display only. The cabinet stop expects just DO16 high, even though
// ProgramEnd tolerates lamps. Use the complete bank validated by n9Cabinet.
const stopLabels = new Map([
  [O.DO_GRIPPER_CLOSE,"grijper"],[O.DO_CLAMP_CLOSE,"filterklem"],
  [O.DO_CHECK_VALVE_2_FEED,"aanvoer 2"],[O.DO_CHECK_VALVE_PRESS,"pers"],
  [O.DO_CHECK_VALVE_FEED,"aanvoer 1"],[O.DO_GLUE_TRIGGER,"lijm K2"],
  [O.DO_LAMP_BLUE,"lamp blauw"],[O.DO_LAMP_GREEN,"lamp groen"],
  [O.DO_LAMP_ORANGE,"lamp geel"],[O.DO_LAMP_RED,"lamp rood"],
  [C.DO_ACCESS_REQUEST,"toegang"],[C.DO_NEW_START,"Start"],[C.DO_MONITORED_RESET,"reset"],
]);

function stopDetail(cell, cabinet, stop) {
  const {m31:m, n9Operation:op, wieland:w} = cell;
  const s = cabinet.signals;
  if (cabinet.phase==="unknown") return {text:cabinet.message};
  if(op?.phase==="openAttended" && stop.phase==="access" && w.stopLatched && !w.stopEcho &&
     w.stopIdle===true && w.unlockCommand && w.access && !w.si && !w.act && s.do11 && s.do16)
    return {text:"Toegang na Stop. DO11 en KU hoog. Stopgeheugen blijft staan. Controleer de deuren ter plaatse."};
  const high = m.doReadback.flatMap((on,i)=>on && i!==C.DO_ROBOT_POWER
    ? ["DO"+(i+1)+" "+(stopLabels.get(i) ?? "vrij")] : []);
  const reasons = [];
  if (!s.do16 && (s.si || s.act || s.stopEcho || op?.phase==="released"))
    reasons.push("DO16 voedingsopdracht laag");
  const modelAir=op?.fixture===true && op.virtualPressure===true && ["powered","released","held"].includes(op.phase);
  const localStop=op?.localWieland===true && op.fixture===false && op.upstreamStop===true &&
    !op.n9Relay && !op.powerOnly && ["released","held"].includes(op.phase);
  const processImage=stopProcessImage(m.doReadback);
  const knownHigh=(localStop || (modelAir && op.valveSession===true)) && processImage>0 && op.processImage===processImage;
  if (high.length && !knownHigh) reasons.push("hoog gemeld op "+high.join(", "));
  const process=knownHigh ? high.join(", ")+" hoog. Stop wist geen M31-uitgangen." : "";
  const service=op?.localWieland===true && op.fixture===false && op.guardedAir===true &&
    !op.powerOnly && !op.n9Relay && op.phase==="powered";
  if (s.di12 && !service && !modelAir && !localStop) reasons.push(op?.closedCellConfigured===true
    ? "Geen lokale onderhoudssessie met toevoer" : "DI12 toevoer hoog bij drukloos profiel");
  const pressure=stop.phase==="held"
    ? "I11, I12, I14 en I15 hoog. Toevoer vóór ventiel "+(s.di12?"hoog":"laag")+". Cilinderdruk onbekend."
    : !s.act && s.di12 ? "Toevoer vóór ventiel hoog. Cilinderdruk onbekend." : "";
  const issue = reasons.length ? "Voorcontrole gewone stop geblokkeerd · "+reasons.join(" · ")+".": "";
  // Only releaseStop -> held records the completed exchange. CO102 stopHeld,
  // a ticket, b7 or the sampled b7/b6 pair alone cannot establish it.
  const completed = stop.phase==="held" && cabinet.phase==="stopLatched" && !issue && s.do16
    && cell.diagnosticOnly===false && cell.busy===false && cell.motionReleased===false
    && op?.phase==="held" && op.busy===false && op.counter===s.eventCounter && !op.n9Relay;
  const receipt = completed ? "Aanvraag 2100 b0, terugname en retouren bevestigd in deze sessie."
    : stop.phase==="held" ? "Echo laag met geheugen hoog. Terugname van 2100 b0 en stopreeks onbevestigd."
    : s.stopEcho || s.stopLatched || op?.phase==="uncertain" ? "Stopreeks 2100 b0 onbevestigd."
    : "";
  return {issue,text:[issue,process,pressure,stop.message,receipt].filter(Boolean).join(" ")};
}

// Retain only observed changes in this server session. Do not compare
// unrelated samples across a restart, a stale/missing source or an event.
// Ordering of rows within one collection is not ordering of physical edges.
export class N9Changes {
  #entries = [];
  #last;
  #gap = false;
  #boot;

  // Display only. The first power observation sets a lower bound for
  // accepting a robot reply. Never reuse a pre-K1 poll or a relay trial.
  startup(snapshot,cabinet,now,displayStarted) {
    const {cell,controller:r,connected:mb,capturedAt}=snapshot;
    const {n9Operation:op,power,wieland:w,m31:m}=cell;
    const reading=op?.measuredPower;
    const passive=op?.phase==="observing" && op.localWieland===true && op.counter===undefined &&
      reading && m && w && reading.counter===w.eventCounter && reading.w===w.measuredAt && reading.m===m.measuredAt &&
      reading.di12===m.di?.[I.DI_AIR_PRESSURE_OK] && cell.enabled===false && op.programControl===false;
    if (cabinet.phase!=="powerCommand" || n9BootImage(w)!=="ei" ||
      !(passive || (op?.phase==="powered" && op.counter===w.eventCounter)) ||
      op.fixture!==false || op.n9Relay!==undefined || op.relayState!==undefined ||
      op.busy!==false || cell.motionReleased!==false || cell.powerUncertain ||
      !Number.isSafeInteger(capturedAt) || capturedAt>now || capturedAt<Math.max(m.measuredAt,w.measuredAt)) {
      this.#boot=undefined;
      return;
    }
    const prior=this.#boot;
    if (!prior || prior.phase!==op.phase || prior.counter!==w.eventCounter || capturedAt<prior.time || capturedAt-prior.time>=span)
      this.#boot={counter:w.eventCounter,phase:op.phase,since:capturedAt};
    const b=this.#boot;
    b.time=capturedAt;
    // A repeat observation of one poll can round a millisecond earlier.
    // Use only the earlier known timestamp, never a later expiry. Null,
    // future, expired and genuinely out-of-order samples still fail.
    const raw=power?.communicationAt;
    const at=Number.isSafeInteger(raw) && raw<=capturedAt &&
      Number.isSafeInteger(displayStarted) && displayStarted<=raw && raw-displayStarted<=2 ? displayStarted : raw;
    const expires=Math.min(m.measuredAt,w.measuredAt)+span;
    const pending={phase:"unknown",title:"FR5 · wacht op actuele meting",expires};
    if (!Number.isSafeInteger(at) || at>capturedAt || now-at>=robotSampleLifetime ||
        at<=b.since || at<b.last || typeof mb!=="boolean" || typeof r?.rpcConnected!=="boolean") return pending;
    b.last=at;
    const err=r.error;
    const rpc=r.rpcConnected && Number.isInteger(err?.mainCode) && Number.isInteger(err?.subCode);
    const anyRpc=r.rpcConnected || [1,2,3].includes(r.programState) || r.loadedProgramKnown===true;
    const fault=rpc && (err.mainCode!==0 || err.subCode!==0);
    const lost=!anyRpc && !mb && (b.online || power.code==="lost");
    const phase=fault?"fault":rpc && mb?"online":mb || anyRpc?"partial":lost?"lost":
      power.code==="waiting"?"starting":"unknown";
    if (phase==="unknown") return pending;
    const title=fault ? "FR5 · storing "+err.mainCode+"/"+err.subCode :
      phase==="online" ? "FR5 online" : phase==="partial" ? "FR5 · gedeeltelijk bereikbaar" :
      lost ? "FR5 · verbinding verloren" : "FR5 · opstart afwachten";
    if (rpc && mb) b.online=true;
    if (title!==b.title) {
      this.#entries.unshift({at:capturedAt,source:"FR5",text:title});
      this.#entries.length=Math.min(20,this.#entries.length);
      b.title=title;
    }
    const loaded=r.loadedProgramKnown===true && typeof r.loadedProgram==="string"
      ? r.loadedProgram || "Geen programma gemeld" : "Onbekend";
    const links="RPC "+(rpc?"online":anyRpc?"onvolledig":"geen antwoord")+
      " · Modbus "+(mb?"online":"geen bevestiging");
    const program=({1:"gestopt",2:"actief",3:"gepauzeerd"})[r.programState] || "onbekend";
    return {phase,title,links,loaded,program,expires:Math.min(expires,at+robotSampleLifetime)};
  }

  observe(cell,now = Date.now()) {
    if (cell?.simulated || cell?.wieland?.simulated) return;
    const c = n9Cabinet(cell,now);
    if (c.phase!=="powerCommand" || c.signals.eventCounter!==this.#boot?.counter) this.#boot=undefined;
    if (c.phase === "unknown") {
      if (this.#last) this.#gap = true;
      this.#last = undefined;
      return;
    }
    const curr = {signals:c.signals, m:cell.m31.measuredAt,w:cell.wieland.measuredAt};
    const prev = this.#last;
    const discontinuous = prev && (["m","w"].some(k => curr[k]<prev[k] || curr[k]-prev[k]>=span)
      || prev.signals.eventCounter !== curr.signals.eventCounter);
    if (discontinuous) this.#boot=undefined;
    if (this.#gap || discontinuous) this.#entries.unshift({at:now,source:"N9",text:"Nieuwe reeks na meetgat of tellerwissel"});
    this.#gap = false;
    if (prev && !discontinuous) {
      for (const k of ["m","w"]) {
        const changes = Object.entries(names).filter(([name])=>m31Keys.has(name)===(k==="m")
          && curr.signals[name]!==prev.signals[name]);
        if (changes.length) this.#entries.unshift({at:curr[k],source:k==="m"?"M31":"Wieland",
          text:changes.map(([name,label])=>label+" "+bit(curr.signals[name])).join(" · ")});
      }
    }
    this.#last = curr;
    this.#entries = this.#entries.slice(0,20);
  }
  recent() { return this.#entries.map(entry=>({...entry})); }
}

function resetReceipt(test) {
  if (!Array.isArray(test?.observed) || test.observed.length !== 3) return [];
  return ["Pulsbit","DO14","I7"].map((name,i)=>{
    const pair = test.observed[i];
    const value = n => Number.isInteger(n) && n>=0 ? n+" ms" : "–";
    return name+" hoog "+value(pair?.[0])+" · laag "+value(pair?.[1]);
  });
}

function productionChoice(snapshot,model) {
  const reg = id => snapshot.holdingRegisters?.find(e=>e.name===id)?.value;
  const target = reg("HMI_BATCH_TARGET");
  const r = snapshot.r2;
  const selection = r?.selection ? "F"+r.selection.filter+"V"+r.selection.valve : null;
  const product = model ? r?.fixed || r?.order || selection :
    !snapshot.connected ? null : ["R3.6","R3.7"].includes(snapshot.product?.profile) && !snapshot.product.preparing ? snapshot.product.requested :
      reg("HMI_RECIPE")===11 ? "F1V1" : null;
  return {product,target:model || snapshot.connected ? target : null};
}

export function n9Operations(snapshot,changes,now=Date.now(),displayStarted) {
  const cell = snapshot?.cell, w = cell?.wieland;
  const model = snapshot?.mode === "mock" && cell?.simulated === true && w?.simulated === true;
  const field = snapshot?.mode === "modbus" && cell?.simulated === false && !w?.simulated;
  if (!cell || (!model && !field) || w?.crc !== n9DiagnosticCrc || cell.n9Startup?.trial) return;
  const cabinet = n9Cabinet(cell,now);
  const ok = cabinet.phase !== "unknown";
  const s = cabinet.signals;
  const stop = ok ? n9StopStatus(w) : {phase:"unknown",message:"Geen actuele stopmeting."};
  const detail = field ? stopDetail(cell,cabinet,stop) : null;
  const choice = productionChoice(snapshot,model);
  const production = n9Production(snapshot,choice);
  const p = production.observedProduct || production.product;
  const stage = cell.controlledShutdown?.phase;
  const pulse = cell.modulePulse;
  const items = [
    ["Reset · EI", "DO14/I7 "+two(s.do14,s.i7)+" · EI/I10 "+two(s.ei,s.i10)],
    ["Robotvoeding", "DO16 "+bit(s.do16)+(field?" · K1-contact onbekend":" · simulatie")],
    ["Wieland Start", "DO12/I9 "+two(s.do12,s.i9)+" · SI/ACT "+two(s.si,s.act)],
    ["Productie", snapshot.product?.program===automaticProgram ? "Automatische voorraadkeuze · "+(production.batchDone??"–")+" / "+(production.target??"–") : p ? p+(model?"":production.observedProduct?" bevestigd":" aangevraagd")+" · "+(production.batchDone??"–")+" / "+(production.target??"–")
                    : model ? "Voorraadselectie" : "Geen actueel recept"],
    ["Gewone stop", (field ? "Echo b7 / geheugen b6 " : "Echo/geheugen ")+two(s.stopEcho,s.stopLatched)+" · I11/I12 "+two(s.i11,s.i12)],
    ["Toegang", "DO11/I8 "+two(s.do11,s.i8)+" · KU "+bit(s.unlockCommand)+" · S1/S2 "+two(s.activeLocked,s.passiveClosed)],
  ];
  const session=snapshot.controller?.r37Session;
  if(field && session && snapshot.controller.configuredProgram===automaticProgram) {
    const local=cell.n9Operation?.localWieland;
    const label={
      idle:local ? "Programmabediening niet gekoppeld" : "Geen lokale programmaverbinding",
      bound:"Wacht op de lokale aanvraag",
      opening:"Koppeling met de FR5 wordt gecontroleerd",
      attached:snapshot.controller.r37Host?.current===true && snapshot.connected===true
        ? "Actuele uitwisseling · geen startbevestiging" : "Wacht op actuele FR5-gegevens",
      ending:"Verbinding wordt afgesloten",closed:"Verbinding beëindigd",
      cancelled:"Lokale sessie ingetrokken",refused:"Koppeling geweigerd"
    }[session.phase];
    items.push(["R37 · koppeling",session.reason || label || "Status onbekend"]);
  }
  const host=snapshot.n9Service;
  if(field && host?.diagnostic===true) {
    const survey=cell.n9Survey;
    if(survey?.state==="recorded" && survey.approved===false && survey.observation?.kind==="observation")
      items.push(["Dataset 1 · nulmeting",survey.observation.words.map(n=>n.toString(16).padStart(4,"0").toUpperCase()).join(" ")+" · historisch, niet vrijgegeven"]);
    else if(survey) items.push(["Dataset 1",survey.error || "Wacht op de nulmeting"]);
    const r=snapshot.controller;
    const rpc=r?.rpcConnected===true, mb=snapshot.connected===true;
    const loaded=rpc && r.loadedProgramKnown===true && r.loadedProgram;
    const err=rpc && r.error;
    const fault=err && Number.isInteger(err.mainCode) && Number.isInteger(err.subCode) &&
      (err.mainCode!==0 || err.subCode!==0);
    items.push(["FR5 · verbinding",!rpc && !mb ? "Geen antwoord · normaal als de controller uit staat"
      : "RPC "+(rpc?"online":"onbekend")+" · Modbus "+(mb?"online":"onbekend")+
        (fault?" · fout "+err.mainCode+"/"+err.subCode:"")]);
    items.push(["HMI · ingesteld",host.configured || "Onbekend"]);
    items.push(["FR5 · geladen",loaded || "Onbekend"]);
    const observation=host.words;
    const expected=host.expected;
    const count=expected===automaticProgram?6:7;
    if(host.segmentOnly)items.push(["FR5 · eerste traject","Alleen de zes registers van het eerste traject"]);
    else items.push(["R3.7 · IR100–"+(99+count),!rpc || !mb ? "Wacht op de controller" :
      fault ? "Geen geldige uitlezing bij controllerfout" :
      host.reason==="program-configuration" ? (host.unboundWords?.length===count
        ? host.unboundWords.join(" · ")+" (alleen meting, HMI anders ingesteld)"
        : "HMI verwacht nog een ander programma") :
      host.reason==="program-loaded" ? "Verwacht op FR5 · "+expected :
      observation?.length===count && matchesLoadedProgram(loaded,expected)
        ? observation.join(" · ")+" (bij uitlezing)" : "Geen volledige actuele uitlezing"]);
  }
  const fr5=field ? changes?.startup?.(snapshot,cabinet,now,displayStarted) : undefined;
  if (fr5?.links) {
    items.push(["FR5 · verbinding",fr5.links],["FR5 · programma",fr5.program+" · "+fr5.loaded]);
  }
  let message = fr5 ? fr5.title+" · EI hoog, SI en ACT laag. Geen bewegingsvrijgave." : cabinet.message;
  if (ok && cabinet.phase !== "conflict") {
    if (field && cell.eiTest?.phase === "uncertain") message = "EI-proef onbevestigd. Geen tweede opdracht.";
    else if (model && pulse?.phase === "uncertain") message = "Puls onbevestigd. Geen nieuwe opdracht.";
    else if (model && cell.doorPhase === "locking") message = "Wacht op S1. Reset en Start blijven geblokkeerd.";
    else if (model && cell.doorPhase === "relocked") message = "S1 en S2 terug. Afzonderlijke reset nodig.";
    else if (model && snapshot.machine?.running) message = snapshot.controller?.cycleStop === "running"
      ? "Stop na cyclus gevraagd. Het huidige product wordt afgemaakt." : "Productie loopt in de simulator.";
    else if (model && stage === "cycleComplete") message = "Cyclus afgerond. Controller afzonderlijk afsluiten.";
    else if (model && stage === "returnsStable") message = "SI en ACT uit. Robotvoeding afzonderlijk uitschakelen.";
    else if (model && cell.doorPhase === "closed") message = "Controller afgesloten. K1 uit. Eén afzonderlijke toegangsaanvraag beschikbaar.";
    else if (model && cell.powerAllowed) message = "EI bevestigd. Robotvoeding aan is een aparte opdracht.";
    else if (model && cell.wielandStart?.phase === "available") message = "EI en K1 aan. Wieland Start is een aparte opdracht.";
    else if (model && cell.startAllowed) message = "SI en ACT aan. Start productie is een aparte opdracht.";
  }
  if (detail?.issue && cabinet.phase==="siAct" && message===cabinet.message) message=detail.issue;
  return {source:model?"model":"field", phase:cabinet.phase, message,items,
    ...(fr5?{fr5}:{}),
    samples:field ? [cell.m31?.measuredAt,w.measuredAt] : undefined,
    stop: ["resetPulse","startPulse"].includes(cabinet.phase) ? "Puls actief." : detail?.text ?? stop.message,
    reset:field ? resetReceipt(cell.eiTest) : [],
    production:{phase:production.phase,product:production.product,target:production.target,
      observed:production.observedProduct,program:production.program,sections:production.sections},
    changes:field ? changes?.recent() || [] : []};
}
