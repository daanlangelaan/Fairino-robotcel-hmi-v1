// Read-only N9 observations and an explicit R2 simulation adapter.
// No field transport or write address. A snapshot never grants permission.
import { cabinet as C, inputs as I, outputs as O } from "./m31-map.generated.mjs";
import { n9DiagnosticCrc } from "./wieland-profile.mjs";

// Exact observed process image for a *separate* electrical stop. Nothing
// here authorizes a command. All other coils, including access, lamp,
// unassigned and pulse outputs, must be low. DO16 must be high.
const processMask=[O.DO_GRIPPER_CLOSE,O.DO_CLAMP_CLOSE,O.DO_CHECK_VALVE_2_FEED,
  O.DO_CHECK_VALVE_PRESS,O.DO_CHECK_VALVE_FEED,O.DO_GLUE_TRIGGER].reduce((n,i)=>n|(1<<i),0);
export const validProcessImage=n=>Number.isSafeInteger(n) && n>=0 && n<=65535 && (n & processMask)===n;
export function stopProcessImage(bank) {
  if(!Array.isArray(bank) || bank.length!==16 || bank[C.DO_ROBOT_POWER]!==true ||
      !Array.from(bank).every(v=>typeof v==="boolean"))return null;
  const n=bank.reduce((bits,v,i)=>v && i!==C.DO_ROBOT_POWER ? bits|(1<<i) : bits,0);
  return validProcessImage(n)?n:null;
}
export const processChannels=n=>validProcessImage(n) ?
  Array.from({length:16},(_,i)=>i).filter(i=>n&(1<<i)).map(i=>"DO"+(i+1)).join(", ") : "";

const bits = ["fault", "alive", "resetInput", "s0Ok", "resetReleased", "startLowSeen",
  "stopLatched", "stopEcho", "activeLocked", "passiveClosed", "access", "unlockCommand",
  "ei", "si", "act", "resetRequired"];
const bit = (word, index) => Boolean(word & (1 << index));
const bool = v => typeof v === "boolean";
const word = v => Number.isInteger(v) && v >= 0 && v <= 65535;
const list = (v, size, test) => Array.isArray(v) && v.length === size && Array.from(v).every(test);
const ageOk = (sample, now) => Number.isFinite(sample?.measuredAt)
  && now >= sample.measuredAt && now - sample.measuredAt < 1500;

export function n9Cabinet(cell, now = Date.now()) {
  const m = cell?.m31, w = cell?.wieland, simulated = cell?.simulated === true;
  const issues = [];
  const result = (phase, message, signals = {}) => ({phase, message, signals, issues});
  const bad = (condition, text) => { if (condition) issues.push(text); };
  bad(m?.connected !== true || (!simulated && !ageOk(m, now)), "Geen actuele M31-meting.");
  bad(w?.connected !== true || (!simulated && !ageOk(w, now)), "Geen actuele Wieland-meting.");
  bad(w?.crc !== n9DiagnosticCrc, "N9-projectidentiteit ontbreekt of wijkt af.");
  bad(!list(m?.doReadback,16,bool) || !list(m?.di,32,bool), "M31-terugmelding onvolledig.");
  bad(!word(w?.inputWord) || !word(w?.outputByte) || w.outputByte > 255 || !word(w?.eventCounter)
    || bits.some(key => !(simulated && key === "alive") && !bool(w?.[key])), "N9-signalen onvolledig.");
  if (!simulated) {
    bad(!list(m?.health,4,(v,i) => v === (i === 0 ? 1 : 0)), "M31-modulecontrole ontbreekt of wijkt af.");
    bad(!list(w?.rawWords,4,word) || bits.some((key,i) => w[key] !== bit(w.rawWords[0],i))
      || w.rawWords[1] !== w.eventCounter || w.rawWords[2] !== w.inputWord
      || (w.rawWords[3] & 255) !== w.outputByte, "N9-registers ontbreken of passen niet bij de signalen.");
  }
  if (issues.length) return result("unknown",issues.join(" "));

  const d = m.doReadback;
  const s = {
    ...Object.fromEntries(bits.filter(k => bool(w[k])).map(k => [k,w[k]])),
    eventCounter:w.eventCounter, do11:d[C.DO_ACCESS_REQUEST], do12:d[C.DO_NEW_START],
    do14:d[C.DO_MONITORED_RESET], do16:d[C.DO_ROBOT_POWER], di12:m.di[I.DI_AIR_PRESSURE_OK],
    ...Object.fromEntries(Array.from({length:9},(_,i) => ["i" + (i + 7), bit(w.inputWord,i + 6)])),
  };
  const show = (phase, text) => result(phase,text,s);
  bad(w.fault, "Wieland meldt een fout.");
  bad(!w.s0Ok, "Noodstop niet vrij gemeld.");
  bad(w.stopEcho && (w.access || w.unlockCommand), "Stopaanvraag en I8 of KU tegelijk waargenomen.");
  bad(w.unlockCommand && !w.access, "KU hoog zonder I8.");
  bad((s.i7 || s.do14) && (s.i9 || s.do12), "Reset en Start overlappen.");
  bad((s.i7 || s.i9) && (w.access || w.unlockCommand || w.stopEcho), "Puls tijdens toegang of stopaanvraag.");
  bad((w.si || w.act) && (!w.ei || !w.activeLocked || !w.passiveClosed || w.unlockCommand),
    "SI of ACT zonder volledig bevestigde EI en deuren.");
  bad(w.resetReleased && w.resetRequired, "Resetvrijgave en reset nodig tegelijk.");
  bad(s.do14 !== s.i7 || s.i7 !== w.resetInput, "DO14 en I7 verschillen.");
  bad(s.do12 !== s.i9, "DO12 en I9 verschillen.");
  bad(s.do11 !== s.i8 || s.i8 !== w.access, "DO11 en I8 verschillen.");
  bad([w.ei,w.si,w.act,w.unlockCommand].some((v,i) => bit(w.outputByte,2*i) !== v),
    "EI, SI, ACT of KU wijkt af van het uitgangsbeeld.");
  if (issues.length) return show("conflict",issues.join(" "));

  if (s.i7) return show("resetPulse","DO14 en I7 hoog. Einde van de resetpuls nog niet gezien.");
  if (s.i9) return show("startPulse","DO12 en I9 hoog. Einde van de startpuls nog niet gezien.");
  if (w.stopEcho) return show("stopRequested","Stopaanvraag hoog. Stop nog niet bevestigd.");
  if (w.si !== w.act || w.ei === s.i10 || w.si === s.i11 || w.act === s.i12
      || w.unlockCommand === s.i13 || w.act === s.i14 || w.act === s.i15)
    return show("feedbackPending","Controleer SI, ACT en de groepsretouren I10 tot en met I15.");
  if (w.unlockCommand) return show("unlockCommand","KU hoog. De werkelijke slotstand is hiermee onbekend.");
  if (w.access) return show("access","I8 hoog en KU laag. De afloop van de aanvraag is onbekend.");
  if (!w.activeLocked || !w.passiveClosed)
    return show("door","S1 gesloten en vergrendeld of S2 gesloten is nog niet bevestigd.");
  if (w.si && w.act) return show("siAct","SI en ACT hoog. Geen uitspraak over robotbeweging.");
  if (w.stopLatched) return show("stopLatched",w.resetRequired
    ? "Stopgeheugen hoog. Afzonderlijke reset nodig." : "Stopgeheugen hoog. Afloop van de stop onbekend.");
  if (w.resetRequired) return show("resetRequired",w.ei
    ? "EI hoog. De Wieland vraagt opnieuw een reset."
    : "EI laag. De Wieland vraagt een reset.");
  if (!w.ei || !w.resetReleased || !w.startLowSeen)
    return show("pending","EI, resetvrijgave en Start laag zijn nog niet alle drie bevestigd.");
  return s.do16 ? show("powerCommand","EI en DO16 hoog. K1-contactstand onbekend.")
    : show("ei","EI en resetvrijgave hoog. DO16 laag.");
}

// The following functions run only in the R2 model. They never accept an
// observed field snapshot in place of a simulated controller.
function check(ok, text) {
  if (!ok) throw Object.assign(new Error(text), {statusCode:409});
}
function healthy(sim) {
  const w = sim.w;
  return sim.n9 === true && w?.connected === true && w.s0Ok === true && w.fault === false
    && w.stopEcho === false && word(w.eventCounter) && list(sim.coils,16,bool)
    && list(sim.di,32,bool) && sim.inputs.safety_ok;
}
function resetConfirmed(sim) {
  const w = sim.w;
  return w.ei === true && w.resetReleased === true && w.startLowSeen === true
    && w.resetRequired === false && w.stopLatched === false && sim.guardsConfirmed();
}
function noPulse(sim) {
  return sim.coils[C.DO_MONITORED_RESET] === false && sim.w.resetInput === false
    && sim.coils[C.DO_NEW_START] === false && sim.w.i9 === false;
}
function modelIdle(sim,expectedSupply=false) {
  return !sim.running && sim.w.si === false && sim.w.act === false
    && sim.inputs.actuators_off_feedback && sim.di[I.DI_AIR_PRESSURE_OK]===expectedSupply
    && sim.coils.slice(0,8).every(on => !on);
}
export function n9ModelPowerAllowed(sim) {
  return !!(healthy(sim) && !sim.commands.busy && sim.commands.resetSeen
    && sim.commands.modulePulse?.phase === "observed" && !sim.coils[C.DO_ROBOT_POWER]
    && !sim.coils[C.DO_ACCESS_REQUEST] && noPulse(sim) && resetConfirmed(sim) && modelIdle(sim));
}
export function n9ModelReady(sim) {
  return !!(healthy(sim) && resetConfirmed(sim) && noPulse(sim)
    && sim.commands.modulePulse?.phase !== "uncertain" && sim.w.si && sim.w.act
    && sim.di[I.DI_AIR_PRESSURE_OK] && sim.coils[C.DO_ROBOT_POWER] && !sim.coils[C.DO_ACCESS_REQUEST]);
}

const pulseMs = 1000;
const reset = {name:"DO_MONITORED_RESET",channel:"DO14",input:"I7",signal:"resetInput"};
const start = {name:"DO_NEW_START",channel:"DO12",input:"I9",signal:"i9"};

export function n9ModelCabinet(sim, controller) {
  check(sim.n9 === true && sim.commands === controller && controller.enabled
    && typeof sim.cabinetWrite === "function", "Geen N9-simulatie.");
  let sequence = 0, pulse, monitor;
  const model = Object.create(controller);
  Object.defineProperty(model,"modulePulse",{get() {
    monitor?.();
    return pulse;
  }});

  // Existing levels and their tickets stay in CabinetController. Re-check
  // immediately at the model boundary after its asynchronous refresh.
  let current;
  model.write = async (name, value, verify) => {
    check(current?.() && healthy(sim) && noPulse(sim), "Kastopdracht vervallen.");
    if (name === "DO_ROBOT_POWER") {
      check(value === true && resetConfirmed(sim) && idle() && !sim.coils[C.DO_ROBOT_POWER],
        "EI en resetvrijgave ontbreken vóór K1.");
    } else {
      check(name === "DO_ACCESS_REQUEST" && idle()
        && (value ? sim.guardsConfirmed() && sim.doorAvailable() : sim.canLock() && sim.w.unlockCommand),
        "Deurvoorwaarden gewijzigd.");
    }
    await controller.write(name,value,verify);
  };
  const idle = () => modelIdle(sim);
  async function trigger(spec, connected) {
    const {w,coils} = sim, counter = w.eventCounter, k1 = coils[C.DO_ROBOT_POWER];
    const isReset = spec === reset, other = isReset ? start : reset;
    const supply=isReset?false:sim.inputs.air_pressure_ok;
    check(typeof supply==="boolean" && modelIdle(sim,supply) && !coils[C.DO_ACCESS_REQUEST] && sim.guardsConfirmed(), "Controleer de cel en de uitgangen.");
    if (isReset) {
      check(w.resetRequired && !w.resetReleased && sim.canReset(), "Geen actuele resetaanvraag.");
    } else {
      check(model.resetSeen && sim.startAttempt?.valid() && sim.startConditions(), "Geen afzonderlijke Wieland Start.");
    }
    model.resetSeen = false;
    model.access?.invalidate();
    const meta = {channel:spec.channel,input:spec.input,widthMs:pulseMs,count:1,sequence:++sequence};
    const valid = () => connected() && healthy(sim) && w === sim.w && coils === sim.coils
      && w.eventCounter === counter && coils[C.DO_ROBOT_POWER] === k1 && !coils[C.DO_ACCESS_REQUEST]
      && sim.guardsConfirmed();
    let interrupted = false;
    try {
      // Trigger one simulated one-shot. Both edges are generated by the
      // virtual module. Neither invokes the HMI write/cleanup path.
      sim.cabinetWrite(spec.name,true);
      pulse = Object.freeze({...meta,phase:"high"});
      monitor = () => {
        if (!valid() || !modelIdle(sim,supply) || !coils[C[spec.name]] || w[spec.signal] !== true
            || coils[C[other.name]] || w[other.signal] !== false
            || !(isReset ? sim.resetInProgress && sim.canReset()
              : sim.startAttempt?.valid() && resetConfirmed(sim))) interrupted = true;
      };
      try {
        monitor();
        await model.sleep(pulseMs);
        monitor();
      } finally {
        monitor = undefined;
        sim.cabinetWrite(spec.name,false);
      }
      check(!interrupted && valid() && noPulse(sim) && resetConfirmed(sim)
        && (isReset ? idle() : sim.startAttempt?.valid() && w.si === true && w.act === true && sim.di[I.DI_AIR_PRESSURE_OK]===supply),
        isReset ? "I7, EI of resetvrijgave onbevestigd." : "I9, SI of ACT onbevestigd.");
      model.resetSeen = isReset;
      pulse = Object.freeze({...meta,phase:"observed"});
    } catch (error) {
      pulse = Object.freeze({...meta,phase:"uncertain"});
      model.resetSeen = false;
      throw error;
    }
  }

  model.issue = async (command,ticket,connected = () => true,program) => {
    check(!model.busy && model.enabled && sim.commands === model && connected()
      && healthy(sim) && noPulse(sim), "Kastopdracht bezet, vervallen of onderbroken.");
    check(pulse?.phase !== "uncertain", "Modulepuls onbevestigd. Geen automatische herhaling.");
    const spec = command === "reset" ? reset : command === "newStart" ? start : null;
    if (spec) {
      model.busy = true;
      try { return await trigger(spec,connected); }
      finally { model.busy = false; }
    }
    if (command === "power") {
      check(n9ModelPowerAllowed(sim), "Bevestig eerst de reset en EI vóór K1.");
    } else if (command === "access") {
      check(idle() && sim.guardsConfirmed() && sim.doorAvailable(), "Toegang niet bevestigd.");
    } else if (command === "lock") {
      check(idle() && sim.lockRequestAllowed, "Vergrendeling niet bevestigd.");
    } else check(command === "powerOff", "Geen N9-modelopdracht.");
    const counter = sim.w.eventCounter;
    current = () => connected() && sim.w.eventCounter === counter;
    try { return await controller.issue.call(model,command,ticket,connected,program); }
    finally { current = undefined; }
  };
  return model;
}
