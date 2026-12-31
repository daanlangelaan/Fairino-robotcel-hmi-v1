import { fieldSupply } from "./service-observations.mjs";
import {checks as r37Initial} from "./r37-reference.generated.mjs";
import { renderChannels, rows, node, bit, recordChange } from "./io-channels.mjs";
import { cabinet as C, inputs as I } from "./m31-map.generated.mjs";
import { cycle, initialChecks, productRoute, selectStock } from "./r2-cycle.mjs";
import { powerIndication, powerText, offExplanation, releaseStopIndication, n8StopAccessWarning } from "./power-indication.mjs";
import { n9Cabinet, stopProcessImage, processChannels } from "./n9-cabinet.mjs";
import {source as allSource, reference as allSteps} from "./r37-all.generated.mjs";
import { r36Program, r37AllProgram, matchesLoadedProgram,automaticProgram } from "./r36-product.mjs";
import { n9DiagnosticCrc } from "./wieland-profile.mjs";

const el = id => document.getElementById(id);
function renderSupply(snapshot) {
  const m = snapshot?.cell?.m31;
  const mock = snapshot?.mode === "mock" && snapshot.cell?.simulated === true;
  const valid = m?.connected && (mock || (snapshot?.mode === "modbus" && Number.isFinite(m.measuredAt)))
    && m.di?.length === 32 && Array.from(m.di).every(v => typeof v === "boolean");
  const field = fieldSupply(snapshot);
  const filters = valid && Array.from({length:6}, (_, i) => i + 1)
    .filter(n => m.di[I["DI_FILTER_DISPENSER_" + n + "_PRESENT"]]);
  const v1 = valid && m.di[I.DI_CHECK_VALVE_PICK_PRESENT];
  const v2 = valid && m.di[I.DI_CHECK_VALVE_2_STOCK_PRESENT];
  el("filterSupply").textContent = field ? field.filters : "Filters · " + (!valid ? "—" : filters.join(", ") || "geen gemeld");
  el("valveSupply").textContent = field ? field.valves : !valid ? "Keerkleppen · —"
    : "Klep 1 " + (v1 ? "op pakpositie" : "afwezig") + " · Klep 2 " + (v2 ? "op voorraad" : "afwezig");
  el("dryingPosition").textContent = field ? field.queue : "Droogpositie · " + (!valid ? "—" : m.di[I.DI_DRYING_POSITION_OCCUPIED] ? "bezet" : "vrij");
  // Only the active controller can identify a latched selection. The stock
  // inputs can clear during a pick and must never change the displayed job.
  const selected = mock && snapshot.r2?.selection;
  el("cycleMode").textContent = !snapshot ? "—" : snapshot.machine?.running
    ? selected ? "F" + selected.filter + "V" + selected.valve : "Cyclus actief"
    : !valid || field ? "Voorraad onbekend" : !filters.length || !(v1 || v2) ? "Materiaal ontbreekt"
    : !mock && !snapshot.connected ? "Modbus onbekend" : snapshot.cell.startAllowed ? "Gereed" : "Geen cyclus gemeld";
}
// The reference selector never calls submit or changes the live route.
const referenceStep = el("vmStep");
const referenceRoute = el("vmRoute");
const channelId = ({ output, addr }) => output ? "DO" + (addr + 1)
  : addr < 16 ? "DI" + (addr + 1) : "Uitbr. DI" + (addr - 15);
let referenceRows = [];
let referenceSteps, calculatorRoute;
for(const [id,steps] of Object.entries(allSteps)) {
  node("option", "R3.7 · "+id+" · "+steps.length+" stappen",referenceRoute).value="ALL/"+id;
}
function chooseReference() {
  calculatorRoute=referenceRoute.value.slice(4);
  referenceSteps=allSteps[calculatorRoute];
  referenceStep.replaceChildren();
  for (const [i, step] of referenceSteps.entries()) {
    node("option", (i + 1) + " · " + step.label, referenceStep).value = String(i + 1);
  }
  el("vmSource").textContent="R3.7 · "+allSource.table+" · Ontwerpwaarden per stap. De HMI verstuurt geen opdracht.";
  referenceStep.value = "1";
  showReference();
}
function showReference() {
  const i = Number(referenceStep.value) - 1;
  const step = referenceSteps[i];
  const vm=step;
  if (!step || !vm) return;
  const seconds = t => t.toFixed(3).replace(".", ",") + " s";
  el("vmTarget").textContent=step.path || "Stilstand · "+step.hold+" ms";
  if (calculatorRoute && step.overlap) {
    const leg=step.path.split(" → ").findIndex(m=>m.endsWith(" "+step.overlap.point))+1;
    el("vmTarget").textContent += " · Overlap in het model bij beweging "+leg+" ("+step.overlap.part+")";
  }
  if (calculatorRoute && Number.isFinite(step.gapMm)) {
    el("vmTarget").textContent += " · Onvoldoende speling in het model · "+
      step.gapMm.toFixed(3).replace(".",",")+" mm bij 0,20 mm vereist";
  }
  const checks = new Set();
  let event = 0;
  function describe(action) {
    if (action.waitMs) return "Wacht "+action.waitMs+" ms";
    if (action.event) return "Virtueel · " + action.event;
    if (action.signal) checks.add(action.signal);
    const channel = rows.find(row => row.signal === (action.output || action.signal));
    return channelId(channel) + "=" + Number(action.value)
      + (action.output && vm.times ? " (" + seconds(vm.times[event++]) + ")" : "");
  }
  const before = i === 0 ? r37Initial.concat(step.before) : step.before;
  if (i===0) {
    const filter=calculatorRoute[1], valve=Number(calculatorRoute[3]);
    checks.add("DI_FILTER_DISPENSER_" + filter + "_PRESENT");
    checks.add(valve === 1 ? "DI_CHECK_VALVE_PICK_PRESENT" : "DI_CHECK_VALVE_2_STOCK_PRESENT");
  }
  for (const [id, phase, actions] of [["vmBefore", "Voor", before], ["vmAfter", "Na", step.after]]) {
    el(id).textContent = actions.length ? phase + " · " + actions.map(describe).join(" → ") : "";
  }
  const table = el("vmSignals");
  table.replaceChildren();
  referenceRows = rows.filter(r => r.output ? r.addr < 8 && r.signal : checks.has(r.signal)).map(r => {
    const tr = node("tr", "", table);
    node("td", channelId(r) + " · " + r.label, tr);
    for (const sample of [vm.during, vm.end]) {
      const mask = r.output ? sample.do_mask : sample.di_mask;
      node("td", String((mask >> r.addr) & 1), tr);
    }
    return { channel: r, current: node("td", "—", tr) };
  });
}
let referencePinned = false;
referenceStep.onchange = () => { referencePinned=true; showReference(); };
referenceRoute.onchange = () => { referencePinned=true; chooseReference(); };
referenceRoute.value = "ALL/F1V1";
chooseReference();

function renderReference(m, simulated, running) {
  const valid = m.connected === true && (simulated || Number.isFinite(m.measuredAt))
    && m.di?.length === 32 && m.doReadback?.length === 16
    && m.di.concat(m.doReadback).every(v => typeof v === "boolean");
  el("vmCurrent").textContent = simulated ? "HMI-simulatie nu" : "M31 nu";
  const product = valid && !running && selectStock(m.di);
  el("routeStock").textContent = !valid ? "Voorraad onbekend" : running ? "Cyclus actief · voorraadkeuze staat vast"
    : !product ? "Geen combinatie van filter en keerklep bevestigd"
    : "Eerste combinatie bij een lege keuzehistorie · filter " + product.filter + " · keerklep " + product.valve;
  el("vmSample").textContent = !valid ? "Geen actuele meting" : simulated
    ? "Huidige waarden uit de HMI-simulatie" : "M31 · " + new Date(m.measuredAt).toLocaleTimeString("nl-NL")
      + " · Momentopname, geen bevestiging van een uitgevoerde stap.";
  for (const { channel, current } of referenceRows) {
    const data = channel.output ? m.doReadback : m.di;
    current.textContent = valid ? String(Number(data[channel.addr])) : "—";
  }
}
const expectedInputs = new Map(initialChecks.map(({signal,value}) => [signal,value]));
// Show the existing recipe checks next to the actual M31 inputs. This
// comparison is informational and does not change any cabinet permissions.
function renderProcessFeedback(m, running) {
  const info = el("processFeedback");
  const valid = m.connected && m.di?.length === 32 && m.doReadback?.length === 16
    && m.di.concat(m.doReadback).every(v => typeof v === "boolean");
  const idle = valid && !running;
  const mismatch = [];
  for (const {row,addr,output,signal} of rows) {
    const expected = output ? (addr < 8 && signal ? false : undefined)
      : expectedInputs.get(signal);
    const actual = output ? m.doReadback?.[addr] : m.di?.[addr];
    const differs = idle && expected !== undefined && expected !== actual;
    row.dataset.expected = differs ? String(Number(expected)) : "";
    if (differs) mismatch.push((output ? "DO" : "DI") + (addr+1));
  }
  info.hidden = !idle;
  if (!idle) {
    info.textContent = "";
    return;
  }
  const summary = mismatch.length ? "Afwijkend van R2-beginstand · " + mismatch.join(", ")
    : "Terugmeldingen komen overeen met de R2-beginstand";
  info.textContent = summary + (selectStock(m.di) ? "" : " · Geen combinatie van filter en keerklep bevestigd")
    + " · Alleen diagnose";
}

const diagnostics = {
  activeLocked: "S1 · Actieve deur vergrendeld", passiveClosed: "S2 · Passieve deur dicht",
  resetInput: "I7 · reset via K3",
  s0Ok: "S0 · noodstop vrij", access: "I8 · aanvraag", unlockCommand: "KU-opdracht",
  ei: "EI · vrijgave noodstopketen", si: "SI · vrijgave beveiligingsstop robot",
  act: "ACT · opdracht actuatorvoeding en ontluchtingsventielen", resetRequired: "Reset nodig", fault: "Diagnosefout",
};

// Only show results actually supplied by the pinned diagnostic profile.
const sequence = {
  resetReleased: "Resetvrijgave [4]",
  startLowSeen: "I9 laag gezien tijdens resetvrijgave [5]",
  stopEcho: "b7 · echo stopaanvraag",
  stopLatched: "b6 · stopgeheugen",
};
const returns = ["I9 · start nu", "I10 · retour EI", "I11 · retour SI", "I12 · retour ACT",
  "I13 · retour KU", "I14 · dump A", "I15 · dump B"];

// These are Wieland commands. In particular SI=0 can coincide with both
// FAIRINO safety-stop flags at 1. Never derive robot state or pressure here.
function wielandCommands(w) {
  const level = key => w.connected === true && typeof w[key] === "boolean" ? (w[key] ? "aan" : "uit") : "—";
  return "Wieland-opdrachten · SI (vrijgave beveiligingsstop) " + level("si")
    + " · ACT (actuatorvoeding) " + level("act");
}
const diag = [
  ...Object.entries(diagnostics),
  ...Object.entries(sequence),
  ...returns.map((label, i) => ["i" + (9+i), label]),
].map(([name, label]) => {
  const row = node("span", label, el("wielandBits"));
  row.dataset.signal = name;
  row.hidden = Object.hasOwn(sequence, name);
  return { name, label, row, rawInput: /^i\d+$/.test(name), target: node("b", "—", row) };
});

let previousWieland;
function renderWieland(w, simulated) {
  const live = w.connected === true;
  const sample = live ? { ...w } : {};
  if (previousWieland?.crc !== sample.crc) previousWieland = undefined;
  const hasRaw = Number.isInteger(sample.inputWord) && Number.isInteger(sample.outputByte);
  if (hasRaw) returns.forEach((_, i) => { sample["i" + (9+i)] = Boolean(sample.inputWord & (1 << (8+i))); });
  const change = (name, label) => {
    const before = previousWieland?.[name], after = sample[name];
    if (before !== undefined && after !== undefined && before !== after) {
      recordChange(sample.measuredAt, "Wieland · " + label, before, after);
    }
  };
  for (const { target, row, name, label, rawInput } of diag) {
    row.hidden = (rawInput || Object.hasOwn(sequence, name)) && typeof sample[name] !== "boolean";
    bit(target, sample[name]);
    change(name, label);
  }
  change("eventCounter", "Gebeurtenisteller");
  previousWieland = live ? sample : undefined;
  const info = el("wielandStatus");
  info.textContent = !live ? (w.error || "Geen actuele Wieland-meting")
    : simulated ? "Simulatie"
    : ["Verbonden", "Gebeurtenisteller " + (sample.eventCounter ?? "—"),
       "Klok " + (typeof sample.alive === "boolean" ? Number(sample.alive) : "—"),
       "CRC op de bus " + (sample.crc?.toUpperCase() ?? "—"),
       sample.measuredAt && new Date(sample.measuredAt).toLocaleTimeString("nl-NL")].filter(Boolean).join(" · ");
  const raw = el("wielandRaw");
  raw.hidden = !hasRaw;
  raw.textContent = hasRaw ? "Register 1102 (I1–16) 0x" + sample.inputWord.toString(16).padStart(4,"0").toUpperCase()
    + " · 1103 (Q/IQ) 0x" + sample.outputByte.toString(16).padStart(2,"0").toUpperCase()
    + " · Gekoppelde kanalen kunnen als groep worden weergegeven." : "";
}

const buttons = [...document.querySelectorAll("[data-cabinet]")];
let pending = false;
const powerOnButton = buttons.find(b => b.dataset.cabinet === "power");
const powerOffButton = buttons.find(b => b.dataset.cabinet === "powerOff");
// The N9 service issues a separate local choice for each action. Never use
// a diagnosis, model, older cabinet ticket or EI-trial offer in its place.
const n9Steps = {
  cold:["resetRequired",false,"reset","access"],
  openCold:["unlockCommand",false,"lock"],
  ei:["ei",false,"power"],
  powered:["powerCommand",true,"newStart","powerOff"],
  released:["siAct",true,"releaseStop"],
  held:["stopLatched",true,"reset","powerOff","access"],
  openAttended:["unlockCommand",true,"lock"],
  offAfterStop:["stopLatched",false,"access","reset"],
  openMaintenance:["unlockCommand",false,"lock"],
  relocked:["stopLatched",false,"reset"],
};
const n9Questions = {
  reset:"Reset Wieland aanvragen met één puls op DO14? EI kan inschakelen. K1 blijft in de huidige stand. Controleer dat de cel vrij is.",
  power:"Robotvoeding via K1 inschakelen? Controleer dat beweging ook bij opstarten onafhankelijk is verhinderd. Er volgt geen startopdracht.",
  newStart:"Wieland Start aanvragen met één puls op DO12? SI en ACT kunnen inschakelen. Controleer de hele cel en de onafhankelijke blokkering van robot en pneumatiek. Er volgt geen productiestart.",
  releaseStop:"SI en ACT uit aanvragen? EI en K1 blijven aan. De deur blijft vergrendeld. Dit is een gewone stop.",
  powerOff:"De K1-opdracht intrekken? Bevestig alleen als de controller uit en onafhankelijk geborgd is. De contactstand van K1 is onbekend.",
  access:"Toegang aanvragen? De deur kan ontgrendelen. Controleer stilstand, restenergie en de vrije ruimte bij het slot. De aanvraag blijft actief.",
  lock:"Beide deuren handmatig gesloten en de gevarenzone vrij, ook van handen en armen? Bevestig alleen dan het intrekken van DO11. Het slot kan ook bij later sluiten vergrendelen. Geen reset of start.",
};
// A relay request is always narrower than a cabinet session. A contradictory
// or incomplete relay flag must never fall back to ordinary permissions.
function relayProfile(op) {
  return op?.n9Relay!==undefined && op.n9Relay!==false
    || op?.relayState!==undefined && op.relayState!=="inactive";
}
let n9Mode=false, n9Press, n9Expiry, n9Confirming=false, n9Poll;
let n9Offers=new Map();
const spentN9=new Set();

function closeN9Choices() {
  clearTimeout(n9Expiry);
  n9Offers.clear();
  if (n9Press) n9Press=false;
  n9Poll?.();
  buttons.forEach(b=>b.disabled=true);
}

// Only a previously confirmed interpreter end may leave exactly one
// HMI_STOP_REQ high while selected cabinet actions remain available.
function n9RequestBits(coils,held) {
  if (!Array.isArray(coils)) return false;
  let found=false;
  for (const coil of coils) {
    if (held && coil?.name==="HMI_STOP_REQ") {
      if (found || coil.value!==true) return false;
      found=true;
    } else if (coil?.value!==false) return false;
  }
  return found===held;
}

function n9Choices(snapshot, now) {
  const {cell,capturedAt}=snapshot;
  const {n9Operation:op,m31:m,wieland:w}=cell;
  const choices=new Map();
  const held=op?.stopHeld===true, relay=relayProfile(op);
  if(relay || op?.fixture!==false || op.localWieland!==true || op.closedCellConfigured!==true)return choices;
  if (!op || !Object.hasOwn(n9Steps,op.phase) || typeof op.fixture!=="boolean"
    || op.k1Contact!==null || op.busy!==false || !op.offers || pending || document.hidden
    || snapshot.mode!=="modbus" || cell.simulated!==false || cell.diagnosticOnly!==false
    || cell.motionReleased!==false || cell.enabled!==true || cell.busy!==false
    || cell.startAllowed || cell.resetFault || cell.powerUncertain || cell.softwareStopReset?.ticket
    || Object.hasOwn(cell,"eiTest") || cell.n9Startup?.trial || cell.n9Startup?.relayPhase
    || cell.n9Startup?.resetSource || cell.resetFirst || cell.firstPower
    || cell.accessControl?.ticket || cell.wielandStart?.ticket || cell.powerOff?.ticket || cell.powerOn?.ticket
    || snapshot.capabilities?.outputTests?.enabled || snapshot.capabilities?.cellEnable?.enabled
    || snapshot.machine?.running!==false || snapshot.discreteInputs?.some(x=>x.name==="CELL_RUNNING" && x.value)
    || !n9RequestBits(snapshot.coils,held) || w?.simulated || w?.crc!==n9DiagnosticCrc
    || !Number.isSafeInteger(capturedAt) || capturedAt>now || !Number.isSafeInteger(m?.measuredAt)
    || !Number.isSafeInteger(w.measuredAt) || Math.max(m.measuredAt,w.measuredAt)>capturedAt
    || w.eventCounter!==op.counter || w.diagnosticWord!==0xffff || w.rawWords?.[3]!==w.outputByte)
    return choices;
  const cabinet=n9Cabinet(cell,now);
  const [phase,powered,...actions]=n9Steps[op.phase];
  const open=phase==="unlockCommand";
  const service=op.guardedAir===true && op.fixture===false && op.localWieland===true &&
    !op.powerOnly && !op.n9Relay && !op.virtualPressure && !relay;
  const supplied=service || (op.fixture===true && op.virtualPressure===true && !op.localWieland && !op.powerOnly && !relay);
  const air=m?.di?.[I.DI_AIR_PRESSURE_OK];
  const localStop=op.phase==="released" && ((op.upstreamStop===true && op.localWieland===true &&
    op.fixture===false && !op.powerOnly && !op.n9Relay && !op.virtualPressure && !relay) ||
    (supplied && op.valveSession===true));
  const image=localStop ? stopProcessImage(m?.doReadback) : 0;
  if(localStop && (image===null || op.processImage!==image || !Number.isSafeInteger(op.processRevision)))return choices;
  if (cabinet.phase!==phase || w.stopEcho || w.stopLatched!==["held","offAfterStop","openMaintenance","openAttended","relocked"].includes(op.phase)
    || w.ei!==!["cold","openCold"].includes(op.phase) || w.resetRequired!==["resetRequired","stopLatched"].includes(phase)
    || w.resetReleased!==["ei","powerCommand","siAct"].includes(phase) || w.startLowSeen!==w.resetReleased
    || !w.passiveClosed || w.activeLocked===open || w.access!==open || w.unlockCommand!==open
    || w.resetInput || (w.inputWord & 0x100)
    || typeof air!=="boolean" || (air && !supplied && !localStop)
    || (!localStop && m.doReadback.some((v,i)=>v!==(i===C.DO_ACCESS_REQUEST ? open : i===C.DO_ROBOT_POWER && powered))))
    return choices;
  for (const action of actions) {
    const attended=service && op.valveSession===false && air && !held && !op.programControl &&
      !op.supplyLost && !op.processIssue && w.stopIdle===true &&
      (op.phase==="held" && ["access","reset"].includes(action) && op.processImage===0 ||
       op.phase==="openAttended" && action==="lock");
    if (service && !attended && !["powered","released"].includes(op.phase))continue;
    if (localStop && action!=="releaseStop") continue;
    if (supplied && !attended && (op.phase==="held" || (op.phase==="powered" ? action!=="newStart" || !air
      : air && action!=="releaseStop"))) continue;
    if (held && !["releaseStop","powerOff","access","lock"].includes(action)) continue;
    const offer=op.offers[action];
    if (cell.permitted?.[action]!==true || offer?.action!==action || offer.phase!==op.phase
      || offer.counter!==op.counter || typeof offer.ticket!=="string" || !offer.ticket.trim()
      || spentN9.has(offer.ticket)) continue;
    if(localStop && (offer.processImage!==image || offer.processRevision!==op.processRevision))continue;
    const previous=n9Offers.get(action);
    const localWieland=op.localWieland===true;
    const supply=op.powerOnly===true || localWieland;
    if(supply && (relay || op.fixture || !(["reset","power","powerOff"].includes(action) ||
      localWieland && !op.powerOnly && (["newStart","releaseStop"].includes(action) ||
        attended || (op.doorBound===true && !service && !air && !powered && !op.programControl && ["access","lock"].includes(action))))))continue;
    const same=previous && previous.service===service && previous.held===held && previous.relay===relay && previous.supply===supply && previous.localWieland===localWieland
      && previous.image===image && previous.revision===op.processRevision && previous.custody===op.custodyRevision
      && previous.ticket===offer.ticket && previous.phase===op.phase
      && previous.counter===op.counter && previous.fixture===op.fixture &&
      previous.at<=capturedAt && previous.m<=m.measuredAt && previous.w<=w.measuredAt;
    choices.set(action,Object.assign(same ? previous : {},{action,held,relay,supply,localWieland,service,ticket:offer.ticket,image,revision:op.processRevision,custody:op.custodyRevision,
      counter:op.counter,phase:op.phase,fixture:op.fixture,at:capturedAt,m:m.measuredAt,w:w.measuredAt,
      expires:Math.min(m.measuredAt,w.measuredAt)+1500}));
  }
  return choices;
}

// Cycle stop belongs to app.js. The idle interpreter has its own server
// ticket. Neither consumes or reuses a cabinet offer.
let n9Program, n9ProgramPress, n9ProgramExpiry, n9ProgramPoll;
const endedN9=new Set();
function clearN9Program() {
  clearTimeout(n9ProgramExpiry);
  n9Program=undefined;
  if (n9ProgramPress) n9ProgramPress=false;
  n9ProgramPoll?.();
  el("stopBtn").disabled=true;
  el("endIdleR2").hidden=el("endIdleR2").disabled=true;
}

function renderN9Program(snapshot,now) {
  const {cell,controller:r,capturedAt}=snapshot;
  const {n9Operation:op,m31:m,wieland:w}=cell;
  const power=powerIndication(snapshot,now);
  const end=el("endIdleR2"), stop=el("stopBtn");
  if (relayProfile(op) || op?.programControl!==true || op.stopHeld || op.phase!=="released" || op.busy!==false || cell.busy!==false
    || cell.diagnosticOnly!==false || cell.motionReleased!==false || cell.simulated!==false
    || typeof op.fixture!=="boolean" || op.k1Contact!==null || snapshot.mode!=="modbus"
    || cell.n9Startup?.trial || Object.hasOwn(cell,"eiTest") || snapshot.capabilities?.outputTests?.enabled
    || document.hidden || pending || !Number.isSafeInteger(capturedAt) || capturedAt>now
    || Math.max(m.measuredAt,w.measuredAt)>capturedAt || w.eventCounter!==op.counter
    || w.simulated || w.diagnosticWord!==0xffff || n9Cabinet(cell,now).phase!=="siAct"
    || w.stopEcho || w.stopLatched || power.code!=="program" || !(now<power.expires)
    || r?.programState!==2 || r.rpcConnected!==true || snapshot.connected!==true)
    return clearN9Program();
  const offer=r.programEnd;
  const finish=r.cycleStop==="idle" && n9RequestBits(snapshot.coils,true) && snapshot.machine?.running===false &&
    snapshot.discreteInputs?.some(x=>x.name==="CELL_RUNNING" && x.value===false) &&
    r.luaHeartbeatFresh===true && typeof offer?.ticket==="string" && offer.ticket.trim() &&
    !endedN9.has(offer.ticket) && typeof offer.program==="string" && offer.program.trim() &&
    r.loadedProgramKnown===true && r.loadedProgram===offer.program && r.programMatches===true;
  const cycle=op.stopAfterCycle===true && !r.cycleStop && n9RequestBits(snapshot.coils,false);
  if (!cycle && !finish) return clearN9Program();
  const ticket=finish ? offer.ticket : null, program=finish ? offer.program : null;
  const same=n9Program && n9Program.ticket===ticket && n9Program.program===program &&
    n9Program.counter===op.counter && n9Program.fixture===op.fixture &&
    n9Program.at<=capturedAt && n9Program.m<=m.measuredAt && n9Program.w<=w.measuredAt;
  const expires=Math.min(power.expires,w.measuredAt+1500);
  n9Program=Object.assign(same ? n9Program : {},{ticket,program,fixture:op.fixture,
    counter:op.counter,at:capturedAt,m:m.measuredAt,w:w.measuredAt,expires});
  clearTimeout(n9ProgramExpiry);
  n9ProgramExpiry=setTimeout(clearN9Program,expires-now);
  n9ProgramExpiry.unref?.();
  n9ProgramPoll?.();
  stop.disabled=!cycle || n9Confirming || n9Program.requested===true;
  const label=[r37AllProgram,automaticProgram].some(p=>matchesLoadedProgram(program,p)) ? "R3.7" : program===r36Program || program==="/fruser/"+r36Program ? "R3.6" : "R2";
  end.textContent=label+"-programma stoppen";
  end.hidden=!finish;
  end.disabled=!finish || n9Confirming;
  if (finish) powerOffButton.hidden=true;
  el("cellHint").textContent=(op.fixture ? "SIMULATIE · N9 · " : "N9 · ")+(finish
    ? "Cyclus in rust. Beëindig "+label+" afzonderlijk. K1 blijft aan."
    : "Stop na cyclus vraagt het programma het huidige product af te maken.");
}

function bindN9Program(submit) {
  const stop=el("stopBtn"), end=el("endIdleR2");
  function press(button,ev) {
    n9ProgramPress=n9Mode && ev?.isTrusted && !ev.repeat && !button.disabled && !button.hidden
      && (ev.button===0 || ev.key==="Enter" || ev.key===" ") && n9Program
      ? {button,offer:n9Program,at:Date.now()} : undefined;
  }
  function take(button,event) {
    const held=n9ProgramPress, now=Date.now();
    n9ProgramPress=undefined;
    return n9Mode && n9Program && held?.offer===n9Program && held.button===button && !pending &&
      !n9Confirming && !button.disabled && !button.hidden && !document.hidden && event?.isTrusted &&
      !(event.detail>1) && now>=held.at && now-held.at<1500 && now<n9Program.expires;
  }
  stop.onpointerdown=event=>press(stop,event);
  stop.onkeydown=event=>{
    if (!["Enter"," "].includes(event.key)) return;
    if (event.repeat && n9Mode) event.preventDefault();
    press(stop,event);
  };
  stop.onblur=stop.onpointercancel=()=>{n9ProgramPress=undefined;};
  // This guard only vetoes a stale or duplicate gesture. The standard
  // listener is still the sole sender of {command:"stop"}.
  stop.addEventListener?.("click",event=>{
    if (!n9Mode && n9ProgramPress===undefined) return;
    if (!take(stop,event) || n9Program.ticket!==null || n9Program.requested) {
      event.preventDefault();
      event.stopImmediatePropagation();
      return;
    }
    n9Program.requested=true;
    stop.disabled=true;
  },true);
  return {
    press:event=>press(end,event),
    cancel:()=>{n9ProgramPress=undefined;},
    finish:async event=>{
      if (!take(end,event) || !n9Program.ticket) return;
      const offer=n9Program;
      end.disabled=n9Confirming=true;
      clearTimeout(n9ProgramExpiry);
      try {
        const label=[r37AllProgram,automaticProgram].some(p=>matchesLoadedProgram(offer.program,p)) ? "R3.7" : offer.program===r36Program || offer.program==="/fruser/"+r36Program ? "R3.6" : "R2";
        if (!window.confirm((offer.fixture ? "SIMULATIE · " : "")+
          "Het wachtende "+label+"-programma beëindigen? De HMI stuurt geen opdracht naar K1, de Wieland of het slot.")) return;
        const accepted=Date.now();
        if (n9Program!==offer || document.hidden) return;
        const current=await new Promise(resolve=>{
          const done=ok=>{clearTimeout(timer);n9ProgramPoll=undefined;resolve(ok);};
          const timer=setTimeout(()=>done(false),1500);
          n9ProgramPoll=()=>{
            if (!n9Mode || n9Program!==offer || document.hidden) done(false);
            else if (offer.at>accepted && offer.m>=accepted && offer.w>=accepted) done(true);
          };
        });
        const at=Date.now();
        if (!current || n9Program!==offer || !n9Mode || pending || document.hidden ||
          at<accepted || at-accepted>=1500 || at>=offer.expires) {
          el("cellError").textContent="Programmabevestiging vervallen. Geen opdracht verzonden.";
          return;
        }
        endedN9.add(offer.ticket);
        clearN9Program();
        return await submit("/api/program/end",{confirmed:true,ticket:offer.ticket,program:offer.program});
      } finally { n9Confirming=false; }
    },
  };
}

function renderN9Choices(snapshot,locking) {
  const {cell}=snapshot;
  const {n9Operation:op,m31:m,wieland:w}=cell;
  const now=Date.now();
  clearTimeout(n9Expiry);
  n9Offers=n9Choices(snapshot,now);
  if (n9Press && n9Offers.get(n9Press.choice.action)!==n9Press.choice) n9Press=false;
  n9Poll?.();
  const label=op?.guardedAir?"Onderhoud · lokaal toezicht actief":"Onderhoud";
  el("cellMode").textContent="FAIRINO FR5 · R37";
  const high=m.connected===true && Number.isSafeInteger(m.measuredAt) && m.measuredAt<=now
    && now-m.measuredAt<1500 ? m.doReadback?.[C.DO_ROBOT_POWER] : undefined;
  powerOnButton.hidden=!op?.powerOnly && high===true;
  powerOffButton.hidden=!op?.powerOnly && high!==true;
  powerOnButton.textContent=high===undefined ? "Robotvoeding · onbekend" : "Robotvoeding aan";
  powerOffButton.textContent="Robotvoeding uit";
  el("powerStatus").hidden=false;
  el("powerStatus").dataset.code="unknown";
  el("powerStatus").textContent="DO16 "+
    (high===true ? "hoog" : high===false ? "laag" : "onbekend")+" · K1-contactstand onbekend";
  el("powerOffStatus").hidden=true;
  for (const b of buttons) {
    const action=b.dataset.cabinet;
    if (action==="releaseStop") {
      b.hidden=op?.phase!=="released";
      b.textContent=op?.localWieland ? "Wieland Stop" : "SI en ACT uit";
    }
    else if (action==="lock") b.hidden=!locking;
    else if (action==="access") b.hidden=locking;
    else if (action!=="power" && action!=="powerOff") b.hidden=action==="clearPulses";
    b.disabled=b.hidden || n9Confirming || !n9Offers.has(action);
  }
  const lockedOut=op?.phase==="uncertain";
  el("cellHint").textContent=label+" · "+(snapshot.operations?.closed ? snapshot.interruption : lockedOut ? op.observation ? op.observation+" Bediening onbevestigd." : op.pressureIssue || "Opdracht onbevestigd. Controleer ter plaatse."
    : op?.phase==="observing" ? op.observation || "Wacht op de actuele kaststand."
    : op?.busy || pending ? "Wacht op de terugmeldingen."
    : n9Confirming ? "Bevestiging wordt gecontroleerd."
    : op?.upstreamStop && op.pressureIssue ? op.pressureIssue
    : op?.phase==="held" && n9Offers.has("access") ? "Wieland Stop bevestigd. Kies Toegang of Reset. EI en de voedingsopdracht blijven aan."
    : op?.phase==="openAttended" ? w.passiveClosed===false ? "Sluit de passieve deur eerst. DO11 blijft aangevraagd."
      : "Toegang aangevraagd. Controleer beide deuren en de slotzone vóór vergrendelen."
    : (op?.virtualPressure || op?.guardedAir) && op.phase==="powered" && cell.m31?.di?.[I.DI_AIR_PRESSURE_OK]===false
      ? "DI12 laag. Toevoerdruk OK ontbreekt voor Start."
    : (op?.virtualPressure || op?.guardedAir) && op.phase==="held"
      ? "Elektrische stop bevestigd. Cilinderdruk onbekend. Geen automatische vervolgactie."
    : (op?.virtualPressure || op?.guardedAir) && op.supplyLost
      ? "Melding Toevoerdruk OK weggevallen. Geen automatische hervatting."
    : op?.powerObservation===true ? "Voedingsopdracht teruggemeld. Alleen de verbinding met de FR5 wordt nu gevolgd."
    : n9Offers.size ? "Kies één handeling. Productie en robotbeweging blijven geblokkeerd."
    : op?.localWieland && op.station && ["powered","released"].includes(op.phase) ? op.station
    : op?.phase==="ei" && cell.restartSeconds>0 ? "Wachttijd K1 · nog "+cell.restartSeconds+" s."
    : op?.stopHeld ? "Stop na cyclus blijft gemeld. De HMI wist de aanvraag niet automatisch. Reset en Start blijven uit."
    : (op?.phase==="openCold" || op?.phase==="openMaintenance") && w.passiveClosed===false
      ? "De passieve deur is niet dicht gemeld. De toegangsaanvraag blijft staan."
    : op?.phase==="held" && high ? "SI en ACT zijn uit. EI blijft aan. Uitschakeling van de controller is nog niet bevestigd."
    : "Geen actuele bedienkeuze beschikbaar.");
  el("accessStatus").hidden=!locking;
  el("accessStatus").textContent=locking ? "S1 laag kan open of ontgrendeld betekenen. Controleer beide deuren ter plaatse." : "";
  el("wielandStartStatus").textContent=n9Offers.has("newStart") ? "Wieland Start vraagt SI en ACT aan. Geen productiestart."
    : wielandCommands(w);
  el("wielandStartStatus").dataset.fault=String(lockedOut);
  el("resetStatus").hidden=false;
  el("resetStatus").textContent=lockedOut ? "Controleer de uitgangen ter plaatse. Er volgt geen automatische herhaling."
    : w.resetRequired ? "Wieland vraagt een afzonderlijke reset." : "EI "+(w.ei ? "aan" : "uit")+".";
  el("resetStatus").dataset.fault=String(lockedOut);
  const detail=snapshot.n9?.source==="field" ? snapshot.n9.stop : "";
  el("releaseStopStatus").textContent=op?.phase==="released" ? detail || "Gewone stop laat EI en K1 aan."
    : op?.phase==="uncertain" || op?.phase==="held" ? detail || "Stopreeks onbevestigd."
    : w.stopLatched ? "Stopgeheugen hoog. Geen automatische hervatting." : "";
  el("releaseStopStatus").hidden=!el("releaseStopStatus").textContent;
  renderN9Program(snapshot,now);
  const expires=Math.min(m.measuredAt,w.measuredAt)+1500;
  const expire=()=>{
    closeN9Choices();
    el("cellHint").textContent=label+" · Geen actuele meting.";
    el("powerStatus").textContent="DO16 en K1-contactstand onbekend";
    el("releaseStopStatus").hidden=el("accessStatus").hidden=true;
    el("resetStatus").textContent=el("wielandStartStatus").textContent="Geen actuele terugmelding";
    renderWieland({connected:false},false);
  };
  if (!Number.isSafeInteger(expires) || expires<=now || !w.connected || !m.connected) expire();
  else {
    n9Expiry=setTimeout(expire,expires-now);
    n9Expiry.unref?.();
  }
}

// In the ordinary supply panel the first click only opens the question.
// The browser's native confirm() freezes all polling while the operator
// reads. Keep polling in a dialog instead. Bind the actual gesture on the
// confirmation button to the current single-use offer. Never resubmit.
function confirmSupply(first,question) {
  const {action,phase,counter}=first;
  const title={reset:"Reset Wieland",power:"Robotvoeding aan",powerOff:"Robotvoeding uit",
    newStart:"Wieland Start",releaseStop:"Wieland Stop",access:"Toegang aanvragen",lock:"Deur vergrendelen"}[action];
  if(!title || document.hidden || !n9Mode || n9Poll || pending)return;
  const dialog=document.createElement("dialog");
  if(typeof dialog.showModal!=="function"){
    el("cellError").textContent="De browser kan het bevestigingsvenster niet openen. Geen opdracht verzonden.";
    return;
  }
  dialog.id="supplyConfirm";dialog.className="exit-dialog";
  dialog.setAttribute("aria-labelledby","supplyTitle");
  dialog.setAttribute("aria-describedby","supplyText");
  const form=document.createElement("form"),head=document.createElement("h2"),text=document.createElement("p");
  head.id="supplyTitle";head.textContent=title;
  text.id="supplyText";text.textContent=action==="lock" ? question : question.slice(question.indexOf("?")+1).trim();
  const status=document.createElement("p"),row=document.createElement("div");
  status.className="exit-dialog-note";status.setAttribute("role","status");
  status.textContent="Actuele terugmeldingen ophalen…";
  row.className="exit-dialog-actions";
  const cancel=document.createElement("button"),ok=document.createElement("button");
  cancel.type=ok.type="button";cancel.textContent="Annuleren";cancel.autofocus=true;
  ok.textContent=title;ok.className="primary";ok.disabled=true;ok.id="supplyAccept";
  row.append(cancel,ok);form.append(head,text,status,row);dialog.append(form);
  form.onsubmit=e=>e.preventDefault();
  const opened=Date.now();
  return new Promise(resolve=>{
    let press,done=false,previous={at:first.at,m:first.m,w:first.w};
    const finish=(offer,message)=>{
      if(done)return;
      done=true;
      clearTimeout(limit);
      clearTimeout(firstRefresh);
      if(n9Poll===poll)n9Poll=undefined;
      if(dialog.open)dialog.close();
      dialog.remove();
      if(message)el("cellError").textContent=message;
      resolve(offer);
    };
    const invalid=()=>finish(null,"Kaststatus gewijzigd of verlopen. Geen opdracht verzonden.");
    const read=()=>{
      const v=n9Offers.get(action),now=Date.now();
      if(!n9Mode || !n9Confirming || document.hidden || pending || !dialog.open ||
        !v?.supply || v.service!==first.service || v.localWieland!==first.localWieland || v.fixture!==false || v.relay || v.held!==first.held || (v.held && !["access","lock"].includes(action)) || v.phase!==phase || v.counter!==counter ||
        v.image!==first.image || v.revision!==first.revision || v.custody!==first.custody ||
        v.action!==action || now<opened || now-opened>=120000 || now<v.at || now>=v.expires || spentN9.has(v.ticket) ||
        v.at<previous.at || v.m<previous.m || v.w<previous.w)return;
      return v;
    };
    const poll=()=>{
      const v=read();
      if(!v)return invalid();
      previous={at:v.at,m:v.m,w:v.w};
      if(v.at>opened && v.m>=opened && v.w>=opened) {
        clearTimeout(firstRefresh);
        ok.disabled=false;
        status.textContent="De kast geeft deze keuze vrij.";
      }
    };
    const arm=e=>{
      if(!e.isTrusted || e.repeat || ok.disabled || (e.type==="pointerdown"?e.button!==0:![" ","Enter"].includes(e.key)))return;
      press={offer:read(),at:Date.now()};
    };
    ok.onkeydown=ok.onpointerdown=arm;
    ok.onblur=ok.onpointercancel=()=>{press=undefined;};
    ok.onclick=e=>{
      const v=read(),now=Date.now();
      if(!e.isTrusted || e.detail>1 || !press || !v || v!==press.offer || ok.disabled ||
        now<press.at || now-press.at>=1500 || v.m<opened || v.w<opened)return invalid();
      finish(v);
    };
    cancel.onclick=()=>finish(null);
    dialog.oncancel=dialog.onclose=()=>finish(null);
    const limit=setTimeout(invalid,120000);
    const firstRefresh=setTimeout(invalid,1500);
    document.body.append(dialog);
    try {dialog.showModal();n9Poll=poll;poll();} catch {invalid();}
  });
}

function bindN9Choices(submit) {
  document.addEventListener?.("visibilitychange",()=>{
    if (document.hidden && n9Mode) { closeN9Choices(); clearN9Program(); }
  });
  for (const b of buttons) {
    const previous={};
    for (const key of ["onpointerdown","onkeydown","onpointercancel","onblur"]) {
      previous[key]=b[key];
      b[key]=event=>{
        if (!n9Mode) {
          if (key==="onpointerdown" || key==="onkeydown") n9Press=undefined;
          return previous[key]?.(event);
        }
        if (key==="onblur" || key==="onpointercancel") {
          if (n9Press) n9Press=false;
          return;
        }
        if (key==="onkeydown" && !["Enter"," "].includes(event.key)) return;
        if (event.repeat) event.preventDefault?.();
        const choice=n9Offers.get(b.dataset.cabinet);
        n9Press=choice && event.isTrusted && !event.repeat && !b.disabled && !b.hidden && !pending &&
          !n9Confirming && (key!=="onpointerdown" || event.button===0) ? {choice,at:Date.now()} : false;
      };
    }
  }
  return async (b,event)=>{
    const press=n9Press;
    n9Press=undefined;
    const command=b.dataset.cabinet, choice=n9Offers.get(command), now=Date.now();
    if (!n9Mode || !choice || choice!==press?.choice || !event?.isTrusted || event.detail>1
      || n9Confirming || document.hidden || now<press.at || now-press.at>=1500 || now>=choice.expires) return;
    n9Confirming=true;
    clearTimeout(n9Expiry);
    buttons.forEach(button=>button.disabled=true);
    try {
      if(choice.fixture || choice.relay)return;
      const prefix="HMI · ";
      const question=choice.service && command==="newStart"
          ? "Wieland Start voor Onderhoud? SI en ACT kunnen inschakelen. De cilinders kunnen bewegen zodra V1 lucht doorlaat. De robot krijgt geen programmastart."
          : choice.service && command==="access"
          ? "Toegang na Stop aanvragen? Controleer stilstand, restenergie en vrije ruimte bij het slot. De robotvoeding en toevoer vóór V1 blijven aan. DO11 blijft aangevraagd tot apart vergrendelen."
          : choice.service && command==="releaseStop"
          ? "Wieland Stop? SI en ACT uit aanvragen. EI en K1 blijven aan. "+
            (choice.image ? processChannels(choice.image)+" blijven aangestuurd. " : "")+"DI12 meet alleen vóór V1."
          : choice.service && command==="reset" && choice.phase==="held"
          ? "Reset na Stop? Controleer ter plaatse dat de actieve deur vergrendeld is, de passieve deur dicht is en de cel vrij is. De toevoer vóór V1 blijft aan. SI en ACT vereisen een aparte Start."
          : choice.localWieland && command==="reset" && choice.phase==="held"
          ? "Reset Wieland? Controleer de vrije cel en de afgesloten perslucht. De robotvoeding blijft aan. SI en ACT blijven uit tot een aparte Start."
          : choice.localWieland && command==="releaseStop" && choice.image
          ? "Wieland Stop? SI en ACT uit aanvragen. EI en K1 blijven aan. "+processChannels(choice.image)+
            " hoog. Deze opdrachten blijven staan. Controleer lokaal de afgesloten perslucht en geblokkeerde beweging. Geen automatische hervatting."
          : choice.localWieland && command==="newStart"
          ? "Wieland Start? SI en ACT kunnen inschakelen. Alleen bij lokaal toezicht, vrije vergrendelde cel, afgesloten perslucht en onafhankelijk geblokkeerde beweging en externe start. Geen programmastart of terugkeerbeweging."
          : choice.supply && command==="reset"
          ? "Reset Wieland? Controleer of de cel vrij is en de perslucht afgesloten. De robotvoeding blijft uit."
          : choice.supply && command==="power"
          ? "Robotvoeding aan? Controleer de vrije cel, afgesloten perslucht en blokkering van beweging en externe start. Dit start geen programma."
        : choice.supply && command==="powerOff"
          ? "Robotvoeding uit? De HMI controleert eerst of de FR5 en het programma stilstaan. Daarna wordt K1 uitgeschakeld."
          : n9Questions[command];
      if(choice.supply) {
        el("cellError").textContent="";
        const selected=await confirmSupply(choice,question);
        if(!selected)return;
        if(document.hidden || !n9Mode || pending || n9Offers.get(command)!==selected ||
          Date.now()>=selected.expires || spentN9.has(selected.ticket)) {
          el("cellError").textContent="Keuze verlopen. Geen opdracht verzonden.";
          return;
        }
        spentN9.add(selected.ticket);
        closeN9Choices();
        return await submit("/api/cabinet",{command,confirmed:true,n9Ticket:selected.ticket,eventCounter:selected.counter});
      }
      if (!window.confirm(prefix+question)) return;
      const accepted=Date.now();
      if (accepted<now || document.hidden || n9Offers.get(command)!==choice) return;
      // The dialog suspends polling. A response already in flight cannot
      // complete the choice. Wait for fresh samples of both devices.
      const current=await new Promise(resolve=>{
        const finish=ok=>{clearTimeout(timer);n9Poll=undefined;resolve(ok);};
        const timer=setTimeout(()=>finish(false),1500);
        n9Poll=()=>{
          if (!n9Mode || n9Offers.get(command)!==choice || document.hidden) finish(false);
          else if (choice.at>accepted && choice.m>=accepted && choice.w>=accepted) finish(true);
        };
      });
      const at=Date.now();
      if (!current || !n9Mode || document.hidden || pending || n9Offers.get(command)!==choice
        || at<accepted || at-accepted>=1500 || at>=choice.expires) {
        el("cellError").textContent="N9-keuze vervallen. Geen opdracht verzonden.";
        return;
      }
      spentN9.add(choice.ticket);
      closeN9Choices();
      return await submit("/api/cabinet",{command,confirmed:true,n9Ticket:choice.ticket,eventCounter:choice.counter});
    } finally { n9Confirming=false; }
  };
}

export function bindCell(post) {
  async function submit(path, body) {
    if(!n9Mode || (!(path==="/api/cabinet" && typeof body.n9Ticket==="string") &&
        !(path==="/api/program/end" && n9Confirming && endedN9.has(body.ticket))))return;
    pending=true;
    buttons.forEach(b=>b.disabled=true);
    el("cellError").textContent="";
    try { await post(path,body); }
    catch(error) {el("cellError").textContent=error.message;}
    finally {pending=false;}
  }
  const end = el("endIdleR2");
  const program=bindN9Program(submit);
  end.onpointerdown=event=>{if(n9Mode)program.press(event);};
  end.onkeydown=event=>{
    if(event.key!=="Enter" && event.key!==" ")return;
    if(event.repeat)event.preventDefault();
    else if(n9Mode)program.press(event);
  };
  end.onblur=end.onpointercancel=()=>program.cancel();
  end.onclick=event=>{if(n9Mode)return program.finish(event);};
  const requestN9=bindN9Choices(submit);
  for (const b of buttons)b.onclick=event=>{
    if(n9Mode && !b.hidden && !b.disabled && !pending)return requestN9(b,event);
  };
}

function renderR37Binding(snapshot) {
  const s=snapshot?.n9Service, c=snapshot?.controller;
  const auto=s?.expected===automaticProgram;
  const visible=s?.diagnostic===true && (auto || s.expected===r37AllProgram);
  el("r37Binding").hidden=!visible;
  for (const id of ["r37Pair","r37Loaded","r37Receipt"]) el(id).textContent="";
  if (!visible) return;
  const actual=c?.loadedProgramKnown===true && c.loadedProgram ? c.loadedProgram : "onbekend";
  el("r37Pair").textContent="Pakket · "+s.expected+" en "+allSource.table+" · actieve tabel onbevestigd";
  el("r37Loaded").textContent="Ingesteld · "+s.configured+" · geladen op FAIRINO · "+actual;
  const words=s.words;
  const ready=Array.isArray(words) && words.length===(auto?6:7) && c?.programState===2 &&
    c.luaHeartbeatFresh===true && s.registers?.interpreterCurrent===true;
  const msg={
    "program-configuration":"De HMI-instelling wijkt af van het pakket.",
    "program-loaded":"De FAIRINO meldt een ander programma.",
    "fr5-unconfirmed":"Geen actuele FAIRINO-meting.",
    "fr5-status":"Controleer de programmastatus en foutmelding.",
    "input-size":"Geen volledige meting van IR100–"+(auto?105:106)+"."
  };
  const {hr101,ir105}=c?.counters??{};
  const pulse=(p)=>p?.value==null ? "onbekend" :
    p.value+(p.fresh ? " · gewijzigd "+Math.floor(p.ageMs)+" ms geleden" : " · geen recente wijziging");
  const connection="RPC "+(c?.rpcConnected?"online":"onbekend")+
    " · Modbus "+(snapshot.connected?"online":"onbekend");
  const confirmation=ready && hr101?.fresh && ir105?.fresh && snapshot.product?.confirmed;
  const receipt=auto ? (confirmation && confirmation===words[3] ? "Aantal bevestigd · "+confirmation : "Aantal onbevestigd")
    : confirmation ? "Ontvangen · "+confirmation+" × "+words[3] : "Order onbevestigd";
  const details=msg[s.reason] ?? (c?.programState===1 ?
    "Programma gestopt. Geen actieve heartbeat." :
    "HR101 "+pulse(hr101)+" / IR105 "+pulse(ir105)+(ready?(auto?" / IR103 "+words[3]:" / IR106 "+words[6]):""));
  const uncertain=Array.isArray(words) && c?.programState===2 && ir105?.fresh!==true;
  const faultText=uncertain ? " · IR101 laatst gelezen "+words[1]+" · foutstatus onbevestigd" : "";
  el("r37Receipt").textContent=connection+" · "+details+faultText+" · "+receipt;
}

function renderFirstProduct(snapshot) {
  const first = snapshot?.mode === "modbus" && snapshot.firstProduct;
  el("firstProduct").hidden = !first;
  const table = el("firstSignals");
  table.replaceChildren();
  el("firstController").textContent = "";
  el("programSource").textContent = "";
  const issues = el("firstProductIssues");
  issues.replaceChildren();
  issues.textContent = "";
  if (!first) return;
  const controller = snapshot.controller;
  const loaded = (controller?.loadedProgramKnown ?? controller?.rpcConnected) === true
    ? controller.loadedProgram?.split("/").pop() || "geen programmanaam gemeld" : "onbekend";
  el("programSource").textContent = "R2-doel · " + (controller?.expectedProgram || "onbekend")
    + " · Ingesteld in de HMI · " + (controller?.configuredProgram || "onbekend");
  const bus = first.comms === true ? "verbonden" : first.comms === false ? "geen volledige meting" : "onbekend";
  el("firstController").textContent = "Geladen op FAIRINO · " + loaded + " · M31 vanuit Lua · " + bus;
  const unavailable = Object.entries({access:"Toegang",lock:"Vergrendeling",reset:"Reset Wieland"})
    .filter(([key]) => snapshot.cell?.permitted?.[key] !== true).map(([,label]) => label);
  if (unavailable.length) el("firstController").textContent += " · Niet vrijgegeven in HMI · " + unavailable.join(", ");
  for (const {label, sent, received, different} of first.links ?? []) {
    const row = node("tr", "", table);
    row.dataset.mismatch = String(different === true);
    node("td", label, row);
    bit(node("td", "", row), sent);
    const feedback = node("td", "", row);
    bit(feedback, received);
    if (different) feedback.textContent += " · verschil";
  }
  if (!first.sections || !first.issues.length) {
    issues.textContent = first.issues.join(" · ") || "Geen afwijkingen in deze meting. Alleen diagnose.";
  } else {
    for (const [source, messages] of Object.entries(first.sections)) {
      if (!messages.length) continue;
      const section = node("div", "", issues);
      node("strong", source, section);
      for (const message of messages) node("div", message, section);
    }
  }
}

export function renderCell(snapshot) {
  renderSupply(snapshot);
  const cell=snapshot?.cell, op=cell?.n9Operation;
  const m=cell?.m31??{}, reading=cell?.wieland??{};
  const operation=Boolean(snapshot?.mode==="modbus" && cell?.simulated===false &&
    op?.fixture===false && op.localWieland===true && op.closedCellConfigured===true &&
    !relayProfile(op) && !cell.n9Startup?.trial && !cell.eiTest);
  if(!operation || operation!==n9Mode){
    clearN9Program();
    closeN9Choices();
  }
  n9Mode=operation;
  renderR37Binding(snapshot);
  renderFirstProduct(snapshot);
  const now=Date.now();
  const valid=reading.connected===true && Number.isSafeInteger(reading.measuredAt) &&
    reading.measuredAt<=now && now-reading.measuredAt<1500;
  const w=valid?reading:{connected:false};
  const running=snapshot?.discreteInputs?.some(x=>x.name==="CELL_RUNNING" && x.value);
  const locking=m.doReadback?.[C.DO_ACCESS_REQUEST]===true || w.access===true || w.unlockCommand===true;
  el("estopBtn").disabled=true;
  const simulated=false;
  renderChannels(m);
  renderProcessFeedback(m, running);
  const confirmed = snapshot?.product?.confirmed;
  if (!referencePinned && typeof confirmed==="string" && Object.hasOwn(allSteps,confirmed) && calculatorRoute!==confirmed) {
    referenceRoute.value="ALL/"+confirmed;
    chooseReference();
  }
  renderReference(m, simulated, running);
  renderWieland(w, simulated);
  if(n9Mode) {
    renderN9Choices(snapshot,locking);
    return;
  }
  el("cellMode").textContent="FAIRINO FR5 · alleen uitlezen";
  el("cellHint").textContent=valid?"Geen lokale bediening gekoppeld.":"Geen actuele kastmeting.";
  el("powerStatus").textContent=powerIndication(snapshot,now).text;
  el("resetStatus").textContent=wielandCommands(w);
  el("wielandStartStatus").textContent="";
  el("releaseStopStatus").textContent="";
  el("accessStatus").textContent="";
}
