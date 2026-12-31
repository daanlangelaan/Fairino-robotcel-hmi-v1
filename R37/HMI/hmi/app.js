import { glueIndication } from "./heartbeat-status.mjs";
import { outputs as processOutputs } from "./m31-map.generated.mjs";
import { bindServiceView } from "./service-view.mjs";
import { bindCell, renderCell } from "./cell-view.mjs";
import { bindN8Series } from "./n8-measurements.mjs";
import { bindOperatorView } from "./operator-view.mjs";
import { products, byProduct, r36Program, r37Program, isR37, allowedSelection, automaticProgram, validTarget } from "./r36-product.mjs";
import { StationTimingModel } from "./station-timing.mjs";
import { cellEnableAllowed, isSafeguardTrigger } from "./controller-status.mjs";
import {
  BATCH_MAX,
  BATCH_MIN,
  batchRowHeightFromElement,
  batchValueFromScroll,
  preparedQuantity,
  normalizeBatchTarget,
} from "./batch-selector.mjs";

const stateByValue = new Map();
let snapshot = null;
let glueHigh=false;
function renderGlueReading(data) {
  const banner=document.querySelector("#glueWarning");
  if (!banner) return;
  const profile=data?.mode==="modbus" && data?.product?.profile==="R3.7";
  const reading=glueIndication(glueHigh,profile ? data : null,processOutputs.DO_GLUE_TRIGGER);
  glueHigh=reading.high;
  banner.textContent=reading.warning;
  banner.classList.toggle("hidden",!reading.warning);
}
const stopMessages = {
  sending: "Stop na cyclus aangevraagd · wacht op terugmelding.",
  unconfirmed: "Stopverzoek onbevestigd · controleer de FAIRINO.",
  waiting: "Stopbit hoog · wacht op een nieuwe terugmelding van Lua.",
  running: "Stop na cyclus aangevraagd · cyclus nog actief.",
  idle: "Lua meldt geen actieve cyclus · Lua draait nog. De controller blijft aan.",
  stopped: "FAIRINO meldt programma gestopt · controller nog bereikbaar.",
  paused: "Programma gepauzeerd · einde cyclus onbevestigd.",
  interrupted: "Storing of softwarestop · normale cyclusstop onbevestigd.",
  conflict: "FAIRINO meldt programma gestopt maar het cyclusbit is nog hoog.",
  unverified: "Stopbit hoog · geen actuele bevestiging van Lua.",
  unknown: "Stopstatus onbekend · controleer de verbinding met de FAIRINO.",
};
let stopDeadline;
function renderStop(phase) {
  clearTimeout(stopDeadline);
  els.stopNotice.classList.toggle("hidden", !phase);
  const message = phase ? stopMessages[phase] ?? stopMessages.unknown : "";
  if (els.stopNotice.textContent !== message) els.stopNotice.textContent = message;
  if (phase && phase !== "unknown") {
    stopDeadline = setTimeout(() => renderStop("unknown"), 1500);
  }
}
const requestedTab = new URLSearchParams(window.location.search).get("tab");
let activeTab = ["user", "maintenance", "air", "path", "cell", "troubleshoot", "camera"].includes(requestedTab)
  ? requestedTab
  : "user";
const layoutControls = bindOperatorView(document);
let hasSnapshot = false;
let batchTargetEditing = false;
let productEditing = false;
let draftProfile = false;
// A local draft never persists, grants rights or sends on reconnect.
function isFieldDraft(s) {
  const p = s?.product;
  return s?.mode==="modbus" && p?.source==="modbus" && ((p.profile==="R3.6" && p.program===r36Program) ||
    (p.profile==="R3.7" && isR37(p.program)));
}
function canSubmitDraft(s) {
  const p = s?.product;
  return isFieldDraft(s) && s.connected===true && p.preparing===false && p.selectable===true &&
    (p.program===automaticProgram ? validTarget(batchWheelValue) : allowedSelection(p.program,productChoice.value,batchWheelValue)) && !getDiscrete("CELL_RUNNING") && !getDiscrete("CELL_FAULT_ACTIVE");
}
let settingBatch = false;
let startRequestPending=false;
let productionDialog;
const handoffBtn=document.querySelector("#handoffBtn");
const labels={next:"Volgende order",prepare:"Order voorbereiden",run:"Lua starten",permit:"Order vrijgeven"};
function handoffChoice(){
  const v=snapshot?.handoff;
  if(!hasSnapshot || !snapshot.connected || !v?.ticket || !labels[v.step] || settingBatch ||
      startRequestPending || robotActionPending || !validTarget(batchWheelValue) ||
      getDiscrete("CELL_RUNNING") || getDiscrete("CELL_FAULT_ACTIVE"))return;
  if(v.target!==undefined && v.target!==batchWheelValue)return;
  if(v.step==="permit" && snapshot.product?.confirmed!==v.target)return;
  return {step:v.step,ticket:v.ticket,target:v.target??batchWheelValue};
}
handoffBtn.addEventListener("click",event=>{
  const x=handoffChoice();
  if(!event.isTrusted || !x || document.hidden || productionDialog || handoffBtn.disabled)return;
  const dialog=document.createElement("dialog");
  if(!dialog.showModal)return;
  dialog.className="exit-dialog";
  const note=document.createElement("p"),back=document.createElement("button"),send=document.createElement("button");
  note.textContent="Order van "+x.target+" stuks. "+({
    next:"Een nieuwe order voorbereiden onder hetzelfde toezicht? Lua starten, vrijgeven en productie starten blijven aparte keuzes.",
    prepare:"De FR5-bestanden controleren en de handbediening aan productie overdragen? Controleer de actieve tabel en het exclusieve toezicht.",
    run:"R37_AUTO.lua op de FR5 starten? Controleer de vrije cel, AUTO en de aandrijvingen. Dit is een echte programmastart.",
    permit:"Beweging voor deze order vrijgeven? Controleer of de cel vrij is. Start productie blijft een aparte keuze."
  })[x.step];
  const close=()=>{if(dialog.open)dialog.close();dialog.remove();productionDialog=undefined;};
  const valid=()=>!document.hidden && JSON.stringify(handoffChoice())===JSON.stringify(x);
  productionDialog=()=>{if(!valid())close();};
  back.type=send.type="button";back.textContent="Annuleren";back.autofocus=true;
  back.onclick=dialog.oncancel=close;
  send.textContent=labels[x.step];
  send.onclick=async e=>{
    if(!e.isTrusted || !valid() || !dialog.open)return close();
    startRequestPending=true;handoffBtn.disabled=true;close();
    try{await post("/api/production/handoff",{...x,confirmed:true});}
    catch(error){showRequestError(error);}
    finally{startRequestPending=false;if(hasSnapshot)render();}
  };
  dialog.append(note,back,send);document.body.append(dialog);dialog.showModal();
});
function confirmProduction(event) {
  const x=snapshot.operations;
  if(!event.isTrusted || !hasSnapshot || !x?.ticket || startRequestPending || productionDialog || document.hidden)return;
  const dialog=document.createElement("dialog");
  if(!dialog.showModal)return;
  dialog.className="exit-dialog";
  const label=document.createElement("p"),back=document.createElement("button"),send=document.createElement("button");
  label.textContent="Productie starten voor "+x.target+" stuks? De robot en pneumatiek kunnen bewegen.";
  back.textContent="Annuleren";back.autofocus=true;send.textContent="Start productie";
  const valid=()=>hasSnapshot && !document.hidden && snapshot?.connected===true &&
    !getDiscrete("CELL_RUNNING") && !getDiscrete("CELL_FAULT_ACTIVE") && snapshot.product?.confirmed===x.target &&
    snapshot.operations?.ticket===x.ticket && snapshot.operations.target===x.target &&
    x.target===batchWheelValue && !settingBatch && !robotActionPending && !startRequestPending;
  const close=()=>{if(dialog.open)dialog.close();dialog.remove();productionDialog=undefined;};
  productionDialog=()=>{if(!valid())close();};
  back.onclick=close;
  dialog.oncancel=close;
  send.onclick=async e=>{
    if(!e.isTrusted || !valid() || !dialog.open)return close();
    startRequestPending=true;close();els.startBtn.disabled=true;
    try{await post("/api/production/start",{confirmed:true,target:x.target,ticket:x.ticket});}
    catch(error){showRequestError(error);}
    finally{startRequestPending=false;}
  };
  dialog.append(label,back,send);document.body.append(dialog);dialog.showModal();
}
document.addEventListener("visibilitychange",()=>productionDialog?.());
const productChoice = document.querySelector("#productChoice");
const productFeedback = document.querySelector("#productFeedback");
const setBatch = document.querySelector("#setBatchBtn");
for (const {id,filter,valve} of products) {
  const option = new Option(id,id);
  option.title = "Filter "+filter+" · keerklep "+valve;
  productChoice.add(option);
}
let batchWheelValue = 10;
let batchWheelRowHeight = 48;
let batchWheelSuppressClickUntil = 0;
let batchWheelPointer = null;
let keypadDigits = "10";
let keypadReplaceOnNextDigit = true;
let operatorNotice = null;
let robotActionPending = null;
let loadedIncidentId = null;
let incidentLibrary = [];
let incidentLibrarySignature = "";
let incidentRefreshPending = null;
let liveCameraActive = null;
let lastFaultActive = null;
let faultPrompt = null;
const stationTiming = new StationTimingModel({ storage: window.localStorage });

const els = {
  runState: document.querySelector("#runState"),
  activeState: document.querySelector("#activeState"),
  cycleCount: document.querySelector("#cycleCount"),
  bridgeState: document.querySelector("#bridgeState"),
  bridgeLamp: document.querySelector("#bridgeLamp"),
  remoteIoState: document.querySelector("#remoteIoState"),
  remoteIoLamp: document.querySelector("#remoteIoLamp"),
  modbusState: document.querySelector("#modbusState"),
  modbusLamp: document.querySelector("#modbusLamp"),
  robotCommsState: document.querySelector("#robotCommsState"),
  robotCommsLamp: document.querySelector("#robotCommsLamp"),
  operatorTitle: document.querySelector("#operatorTitle"),
  operatorMessage: document.querySelector("#operatorMessage"),
  faultBanner: document.querySelector("#faultBanner"),
  enableCellBtn: document.querySelector("#enableCellBtn"),
  startBtn: document.querySelector("#startBtn"),
  resetBtn: document.querySelector("#resetBtn"),
  resetSoftwareStopBtn: document.querySelector("#resetSoftwareStopBtn"),
  startupNotice: document.querySelector("#startupNotice"),
  stopNotice: document.querySelector("#stopNotice"),
  batchWheel: document.querySelector("#batchWheel"),
  batchTargetView: document.querySelector("#batchTargetView"),
  batchDone: document.querySelector("#batchDone"),
  batchKeypadDialog: document.querySelector("#batchKeypadDialog"),
  batchKeypadDisplay: document.querySelector("#batchKeypadDisplay"),
  batchKeypadStatus: document.querySelector("#batchKeypadStatus"),
  batchKeypad: document.querySelector("#batchKeypad"),
  acceptBatchKeypadBtn: document.querySelector("#acceptBatchKeypadBtn"),
  lampRed: document.querySelector("#lampRed"),
  lampAmber: document.querySelector("#lampAmber"),
  lampGreen: document.querySelector("#lampGreen"),
  commandRegisters: document.querySelector("#commandRegisters"),
  statusRegisters: document.querySelector("#statusRegisters"),
  states: document.querySelector("#states"),
  log: document.querySelector("#log"),
  heartbeatView: document.querySelector("#heartbeatView"),
  stateValueView: document.querySelector("#stateValueView"),
  exitHmiDialog: document.querySelector("#exitHmiDialog"),
  exitHmiStatus: document.querySelector("#exitHmiStatus"),
  cameraState: document.querySelector("#cameraState"),
  cameraLamp: document.querySelector("#cameraLamp"),
  userLiveCameraPlaceholder: document.querySelector("#userLiveCameraPlaceholder"),
  userLiveCamera: document.querySelector("#userLiveCamera"),
  userLiveCameraResolution: document.querySelector("#userLiveCameraResolution"),
  userLiveCameraRecording: document.querySelector("#userLiveCameraRecording"),
  incidentRetention: document.querySelector("#incidentRetention"),
  incidentCount: document.querySelector("#incidentCount"),
  incidentList: document.querySelector("#incidentList"),
  incidentPlayerPlaceholder: document.querySelector("#incidentPlayerPlaceholder"),
  faultVideo: document.querySelector("#faultVideo"),
  selectedIncidentTitle: document.querySelector("#selectedIncidentTitle"),
  selectedIncidentMessage: document.querySelector("#selectedIncidentMessage"),
  selectedIncidentDetails: document.querySelector("#selectedIncidentDetails"),
  reloadIncidentVideoBtn: document.querySelector("#reloadIncidentVideoBtn"),
  faultVideoDialog: document.querySelector("#faultVideoDialog"),
  closeFaultVideoDialogBtn: document.querySelector("#closeFaultVideoDialogBtn"),
  faultVideoDialogTitle: document.querySelector("#faultVideoDialogTitle"),
  faultVideoDialogMessage: document.querySelector("#faultVideoDialogMessage"),
  faultVideoDialogStatus: document.querySelector("#faultVideoDialogStatus"),
  openFaultVideoBtn: document.querySelector("#openFaultVideoBtn"),
  faultVideoDialogPlayer: document.querySelector("#faultVideoDialogPlayer"),
  faultPopupVideo: document.querySelector("#faultPopupVideo"),
};

async function api(path, options = {}) {
  const response = await fetch(path, {
    headers: { "Content-Type": "application/json" },
    ...options,
  });
  const body = await response.json();
  if (!response.ok) throw Object.assign(new Error(body.error || `${response.status} ${response.statusText}`),
    { status: response.status });
  return body;
}

async function post(path, body) {
  document.querySelector("#cellError").textContent = "";
  try {
    snapshot = await api(path, {
      method: "POST",
      body: JSON.stringify(body || {}),
      ...(path === "/api/cabinet" && body?.command === "newStart" ? { signal: AbortSignal.timeout(3000) } : {}),
    });
    render();
  } catch (error) {
    document.querySelector("#cellError").textContent = error.message;
    throw error;
  }
}

function command(name) {
  return post("/api/command", { command: name });
}

function getDiscrete(name) {
  return Boolean(snapshot?.discreteInputs?.find((item) => item.name === name)?.value);
}

function getCoil(name) {
  return Boolean(snapshot?.coils?.find((item) => item.name === name)?.value);
}

function getInputRegister(name) {
  return Number(snapshot?.inputRegisters?.find((item) => item.name === name)?.value || 0);
}

function getHoldingRegister(name) {
  return Number(snapshot?.holdingRegisters?.find((item) => item.name === name)?.value || 0);
}

function getState() {
  const value = getInputRegister("CELL_STATE");
  return stateByValue.get(value) || snapshot?.machine?.state || { code: "UNKNOWN", value, label: "Onbekend" };
}

function updateBatchWheelAppearance() {
  els.batchWheel.querySelectorAll(".batch-wheel-option").forEach((option) => {
    const value = Number(option.dataset.value);
    option.classList.toggle("selected", value === batchWheelValue);
    option.classList.toggle("near-before", value === batchWheelValue - 1);
    option.classList.toggle("near-after", value === batchWheelValue + 1);
    option.setAttribute("aria-selected", String(value === batchWheelValue));
  });
  els.batchWheel.setAttribute("aria-activedescendant", `batchOption${batchWheelValue}`);
}

function setBatchWheelValue(value, { behavior = "smooth", scroll = true } = {}) {
  batchWheelValue = normalizeBatchTarget(value, batchWheelValue);
  updateBatchWheelAppearance();
  if (scroll) {
    els.batchWheel.scrollTo({
      top: (batchWheelValue - BATCH_MIN) * batchWheelRowHeight,
      behavior,
    });
  }
}

function initializeBatchWheel() {
  const fragment = document.createDocumentFragment();
  for (let value = BATCH_MIN; value <= BATCH_MAX; value += 1) {
    const option = document.createElement("button");
    option.type = "button";
    option.id = `batchOption${value}`;
    option.className = "batch-wheel-option";
    option.dataset.value = String(value);
    option.setAttribute("role", "option");
    option.tabIndex = -1;
    option.textContent = String(value);
    fragment.append(option);
  }
  els.batchWheel.append(fragment);
  const firstOption = els.batchWheel.querySelector(".batch-wheel-option");
  // offsetHeight is the layout height. getBoundingClientRect() includes the
  // barrel's visual scale transform and caused the selected value to drift.
  batchWheelRowHeight = batchRowHeightFromElement(firstOption);
  setBatchWheelValue(batchWheelValue, { behavior: "auto" });
}

function renderBatchKeypad() {
  const value = Number(keypadDigits);
  const valid = /^\d+$/.test(keypadDigits) && value >= BATCH_MIN && value <= BATCH_MAX;
  els.batchKeypadDisplay.textContent = keypadDigits || "—";
  els.acceptBatchKeypadBtn.disabled = !valid;
  els.batchKeypadStatus.classList.toggle("error", keypadDigits !== "" && !valid);
  els.batchKeypadStatus.textContent = keypadDigits !== "" && !valid
    ? `Gebruik een waarde van ${BATCH_MIN} tot en met ${BATCH_MAX}.`
    : `Kies een waarde van ${BATCH_MIN} tot en met ${BATCH_MAX}.`;
}

function openBatchKeypad() {
  keypadDigits = String(batchWheelValue);
  keypadReplaceOnNextDigit = true;
  renderBatchKeypad();
  if (!els.batchKeypadDialog.open) els.batchKeypadDialog.showModal();
}

function closeBatchKeypad() {
  if (els.batchKeypadDialog.open) els.batchKeypadDialog.close();
}

function enterBatchKey(key) {
  if (key === "clear") {
    keypadDigits = "";
    keypadReplaceOnNextDigit = false;
  } else if (key === "backspace") {
    keypadDigits = keypadReplaceOnNextDigit ? "" : keypadDigits.slice(0, -1);
    keypadReplaceOnNextDigit = false;
  } else if (/^\d$/.test(key)) {
    keypadDigits = keypadReplaceOnNextDigit ? key : `${keypadDigits}${key}`;
    keypadDigits = keypadDigits.replace(/^0+(?=\d)/, "").slice(0, 3);
    keypadReplaceOnNextDigit = false;
  }
  renderBatchKeypad();
}

function faultCodeText() {
  const controllerError = snapshot?.controller?.error;
  if (controllerError && (controllerError.mainCode !== 0 || controllerError.subCode !== 0)) {
    return `${controllerError.mainCode}/${controllerError.subCode}`;
  }
  return String(getInputRegister("CELL_FAULT_CODE"));
}

function faultMessage() {
  if (snapshot?.r2?.message) return snapshot.r2.message;
  if (getInputRegister("CELL_FAULT_CODE") === 212 && snapshot?.expectedProgram?.sha?.startsWith("e2c781b8") &&
      snapshot.controller?.programMatches===true && faultCodeText()==="212") {
    return "Droogpositie · DI13 schakelde niet naar de verwachte stand. De Lua verwacht laag bij aanvang, hoog na plaatsen op R37P081 en weer laag na doorschuiven bij R37P086.";
  }
  if (getInputRegister("CELL_FAULT_CODE") === 991) {
    return snapshot.cell?.softwareStopReset?.message
      || "Softwarestop actief. Controleer de cel en laat de oorzaak verhelpen.";
  }
  return snapshot?.controller?.faultMessage
    || "Processtoring gedetecteerd. Controleer de cel en los de oorzaak op voordat u reset.";
}

function statusText() {
  if (snapshot?.mode === "modbus") {
    const boot=snapshot.n9?.fr5;
    if (boot && !getDiscrete("CELL_FAULT_ACTIVE") && Date.now()>=snapshot.capturedAt && Date.now()<boot.expires)
      return [boot.title,[boot.links,boot.program && "Programma "+boot.program,
        "EI hoog · SI en ACT laag · geen bewegingsvrijgave"].filter(Boolean).join(" · ")];
    const power = document.querySelector("#powerStatus");
    const title = { off:"Uitschakelopdracht actief", waiting:"Wachten op de controller",
      lost:"Robotverbinding verloren", mismatch:"Afwijkende voedingsstatus",
      unknown:"Robotvoeding onbekend", partial:"Robotverbinding onvolledig" }[power.dataset.code];
    if (title && (!snapshot.connected || !getDiscrete("CELL_FAULT_ACTIVE"))) return [title, power.textContent];
  }
  if (!snapshot?.connected) {
    return ["Modbus onbekend", "Controleer de actuele robotgegevens onder Onderhoud"];
  }
  if (getDiscrete("CELL_FAULT_ACTIVE")) return ["Error", faultMessage()];
  if (operatorNotice && Date.now() < operatorNotice.expiresAt) {
    return [operatorNotice.title, operatorNotice.message];
  }
  if (snapshot.product?.program===automaticProgram && snapshot.operations) {
    const {phase,message}=snapshot.operations;
    const label={offered:"Aantal bevestigd",requested:"Start aangevraagd",publishing:"Terugmelding volgt",
      running:"Productie actief",stopping:"Stop na cyclus",ending:"Eindmeting",cycleStopped:"Cyclus gestopt",
      complete:"Order gereed",uncertain:"Onbevestigde productie",unconfirmed:"Onbevestigde cyclusstop"}[phase];
    if(label)return [label,message];
    if(phase==="unavailable" && snapshot.cell?.n9Operation?.phase==="released" && message){
      const step=snapshot.handoff?.step;
      return [step && labels[step] || "Productie wacht",message];
    }
  }
  if (!snapshot?.cell?.motionReleased) return ["Productiestart geblokkeerd", document.querySelector("#cellHint").textContent];
  if (snapshot?.controller?.programMatches === false) {
    const loaded = snapshot.controller.loadedProgram || "onbekend";
    return ["Programma controleren", `Geladen: ${loaded}; Cel inschakelen laadt het juiste productieprogramma`];
  }
  if (snapshot?.controller?.programState === 1) {
    return ["Cel niet ingeschakeld", "Controleer of de cel vrij is en druk op Cel inschakelen"];
  }
  if (snapshot?.controller?.programState === 3) {
    return ["Programma gepauzeerd", "Stop het Lua-programma voordat de cel opnieuw wordt ingeschakeld"];
  }
  if (snapshot?.controller?.programState === 2 && snapshot?.controller?.luaHeartbeatFresh === false) {
    return ["Lua communicatie ontbreekt", "Programma meldt actief, maar de robot-heartbeat verandert niet"];
  }
  if (getDiscrete("CELL_BATCH_COMPLETE")) return ["Batch klaar", "Batchdoel bereikt"];
  if (getDiscrete("CELL_RUNNING")) return ["Draait", getState().label];
  if (getDiscrete("CELL_READY")) return ["Gereed", "Wachten op start"];
  return ["Initialiseren", getState().label];
}

function renderStatus() {
  const [title, message] = statusText();
  const fault = getDiscrete("CELL_FAULT_ACTIVE");
  const running = getDiscrete("CELL_RUNNING");
  const ready = getDiscrete("CELL_READY");
  const state = getState();
  const cycleCount = getInputRegister("CELL_CYCLE_COUNT");
  const faultCode = faultCodeText();

  els.runState.className = "status-pill";
  if (fault) els.runState.classList.add("status-fault");
  else if (running) els.runState.classList.add("status-running");
  else els.runState.classList.add("status-idle");

  els.runState.textContent = title;
  const unknown = snapshot.mode === "modbus" && !snapshot.connected;
  els.activeState.textContent = unknown ? "—" : state.code;
  els.cycleCount.textContent = "Cycli " + (unknown ? "—" : cycleCount);
  const bridgeOnline = Boolean(snapshot?.connected);
  els.bridgeLamp.classList.toggle("on", bridgeOnline);
  els.bridgeLamp.classList.toggle("error", !bridgeOnline);
  els.bridgeState.title = bridgeOnline
    ? "Bridge heeft een actieve Modbus TCP-verbinding met de Fairino-controller"
    : "Bridge heeft geen Modbus TCP-verbinding met de Fairino-controller";
  const remoteIoOnline = snapshot?.remoteIo?.connected === true;
  els.remoteIoLamp.classList.toggle("on", remoteIoOnline);
  els.remoteIoLamp.classList.toggle("error", !remoteIoOnline);
  els.remoteIoState.title = remoteIoOnline
    ? `M31 Remote IO bereikbaar op ${snapshot.remoteIo.host}:${snapshot.remoteIo.port}`
    : (snapshot?.remoteIo?.error || "M31 Remote IO is niet bereikbaar");
  els.operatorTitle.textContent = title;
  els.operatorMessage.textContent = message;
  els.batchDone.textContent = unknown ? "—" : String(getInputRegister("CELL_BATCH_DONE") ?? getInputRegister("CELL_CYCLE_COUNT"));
  const currentBatchTarget = normalizeBatchTarget(getHoldingRegister("HMI_BATCH_TARGET"), batchWheelValue);
  const drafting = isFieldDraft(snapshot);
  const preparing = drafting && (snapshot.product.preparing===true || unknown);
  const nextProfile = drafting && snapshot.product.program;
  if (draftProfile !== nextProfile) {
    closeBatchKeypad();
    batchWheelPointer=null;
    draftProfile = nextProfile;
    els.batchWheel.inert = nextProfile===r37Program;
    els.batchWheel.setAttribute("aria-label",nextProfile===r37Program ?
      "R3.7 F1V1, één product" : "Batch aantal, 1 tot en met 250");
    for (const option of productChoice.options) {
      option.hidden=option.disabled=nextProfile===r37Program && !!option.value && option.value!=="F1V1";
    }
    batchTargetEditing = productEditing = false;
  }
  const batchUnknown = unknown || preparing;
  if (preparing) els.batchDone.textContent = "—";
  els.batchTargetView.textContent = batchUnknown ? "—" : String(currentBatchTarget);
  els.batchWheel.closest(".batch-controls").hidden = (batchUnknown && !drafting) || Boolean(snapshot.r2?.fixed);
  const boundQuantity=nextProfile===automaticProgram ? preparedQuantity(snapshot.handoff) : undefined;
  if(nextProfile===automaticProgram){
    els.batchWheel.inert=boundQuantity!==undefined;
    els.batchWheel.setAttribute("aria-label",boundQuantity===undefined ?
      "Batch aantal, 1 tot en met 250" : "Voorbereide order van "+boundQuantity+" stuks");
  }
  if(boundQuantity!==undefined){
    closeBatchKeypad();
    batchWheelPointer=null;
    batchTargetEditing=false;
    setBatchWheelValue(boundQuantity,{behavior:"instant"});
  } else if (nextProfile===r37Program) {
    setBatchWheelValue(1,{behavior:"instant"});
    els.batchTargetView.textContent= !batchUnknown && snapshot.product.confirmed==="F1V1" &&
      snapshot.product.targetEcho===1 ? "1" : "—";
  } else if (!batchTargetEditing) setBatchWheelValue(snapshot.handoff?.target ?? (preparing ? 1 : currentBatchTarget), { behavior: "auto" });
  const hmiHeartbeat = getHoldingRegister("HMI_HEARTBEAT");
  const robotHeartbeat = getInputRegister("CELL_ROBOT_HEARTBEAT");
  const robotPulse = getDiscrete("CELL_COMMS_OK") ? 1 : 0;
  const robotOnline = snapshot?.connected && (snapshot.mode === "mock" || snapshot?.controller?.luaHeartbeatFresh === true);

  els.modbusLamp.classList.toggle("on", Boolean(snapshot?.connected));
  els.modbusState.title = snapshot?.connected ? "Modbus TCP bridge heeft verbinding" : "Geen Modbus TCP verbinding";
  els.robotCommsLamp.classList.toggle("on", robotOnline);
  els.robotCommsLamp.classList.toggle("warn", snapshot?.connected && !robotOnline);
  els.robotCommsState.title = snapshot.mode === "mock" ? "Gesimuleerde robotstatus" :
    unknown ? "Geen actuele Modbus-verbinding" :
    !snapshot.controller?.rpcConnected ? "Geen actuele RPC-status" :
    snapshot.controller.programState===1 ? "Programma gestopt" :
    robotOnline ? "De Lua-teller IR105 verandert" : "Geen actuele wijziging van IR105 bevestigd";
  const heartbeatAgeValue = snapshot?.controller?.luaHeartbeatAgeMs;
  const heartbeatTimeoutValue = snapshot?.controller?.luaHeartbeatTimeoutMs;
  const heartbeatAgeMs = Number(heartbeatAgeValue);
  const heartbeatTimeoutMs = Number(heartbeatTimeoutValue);
  const heartbeatTiming = heartbeatAgeValue !== null
    && heartbeatAgeValue !== undefined
    && Number.isFinite(heartbeatAgeMs)
    && Number.isFinite(heartbeatTimeoutMs)
    ? ` / Leeftijd ${(heartbeatAgeMs / 1000).toFixed(1)}s / Limiet ${(heartbeatTimeoutMs / 1000).toFixed(1)}s`
    : "";
  const counters=snapshot.controller?.counters;
  const pulseText=p=>p?.value==null ? "—" : p.value+(p.fresh?" ✓":" · geen flank");
  els.heartbeatView.textContent = unknown ? "HMI en robot · geen actuele heartbeat"
    : counters ? "HR101 "+pulseText(counters.hr101)+" / IR105 "+pulseText(counters.ir105)
    : `HMI HB ${hmiHeartbeat} / Communicatie ${robotPulse} / Robot HB ${robotHeartbeat}${heartbeatTiming}`;
  els.stateValueView.textContent = `STATE ${state.value}`;

  renderGlueReading(snapshot);
  const faultUnknown=snapshot.mode==="modbus" && !!counters && snapshot.controller?.programState===2 &&
    snapshot.controller?.programMatches===true && counters.ir105?.fresh!==true;
  els.faultBanner.classList.toggle("hidden", !fault && !faultUnknown);
  els.faultBanner.textContent = fault ? `Error ${faultCode}` :
    faultUnknown ? "IR105 niet actueel · Lua-foutstatus onbekend" : "Geen storing";

  els.lampRed.classList.toggle("on", fault);
  els.lampRed.classList.toggle("fault-flash", fault);
  els.lampAmber.classList.toggle("on", ready && !fault);
  els.lampGreen.classList.toggle("on", running && !fault);
  const cellEnableConfigured = Boolean(snapshot?.capabilities?.cellEnable?.enabled);
  const programState = snapshot?.controller?.programState;
  const programMatches = snapshot?.controller?.programMatches;
  const controllerError = snapshot?.controller?.error;
  const controllerFaultActive = Boolean(controllerError
    && (controllerError.mainCode !== 0 || controllerError.subCode !== 0));
  const controllerResetBlocked = controllerFaultActive
    && snapshot?.controller?.fault?.resettable !== true;
  const cellAlreadyEnabled = programState === 2
    && programMatches === true
    && snapshot?.controller?.luaHeartbeatFresh === true;
  const safeguardTrigger = isSafeguardTrigger(controllerError);
  const canEnableCell = cellEnableAllowed({
    enabled: cellEnableConfigured,
    connected: snapshot?.connected,
    rpcConnected: snapshot?.controller?.rpcConnected,
    faultActive: fault,
    hmiEstopActive: getCoil("HMI_ESTOP_REQ"),
    programState,
    controllerError,
  });
  els.enableCellBtn.classList.toggle("hidden", snapshot.mode !== "modbus");
  els.enableCellBtn.disabled = robotActionPending !== null || !canEnableCell;
  els.enableCellBtn.textContent = robotActionPending === "enable"
    ? "Inschakelen..."
    : (cellAlreadyEnabled ? "Cel ingeschakeld" : "Cel inschakelen");
  els.enableCellBtn.title = canEnableCell
    ? (safeguardTrigger
      ? "Herstel beide SI0/SI1-kanalen en de fysieke safety-reset; wist daarna 7/15 en schakelt de cel in"
      : "Activeert de robot, kiest automatische modus en start het gecontroleerde Lua-programma")
    : "De cel kan alleen vanuit gestopte programmastatus en zonder andere controllerfouten worden ingeschakeld";
  els.startupNotice.classList.toggle("hidden", !canEnableCell || robotActionPending !== null);
  const mock = snapshot.mode === "mock";
  document.querySelector("#ackBtn").disabled = !snapshot.cell.motionReleased;
  els.startBtn.disabled ||= robotActionPending !== null || fault || running
    || (!mock && (!ready || !cellAlreadyEnabled || !snapshot.cell.motionReleased));
  const product = snapshot.product;
  const stock = product?.program===automaticProgram;
  const showChoice = !!product && !stock && snapshot.r2?.mode !== "tour";
  productChoice.hidden = productFeedback.hidden = !showChoice;
  if (!showChoice || (!drafting && !product.selectable)) productEditing = false;
  productChoice.disabled = settingBatch || !showChoice || (drafting ? running && !preparing : !product.selectable);
  if (!productEditing) productChoice.value = preparing ? "" : product?.requested || "";
  productChoice.options[0].textContent = mock ? "Voorraad" : "Kies product";
  setBatch.disabled = settingBatch || running || Boolean(snapshot.r2?.fixed) ||
    (drafting ? !canSubmitDraft(snapshot) : (!mock && !snapshot.cell.motionReleased) || (showChoice && !product.selectable));
  if (showChoice) {
    const changed = productChoice.value !== (product.requested || "") ||
      (batchTargetEditing && batchWheelValue !== currentBatchTarget);
    const local = drafting && (preparing || productEditing || batchTargetEditing);
    const pending = local || changed || settingBatch;
    const source = mock ? "Model" : "Lua";
    const label = product.confirmed ? source+" bevestigt "+product.confirmed+" × "+currentBatchTarget
      : product.automatic ? (product.reported ? "Model · "+product.reported : "Automatische voorraadkeuze")
      : product.phase === "mismatch" ? "Afwijking · controleer route en aantal"
      : !product.requested ? "Geen actuele productkeuze" : "Wacht op bevestiging";
    const heartbeat = !product.automatic && product.requested
      ? " · HB "+(product.hmiFresh ? "HMI ✓" : "HMI —")+(product.luaFresh ? " / "+source+" ✓" : " / "+source+" —") : "";
    productFeedback.dataset.phase = local ? "draft" : product.phase;
    const detail = product.reported ? product.reported+" × "+(product.targetEcho || "—") : "—";
    productFeedback.textContent = product.orderState==="uncertain" ? "Verzending onzeker. Geen automatische herhaling."
      : settingBatch ? "Instellen…"
      : local ? (productChoice.value ? "Lokaal gekozen, nog niet verzonden · "+productChoice.value+" × "+batchWheelValue
        : "Kies lokaal een product en aantal. Er wordt niets verzonden.")
      : pending ? "Keuze nog niet ingesteld"
      : label+(!product.automatic && !product.confirmed ? " · "+source+" "+detail : "")+heartbeat;
    if (drafting && product.identity?.message && !settingBatch && !product.orderState) {
      productFeedback.textContent += " · " + product.identity.message;
      productFeedback.title = "Ingesteld " + (snapshot.controller?.configuredProgram || "onbekend")
        + " · Verwacht " + product.program;
    } else productFeedback.removeAttribute("title");
    if(product.outputIssue)productFeedback.textContent+=" · "+product.outputIssue;
    if (product.segmentOnly) {
      productFeedback.textContent="R3.7 · F1V1 eerste beweging via P002 naar P003 · alleen uitlezen";
      els.batchDone.textContent="—";
      els.startBtn.disabled=setBatch.disabled=els.batchWheel.inert=true;
      productChoice.hidden=true;
    }
    if (isR37(product.program)) {
      productFeedback.textContent += snapshot.n9Service
        ? " · R3.7 · alleen diagnose" : " · R3.7 · alleen offline";
      els.startBtn.disabled=true;
    }
    els.startBtn.disabled ||= pending || (!product.automatic && !product.confirmed);
  }
  els.startBtn.textContent = "Start productie";
  handoffBtn.hidden=!stock || !snapshot.handoff?.step;
  handoffBtn.disabled=handoffBtn.hidden || !handoffChoice();
  if(!handoffBtn.hidden)handoffBtn.textContent=labels[snapshot.handoff.step];
  if(stock){
    productFeedback.hidden=false;
    productFeedback.dataset.phase=product.phase;
    const order=snapshot.operations;
    const summary=order?.phase==="cycleStopped" || order?.phase==="complete" ? "" :
      product.orderState==="uncertain" ? "Verzending onzeker. Geen automatische herhaling. · " :
      product.confirmed ? "Aantal bevestigd "+product.confirmed+" · " : "Aantal nog niet bevestigd · ";
    const elapsed=snapshot.controller?.r37Host?.elapsedMs;
    const windowText=Number.isFinite(elapsed)?"Verbonden · "+Math.floor(elapsed/1000)+" s · ":"";
    const planned=boundQuantity!==undefined && product.confirmed!==boundQuantity ?
      "Voorbereid "+boundQuantity+" · " : "";
    productFeedback.textContent=windowText+"Lua kiest op voorraad · "+planned+summary+(order?.message || "Geen actuele productiebediening.")
      +(product.identity?.message?" · "+product.identity.message:"")
      +(snapshot.operations?.inputs?.length?" · "+snapshot.operations.inputs.join(" · "):"");
    const start=snapshot.operations;
    els.startBtn.disabled=!start?.ticket || start.target!==batchWheelValue || start.target!==product.confirmed ||
      startRequestPending || settingBatch || robotActionPending!==null || fault || running;
    productionDialog?.();
    setBatch.disabled=settingBatch || !canSubmitDraft(snapshot);
  }
  const softwareStop = !mock && !snapshot.cell.motionReleased && getCoil("HMI_ESTOP_REQ");
  const reset = snapshot.cell.softwareStopReset;
  els.resetSoftwareStopBtn.hidden = !softwareStop;
  els.resetSoftwareStopBtn.disabled = !reset?.ticket || robotActionPending !== null;
  els.resetSoftwareStopBtn.textContent = robotActionPending === "resetSoftwareStop"
    ? "Controleren…" : "Reset softwarestop";
  els.resetSoftwareStopBtn.title = reset?.message || "Geef de softwarestop vrij met het programma gestopt.";
  els.resetBtn.classList.toggle("hidden", mock || softwareStop);
  els.resetBtn.disabled = !snapshot.cell.motionReleased || robotActionPending !== null || controllerResetBlocked || !snapshot.cell.enabled
    || !snapshot.cell.m31.connected || !snapshot.cell.wieland.connected || snapshot.cell.busy || programState !== 1;
  els.resetBtn.textContent = robotActionPending === "reset"
    ? "Resetten..."
    : (controllerResetBlocked ? "Reset geblokkeerd" : "Reset controller");
  els.resetBtn.title = controllerResetBlocked
    ? "Deze controllerstoring is niet als resetbaar gedocumenteerd; schakel technisch personeel in"
    : "Herstel een resetbare storing vanuit de HMI";
  renderStop(snapshot.controller?.cycleStop);
}

function renderStations() {
  const state = getState();
  const stations = Array.from(document.querySelectorAll(".station"));
  const stationCodes = stations.map((station) => station.dataset.state);
  const now = Date.now();
  stationTiming.observe(state.code, stationCodes, now);
  const activeIndex = snapshot.connected ? stations.findIndex((station) => station.dataset.state === state.code) : -1;
  const cycleComplete = snapshot.connected && (state.code === "S190_CHECK_NEXT_CYCLE"
    || state.code === "S850_BATCH_COMPLETE");

  stations.forEach((station, index) => {
    const active = index === activeIndex;
    const done = cycleComplete || (activeIndex >= 0 && index < activeIndex);
    const wasDone = station.classList.contains("done");
    if (active) {
      const timing = stationTiming.stats(state.code);
      station.style.setProperty("--station-progress", String(stationTiming.progress(state.code, now)));
      station.title = timing.sampleCount > 0
        ? `Gemeten stapduur: ${(timing.durationMs / 1000).toFixed(1)} s (${timing.sampleCount} metingen)`
        : `Verwachte stapduur: ${(timing.durationMs / 1000).toFixed(1)} s; wordt automatisch ingemeten`;
    } else {
      station.style.removeProperty("--station-progress");
      station.removeAttribute("title");
    }
    if (active && wasDone) {
      station.classList.add("progress-reset");
      window.requestAnimationFrame(() => station.classList.remove("progress-reset"));
    }
    station.classList.toggle("active", active);
    station.classList.toggle("done", done);
    if (active) station.setAttribute("aria-current", "step");
    else station.removeAttribute("aria-current");
  });
}

function renderStates() {
  const current = getState();
  els.states.innerHTML = "";
  snapshot.states.forEach((item) => {
    const row = document.createElement("div");
    row.className = `state-item ${item.code === current.code ? "active" : ""}`;
    row.innerHTML = `<span>${item.code}</span><span>${item.label}</span><strong>${item.value}</strong>`;
    els.states.append(row);
  });
}

function registerRow(item, kind) {
  const row = document.createElement("div");
  row.className = "register-row";
  const valueText = typeof item.value === "boolean" ? (item.value ? "1" : "0") : String(item.value);
  row.innerHTML = `
    <span class="reg-address">${item.address}</span>
    <span class="reg-name">${item.name}</span>
    <span class="reg-label">${item.label}</span>
    <strong class="${item.value ? "reg-on" : ""}">${valueText}</strong>
  `;
  row.dataset.kind = kind;
  row.dataset.name = item.name;
  return row;
}

function renderRegisters() {
  els.commandRegisters.innerHTML = "";
  snapshot.coils.forEach((item) => els.commandRegisters.append(registerRow(item, "coil")));
  snapshot.holdingRegisters.forEach((item) => els.commandRegisters.append(registerRow(item, "holding")));

  els.statusRegisters.innerHTML = "";
  snapshot.discreteInputs.forEach((item) => els.statusRegisters.append(registerRow(item, "discrete")));
  snapshot.inputRegisters.forEach((item) => els.statusRegisters.append(registerRow(item, "input")));
}

function renderLog() {
  els.log.innerHTML = "";
  snapshot.machine.log.forEach((line) => {
    const row = document.createElement("div");
    row.textContent = line;
    els.log.append(row);
  });
}

function formatBytes(bytes) {
  if (!Number.isFinite(Number(bytes))) return "onbekende grootte";
  const megabytes = Number(bytes) / (1024 * 1024);
  return `${megabytes.toLocaleString("nl-NL", { maximumFractionDigits: 1 })} MB`;
}

function incidentMoment(incident) {
  const date = incident?.faultAt ? new Date(incident.faultAt) : null;
  return date && !Number.isNaN(date.valueOf())
    ? date.toLocaleString("nl-NL")
    : "Onbekend tijdstip";
}

function selectIncident(incident, force = false) {
  if (!incident) return;
  if (!force && loadedIncidentId === incident.id) return;
  loadedIncidentId = incident.id;
  els.faultVideo.src = `/api/video/incidents/${encodeURIComponent(incident.id)}?v=${Date.now()}`;
  els.faultVideo.load();
  els.faultVideo.classList.remove("hidden");
  els.incidentPlayerPlaceholder.classList.add("hidden");
  els.reloadIncidentVideoBtn.disabled = false;
  els.selectedIncidentTitle.textContent = incidentMoment(incident);
  els.selectedIncidentMessage.textContent = incident.faultMessage || "Geen storingsomschrijving opgeslagen";
  const duration = Number.isFinite(Number(incident.durationSeconds))
    ? `${Math.round(Number(incident.durationSeconds))} s`
    : "duur onbekend";
  els.selectedIncidentDetails.textContent = `${duration} · ${formatBytes(incident.sizeBytes)}`;
  renderIncidentList();
}

function renderIncidentList() {
  els.incidentList.innerHTML = "";
  if (incidentLibrary.length === 0) {
    const empty = document.createElement("div");
    empty.className = "incident-list-empty";
    empty.textContent = "Er zijn nog geen storingvideo's opgeslagen.";
    els.incidentList.append(empty);
    return;
  }

  incidentLibrary.forEach((incident) => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = `incident-item${loadedIncidentId === incident.id ? " active" : ""}`;
    button.addEventListener("click", () => selectIncident(incident));

    if (incident.thumbnailAvailable) {
      const thumbnail = document.createElement("img");
      thumbnail.className = "incident-thumb";
      thumbnail.src = `/api/video/incidents/${encodeURIComponent(incident.id)}/thumbnail`;
      thumbnail.alt = "";
      thumbnail.loading = "lazy";
      button.append(thumbnail);
    } else {
      const thumbnail = document.createElement("span");
      thumbnail.className = "incident-thumb incident-thumb-empty";
      thumbnail.textContent = "Geen beeld";
      button.append(thumbnail);
    }

    const text = document.createElement("span");
    text.className = "incident-item-text";
    const title = document.createElement("strong");
    title.textContent = incidentMoment(incident);
    const message = document.createElement("span");
    message.textContent = incident.faultMessage || "Geen omschrijving";
    text.append(title, message);
    button.append(text);
    els.incidentList.append(button);
  });
}

async function loadIncidentLibrary({ forceSelection = false } = {}) {
  if (incidentRefreshPending) return incidentRefreshPending;
  incidentRefreshPending = api("/api/video/incidents")
    .then((body) => {
      incidentLibrary = Array.isArray(body.incidents) ? body.incidents : [];
      els.incidentRetention.textContent = `Maximaal ${body.maxIncidents || 50} storingen en ${body.retentionDays || 30} dagen`;
      els.incidentCount.textContent = `${incidentLibrary.length} ${incidentLibrary.length === 1 ? "opname" : "opnames"}`;
      const selected = incidentLibrary.find((item) => item.id === loadedIncidentId);
      renderIncidentList();
      if (forceSelection || (!selected && incidentLibrary.length > 0)) selectIncident(incidentLibrary[0], true);
      if (incidentLibrary.length === 0 && loadedIncidentId !== null) clearIncidentPlayer();
    })
    .catch((error) => {
      els.incidentCount.textContent = "Bibliotheek offline";
      els.incidentList.innerHTML = "";
      const failure = document.createElement("div");
      failure.className = "incident-list-empty";
      failure.textContent = error.message;
      els.incidentList.append(failure);
    })
    .finally(() => {
      incidentRefreshPending = null;
    });
  return incidentRefreshPending;
}

function clearIncidentPlayer() {
  loadedIncidentId = null;
  els.faultVideo.removeAttribute("src");
  els.faultVideo.load();
  els.faultVideo.classList.add("hidden");
  els.incidentPlayerPlaceholder.classList.remove("hidden");
  els.reloadIncidentVideoBtn.disabled = true;
  els.selectedIncidentTitle.textContent = "Geen storing geselecteerd";
  els.selectedIncidentMessage.textContent = "";
  els.selectedIncidentDetails.textContent = "";
}

function clearFaultPopupVideo() {
  els.faultPopupVideo.pause();
  els.faultPopupVideo.removeAttribute("src");
  els.faultPopupVideo.load();
  els.faultVideoDialogPlayer.classList.add("hidden");
  els.faultVideoDialog.classList.remove("expanded");
}

function dismissFaultPrompt() {
  if (faultPrompt) faultPrompt.dismissed = true;
  clearFaultPopupVideo();
  if (els.faultVideoDialog.open) els.faultVideoDialog.close();
}

function beginFaultPrompt() {
  const camera = snapshot?.camera || {};
  const activeFault = camera.activeFault || null;
  faultPrompt = {
    baselineIncidentId: camera.latestIncident?.id || null,
    faultAt: activeFault?.faultAt || null,
    incidentId: activeFault?.incidentId || null,
    code: faultCodeText(),
    message: faultMessage(),
    dismissed: false,
  };

  clearFaultPopupVideo();
  els.faultVideoDialogTitle.textContent = `Error ${faultPrompt.code}`;
  els.faultVideoDialogMessage.textContent = faultPrompt.message;
  if (!els.faultVideoDialog.open) els.faultVideoDialog.showModal();
}

function faultVideoPreparationText(camera) {
  if (!camera.enabled || camera.state === "disabled") {
    return "De camera-opname is uitgeschakeld; voor deze storing is geen video beschikbaar.";
  }
  if (camera.error || camera.source?.error) {
    return camera.error || camera.source.error;
  }
  if (camera.state === "post-fault") {
    const remainingMs = Date.parse(camera.postFaultUntil || "") - Date.now();
    const seconds = Math.max(1, Math.ceil(remainingMs / 1000));
    return `De storingvideo wordt voorbereid (nog ongeveer ${seconds} s).`;
  }
  if (camera.state === "finalizing") return "De storingvideo wordt opgeslagen…";
  if (camera.recording) return "De storingvideo wordt voorbereid…";
  return "Voor deze storing is nog geen nieuwe opname beschikbaar.";
}

function updateFaultPrompt() {
  const faultActive = getDiscrete("CELL_FAULT_ACTIVE");
  if (faultActive && lastFaultActive !== true) beginFaultPrompt();
  lastFaultActive = faultActive;

  if (!faultPrompt || faultPrompt.dismissed || !els.faultVideoDialog.open) return;
  if (faultActive) {
    faultPrompt.code = faultCodeText();
    faultPrompt.message = faultMessage();
    els.faultVideoDialogTitle.textContent = `Error ${faultPrompt.code}`;
    els.faultVideoDialogMessage.textContent = faultPrompt.message;
  }
  const camera = snapshot?.camera || { enabled: false, state: "disabled" };
  const activeFault = camera.activeFault;
  if (activeFault?.faultAt) faultPrompt.faultAt = activeFault.faultAt;
  if (activeFault?.incidentId) faultPrompt.incidentId = activeFault.incidentId;

  const latest = camera.latestIncident;
  const latestMatchesFault = latest && (
    (faultPrompt.faultAt && latest.faultAt === faultPrompt.faultAt)
    || (!faultPrompt.faultAt && latest.id !== faultPrompt.baselineIncidentId)
  );
  if (latestMatchesFault) faultPrompt.incidentId = latest.id;

  const videoReady = Boolean(faultPrompt.incidentId);
  els.openFaultVideoBtn.disabled = !videoReady;
  els.faultVideoDialogStatus.textContent = videoReady
    ? "De storingvideo is gereed."
    : faultVideoPreparationText(camera);
}

function liveCameraViews() {
  return [
    {
      tab: "user",
      image: els.userLiveCamera,
      placeholder: els.userLiveCameraPlaceholder,
      inactiveMessage: "Open Bediening om het livebeeld te laden.",
    },
  ];
}

function stopLiveCamera(message = null) {
  liveCameraViews().forEach((view) => {
    view.image.removeAttribute("src");
    view.image.classList.add("hidden");
    view.placeholder.classList.remove("hidden");
    view.placeholder.textContent = message || view.inactiveMessage;
  });
  liveCameraActive = null;
}

function startLiveCamera(force = false) {
  const source = snapshot?.camera?.source;
  const view = liveCameraViews().find((item) => item.tab === activeTab);
  if (!view || document.hidden || !source?.online) {
    stopLiveCamera(source?.error || "Livebeeld is niet beschikbaar.");
    return;
  }
  if (liveCameraActive === activeTab && !force) return;
  stopLiveCamera("Livebeeld wordt geladen…");
  liveCameraActive = activeTab;
  // An MJPEG response never completes, so Chromium does not reliably emit a
  // normal image `load` event. Reveal the element as soon as the stream starts.
  view.image.classList.remove("hidden");
  view.placeholder.classList.add("hidden");
  view.image.src = `/api/video/live?v=${Date.now()}`;
}

function renderCamera() {
  const camera = snapshot?.camera || { enabled: false, state: "disabled" };
  const source = camera.source || { online: false };
  const cameraLive = source.online === true;
  els.cameraLamp.classList.toggle("on", cameraLive);
  els.cameraLamp.classList.toggle("error", !cameraLive);
  els.cameraState.title = cameraLive
    ? "Live camerabron is online"
    : (source.error || "Live camerabron is offline");

  const resolutionText = `${source.resolution || camera.resolution || "onbekend"} @ ${source.desiredFps || camera.fps || "?"} fps`;
  const recordingText = camera.recording ? "Opnamebuffer actief" : "Geen opname";
  els.userLiveCameraResolution.textContent = resolutionText;
  els.userLiveCameraRecording.textContent = recordingText;
  els.incidentRetention.textContent = `Maximaal ${camera.maxIncidents || 50} storingen en ${camera.retentionDays || 30} dagen`;
  els.incidentCount.textContent = `${camera.incidentCount || 0} ${(camera.incidentCount || 0) === 1 ? "opname" : "opnames"}`;

  if (activeTab === "user") startLiveCamera();
  const signature = `${camera.incidentCount || 0}:${camera.latestIncident?.id || ""}`;
  if (signature !== incidentLibrarySignature) {
    incidentLibrarySignature = signature;
    loadIncidentLibrary();
  }
}

function arrangeControls() {
  layoutControls(hasSnapshot ? snapshot : null, activeTab, hasSnapshot ? {
    running:Boolean(getDiscrete("CELL_RUNNING")), fault:Boolean(getDiscrete("CELL_FAULT_ACTIVE")),
  } : {});
}

function render() {
  if (!snapshot) return;
  snapshot.states.forEach((item) => stateByValue.set(item.value, item));
  const notice=document.getElementById("operationNotice");
  notice.textContent=snapshot.interruption||"";
  notice.classList.toggle("hidden",!snapshot.interruption);
  renderCell(snapshot);
  serviceView.render(snapshot);
  renderN9(snapshot);
  renderStatus();
  hasSnapshot = true;
  arrangeControls();
  renderStations();
  renderStates();
  renderRegisters();
  renderLog();
  renderCamera();
  updateFaultPrompt();
}

// Pure presentation. No actions, permission flags, code prompts or tickets.
let n9Expiry, n9LastText;
function renderN9(snapshot) {
  const box = document.getElementById("n9Overview");
  if (!box) return;
  clearTimeout(n9Expiry);
  const state = snapshot?.n9;
  const operation = snapshot?.cell?.n9Operation;
  if (document.body?.dataset) {
    if (operation?.fixture === true) document.body.dataset.n9Fixture = "true";
    else delete document.body.dataset.n9Fixture;
  }
  const title = document.getElementById("n9Summary");
  const signals = document.getElementById("n9Signals");
  const facts = document.getElementById("n9Facts");
  const history = document.getElementById("n9History");
  const stale = () => {
    n9LastText = undefined;
    if (state?.fr5 && els.operatorTitle.textContent===state.fr5.title) {
      els.runState.textContent=els.operatorTitle.textContent="FR5 · geen actuele meting";
      els.operatorMessage.textContent="Verbinding en programmastatus onbekend";
    }
    box.dataset.phase = "unknown";
    title.textContent = "N9 · Geen actuele meting";
    signals.replaceChildren();
    facts.replaceChildren();
    history.replaceChildren();
  };
  if (!state) {
    if (!box.hidden) stale();
    if (snapshot && snapshot.cell?.wieland?.connected) box.hidden = true;
    return;
  }
  box.hidden = false;
  const field = state.source === "field";
  if (field) {
    const now = Date.now();
    const ages = (state.samples ?? []).map(t=>Number.isSafeInteger(t) ? now-t : Infinity);
    if (ages.length !== 2 || ages.some(age=>age<0 || age>=1500)) return stale();
    const left=state.fr5 ? state.fr5.expires-now : Infinity;
    if (state.fr5 && (!(left>0) || now<snapshot.capturedAt)) return stale();
    n9Expiry = setTimeout(stale,Math.min(left,1500-Math.max(...ages)));
  }
  const key = JSON.stringify({...state,samples:undefined});
  if (key === n9LastText) return;
  n9LastText = key;
  box.dataset.phase = state.phase;
  const prefix = operation?.fixture ? "N9 · SIMULATIE" : field ? "N9 · Installatie" : "N9 · Simulatie";
  title.textContent = prefix+" · "+state.message;
  const node = (tag,text) => {const e=document.createElement(tag);e.textContent=text;return e;};
  signals.replaceChildren(...state.items.map(([label,value])=>{
    const line = document.createElement("div");
    line.append(node("dt",label),node("dd",value));
    return line;
  }));
  const detail = [state.stop,...state.reset];
  if (field && operation) detail.push(operation.fixture
    ? "Testapparaten · geen verbinding met de installatie."
    : "Lokale kastbediening · productiestart en beweging geblokkeerd.");
  else if (field) detail.push("K1, toegang, Start en productie zijn niet vrijgegeven.");
  const parts = state.production.sections;
  if (field && state.fr5) detail.push("DO16 is de voedingsopdracht. De stand van K1 blijft onbekend.");
  if (field && !snapshot.connected) {
    if (!state.fr5) detail.push(snapshot.controller?.rpcConnected
      ? "FR5 reageert via RPC. Geen actuele Modbus-gegevens voor het aantal."
      : "Geen actuele robotgegevens. Bij uitgeschakelde FR5 is dit normaal.");
  } else if (field || state.production.product) {
    for (const [label,group] of [["FR5",parts.FAIRINO],["Proces",parts.product],["M31",parts.M31]]) {
      if (group?.length) detail.push(label+" · "+group[0]);
    }
  }
  facts.replaceChildren(...detail.map(t=>node("p",t)));
  history.replaceChildren(...state.changes.map(({at,source,text})=>{
    const time = new Date(at).toLocaleTimeString("nl-NL",{hour12:false,hour:"2-digit",
      minute:"2-digit",second:"2-digit",fractionalSecondDigits:3});
    return node("li",time+" · "+source+" · "+text);
  }));
  history.hidden = state.changes.length === 0;
}

let refreshing = false;
const recordPoll = bindN8Series(document);
async function refresh() {
  if (refreshing) return;
  refreshing = true;
  try {
    snapshot = await api("/api/registers", { signal: AbortSignal.timeout(1500), cache: "no-store" });
    serviceView.record(recordPoll(snapshot));
    render();
  } catch {
    serviceView.record(recordPoll(null));
    renderGlueReading(null);
    hasSnapshot = false;
    productionDialog?.();
    if (!els.stopNotice.classList.contains("hidden")) renderStop("unknown");
    renderCell(null);
    serviceView.render(null);
    renderN9(null);
    productChoice.disabled = setBatch.disabled = true;
    productFeedback.textContent = els.heartbeatView.textContent = "Geen actuele terugmelding";
    els.startBtn.disabled = els.enableCellBtn.disabled = els.resetBtn.disabled = true;
    els.resetSoftwareStopBtn.disabled = true;
    els.batchDone.textContent = els.batchTargetView.textContent = els.activeState.textContent = "—";
    els.cycleCount.textContent = "Cycli —";
    els.operatorTitle.textContent = "HMI offline";
    els.operatorMessage.textContent = "Geen actuele gegevens van de cel";
    arrangeControls();
    els.lampAmber.classList.remove("on");
    els.lampGreen.classList.remove("on");
    document.querySelectorAll(".station").forEach(station => {
      station.classList.remove("done","active");
      station.removeAttribute("aria-current");
    });
    els.runState.className = "status-pill status-fault";
    els.runState.textContent = "Offline";
    els.bridgeLamp.classList.remove("on");
    els.bridgeLamp.classList.add("error");
    els.remoteIoLamp.classList.remove("on");
    els.remoteIoLamp.classList.add("error");
  } finally {
    refreshing = false;
  }
}

function activateTab(tabName) {
  activeTab = tabName;
  serviceView.show(activeTab);
  const service = ["maintenance","air","path","cell","troubleshoot"].includes(activeTab);
  document.querySelector("#serviceHeader").hidden = !service;
  document.querySelectorAll(".tab").forEach(tab => {
    const selected = tab.dataset.tab === activeTab
      || (service && tab.matches('.tabs [data-tab="maintenance"]'));
    tab.classList.toggle("active", selected);
    if (selected) tab.setAttribute("aria-current","page");
    else tab.removeAttribute("aria-current");
  });
  arrangeControls();
    document.querySelectorAll(".tab-page").forEach((page) => {
      page.classList.toggle("active", page.id === `${activeTab}Tab`);
    });
    if (activeTab === "user") {
      startLiveCamera();
    } else {
      stopLiveCamera();
      if (activeTab === "camera") loadIncidentLibrary();
    }
}

document.querySelectorAll(".tab").forEach((button) => {
  button.addEventListener("click", () => {
    activateTab(button.dataset.tab);
    window.scrollTo(0,0);
  });
});

// post() shows a failed request in the common alert above every tab.
function showRequestError(error) {
  document.querySelector("#cellError").textContent = error.message;
}
for (const name of ["start", "stop", "estop", "ack"]) {
  document.querySelector("#" + name + "Btn").addEventListener("click", event => {
    if (name === "start") {
      if (event.currentTarget.disabled || event.currentTarget.hidden) return;
      if (settingBatch || (batchTargetEditing && batchWheelValue!==getHoldingRegister("HMI_BATCH_TARGET"))
          || (productEditing && productChoice.value!==(snapshot.product?.requested || ""))) {
        return showRequestError(new Error("Stel eerst het gekozen product en aantal in."));
      }
      if(snapshot.product?.program===automaticProgram)return confirmProduction(event);
      event.currentTarget.disabled = true;
    }
    command(name).catch(showRequestError);
  });
}
els.closeFaultVideoDialogBtn.addEventListener("click", dismissFaultPrompt);
els.faultVideoDialog.addEventListener("cancel", (event) => {
  event.preventDefault();
  dismissFaultPrompt();
});
els.openFaultVideoBtn.addEventListener("click", () => {
  if (!faultPrompt?.incidentId) return;
  els.faultVideoDialog.classList.add("expanded");
  els.faultVideoDialogPlayer.classList.remove("hidden");
  els.faultPopupVideo.src = `/api/video/incidents/${encodeURIComponent(faultPrompt.incidentId)}?v=${Date.now()}`;
  els.faultPopupVideo.load();
  els.faultPopupVideo.play().catch(() => {});
});
els.reloadIncidentVideoBtn.addEventListener("click", () => {
  const incident = incidentLibrary.find((item) => item.id === loadedIncidentId);
  if (incident) selectIncident(incident, true);
});
liveCameraViews().forEach((view) => {
  view.image.addEventListener("load", () => {
    if (liveCameraActive !== view.tab) return;
    view.image.classList.remove("hidden");
    view.placeholder.classList.add("hidden");
  });
  view.image.addEventListener("error", () => {
    if (liveCameraActive !== view.tab) return;
    stopLiveCamera("Livebeeld kon niet worden geladen. Controleer de camerabron en probeer opnieuw.");
  });
});
document.addEventListener("visibilitychange", () => {
  if (document.hidden) stopLiveCamera();
  else if (activeTab === "user") startLiveCamera(true);
});

document.querySelector("#enableCellBtn").addEventListener("click", async () => {
  robotActionPending = "enable";
  operatorNotice = {
    title: "Cel inschakelen",
    message: isSafeguardTrigger(snapshot?.controller?.error)
      ? "Safeguard-fout wissen en foutvrijgave controleren; daarna robot activeren en cel inschakelen"
      : "Productieprogramma controleren, robot activeren, automatische modus kiezen en Lua-programma starten",
    expiresAt: Date.now() + 15000,
  };
  renderStatus();

  try {
    await command("enable");
    operatorNotice = {
      title: "Cel ingeschakeld",
      message: "Robotactivatie, automatische modus, productieprogramma en robot-heartbeat zijn actief",
      expiresAt: Date.now() + 5000,
    };
  } catch (error) {
    operatorNotice = {
      title: "Inschakelen mislukt",
      message: error.message,
      expiresAt: Date.now() + 10000,
    };
  } finally {
    robotActionPending = null;
    renderStatus();
  }
});

els.resetSoftwareStopBtn.addEventListener("click", async () => {
  const ticket = snapshot?.cell?.softwareStopReset?.ticket;
  if (!ticket || els.resetSoftwareStopBtn.disabled) return;
  if (!window.confirm("Softwarestop vrijgeven? Controleer of de oorzaak is verholpen en de cel vrij is. Het programma blijft gestopt.")) return;
  robotActionPending = "resetSoftwareStop";
  renderStatus();
  try {
    await post("/api/software-stop/reset", { confirmed: true, ticket });
    operatorNotice = {
      title: "Softwarestop opgeheven",
      message: "FAIRINO is gestopt en storingsvrij.",
      expiresAt: Date.now() + 8000,
    };
  } catch (error) {
    showRequestError(error);
  } finally {
    robotActionPending = null;
    renderStatus();
  }
});

document.querySelector("#resetBtn").addEventListener("click", async () => {
  robotActionPending = "reset";
  els.resetBtn.classList.remove("reset-progress-complete");
  els.resetBtn.classList.add("reset-progress-running");
  operatorNotice = {
    title: "Controller resetten",
    message: "Fout wissen en gestopte toestand behouden",
    expiresAt: Date.now() + 10000,
  };
  renderStatus();

  try {
    await command("reset");
    operatorNotice = {
      title: "Reset voltooid",
      message: "Robotfout gewist. Het programma blijft gestopt.",
      expiresAt: Date.now() + 5000,
    };
    els.resetBtn.classList.remove("reset-progress-running");
    els.resetBtn.classList.add("reset-progress-complete");
    await new Promise((resolve) => window.setTimeout(resolve, 320));
  } catch (error) {
    operatorNotice = {
      title: "Reset mislukt",
      message: error.message,
      expiresAt: Date.now() + 10000,
    };
  } finally {
    els.resetBtn.classList.remove("reset-progress-running", "reset-progress-complete");
    robotActionPending = null;
    renderStatus();
  }
});

document.querySelector("#exitHmiBtn").addEventListener("click", () => {
  els.exitHmiStatus.classList.add("hidden");
  els.exitHmiDialog.showModal();
});

document.querySelector("#confirmExitHmiBtn").addEventListener("click", (event) => {
  event.preventDefault();
  window.close();

  // Chromium app windows normally close immediately. If the browser blocks
  // window.close(), keep the confirmation open and show the safe fallback.
  window.setTimeout(() => {
    els.exitHmiStatus.classList.remove("hidden");
  }, 500);
});

productChoice.addEventListener("change", () => {
  productEditing = true;
  if (draftProfile) batchTargetEditing = true;
  renderStatus();
});
setBatch.addEventListener("click", async () => {
  if (settingBatch || !hasSnapshot || setBatch.disabled) return;
  if (draftProfile && !canSubmitDraft(snapshot)) return;
  const selection = productChoice.disabled ? {} : {product:productChoice.value || null};
  if (draftProfile && snapshot.product.orderTicket != null) selection.orderTicket = snapshot.product.orderTicket;
  settingBatch = true;
  productChoice.disabled = setBatch.disabled = els.startBtn.disabled = true;
  try {
    await post("/api/holding", {name:"HMI_BATCH_TARGET", value:normalizeBatchTarget(batchWheelValue), ...selection});
    batchTargetEditing = productEditing = false;
  } catch (error) {
    showRequestError(error);
  } finally {
    settingBatch = false;
    if (hasSnapshot) render();
  }
});

els.batchWheel.addEventListener("pointerdown", (event) => {
  batchTargetEditing = true;
  batchWheelPointer = {
    id: event.pointerId,
    y: event.clientY,
    scrollTop: els.batchWheel.scrollTop,
  };
});

els.batchWheel.addEventListener("pointerup", (event) => {
  if (!batchWheelPointer || batchWheelPointer.id !== event.pointerId) return;
  const dragged = Math.abs(event.clientY - batchWheelPointer.y) > 8
    || Math.abs(els.batchWheel.scrollTop - batchWheelPointer.scrollTop) > 5;
  if (dragged) batchWheelSuppressClickUntil = Date.now() + 300;
  batchWheelPointer = null;
});

els.batchWheel.addEventListener("pointercancel", () => {
  batchWheelSuppressClickUntil = Date.now() + 300;
  batchWheelPointer = null;
});

els.batchWheel.addEventListener("wheel", () => {
  batchTargetEditing = true;
}, { passive: true });

els.batchWheel.addEventListener("scroll", () => {
  if(els.batchWheel.inert || draftProfile===r37Program) return;
  const value = batchValueFromScroll(els.batchWheel.scrollTop, batchWheelRowHeight);
  if (value !== batchWheelValue) {
    batchWheelValue = value;
    updateBatchWheelAppearance();
  }
}, { passive: true });

els.batchWheel.addEventListener("click", (event) => {
  const option = event.target.closest(".batch-wheel-option");
  if (!option || Date.now() < batchWheelSuppressClickUntil) return;
  const value = normalizeBatchTarget(option.dataset.value);
  batchTargetEditing = true;
  if (value === batchWheelValue) openBatchKeypad();
  else setBatchWheelValue(value);
});

els.batchWheel.addEventListener("keydown", (event) => {
  if (event.key === "ArrowUp" || event.key === "ArrowDown") {
    event.preventDefault();
    batchTargetEditing = true;
    const direction = event.key === "ArrowDown" ? 1 : -1;
    setBatchWheelValue(batchWheelValue + direction);
  } else if (event.key === "Enter" || event.key === " ") {
    event.preventDefault();
    openBatchKeypad();
  }
});

els.batchKeypad.addEventListener("click", (event) => {
  const button = event.target.closest("button[data-key]");
  if (button) enterBatchKey(button.dataset.key);
});

els.batchKeypadDialog.addEventListener("keydown", (event) => {
  if (/^\d$/.test(event.key)) {
    event.preventDefault();
    enterBatchKey(event.key);
  } else if (event.key === "Backspace") {
    event.preventDefault();
    enterBatchKey("backspace");
  } else if (event.key === "Enter" && !els.acceptBatchKeypadBtn.disabled) {
    event.preventDefault();
    els.acceptBatchKeypadBtn.click();
  }
});

document.querySelector("#closeBatchKeypadBtn").addEventListener("click", closeBatchKeypad);
document.querySelector("#cancelBatchKeypadBtn").addEventListener("click", closeBatchKeypad);
els.batchKeypadDialog.addEventListener("cancel", (event) => {
  event.preventDefault();
  closeBatchKeypad();
});
els.acceptBatchKeypadBtn.addEventListener("click", () => {
  const value = Number(keypadDigits);
  if (!Number.isFinite(value) || value < BATCH_MIN || value > BATCH_MAX) return;
  batchTargetEditing = true;
  setBatchWheelValue(value);
  closeBatchKeypad();
});

const serviceView=bindServiceView(post);
bindCell(post);
setInterval(refresh, 350);
initializeBatchWheel();
activateTab(activeTab);
refresh();
