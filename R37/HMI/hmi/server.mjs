import {readAutoRegisters,decodeAutoRegisters} from "./r37-modbus.mjs";
import {r37RegisterPath} from "./r37-writer.mjs";
import {productionRequest,expectedProgram} from "./r37-production.mjs";
import {matchesLoadedProgram,automaticProgram,QuantityReceipt} from "./r36-product.mjs";
import {outputGuard} from "./r37-output-guard.mjs";
import {serviceObservation,serviceReport,legacyReadback} from "./n9-service.mjs";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import {fileURLToPath} from "node:url";
import { extname, join, normalize } from "node:path";
import { CameraSourceClient, cameraSourceConfigFromEnv } from "./camera-source.mjs";
import { normalizeBatchTarget } from "./batch-selector.mjs";
import { prepareCellEnable } from "./cell-startup.mjs";
import {
  controllerFaultInfo,
  controllerFaultMessage,
  overlayControllerFault,
} from "./controller-status.mjs";
import {
  CycleFaultVideoRecorder,
  serveThumbnail,
  serveVideoFile,
  videoRecorderConfigFromEnv,
} from "./cycle-video-recorder.mjs";
import { FairinoRpcClient, FairinoRpcError, normalizeProgramName } from "./fairino-rpc.mjs";
import {
  heartbeatTimeoutConfigFromEnv,
  luaHeartbeatStatus,
  observeLuaHeartbeat,
  r37CounterView,
  robotSampleLifetime,
} from "./heartbeat-status.mjs";
import { createSingleFlight, ModbusTcpClient, readBits, readRegisters, writeSingle } from "./modbus-client.mjs";
import { createFieldBus, doorsClosed, n7DiagnosticCrc, powerConditions, powerStatus, processReady, requireCondition, resetConditions } from "./cell-io.mjs";
import { PowerRequest } from "./power-request.mjs";
import { n9RigOnly } from "./n9-startup.mjs";
import {localAirOwner} from "./n9-wieland-owner.mjs";
import { takeN9Scope, n9Controls, n9Post } from "./n9-operation-session.mjs";
import { CycleStop, writeCycleStop } from "./cycle-stop.mjs";
import { ProgramEnd } from "./program-end.mjs";
import { probeTcpEndpoint } from "./remote-io-status.mjs";
import {serviceStatus,pressureHistory} from "./service-status.mjs";
import {createR37ProgramSession} from "./r37-program-session.mjs";
import {createServiceAir} from "./service-air.mjs";
import {originDisplay} from "./r37-origin.mjs";
import {closedFrames} from "./n9-closed-air.mjs";
import {readMonitoredStop} from "./n9-fr5-context.mjs";
import { checkStandstill, checkIdleProgram } from "./fr5-standstill.mjs";
import { loadMotion } from "./r2-motion.mjs";
import { n9Operations, N9Changes, robotPollNotice } from "./n9-operations.mjs";
import { fieldShutdownStatus } from "./controlled-shutdown.mjs";
import { n9DiagnosticCrc, rejectedTimerCrc } from "./wieland-profile.mjs";
import { firstProductStatus, r2Program } from "./r2-first-product.mjs";
import { draftR36, R36Selection } from "./r36-selection.mjs";
import { r36Identity, r36Counts, R36Receipt, byProduct, byRecipe, heartbeatPeriod, orderRegisters, recipeFeedback, r36Program, r37FirstProgram, r37AllProgram, isR37 } from "./r36-product.mjs";
import { inputs as I, outputs as O, cabinet as C } from "./m31-map.generated.mjs";

const root = fileURLToPath(new URL(".", import.meta.url));
const port = Number(process.env.PORT || 8787);
const bindHost = process.env.HMI_BIND_HOST || "127.0.0.1";
const bridgeMode = process.env.HMI_BRIDGE_MODE;
const fairinoHost = process.env.FAIRINO_HOST || "192.168.58.2";
const fairinoPort = Number(process.env.FAIRINO_PORT || 502);
const fairinoRpcPort = Number(process.env.FAIRINO_RPC_PORT || 20003);
// Keep the site's previous selection visible for diagnosis. Never let a
// legacy override select the old program for a new R2 run.
const configuredProgram = normalizeProgramName(process.env.FAIRINO_PROGRAM_NAME || r2Program);
const fairinoProgramName = r2Program;
const configurationMatches = configuredProgram === fairinoProgramName;
// This selects a register layout only. None of the R2 command paths or
// permissions can use a matching R3.6 filename as their authorization.
const r37Field = bridgeMode === "modbus" && isR37(configuredProgram);
const recipeProgram = r37Field ? configuredProgram : r36Program;
const recipeField = bridgeMode === "modbus" && configuredProgram === recipeProgram;
const automaticField=recipeField && configuredProgram===automaticProgram;
const r36Receipt = automaticField?new QuantityReceipt():new R36Receipt(recipeProgram);
const unitId = Number(process.env.FAIRINO_UNIT_ID || 1);
if (bridgeMode!=="modbus" || process.env.LONGUS_R37_LAPTOP==="1" ||
    !["0","false"].includes(process.env.HMI_OUTPUT_TESTS_ENABLED))
  throw Error("Geen passende HMI-configuratie voor de cel");
const outputTestsEnabled=false;
const motion = await loadMotion();
// This offline profile is a viewer, including before the first sample
// and on disconnect. Never derive write access from a received CRC.
const n9Trial = n9RigOnly(process.env, motion.previewOnly);
if(n9Trial)throw Error("Gebruik de bestaande celconfiguratie.");
const scopedOwner = takeN9Scope(process.env,root,async phase=>{
  const [,error,program,loaded]=robotReadings();
  requireCondition(program?.value===1 && matchesCabinetProgram(loaded?.value)
    && error?.value?.mainCode===0
    && error.value.subCode===0 && allRequestsIdle(), "Actuele stilstand of programmanaam ontbreekt");
  await checkController(phase,loaded.value);
},motion.previewOnly,{current:powerChoice,pauseQueries:pauseForPowerOff,controller:onlineCabinetState,transport:stationTransport,
  productionRuntime:()=>({client:modbusClient,rpc:fairinoRpc,host:r37Host?.view()}),
  canTransfer(counter){
    const s=field?.n9Operator?.status();
    return s?.phase==="released" && s.counter===counter && s.valveSession===true &&
      s.guardedAir===true && !s.supplyLost && !s.pressureIssue && !s.busy && !s.interrupted &&
      !field.valves?.busy && !n9End && !queryPaused && n9Idle() && onlineCabinetState()?.fr5Stopped===true;
  },
  readMonitored:({signal})=>readMonitoredStop(enclosedFrames,{host:fairinoHost,rpcPort:fairinoRpcPort,signal})});
// The operator owns only cabinet actions and the two stop commands. Do
// not change the R2 name used by load, enable, heartbeat or movement.
const cabinetProgram = scopedOwner?.program ?? r2Program;
const cabinetLabel = isR37(cabinetProgram) ? "R3.7" : cabinetProgram===r36Program ? "R3.6" : "R2";
function matchesCabinetProgram(name) {
  return configuredProgram===cabinetProgram &&
    matchesLoadedProgram(name,cabinetProgram);
}
const diagnosticOnly = bridgeMode === "modbus" && !n9Trial
  && [n9DiagnosticCrc,rejectedTimerCrc].includes(process.env.WIELAND_CRC_WIRE?.toLowerCase());
const motionReleased = !diagnosticOnly && !n9Trial && !motion.previewOnly;
// Only the installed diagnostic service may listen for an independent
// one-use local permit. Never opt in through an HTTP request or an env grant.
const serviceContext=serviceObservation();
if(serviceContext)requireCondition(diagnosticOnly && !scopedOwner && !n9Trial && motion.previewOnly &&
  !motionReleased && !outputTestsEnabled && process.env.WIELAND_CRC_WIRE===n9DiagnosticCrc,
  "Afwijkende N9-diagnosesessie");
const localCabinet=!!(scopedOwner?.powerOnly || scopedOwner?.localWieland);
const enclosedFrames=scopedOwner?.enclosed && localCabinet && automaticField ? closedFrames(scopedOwner.lostFrames) : undefined;
const finishedLocalOrder=()=>!!scopedOwner?.orderPanel && production.completed &&
  programSession.status().phase==="bound" && r37Host?.view().phase==="closed";
const observingAir=()=>!!enclosedFrames && (scopedOwner.airMode===true || finishedLocalOrder());
const originReader=localCabinet && automaticField ? originDisplay(fairinoHost,undefined,enclosedFrames) : null;
function releaseDisplay(){
  if(!observingAir())originReader?.close();
}
async function freshCabinetRest(stopActive){
  if(!observingAir())return checkStandstill(fairinoHost,stopActive);
  const reading=await scopedOwner.readStopped({signal:scopedOwner.signal});
  requireCondition(observingAir() && reading.frames.every(f=>f[564]===Number(stopActive) && f[565]===Number(stopActive)),
    "De beide FR5-stopkanalen passen niet bij de kaststand");
}
// Only the protected installation may supply a cabinet owner.
const eiSlot=null;
const n9Owner=scopedOwner;
const production=productionRequest(()=>scopedOwner?.productionLease);
const productionScope=scopedOwner?.programSource ?? (!scopedOwner?.localWieland ? scopedOwner : undefined);
requireCondition(diagnosticOnly && !motionReleased && (!n9Owner || (n9Owner.fixture===false &&
  n9Owner.localWieland===true && n9Owner.enclosed===true && !n9Owner.n9Relay)),
  "Afwijkende lokale bediening");
let r36Selection;
const orderOutputs=recipeField && (automaticField || recipeProgram===r37AllProgram)
  ? outputGuard(()=>r36Selection?.invalidateOffer()) : undefined;
const field = bridgeMode === "modbus"
  ? createFieldBus(process.env,checkController,motion.previewOnly,n9Owner?.restart,undefined,eiSlot,n9Owner,serviceContext?.survey,orderOutputs?.observe) : null;
const heartbeatTimeouts = heartbeatTimeoutConfigFromEnv();
const strictR37 = r37Field || configuredProgram===r37FirstProgram;
if (strictR37) {
  // Both the route interpreter and the register owner use the same upper bound.
  for (const k of ["idleMs","motionMs"]) heartbeatTimeouts[k]=Math.min(robotSampleLifetime,heartbeatTimeouts[k]);
}

const mime = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
};

const states = [
  { code: "S00_INIT", value: 0, label: "Init" },
  { code: "S20_WAIT_READY", value: 20, label: "Ready check" },
  { code: "S30_WAIT_START", value: 30, label: "Wachten op start" },
  { code: "S40_SELECT_FILTER_DISPENSER", value: 40, label: automaticField ? "Lua kiest de dispensers" : "Filter kiezen" },
  { code: "S50_DISPENSE_FILTER", value: 50, label: "Filter klaarzetten" },
  { code: "S60_PICK_FILTER", value: 60, label: "Filter pakken" },
  { code: "S70_PLACE_FILTER_IN_CLAMP", value: 70, label: "Filter in klem leggen" },
  { code: "S80_CLAMP_FILTER", value: 80, label: "Filter vastklemmen" },
  { code: "S90_DISPENSE_CHECK_VALVE", value: 90, label: "Keerklep aanvoeren" },
  { code: "S100_PICK_CHECK_VALVE", value: 100, label: "Keerklep pakken" },
  { code: "S110_APPLY_GLUE", value: 110, label: "Lijmen tijdens de draaiing" },
  { code: "S120_INSERT_CHECK_VALVE", value: 120, label: "Plaats keerklep" },
  { code: "S130_PRESS_CHECK_VALVE", value: 130, label: "Aandrukken" },
  { code: "S140_UNCLAMP_FILTER", value: 140, label: "Klem openen" },
  { code: "S150_PICK_FINISHED_FILTER", value: 150, label: "Gereed product pakken" },
  { code: "S160_PLACE_IN_DRYING_ROW", value: 160, label: "Droogrij plaatsen" },
  { code: "S170_INDEX_DRYING_ROW", value: 170, label: "Droogrij indexeren" },
  { code: "S180_CYCLE_COMPLETE", value: 180, label: "Cyclus klaar" },
  { code: "S190_CHECK_NEXT_CYCLE", value: 190, label: "Volgende cyclus" },
  { code: "S800_MATERIAL_EMPTY", value: 800, label: "Materiaal leeg" },
  { code: "S850_BATCH_COMPLETE", value: 850, label: "Batch klaar" },
  { code: "S900_FAULT", value: 900, label: "Fault actief" },
  { code: "S910_WAIT_RESET", value: 910, label: "Wacht op reset" },
  { code: "S990_SAFETY_STOP", value: 990, label: "Safety stop" },
];

const coils = [
  { address: 100, name: "HMI_START_REQ", label: "Start request" },
  { address: 101, name: "HMI_RESET_REQ", label: "Reset request" },
  { address: 102, name: "HMI_STOP_REQ", label: "Stop request" },
  { address: 103, name: "HMI_AUTO_MODE_REQ", label: "Auto mode request" },
  { address: 104, name: "HMI_ACK_REQ", label: "Acknowledge request" },
  { address: 105, name: "HMI_ESTOP_REQ", label: "Emergency stop request" },
];

const holdingRegisters = [
  { address: 100, name: "HMI_BATCH_TARGET", label: "Batch target" },
  { address: 101, name: "HMI_HEARTBEAT", label: "HMI heartbeat" },
  ...(automaticField || (serviceContext && !recipeField) ? [] :
    [{ address: 102, name: "HMI_RECIPE", label: "Recipe" }]),
];

const discreteInputs = [
  { address: 100, name: "CELL_READY", label: "Ready" },
  { address: 101, name: "CELL_RUNNING", label: "Running" },
  { address: 102, name: "CELL_FAULT_ACTIVE", label: "Fault active" },
  { address: 103, name: "CELL_SAFETY_OK", label: "Safety OK" },
  { address: 104, name: "CELL_GLUE_ACTIVE", label: "Glue active" },
  { address: 105, name: "CELL_CLAMP_CLOSED", label: "Clamp closed" },
  { address: 106, name: "CELL_GRIPPER_OK", label: "Gripper OK" },
  { address: 107, name: "CELL_BATCH_COMPLETE", label: "Batch complete" },
  { address: 108, name: "CELL_COMMS_OK", label: "Comms OK" },
];

const inputRegisters = [
  { address: 100, name: "CELL_STATE", label: "Cell state" },
  { address: 101, name: "CELL_FAULT_CODE", label: "Fault code" },
  { address: 102, name: "CELL_CYCLE_COUNT", label: "Cycle count" },
  { address: 103, name: "CELL_BATCH_TARGET_ECHO", label: "Batch target echo" },
  { address: 104, name: "CELL_BATCH_DONE", label: "Batch done" },
  { address: 105, name: "CELL_ROBOT_HEARTBEAT", label: "Robot heartbeat" },
];
if (recipeField && !automaticField) inputRegisters.push(recipeFeedback);

const machine = {
  stateIndex: 0,
  faultCode: 0,
  cycleCount: 0,
  batchDone: 0,
  running: false,
  robotHeartbeat: 0,
  log: [],
};

const values = {
  coils: Object.fromEntries(coils.map((item) => [item.name, false])),
  holdingRegisters: {
    HMI_BATCH_TARGET: 10,
    HMI_HEARTBEAT: 0,
    HMI_RECIPE: 1,
  },
  discreteInputs: Object.fromEntries(discreteInputs.map((item) => [item.name, false])),
  inputRegisters: Object.fromEntries(inputRegisters.map((item) => [item.name, 0])),
};
const modbusClient = new ModbusTcpClient({
  host: fairinoHost,
  port: fairinoPort,
  unitId,
  timeout: 2000,
});
// A configured program only selects a register layout. The existing
// production authorization is independent from an order, as is Start.
// Only a separately owned, revocable register session can construct a writer.
// The ordinary diagnostic launcher, program name and HTTP server cannot.
const firstSegment=bridgeMode==="modbus" && configuredProgram===r37FirstProgram;
let registerPath=firstSegment ? r37RegisterPath(modbusClient,undefined,undefined,r37FirstProgram) :
  recipeField && (recipeProgram===r37AllProgram || automaticField)
  ? r37RegisterPath(modbusClient,scopedOwner?.fixture===true
      ? scopedOwner.registerLease?.(modbusClient) : undefined,undefined,recipeProgram) : undefined;
let orderChannel=registerPath ? registerPath.channel :
  recipeField && scopedOwner?.fixture===true ? scopedOwner.orderChannel?.(modbusClient) : undefined;
function bindSelection(channel) {
  return !firstSegment && channel && new R36Selection(channel,()=>{
  const status=field.status();
  return !shuttingDown && !scopedOwner.signal.aborted && !robotStartupAction &&
    (!automaticField || !localCabinet || (!production.spent && field.n9Operator &&
      scopedOwner.productionLease && n9ProgramState(status).programControl && r37Host?.view().current)) &&
    !n9End && !field.commands.busy && !status.busy && status.wieland?.connected===true &&
    status.m31?.connected===true && (!orderOutputs || orderOutputs.check(status.m31)) &&
    !status.wieland.fault && !status.wieland.stopEcho &&
    !status.wieland.stopLatched && !status.wieland.access && !status.wieland.unlockCommand;
},undefined,recipeProgram);
}
r36Selection=bindSelection(orderChannel);
const fairinoRpc = new FairinoRpcClient({
  host: fairinoHost,
  port: fairinoRpcPort,
  timeout: 3000,
  verifyDelayMs: 1000,
});

let robotStartupAction = null;
let commandVersion = 0;
let programEnd = field?.n9Operator?.programEnd ?? new ProgramEnd();
const cycleStop = new CycleStop();
// The R2 interpreter and the ordinary N9 stop are distinct operations.
// Keep the observed cycle-stop request high through a confirmed interpreter
// end. It cannot authorize Start, a reset or another program request.
let n9End=null,endingR37=false;
function n9ProgramState(status) {
  const operation=field.n9Operator.status();
  const programControl=operation.phase==="released" && !operation.busy &&
    !n9Owner.signal.aborted && status.wieland.connected && status.m31.connected &&
    status.wieland.eventCounter===operation.counter && n9Owner.programControl(operation);
  return {...operation,programControl};
}
function endCell(status=field.status()) {
  if(!field.n9Operator) return status;
  const op=n9ProgramState(status);
  return {...status,busy:op.busy,simulated:false,diagnosticOnly:false,n9Operation:op};
}
function n9CanStopCycle() {
  const [mb,error,program,loaded]=robotReadings();
  return !n9End && !robotStartupAction && !shuttingDown && !motionReleased
    && n9ProgramState(field.status()).programControl && matchesCabinetProgram(loaded?.value)
    && program?.value===2
    && error?.value?.mainCode===0 && error.value.subCode===0 && mb?.value?.comms===true
    && mb.value.requested===false && !mb.value.otherRequest && !mb.value.fault
    && Object.values(values.coils).every(value=>value===false);
}
function n9ControlOrigin(req) {
  const local="127.0.0.1:"+hmiServer.address().port;
  return req.socket.localAddress==="127.0.0.1" && req.socket.remoteAddress==="127.0.0.1"
    && req.headers.host===local && req.headers.origin==="http://"+local
    && req.headers["content-length"]>0 && req.headers["content-length"]<=512 && !req.headers["transfer-encoding"];
}
function n9StopHeld() {
  return n9End?.phase==="ended" && n9End.counter===field.n9Operator.status().counter
    && n9End.operator===field.n9Operator && !n9Owner.signal.aborted
    && values.coils.HMI_STOP_REQ===true && !robotStartupAction
    && !values.discreteInputs.CELL_RUNNING && !values.discreteInputs.CELL_FAULT_ACTIVE
    && coils.every(({name})=>name==="HMI_STOP_REQ" || !values.coils[name]);
}
const requestCycleStop = createSingleFlight(async () => {
  const version = commandVersion;
  const before = endCell();
  const [baseline, , program, loaded] = robotReadings();
  try {
    await cycleStop.request(() => modbusClient.runExclusive(request =>
      writeCycleStop(request, addressOf(coils, "HMI_STOP_REQ"))));
    if (version === commandVersion && !robotStartupAction && bindHost === "127.0.0.1"
        && program?.value === 2 && (field.n9Operator ? matchesCabinetProgram(loaded?.value)
          : configurationMatches && normalizeProgramName(loaded?.value) === fairinoProgramName)) {
      programEnd.begin(before, loaded.value, baseline?.value);
      programEnd.observeCell(endCell());
    }
    pushLog("Stop na cyclus · stopbit hoog teruggelezen. Wacht op de programmastatus.");
  } catch (error) {
    pushLog("Stop na cyclus onbevestigd · " + error.message);
    throw new FairinoRpcError("Stopverzoek onbevestigd. Controleer de controller. Er wordt niet automatisch herhaald.");
  }
});

// The software stop is an HMI request, separate from the FR5 reset and
// the Wieland safety circuit. Only acknowledge it in a stopped R2 preview.
function softwareStopIssue(m, w) {
  if (!m?.connected || m.doReadback?.length !== 16
      || !m.doReadback.every((on, i) => on === (i === C.DO_ROBOT_POWER))) {
    return "Controleer de M31-uitgangen en robotvoeding.";
  }
  if (!doorsClosed(w) || w.crc !== n7DiagnosticCrc || w.s0Ok !== true
      || w.resetInput !== false || !Number.isInteger(w.eventCounter)
      || typeof w.si !== "boolean" || (w.inputWord & 0x1c0) !== 0) {
    return "Controleer Wieland, deuren en kastopdrachten.";
  }
  return null;
}

const softwareStopRequest = new PowerRequest(undefined, softwareStopIssue, "softwarestop",
  "Vrijgave onbevestigd. Controleer softwarestop en programmastatus ter plaatse.");

function runRobotStartupAction(operation) {
  if (robotStartupAction) {
    throw new FairinoRpcError(
      "Een andere celopstart- of resetactie is al actief",
      409,
    );
  }

  const current = Promise.resolve().then(operation);
  robotStartupAction = current;
  current.finally(() => {
    if (robotStartupAction === current) robotStartupAction = null;
  }).catch(() => {});
  return current;
}

const enableCell = () => runRobotStartupAction(async () => {
  await readModbusSnapshot();
  const { programState, resetResult } = await prepareCellEnable(fairinoRpc, {
    hmiEstopActive: values.coils.HMI_ESTOP_REQ,
  });
  if (resetResult) {
    pushLog("Safeguard-controllerfout 7/15 gewist en foutvrijgave 0/0 bevestigd");
  }
  if (programState === 2) {
    const loadedProgram = await fairinoRpc.getLoadedProgram();
    if (normalizeProgramName(loadedProgram) !== normalizeProgramName(fairinoProgramName)) {
      throw new FairinoRpcError(
        `Cel inschakelen geweigerd: onverwacht programma actief (${loadedProgram})`,
        409,
      );
    }
    const heartbeatBefore = Number(values.inputRegisters.CELL_ROBOT_HEARTBEAT || 0);
    const heartbeatAfter = await waitForLuaHeartbeat(heartbeatBefore);
    pushLog(`Cel is al ingeschakeld met ${normalizeProgramName(loadedProgram)}`);
    return { alreadyRunning: true, loadedProgram, heartbeatBefore, heartbeatAfter };
  }
  if (programState !== 1) {
    throw new FairinoRpcError(
      `Cel inschakelen geweigerd: Lua-programmastatus ${programState}; stop het programma eerst`,
      409,
    );
  }

  const startResult = await startConfiguredProgram();
  pushLog(
    `Cel ingeschakeld; ${normalizeProgramName(startResult.loadResult.loadedAfter)} actief na ${startResult.runResult.attempts} startpoging(en)`,
  );
  return { ...startResult, resetResult };
});

const resetRobot = () => runRobotStartupAction(async () => {
  await readModbusSnapshot();
  const programState = await fairinoRpc.getProgramState();
  requireCondition(programState === 1, "Stop het robotprogramma vóór een controllerreset");
  const error = await fairinoRpc.getRobotErrorCode();
  requireCondition((error.mainCode === 0 && error.subCode === 0) || controllerFaultInfo(error)?.resettable === true,
    "Controllerstoring is niet als resetbaar vastgelegd");
  await fairinoRpc.resetAllErrorsAndVerify({ expectedError: error });
  await setModbusCoil("HMI_STOP_REQ", false);
  await setModbusCoil("HMI_ESTOP_REQ", false);
  pushLog("Controllerreset bevestigd. Het programma blijft gestopt.");
});

async function writeCoil(address, value) {
  await modbusClient.runExclusive(request => writeSingle(request, 5, address, value ? 0xff00 : 0));
}

async function writeHoldingRegister(address, value) {
  requireCondition(!registerPath || address<100 || address>102,"Orderregisters zijn exclusief voor R3.7");
  await modbusClient.runExclusive(request => writeSingle(request, 6, address, value));
}

function addressOf(items, name) {
  return items.find((item) => item.name === name)?.address;
}

async function pulseModbusCoil(name, durationMs = 500) {
  const address = addressOf(coils, name);
  if (address === undefined) return;
  await writeCoil(address, true);
  setTimeout(() => {
    writeCoil(address, false).catch((error) => pushLog(`Modbus pulse reset fout: ${error.message}`));
  }, durationMs);
}

async function setModbusCoil(name, value) {
  const address = addressOf(coils, name);
  if (address === undefined) return;
  await writeCoil(address, Boolean(value));
}

// Only the existing local session owner may call attachR37Host(owner).
// No route, automatic start, selection, permission or order writer here.
let r37Host, r37Opening=false, registerOwner;
const pressureTrace=pressureHistory();
const programSession=createR37ProgramSession({
  // An attended operator is constructed at EI handoff, after the server.
  // Bind the in-process source once, but look up the operator on each use.
  scope:automaticField && strictR37 && field && !n9Trial ? productionScope : undefined,
  operation:()=>field?.n9Operator ? n9ProgramState(field.status()) : undefined,
  attach:attachAuthorizedR37Host
});
export async function attachR37Host(owner) { return programSession.request(owner); }
async function attachAuthorizedR37Host(owner) {
  function checkScope(){
    requireCondition(automaticField && strictR37 && field?.n9Operator && scopedOwner &&
      scopedOwner.fixture===false && !scopedOwner.powerOnly && !n9Trial &&
      productionScope?.fixture===false && !productionScope.localWieland && !productionScope.powerOnly &&
      (!scopedOwner.localWieland || (scopedOwner.productionLease?.signal===owner?.signal &&
        scopedOwner.programSource===productionScope && !scopedOwner.airMode)) &&
      owner?.session===scopedOwner.session && owner.signal instanceof AbortSignal && !owner.signal.aborted &&
      cabinetProgram===automaticProgram && !shuttingDown && !queryPaused &&
      !scopedOwner.signal.aborted && n9ProgramState(field.status()).programControl===true,
      "Geen afzonderlijke N9-programmabediening voor R37_AUTO");
    return true;
  }
  checkScope();
  if(r37Host && !r37Opening && !registerOwner && r37Host.view().phase==="closed" &&
      scopedOwner.orderPanel && production.completed){
    production.takeNext(owner.signal);
    orderChannel?.cancel?.();
    orderChannel=r36Selection=registerPath=r37Host=undefined;
    r36Receipt.observe(performance.now(),null);
  }
  requireCondition(!r37Opening && !r37Host && !orderChannel,"R37-sessie bestaat al");
  r37Opening=true;
  originReader?.close();
  try {
    const {startR37Host}=await import("./r37-host-bridge.mjs");
    checkScope();
    const bridge=await startR37Host({client:modbusClient,owner,checkScope});
    try {checkScope();} catch(e){bridge.cancel();throw e;}
    r37Host=bridge;
    const source=owner.read,signal=owner.signal;
    // The host and the existing HR100/101 writer have the same owner.
    // Wait for a running, current combined sample before binding the writer.
    // No HTTP action or single counter value can create it.
    registerOwner=Object.freeze({
      session:owner.session,revision:owner.revision,program:automaticProgram,signal,
      read(){
        checkScope();
        if(owner.read!==source || owner.signal!==signal || !bridge.view().current)return;
        const p=source.call(owner);
        if(!p || p.programControl!==true || p.clockOwner!==true || p.m31Current!==true ||
          !matchesCabinetProgram(p.program) || p.simulated===true || p.fixture===true)return;
        return {...p,program:automaticProgram};
      }
    });
    const abort=()=>{orderChannel?.cancel?.();bridge.cancel();};
    scopedOwner.signal.addEventListener("abort",abort,{once:true});
    bridge.finished.then(result=>{
      production.finish(result,signal);
      scopedOwner.signal.removeEventListener("abort",abort);
      registerOwner=undefined;
      orderChannel?.cancel?.();
      r36Selection?.invalidateOffer();
    });
    return bridge;
  } finally {r37Opening=false;}
}

let wideReadRejected=false;
async function readModbusSnapshot(onSocket,round) {
  const coilStart = coils[0].address;
  const holdingStart = holdingRegisters[0].address;
  const discreteStart = discreteInputs[0].address;
  const inputStart = inputRegisters[0].address;
  const { coilBits, holding, discreteBits, input } = await modbusClient.runExclusive(async (request) => {
    onSocket?.(modbusClient.socket);
    if(automaticField)return round ? round.read(request) : readAutoRegisters(request);
    const coilBits=await readBits(request,1,coilStart,coils.length);
    const holding=await readRegisters(request,3,holdingStart,holdingRegisters.length);
    const discreteBits=await readBits(request,2,discreteStart,discreteInputs.length);
    const wide=serviceContext && onSocket && !wideReadRejected && inputRegisters.length===6 &&
      legacyReadback(configuredProgram,robotSample,modbusClient.socket);
    try {
      const input=await readRegisters(request,4,inputStart,wide?7:inputRegisters.length);
      return {coilBits,holding,discreteBits,input};
    } catch (error) {
      // No automatic repeat. On the next scheduled poll restore the old width.
      if(wide)wideReadRejected=true;
      throw error;
    }
  });

  coils.forEach((item, index) => values.coils[item.name] = coilBits[index]);
  holdingRegisters.forEach((item, index) => values.holdingRegisters[item.name] = holding[index]);
  discreteInputs.forEach((item, index) => values.discreteInputs[item.name] = discreteBits[index]);
  inputRegisters.forEach((item, index) => values.inputRegisters[item.name] = input[index]);
  if(automaticField)return decodeAutoRegisters({coilBits,holding,discreteBits,input});
  // Capture these fields together. A concurrent UI poll may clear stale
  // values in the shared view before the three RPC reads finish.
  return {
    heartbeat: values.inputRegisters.CELL_ROBOT_HEARTBEAT,
    observedInputs: input.slice(0,inputRegisters.length),
    unboundInputs: input.length>inputRegisters.length ? input.slice() : undefined,
    hmi: holding[1], lua: input[5], recipe: holding[2], target: holding[0],
    echo: input[3], done: input[4], active: inputRegisters.length===7 ? input[6] : undefined,
    count: input[2], complete:values.discreteInputs.CELL_BATCH_COMPLETE,
    requested: values.coils.HMI_STOP_REQ, softwareStop: values.coils.HMI_ESTOP_REQ,
    otherRequest: coils.some(({name}) => name !== "HMI_STOP_REQ" && values.coils[name]),
    glue: values.discreteInputs.CELL_GLUE_ACTIVE,
    running: values.discreteInputs.CELL_RUNNING, comms: values.discreteInputs.CELL_COMMS_OK,
    state: values.inputRegisters.CELL_STATE,
    fault: values.discreteInputs.CELL_FAULT_ACTIVE || values.inputRegisters.CELL_FAULT_CODE !== 0,
  };
}

async function waitForLuaHeartbeat(previousHeartbeat, timeoutMs = 10000) {
  const deadline = Date.now() + timeoutMs;
  do {
    await new Promise((resolve) => setTimeout(resolve, 250));
    await readModbusSnapshot();
    const heartbeat = Number(values.inputRegisters.CELL_ROBOT_HEARTBEAT || 0);
    if (heartbeat !== previousHeartbeat) return heartbeat;
  } while (Date.now() < deadline);

  throw new FairinoRpcError(
    "Lua-programma is gestart, maar de HMI ontvangt geen nieuwe robot-heartbeat",
    409,
  );
}

async function startConfiguredProgram() {
  await readModbusSnapshot();
  const heartbeatBefore = Number(values.inputRegisters.CELL_ROBOT_HEARTBEAT || 0);
  const loadResult = await fairinoRpc.ensureProgramLoaded(fairinoProgramName);
  if (loadResult.changed) {
    pushLog(
      `Lua-programma geladen: ${normalizeProgramName(loadResult.loadedBefore) || "geen"} -> ${normalizeProgramName(loadResult.loadedAfter)}`,
    );
  }
  await setModbusCoil("HMI_STOP_REQ", false);
  const runResult = await fairinoRpc.enterAutomaticModeAndRun({
    assertCanStart: async () => {
      await readModbusSnapshot();
      if (values.coils.HMI_ESTOP_REQ) {
        throw new FairinoRpcError(
          "Cel inschakelen afgebroken: HMI-noodstop is actief; controleer de cel en gebruik Reset",
          409,
        );
      }
    },
  });
  const heartbeatAfter = await waitForLuaHeartbeat(heartbeatBefore);
  return { loadResult, runResult, heartbeatBefore, heartbeatAfter };
}

async function verifyStoppedForSoftwareReset(si) {
  const [state, error] = await Promise.all([
    fairinoRpc.getProgramState(), fairinoRpc.getRobotErrorCode(), checkStandstill(fairinoHost, !si),
  ]);
  requireCondition(state === 1 && error.mainCode === 0 && error.subCode === 0,
    "FR5 moet gestopt en storingsvrij zijn.");
}

async function resetSoftwareStop(req, res, body) {
  const local = "127.0.0.1:" + hmiServer.address().port;
  const status = fieldStatus();
  requireCondition(field && !motionReleased && bindHost === "127.0.0.1"
    && req.headers.host === local && req.headers.origin === "http://" + local
    && body.confirmed === true && typeof body.ticket === "string"
    && Object.keys(body).length === 2 && status.softwareStopReset?.ticket,
    "Nieuwe lokale bevestiging van de softwarestop vereist.");
  // A refresh can issue a newer ticket while the confirmation is open.
  // claim() checks the submitted ticket against the current interval and expiry.
  const consume = softwareStopRequest.claim(body.ticket, () => !req.aborted && !res.destroyed);
  const si = status.wieland.si;
  const address = addressOf(coils, "HMI_ESTOP_REQ");
  const stopAddress = addressOf(coils, "HMI_STOP_REQ");
  const stopPending = values.coils.HMI_STOP_REQ;

  await runRobotStartupAction(async () => {
    await verifyStoppedForSoftwareReset(si);
    await field.refresh();
    await modbusClient.runExclusive(async request => {
      const requests = await readBits(request, 1, coils[0].address, coils.length);
      const running = await readBits(request, 2, addressOf(discreteInputs, "CELL_RUNNING"), 1);
      const fault = await readRegisters(request, 4, addressOf(inputRegisters, "CELL_FAULT_CODE"), 1);
      const onlyStops = requests.every((on, i) =>
        on === (coils[i].address === address || (stopPending && coils[i].address === stopAddress)));
      requireCondition(onlyStops && !running[0] && fault[0] === 0,
        "Opdrachten gewijzigd, actief programma of processtoring.");
      const current = field.status();
      requireCondition(!current.busy && current.wieland.si === si, "Kaststatus gewijzigd.");
      consume(current.m31, current.wieland);
      // Keep the software stop asserted until the optional batch stop
      // has been acknowledged. Never replay a write with an unknown result.
      if (stopPending) {
        await writeSingle(request, 5, stopAddress, 0);
        const [stopActive] = await readBits(request, 1, stopAddress, 1);
        requireCondition(!stopActive, "Stop blijft actief. Softwarestop blijft ingeschakeld.");
      }
      requireCondition(!req.aborted && !res.destroyed, "Lokale bevestiging vervallen.");
      await writeSingle(request, 5, address, 0);
      const [active] = await readBits(request, 1, address, 1);
      requireCondition(!active, "Softwarestop blijft actief.");
    });
    await readModbusSnapshot();
    await verifyStoppedForSoftwareReset(si);
    requireCondition(!values.coils.HMI_ESTOP_REQ && !values.coils.HMI_STOP_REQ && !values.discreteInputs.CELL_RUNNING
      && !values.discreteInputs.CELL_FAULT_ACTIVE && values.inputRegisters.CELL_FAULT_CODE === 0,
      "Vrijgave niet bevestigd. Controleer de cel en de programmastatus.");
    softwareStopRequest.confirmed();
    pushLog("Softwarestop opgeheven. FAIRINO gestopt en storingsvrij.");
  });
}

function currentState() {
  return states[machine.stateIndex];
}

function pushLog(message) {
  const time = new Date().toLocaleTimeString("nl-NL", { hour12: false });
  machine.log.unshift(`${time}  ${message}`);
  machine.log = machine.log.slice(0, 80);
}

const cameraSource = new CameraSourceClient(cameraSourceConfigFromEnv());
await cameraSource.refresh();

const n9Changes = diagnosticOnly && process.env.WIELAND_CRC_WIRE?.toLowerCase()===n9DiagnosticCrc
  ? new N9Changes() : null;
const simulator=null;
const serviceAir=createServiceAir({mode:bridgeMode});
const bus=field;
if (field) void field.refresh();

function fieldStatus() {
  const status = bus.status();
  const [modbus, errors, program, loaded] = robotReadings();
  // A failed poll may finish after the RPC timeout. Date failed polls at
  // completion, never extend the lifetime of a positive response.
  const failed = robotSample?.results.every(r => r.status === "rejected");
  // Invalid protocol replies and rejected RPC calls must not count as an
  // offline controller, even if none of the four requests succeeded.
  const noReply = failed && robotSample.results.every(r =>
    ["ECONNREFUSED","EHOSTUNREACH","ECONNRESET","ETIMEDOUT","EPIPE"].includes(r.reason?.code));
  const sampled = failed ? robotSample.finished : robotSample?.started;
  const age = performance.now() - sampled;
  const fresh = (!failed || noReply) && age >= 0 && age < robotSampleLifetime;
  const power = field && {
    ...powerStatus(status.m31, fresh ? {
      modbus: modbus?.status === "fulfilled",
      rpc: [errors, program, loaded].some(r => r?.status === "fulfilled"),
      programState: program?.value,
      previouslyOnline: robotSample.previouslyOnline,
    } : {}),
    communicationAt: fresh ? Date.now() - Math.ceil(age) : null,
  };
  if (field && status.wielandStart?.phase === "available") {
    const stopped = !status.resetFault && !status.powerUncertain
      && power.code === "stopped" && !robotStartupAction && errors?.status === "fulfilled"
      && errors.value.mainCode === 0 && errors.value.subCode === 0 && loaded?.status === "fulfilled"
      && loaded.value && values.discreteInputs.CELL_RUNNING === false
      && Object.values(values.coils).every(value => value === false);
    if (stopped) status.wielandStart.program = loaded.value;
    else {
      field.invalidateStart();
      status.wielandStart = { phase: "blocked", message: "Wacht op de stilstandcontrole van de FR5 en lage HMI-aanvragen" };
    }
  }
  // Eligibility for an ordinary, local request. It is never a safety release.
  const canAcknowledgeStop = field && !motionReleased && bindHost === "127.0.0.1"
    && power.code === "stopped" && errors?.value?.mainCode === 0 && errors.value.subCode === 0
    && values.coils.HMI_ESTOP_REQ && !values.discreteInputs.CELL_RUNNING
    && !values.discreteInputs.CELL_FAULT_ACTIVE && values.inputRegisters.CELL_FAULT_CODE === 0
    && coils.every(({ name }) => !values.coils[name] || name === "HMI_ESTOP_REQ" || name === "HMI_STOP_REQ");
  if (!canAcknowledgeStop) softwareStopRequest.invalidate();
  const softwareStopReset = canAcknowledgeStop
    ? softwareStopRequest.offer(status.m31, status.wieland, status.busy || Boolean(robotStartupAction))
    : undefined;
  const startUncertain = field && status.wielandStart?.phase === "uncertain";
  const commandConflict = status.resetFault || robotStartupAction || values.coils.HMI_ESTOP_REQ
    || values.coils.HMI_STOP_REQ || values.discreteInputs.CELL_RUNNING;
  if (field && status.permitted.powerOff && status.accessControl && (power.code !== "off" || commandConflict)) {
    // Hide the offer on every stale display. During the separate TCP check,
    // an expired background poll alone must not make the result depend on
    // how often the screen refreshes. The direct check, live IO and original
    // ticket deadline still have to pass before a request can be sent.
    if (!status.busy || !noReply || fresh || commandConflict) field.invalidateAccess();
    status.accessControl = { message: status.powerUncertain
      ? "K1 uit niet bevestigd. Controleer de voeding ter plaatse."
      : status.m31.doReadback?.[C.DO_ROBOT_POWER] === true
        ? "Deurproef wacht op DO16 laag. De eigen schakelaar schakelt K1 niet uit."
        : "Controleer robotverbinding, DO16 en de lopende opdrachten." };
  }
  const lockRequestAllowed = Boolean(!startUncertain && !values.coils.HMI_ESTOP_REQ && (simulator
    ? status.lockRequestAllowed
    : status.permitted.lock && status.accessControl?.action === "lock" && !status.resetFault
      && !robotStartupAction && ["off","stopped"].includes(power.code)));
  const startAllowed = Boolean(simulator && status.startAllowed && !values.coils.HMI_ESTOP_REQ);
  // Only release the request for K1 after attended switch-off at the FR5.
  // Loss of communication, EI dropping and OS shutdown are not acknowledgements.
  const offIssue = field && (!(status.permitted.power || status.permitted.powerOff) || !status.powerOff
    ? "K1 uit is niet beschikbaar in de huidige kastconfiguratie."
    : motionReleased || startUncertain || status.powerUncertain || status.resetFault || robotStartupAction
      || values.coils.HMI_ESTOP_REQ || values.coils.HMI_STOP_REQ || values.discreteInputs.CELL_RUNNING
      ? "Controleer de programmastatus, kastopdrachten en storingen."
    : status.powerOff.message || (!fresh || !noReply || !["waiting","lost"].includes(power.code)
      ? "K1 blijft aan. De controller moet ter plaatse met zijn eigen schakelaar uitgeschakeld zijn."
      : null));
  const isolatedEnd = n9Trial && status.n9Startup?.relayPhase==="on" && !commandConflict
    && !status.busy && allRequestsIdle() && power.code==="waiting" && fresh && noReply;
  const offTicket = !offIssue && field && (!n9Trial || isolatedEnd) && status.powerOff.ticket;
  const trialClear = !n9Trial || (!commandConflict && allRequestsIdle());
  const allowedDuringBoot = command => !status.resetFirst || Boolean(!motionReleased && trialClear
    && !values.coils.HMI_ESTOP_REQ && power.code === "off"
    && status.resetFirst.action === command && status.resetFirst.ticket);
  const presentation={ ...status, simulated: simulator !== null, busy: bus.commands.busy, resetSeen: bus.commands.resetSeen,
    ...(status.n9Startup ? { n9Startup:{...status.n9Startup,
      controllerRequests:!fresh || modbus?.status !== "fulfilled" ? "unknown"
        : Object.values(values.coils).some(Boolean) ? "active" : "inactive" } } : {}),
    lockRequestAllowed, startAllowed, softwareStopReset,
    powerOff: simulator ? status.powerOff : n9Trial
      ? { method:"n9-relay-trial", ...(offTicket ? { ticket:offTicket } : {}),
          message:status.n9Startup.message }
      : offTicket ? { method:"local-switch", ticket:offTicket, message:"Bevestig alleen als de eigen schakelaar van de FR5 uit staat." }
      : { message:offIssue || "Wacht op de controle van K1." },
    powerOffAllowed: simulator ? status.powerOffAllowed : Boolean(offTicket),
    power, powerAllowed: simulator ? status.powerAllowed : status.restartSeconds === 0
      && !startUncertain && !status.resetFault && !status.powerUncertain && status.permitted.power && power.code === "off"
      && !values.coils.HMI_ESTOP_REQ && Boolean(status.firstPower || status.resetFirst || status.powerOn?.ticket)
      && (!status.firstPower || Boolean(status.firstPower.ticket && !motionReleased && !values.coils.HMI_ESTOP_REQ))
      && allowedDuringBoot("power") && powerConditions(status.m31.doReadback, status.wieland, Boolean(status.firstPower), n9Trial),
    resetAllowed: simulator ? status.resetAllowed : !startUncertain && !status.resetFault && !status.powerUncertain && status.permitted.reset
      && allowedDuringBoot("reset") && ["off","stopped"].includes(power.code)
      && resetConditions(status.m31.doReadback, status.wieland, n9Trial),
    ready: simulator ? simulator.ready() : motionReleased && startAllowed && processReady(status.m31, status.wieland),
    diagnosticOnly, motionReleased };
  // Presentation only. Mark only the real attended handoff. A standalone
  // EI or relay trial must not look like the start of an operating session.
  if (!field?.n9Operator) {
    if (presentation.eiTest && scopedOwner?.fixture===false && scopedOwner.beforeEi &&
        scopedOwner.receiveEi && !scopedOwner.signal.aborted)
      return {...presentation,n9BeforeEi:true};
    return presentation;
  }
  const stoppedReading=modbus?.status==="fulfilled" && errors?.value?.mainCode===0 &&
    errors?.value?.subCode===0 && program?.value===1 && loaded?.status==="fulfilled" &&
    typeof loaded.value==="string" && loaded.value.length>0;
  const online=stoppedReading && matchesCabinetProgram(loaded.value);
  if(stoppedReading && !online && fresh && !bus.commands.busy && !queryPaused && !shuttingDown)
    presentation.fr5Axes=originReader?.displayAxes(status.wieland,loaded.value);
  if(originReader)presentation.r37Origin=online ? originReader.view(status.wieland) : {point:"R37P001",state:"unknown"};
  return n9Controls(presentation,field.n9Operator,n9Owner,n9Idle(),
    online?"stopped":fresh && noReply?"off":"unknown",{
      programControl:n9ProgramState(status).programControl,
      stopAfterCycle:n9CanStopCycle(),stopHeld:n9StopHeld(),
    });
}

// Cached HMI values may inhibit this local trial. When the FR5 is off
// these are NOT controller observations or evidence of restart behavior.
function allRequestsIdle() {
  return !robotStartupAction && !values.discreteInputs.CELL_RUNNING &&
    !values.discreteInputs.CELL_FAULT_ACTIVE && !Object.values(values.coils).some(Boolean);
}

async function checkController(command, context = false) {
  if (["newStart","newStartFeedback","heldReset","heldResetFeedback"].includes(command)) {
    const expected = context;
    const [state, loaded, error, , current] = await Promise.all([
      fairinoRpc.getProgramState(), fairinoRpc.getLoadedProgram(), fairinoRpc.getRobotErrorCode(),
      freshCabinetRest(command !== "newStartFeedback"), readModbusSnapshot(),
    ]);
    requireCondition(state === 1 && loaded && loaded === expected && error.mainCode === 0 && error.subCode === 0
      && (!field.n9Operator || (matchesCabinetProgram(loaded) && current.fault===false && current.glue===false
        && current.running===false && !current.otherRequest && !current.requested))
      && !robotStartupAction && values.discreteInputs.CELL_RUNNING === false
      && Object.values(values.coils).every(value => value === false),
      "FR5-programma, stilstand of HMI-aanvragen niet bevestigd");
    return;
  }
  if (command === "n9RelayEnd") {
    // Only the explicit loopback test fixture has closed FR5 test ports.
    // Timeouts or an actual listener never qualify for this test.
    requireCondition(n9Trial && n9RigOnly(process.env,motion.previewOnly) && !motionReleased &&
      fairinoHost==="127.0.0.1" && allRequestsIdle(), "Geïsoleerde N9-proef vereist");
    const result=await Promise.allSettled([fairinoPort,fairinoRpcPort].map(port=>
      probeTcpEndpoint({host:fairinoHost,port,timeoutMs:900})));
    requireCondition(result.every(r=>r.status==="rejected" && r.reason?.code==="ECONNREFUSED")
      && fieldStatus().power.code==="waiting" && allRequestsIdle(), "Afwijkend antwoord op de proefpoort");
    return;
  }
  const powered = context;
  if (command === "powerOff" || command === "door") {
    const probes = await Promise.allSettled([fairinoPort, fairinoRpcPort].map(port =>
      probeTcpEndpoint({ host:fairinoHost, port, timeoutMs:4500 })));
    requireCondition(probes.every(r => r.status === "rejected" && r.reason?.code === "EHOSTUNREACH"),
      "FR5 bereikbaar of netwerkstatus onduidelijk. Geen kastopdracht gestuurd.");
    return;
  }
  if (powered) {
    const check = command === "lock" ? fieldStatus().permitted.lock : command === "reset" && fieldStatus().resetAllowed;
    requireCondition(check && await fairinoRpc.getProgramState() === 1,
      "FAIRINO-programmastop niet bevestigd");
    return;
  }
  const checks = await Promise.allSettled([fairinoPort, fairinoRpcPort].map(port =>
    probeTcpEndpoint({ host: fairinoHost, port, timeoutMs: 1200 })));
  requireCondition(checks.every(r => r.status === "rejected"
    && ["ECONNREFUSED", "EHOSTUNREACH", "ETIMEDOUT"].includes(r.reason.code)),
    "Controleer FAIRINO en de voeding. Geen kastopdracht gestuurd.");
  const cell = fieldStatus();
  // The K1 ticket is already claimed under the command lock. A new ticket
  // cannot be issued while waiting for the probes. Recheck the live inputs.
  const permitted = command === "lock" ? cell.permitted.lock : command === "power"
    ? cell.permitted.power && !cell.resetFault && !cell.powerUncertain && !values.coils.HMI_ESTOP_REQ
      && powerConditions(cell.m31.doReadback,cell.wieland,Boolean(cell.firstPower),n9Trial)
    : cell.resetAllowed;
  requireCondition(cell.power.code === "off" && permitted && (!n9Trial || allRequestsIdle()),
    "Kastvoorwaarden gewijzigd");
}

async function requireProduction() {
  requireCondition(motionReleased, "R2 bevat uitsluitend simulatiebanen. Fysieke start is geblokkeerd.");
  requireCondition(configurationMatches, "De ingestelde programmanaam wijkt af van R2.");
  await field.refresh();
  const status = fieldStatus();
  requireCondition(status.enabled && status.ready && !status.busy, "Controleer M31 en Wieland");
}

const videoRecorder = new CycleFaultVideoRecorder(videoRecorderConfigFromEnv(), {
  onEvent: ({ message }) => pushLog(message),
});
try {
  await videoRecorder.initialize();
} catch (error) {
  videoRecorder.setError(`Camera-initialisatie mislukt: ${error.message}`);
}

function orderStatus() {
  return r36Receipt.status(performance.now(), heartbeatTimeouts.idleMs, heartbeatTimeouts.motionMs);
}

const heartbeatTimer = setInterval(() => {
  machine.robotHeartbeat = (machine.robotHeartbeat + 1) % 65535;
  if(endingR37)return;
  if(orderChannel?.tick){
    orderChannel.tick().catch(error=>{
      r37Host?.cancel();
      pushLog("R37-schrijfsessie vervallen · "+error.message);
    });
    return;
  }
  if (registerPath || !motionReleased || !fieldStatus().ready) return;
  writeHoldingRegister(addressOf(holdingRegisters, "HMI_HEARTBEAT"), machine.robotHeartbeat)
    .catch((error) => pushLog(`Modbus heartbeat fout: ${error.message}`));
}, heartbeatPeriod);

// Cabinet telemetry must remain responsive when the robot is powered off.
// No read of the HTTP status API can queue an extra controller operation.
let robotSample,queryPaused=false,shuttingDown=false;
// No program selection is needed to switch the supply. A fresh positive
// stopped reading is rechecked on the status stream just before turning off.
// Do not accept a session's suggested endpoint. Bind to the actual live
// Modbus socket and the RPC results from the same existing poll.
// During finish() the bridge checks the incoming poll synchronously. Using
// the previous cached snapshot there would compare Run with the previous
// Stopped status. Never retain this view outside the single poll callback.
let stationPoll;
function stationTransport(){
  const sample=stationPoll??robotSample;
  if(!automaticField || shuttingDown || queryPaused || !sample ||
    !currentTransport(sample.sampledSocket))return;
  const age=performance.now()-sample.started;
  if(!(age>=0 && age<robotSampleLifetime) || !sample.results.every(r=>r.status==="fulfilled"))return;
  const [mb,error,state,name]=sample.results;
  if(!mb?.value || ![1,2].includes(state?.value) || error?.value?.mainCode!==0 ||
     error.value.subCode!==0 || !matchesCabinetProgram(name?.value) ||
     mb.value.fault!==false || mb.value.softwareStop!==false)return;
  return {socket:sample.sampledSocket,at:sample.started,programState:state.value,mb:mb.value,fault:false};
}
function onlineCabinetState() {
  const [mb,error,program,name]=robotReadings(),v=mb?.value;
  if(!localCabinet || !automaticField || !n9Idle() || queryPaused || !v ||
     error?.value?.mainCode!==0 || error.value.subCode!==0 || program?.value!==1 ||
     !matchesCabinetProgram(name?.value) || v.fault!==false || v.glue!==false ||
     v.running!==false || v.softwareStop!==false || v.otherRequest!==false || v.requested!==false)return;
  // Direct hand mode, empty queue and disabled drives are re-checked by
  // checkController and readN9Stopped, never inferred from this poll.
  return {cycleRunning:v.running,fr5Stopped:program.value===1,rest:enclosedFrames?.read()};
}
function powerChoice(action) {
  if(!robotSample || queryPaused || shuttingDown || motionReleased || outputTestsEnabled ||
    !n9Idle() || !["powerOff","power","reset"].includes(action))return false;
  const {results,started,finished}=robotSample;
  if(action==="powerOff") {
    const [,err,program]=results;
    const age=performance.now()-started;
    return age>=0 && age<robotSampleLifetime && program?.status==="fulfilled" &&
      program.value===1 && err?.status==="fulfilled" &&
      err.value?.mainCode===0 && err.value?.subCode===0;
  }
  // Absence of a robot answer can veto a conflicting request. The DO16
  // low history, N9 guards and independent reset checks are still required.
  const age=performance.now()-finished;
  return age>=0 && age<4500 && results.length===4 && results.every(r=>r.status==="rejected" &&
    ["EHOSTUNREACH","ETIMEDOUT","ECONNREFUSED","ENETUNREACH"].includes(r.reason?.code));
}
async function pauseForPowerOff(signal) {
  requireCondition(!queryPaused && powerChoice("powerOff") && !signal.aborted,
    "FR5 meldt geen actuele stilstand");
  // Join/finish the last regular poll. The periodic callback is suppressed
  // before awaiting it. No Modbus/RPC poll races the final stopped check.
  const pending=refreshRobot();
  queryPaused=true;
  const resume=()=>{robotSample=undefined;queryPaused=false;};
  try {
    await pending;
    const [,err,state]=robotReadings();
    requireCondition(!signal.aborted && n9Idle() && state?.value===1 &&
      err?.value?.mainCode===0 && err?.value?.subCode===0,"FR5-stilstand is niet meer actueel");
    modbusClient.close();
    return resume;
  } catch(e) {resume();throw e;}
}
function currentTransport(socket) {
  return !!socket && socket===modbusClient.socket && socket.writable && !socket.destroyed;
}
const refreshRobot = createSingleFlight(async () => {
  let sampledSocket;
  // Display only. Stay on or before the rounded start of the actual poll.
  const displayStarted = Date.now() - 1;
  const started = performance.now();
  const round = automaticField ? r37Host?.beginPoll(started) : null;
  try {
  const results = await Promise.allSettled([
    readModbusSnapshot(s=>{sampledSocket=s;},round),
    fairinoRpc.getRobotErrorCode(),
    fairinoRpc.getProgramState(),
    fairinoRpc.getLoadedProgram(),
  ]);
  const errors = results.filter(r => r.status === "rejected").map(r => r.reason.message).join(" · ");
  if (results.some(r => r.status === "fulfilled")) {
    field.invalidatePower();
    field.invalidateAccess();
  }
  if (errors && errors !== robotSample?.errors) pushLog(robotPollNotice(results,errors));
  if (!errors && robotSample?.errors) pushLog("FAIRINO-verbinding hersteld");
  const [mb, error, program, loaded] = results;
  const intact=!strictR37 || currentTransport(sampledSocket);
  const resumed=strictR37 && sampledSocket!==robotSample?.sampledSocket;
  if (resumed) r36Receipt.observe(started,null);
  const validHeartbeat=!errors && intact && (!strictR37 ||
    (matchesLoadedProgram(loaded.value,configuredProgram) &&
     error.value?.mainCode===0 && error.value?.subCode===0 &&
     !mb.value.fault && !mb.value.softwareStop && performance.now()-started<robotSampleLifetime));
  const heartbeat = validHeartbeat ? observeLuaHeartbeat(resumed?null:robotSample?.heartbeat, {
    time: started, counter: mb.value.heartbeat, state: program.value, program: loaded.value, strict:strictR37,
  }) : null;
  // HR101 is read back from the FR5, independently of a selected recipe.
  // Never reuse the mock counter or a value from a previous socket.
  const hr101 = strictR37 && validHeartbeat ? observeLuaHeartbeat(resumed?null:robotSample?.hr101, {
    time:started,counter:mb.value.hmi,state:program.value,program:loaded.value,strict:true,
  }) : null;
  const feedback = intact && results.every(r => r.status === "fulfilled")
    && performance.now() - started < robotSampleLifetime ? {
      ...mb.value, programState: program.value,
      matches: field.n9Operator ? matchesCabinetProgram(loaded.value)
        : configurationMatches && normalizeProgramName(loaded.value) === fairinoProgramName,
      fault: mb.value.fault || error.value.mainCode !== 0 || error.value.subCode !== 0,
    } : null;
  let reported,m;
  try {
    if(round){
      stationPoll={results,started,sampledSocket};
      reported=round.finish({socket:sampledSocket,feedback,loaded:loaded.value,
        error:error.value,program:program.value});
    }
    if(reported && registerOwner && !orderChannel && r37Host.view().current) {
      try {
        const current=registerOwner.read();
        requireCondition(current?.socket===sampledSocket && current.singleWriter===true &&
          current.registerOwner===true,"Geen actuele gedeelde R37-schrijfsessie");
        registerPath=r37RegisterPath(modbusClient,registerOwner,undefined,automaticProgram);
        orderChannel=registerPath.channel;
        r36Selection=bindSelection(orderChannel);
      } catch(e) {r37Host.cancel();throw e;}
    }
    if(firstSegment){
      const same=matchesLoadedProgram(loaded.value,configuredProgram);
      registerPath.observe(started,feedback && same ? {...feedback,program:configuredProgram}:null,modbusClient.socket);
    }
    if (recipeField) {
      const orderSample=feedback && r36Counts(feedback) && !feedback.softwareStop
        ? {...feedback,program:normalizeProgramName(loaded.value)} : null;
      registerPath?.observe(started,matchesLoadedProgram(loaded.value,recipeProgram)
        ? orderSample : null,modbusClient.socket);
      r36Receipt.observe(started,orderSample);
      r36Selection?.observe(started,orderSample,modbusClient.socket);
    }
    cycleStop.observe(started, feedback);
    programEnd.observeRobot(endCell(), feedback, loaded.value, started);
    // Display only. Never reuse an earlier program state after a failed poll.
    m = field.status().m31;
    const previouslyOnline = m.connected && m.doReadback?.[C.DO_ROBOT_POWER] === true
      && (results.every(r => r.status === "fulfilled") || robotSample?.previouslyOnline === true);
    if (n9Trial && !results.every(r=>r.status==="rejected" && r.reason?.code==="ECONNREFUSED"))
      field.invalidateTrial();
    robotSample = { started, finished: performance.now(), results, errors, heartbeat, hr101, previouslyOnline, sampledSocket,
      displayStarted:results.some(r=>r.status==="fulfilled") ? displayStarted : undefined };
  } finally {stationPoll=undefined;}
  originReader?.update(!r37Opening && (!r37Host || finishedLocalOrder()) && (observingAir() || (!field.n9Operator?.busy && !field.valves?.busy)) && !queryPaused && !shuttingDown &&
    feedback?.programState===1 && (feedback.matches || (typeof loaded.value==="string" && loaded.value.length>0)) &&
    !feedback.fault && !feedback.running && m.connected && m.doReadback?.[C.DO_ROBOT_POWER]===true,
    feedback && !feedback.matches ? loaded.value : undefined);
  n9Owner?.observe?.();
  // Revoke outstanding choices on a bad robot poll even without a browser.
  // Do not call fieldStatus() here. It can create new offers.
  const op=field.n9Operator;
  if(op && !op.busy) {
    const stopped=feedback && program.value===1 && matchesCabinetProgram(loaded.value) && !feedback.fault
      && !feedback.running && !feedback.glue && !feedback.otherRequest;
    if(!stopped) {
      op.discard("newStart");
      op.discard("releaseStop");
      if(op.status().phase==="held") op.discard("reset");
      if(op.status().guardedAir){op.discard("access");op.discard("lock");}
    }
    if(localCabinet) {
      for(const action of ["power","powerOff","reset"]) {
        if(action==="reset" && n9Owner.localWieland && op.status().phase==="held")continue;
        if(!powerChoice(action))op.discard(action);
      }
    } else if(!results.every(r=>r.status==="rejected")) {
      for(const action of ["power","powerOff","access","lock"]) op.discard(action);
      if(op.status().phase!=="held") op.discard("reset");
    }
  }
    programSession.observe();
  } catch(e) {
    round?.fail();
    if (r37Host || r37Opening) programSession.cancel();
    throw e;
  }
});
if (field) void refreshRobot();
const controllerTimer = field && setInterval(()=>{if(!queryPaused)void refreshRobot();}, heartbeatPeriod);

function robotReadings() {
  // Retain genuine RPC results (including a responding controller) after
  // a broken Modbus link. Never reinterpret that as a powered-off controller.
  if (strictR37 && robotSample?.results?.[0]?.status==="fulfilled" &&
      !currentTransport(robotSample.sampledSocket) && performance.now()-robotSample.started<robotSampleLifetime) {
    return [{status:"rejected",reason:new Error("Verbinding met FR5 gewijzigd")},...robotSample.results.slice(1)];
  }
  return robotSample && performance.now() - robotSample.started < robotSampleLifetime ? robotSample.results : [];
}

async function createSnapshot() {
  const [modbus, errors, program, loaded] = robotReadings();
  const connected = !field || modbus?.status === "fulfilled";
  const controllerRpcConnected = !field || errors?.status === "fulfilled";
  const controllerError = errors?.value ?? null;
  const controllerProgramState = program?.value ?? null;
  const controllerLoadedProgram = loaded?.value ?? null;
  if (!connected) {
    for (const key of ["CELL_RUNNING", "CELL_COMMS_OK", "CELL_BATCH_COMPLETE"]) values.discreteInputs[key] = false;
  }
  const cell = fieldStatus();
  if (field && (!connected || !cell.ready || !motionReleased)) {
    values.discreteInputs.CELL_READY = false;
    values.discreteInputs.CELL_SAFETY_OK = false;
  }

  const displayProgram = firstSegment ? r37FirstProgram : recipeField ? recipeProgram :
    serviceContext ? automaticProgram : fairinoProgramName;
  const controllerProgramMatches = controllerLoadedProgram === null
    ? null
    : normalizeProgramName(controllerLoadedProgram) === displayProgram;
  const heartbeatNow=performance.now();
  const running=Boolean(values.discreteInputs.CELL_RUNNING);
  const counters=strictR37 ? {
    hr101:r37CounterView(connected ? robotSample?.hr101 : null,heartbeatNow,heartbeatTimeouts.idleMs),
    ir105:r37CounterView(connected ? robotSample?.heartbeat : null,heartbeatNow,
      running ? heartbeatTimeouts.motionMs : heartbeatTimeouts.idleMs)
  } : undefined;
  const heartbeatStatus = counters?.ir105 ?? luaHeartbeatStatus({
    lastChangeAt: connected ? robotSample?.heartbeat?.change : null,
    now: heartbeatNow,
    running,
    idleTimeoutMs: heartbeatTimeouts.idleMs,
    motionTimeoutMs: heartbeatTimeouts.motionMs,
  });
  const luaHeartbeatFresh = bridgeMode === "mock" ? null : heartbeatStatus.fresh;

  const effectiveStatus = overlayControllerFault({
    discreteInputs: discreteInputs.map((item) => ({ ...item, value: values.discreteInputs[item.name] })),
    inputRegisters: inputRegisters.map((item) => ({ ...item, value: values.inputRegisters[item.name] })),
  }, controllerError, {
    hmiEstopActive: values.coils.HMI_ESTOP_REQ,
    controllerProgramState,
    controllerProgramMatches,
    luaHeartbeatFresh,
  });
  const stateValue = values.inputRegisters.CELL_STATE;
  const state = states.find((item) => item.value === stateValue) || currentState();
  machine.running = connected && effectiveStatus.discreteInputs.some(bit => bit.name === "CELL_RUNNING" && bit.value);
  machine.faultCode = effectiveStatus.faultCode;
  machine.cycleCount = Number(values.inputRegisters.CELL_CYCLE_COUNT || 0);
  machine.batchDone = Number(values.inputRegisters.CELL_BATCH_DONE || 0);
  const effectiveFaultActive = effectiveStatus.discreteInputs
    .find((item) => item.name === "CELL_FAULT_ACTIVE")?.value;
  videoRecorder.observe({
    // Fairino motion instructions block the Lua state loop. Keep using the raw
    // production bit so a temporarily unchanged heartbeat cannot discard the
    // cycle buffer while the robot is still moving.
    productionActive: Boolean(values.discreteInputs.CELL_RUNNING),
    faultActive: effectiveFaultActive,
    faultCode: effectiveStatus.faultCode,
    faultMessage: controllerFaultMessage(controllerError)
      || (effectiveFaultActive ? `${state.code}: ${state.label}` : null),
  }).catch((error) => pushLog(`Videorecorder fout: ${error.message}`));

  const sample = {
    hmiRelease:"3.7.2-productie.4",
    expectedProgram: automaticField ? expectedProgram : undefined,
    mode: bridgeMode,
    connected,
    endpoint: bridgeMode === "modbus" ? `${fairinoHost}:${fairinoPort}` : "local mock",
    controller: {
      rpcConnected: controllerRpcConnected,
      error: controllerError,
      fault: controllerFaultInfo(controllerError),
      faultMessage: !motionReleased && controllerError?.mainCode === 7 && controllerError?.subCode === 15
        ? "Safeguard-stop SI0/SI1. Laat de veiligheidsketen ter plaatse controleren. Productie blijft geblokkeerd."
        : controllerFaultMessage(controllerError),
      programState: controllerProgramState,
      programEnd: field && connected && !robotStartupAction && luaHeartbeatFresh
        ? programEnd.offer(cell) : undefined,
      cycleStopRequestedHere: !!field?.n9Operator && n9End?.phase==="waiting" &&
        n9End.operator===field.n9Operator && n9End.counter===cell.n9Operation?.counter &&
        n9End.program===controllerLoadedProgram,
      cycleStop: field ? cycleStop.status([modbus, errors, program, loaded].every(r => r?.status === "fulfilled"),
        luaHeartbeatFresh) : simulator.stopPending && simulator.running ? "running" : null,
      configuredProgram, configurationMatches:configuredProgram===displayProgram,
      expectedProgram: displayProgram,
      loadedProgramKnown: loaded?.status === "fulfilled",
      loadedProgram: controllerLoadedProgram,
      r37Host: r37Host?.view(),
      r37Session: automaticField ? programSession.status() : undefined,
      programMatches: controllerProgramMatches,
      luaHeartbeatFresh,
      counters,
      luaHeartbeatAgeMs: heartbeatStatus.ageMs,
      luaHeartbeatTimeoutMs: heartbeatStatus.timeoutMs,
    },
    capabilities: {
      cellEnable: {
        enabled: bridgeMode === "modbus" && motionReleased && configurationMatches && cell.ready,
        expectedProgram: fairinoProgramName,
      },
    },
    states,
    coils: coils.map((item) => ({ ...item, value: values.coils[item.name] })),
    holdingRegisters: holdingRegisters.map((item) => ({ ...item, value: values.holdingRegisters[item.name] })),
    discreteInputs: effectiveStatus.discreteInputs,
    inputRegisters: effectiveStatus.inputRegisters,
    machine: {
      state,
      faultCode: machine.faultCode,
      cycleCount: machine.cycleCount,
      batchDone: machine.batchDone,
      running: machine.running,
      log: machine.log,
    },
    camera: {
      ...videoRecorder.status(),
      source: cameraSource.status(),
    },
    remoteIo: cell.m31,
    cell,
  };
  if (field) {
    // Same wall clock as measuredAt. checkedAt uses process uptime instead.
    sample.capturedAt = Date.now();
    sample.cell.controlledShutdown = fieldShutdownStatus(cell.power, cell.wieland,
      sample.controller.cycleStop, sample.controller.programEnd);
    if (!recipeField && !serviceContext) sample.firstProduct = firstProductStatus(sample);
  }
  if(automaticField){
    const receipt=orderStatus();
    sample.product={profile:"R3.7",program:automaticProgram,source:"modbus",selectable:false,
      automatic:true,preparing:!connected || !controllerProgramMatches,requested:null,reported:null,
      targetEcho:receipt.echo??null,confirmed:receipt.confirmed,phase:receipt.phase,
      hmiFresh:receipt.hmiFresh,luaFresh:receipt.luaFresh};
  }else if (simulator || recipeField) {
    const receipt = orderStatus();
    const automatic = Boolean(simulator && !simulator.order && !simulator.fixed);
    const requested = connected ? byRecipe(values.holdingRegisters.HMI_RECIPE)?.id ?? null : null;
    const reported = connected ? byRecipe(values.inputRegisters.CELL_ACTIVE_RECIPE)?.id ?? null : null;
    const current = connected && requested && requested===receipt.requested
      && values.holdingRegisters.HMI_BATCH_TARGET===receipt.target
      && receipt.echo===values.inputRegisters.CELL_BATCH_TARGET_ECHO && receipt.reported===reported
      && !machine.faultCode && (simulator || (luaHeartbeatFresh && controllerProgramState===2));
    sample.product = {profile:r37Field?"R3.7":"R3.6", source:simulator?"model":"modbus", program:recipeProgram,
      selectable:Boolean(simulator?.canChooseProduct), automatic, requested,
      reported, targetEcho:connected ? values.inputRegisters.CELL_BATCH_TARGET_ECHO : null,
      confirmed:current ? receipt.confirmed : null,
      phase:automatic ? "auto" : current ? receipt.phase : "unknown",
      hmiFresh:receipt.hmiFresh, luaFresh:receipt.luaFresh};
  }
  if (field && n9Changes && !n9Trial && !recipeField && !configurationMatches) {
    // A previous test filename is not a request, live recipe or AO6 mapping.
    sample.product = draftR36();
  }
  if (field && recipeField) {
    sample.product.preparing=!connected || !controllerProgramMatches;
    if (sample.product.preparing) sample.product={...draftR36(recipeProgram),automatic:automaticField};
    else if (r36Selection) {
      Object.assign(sample.product,r36Selection.view());
      if (sample.product.orderState) {
        sample.product.confirmed=null;
        sample.product.phase=sample.product.orderState;
      }
    }
  }
  if(orderOutputs && sample.product && r36Selection && orderOutputs.reason)
    sample.product.outputIssue=orderOutputs.reason;
  if(firstSegment){
    sample.product={profile:"R3.7",program:r37FirstProgram,segmentOnly:true,source:"modbus",
      preparing:false,selectable:false,automatic:false,confirmed:null,requested:null,reported:null};
  }
  if (field && sample.product?.program===recipeProgram)
    sample.product.identity=r36Identity(sample.controller,recipeProgram);
  if(serviceContext) {
    sample.n9Service=serviceReport(serviceContext,configuredProgram,
      currentTransport(robotSample?.sampledSocket) ? robotSample : null);
    // A package target is a local draft only. It never selects a register
    // layout for an older installation or supplies outstanding feedback.
    if (!firstSegment && !recipeField) {
      sample.product={...draftR36(automaticProgram),automatic:true};
      sample.product.identity=r36Identity(sample.controller,automaticProgram);
    }
    if(registerPath)sample.n9Service.registers=registerPath.view();
  }
  const op=sample.cell?.n9Operation;
  const interruption=serviceContext?.interrupted || op?.interrupted ||
    (op?.phase==="uncertain" ? "Bediening onderbroken." : undefined);
  if(interruption) sample.interruption=interruption+" Geen automatische herhaling. Bedienopdrachten zijn niet beschikbaar.";
  sample.serviceStatus=serviceStatus(sample.cell,Date.now(),pressureTrace);
  sample.serviceAir=serviceAir.status(sample.cell);
  if(field?.valves)field.valves.view(sample.serviceAir,sample.cell);
  if (n9Changes || simulator?.n9) sample.n9 = n9Operations(sample,n9Changes,Date.now(),robotSample?.displayStarted);
  if(automaticField && localCabinet && field?.n9Operator) {
    sample.operations=production.view(sample,n9Idle());
    if(n9Owner?.orderPanel && (!production.spent || production.completed) && op?.phase==="released" && !op.busy &&
        n9Idle() && !robotStartupAction && !queryPaused && !n9End && !field.valves?.busy){
      const stage=n9Owner.orderPanel.view();
      sample.handoff=stage;
      if(!sample.operations.ticket){
        if(stage.issue)sample.operations.message=stage.issue;
        if(op.guardedAir && !op.valveSession && sample.cell.permitted.releaseStop && op.processImage===0 &&
           !op.processRevision && !op.supplyLost && op.phase==="released" && sample.cell.n9Operation.station)
          sample.operations.message=sample.cell.n9Operation.station;
      }
      if(stage.step==="next")sample.operations.message="Order gereed. Kies het nieuwe aantal en Volgende order.";
      if(production.completed && stage.step==="prepare")sample.operations.message="Onderhoud actief. Een nieuwe order is mogelijk.";
      if(finishedLocalOrder() && op.productionAir && sample.controller.programState===1)
        sample.operations.door=sample.cell.permitted.releaseStop ?
          "Voor toegang eerst Wieland Stop. Deur aanvragen blijft apart." :
          "Voor toegang na de order controleert de HMI handmodus, aandrijvingen uit, stilstand op P001 en de eindtelling.";
    }
    if(production.spent)sample.product.selectable=false;
    // Show closure only for a terminal session. A normal local order returns to bound.
    // Explain the receipt without changing any authority or assuming a stop.
    if(sample.operations.historical===true && sample.controller.r37Session?.phase==="closed" &&
       sample.controller.r37Host?.phase==="closed" && !serviceContext?.interrupted &&
       op?.phase==="uncertain" && op.busy===false && !op.interrupted && !op.supplyLost &&
       !sample.cell.resetFault && !sample.cell.powerUncertain && sample.n9?.phase==="siAct" &&
       sample.cell.wieland.fault===false && sample.cell.wieland.s0Ok===true) {
      sample.operations.closed=true;
      sample.operations.door="SI en ACT aan. Deur niet bedienbaar na afsluiting van de ordersessie.";
      sample.interruption="Ordersessie beëindigd. Voor nieuwe bediening is opnieuw lokaal toezicht nodig.";
    }
  }
  return sample;
}

const snapshot = createSingleFlight(createSnapshot);
const recorderMonitor = setInterval(() => {
  snapshot().catch((error) => pushLog(`Camerastatuscontrole fout: ${error.message}`));
}, 700);
const cameraSourceMonitor = setInterval(() => {
  cameraSource.refresh().catch((error) => pushLog(`Camerabroncontrole fout: ${error.message}`));
}, 2000);
const remoteIoStatusTimer = field && setInterval(async () => {
  await field.refresh();
  const state = field.status();
  pressureTrace.observe(state);
  programSession.observe();
  programEnd.observeCell(endCell(state));
  n9Changes?.observe(state);
}, 250);

function sendJson(res, status, body) {
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control":"no-store" });
  res.end(JSON.stringify(body));
}

async function readJson(req) {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  const raw = Buffer.concat(chunks).toString("utf8");
  return raw ? JSON.parse(raw) : {};
}

// Only inhibits a locally supervised test. Network absence and DI12
// cannot establish independent isolation of robot and pneumatic energy.
function eiConsoleClosed() {
  return !eiSlot || (!!field?.n9Operator && !!eiSlot.finished &&
    eiSlot.finished===eiSlot.current && eiSlot.current.status().phase==="done");
}
function n9Idle() {
  return !shuttingDown && !motionReleased && !outputTestsEnabled && eiConsoleClosed()
    && !field.commands.busy && !machine.running && !machine.faultCode
    && !values.inputRegisters.CELL_FAULT_CODE && (n9End?n9StopHeld():allRequestsIdle());
}

async function handleApi(req, res, url) {
  if(req.method==="POST" && req.url==="/api/maintenance/pneumatics" && field?.valves) {
    requireCondition(diagnosticOnly && !n9Trial && !eiSlot && !simulator &&
      (!localCabinet || (localAirOwner(n9Owner) && n9Owner.airStarted===true)) &&
      n9ControlOrigin(req) && req.headers["sec-fetch-site"]==="same-origin" &&
      req.headers["content-type"]?.split(";")[0]==="application/json" &&
      !Object.keys(req.headers).some(k=>/^(forwarded|x-forwarded-)/i.test(k)),
      "Onderhoud alleen vanaf het lokale paneel.");
    const body=await readJson(req);
    const attached=()=>!req.aborted && !res.destroyed && !req.socket.destroyed && n9Idle() &&
      !n9Owner.signal.aborted && !field.n9Operator.busy && !shuttingDown;
    const c=fieldStatus();
    requireCondition(attached() && c.permitted?.releaseStop && !c.n9Operation.programControl &&
      (!localCabinet || (c.n9Operation.guardedAir===true && c.n9Operation.valveSession===true)) &&
      !c.n9Operation.stopHeld && !c.resetFault && !c.powerUncertain,"Geen actuele onderhoudskeuze.");
    res.once("close",()=>{if(!res.writableFinished)field.valves.abort();});
    releaseDisplay();
    await field.valves.issue(body,attached);
    sendJson(res,200,await snapshot());
    return true;
  }
  if(req.method==="POST" && url.pathname==="/api/cabinet" && field?.n9Operator) {
    // The cabinet owns seven actions. The cycle stop and end of an idle
    // interpreter have independent controls below, with no production start.
    requireCondition(diagnosticOnly && !n9Trial && eiConsoleClosed(),"Conflicterend N9-profiel");
    const action=await n9Post(req,res,readJson,{operator:field.n9Operator,
      cell:fieldStatus,port:hmiServer.address().port,idle:n9Idle,handoff:!!n9Owner.receiveEi || localCabinet,
      releaseDisplay});
    try {
      pushLog((n9Owner.fixture?"Simulatie · ":"")+"N9 · "+action+" teruggelezen");
      const reply=await snapshot();
      sendJson(res,200,reply);
    } catch (error) {
      field.n9Operator.interrupt();
      throw error;
    }
    return true;
  }
  if(req.method==="POST" && req.url==="/api/production/handoff"){
    const panel=n9Owner?.orderPanel;
    requireCondition(automaticField && localCabinet && field?.n9Operator && !simulator && !n9Trial &&
      panel && n9ControlOrigin(req) && req.headers["sec-fetch-site"]==="same-origin" &&
      !Object.keys(req.headers).some(k=>/^(forwarded|x-forwarded-)/i.test(k)) &&
      req.headers["content-type"]?.split(";")[0]==="application/json","Alleen lokaal met productietoezicht.");
    const body=await readJson(req);
    const attached=()=>{
      if(req.aborted || res.destroyed || req.socket.destroyed || shuttingDown || n9Owner.signal.aborted ||
        field.valves?.busy || n9End || robotStartupAction || queryPaused || (production.spent && !(production.completed && ["next","prepare"].includes(body?.step))) || !n9Idle())return false;
      const status=field.status(),op=n9ProgramState(status);
      return op.phase==="released" && !op.busy && !op.interrupted && !op.supplyLost && !op.pressureIssue &&
        !status.powerUncertain && !status.resetFault && !status.busy && (body.step==="prepare"
          ? op.valveSession===true && op.guardedAir===true : op.programControl===true);
    };
    requireCondition(attached(),"Bediening onderbroken");
    if(body.step==="permit"){
      const p=(await snapshot()).product;
      requireCondition(p?.confirmed===body.target && p.hmiFresh && p.luaFresh && !p.outputIssue &&
        !p.preparing && p.targetEcho===body.target,"Controleer het ingestelde aantal en beide tellers");
    }
    await panel.submit(body,attached);
    sendJson(res,200,await snapshot());
    return true;
  }
  if(req.method==="POST" && req.url==="/api/production/start"){
    requireCondition(automaticField && localCabinet && field?.n9Operator && !simulator && !n9Trial &&
      scopedOwner.productionLease && n9ControlOrigin(req) && req.headers["sec-fetch-site"]==="same-origin" &&
      !Object.keys(req.headers).some(k=>/^(forwarded|x-forwarded-)/i.test(k)) &&
      req.headers["content-type"]?.split(";")[0]==="application/json","Geen lokale productiebediening.");
    const body=await readJson(req);
    const attached=()=>!req.aborted && !res.destroyed && !req.socket.destroyed &&
      !scopedOwner.signal.aborted && !scopedOwner.airMode && !field.valves?.busy && !n9End &&
      !robotStartupAction && !queryPaused && n9ProgramState(field.status()).programControl===true &&
      r37Host?.view().current===true;
    await production.submit(body,await snapshot(),n9Idle,attached);
    sendJson(res,200,await snapshot());
    return true;
  }
  if (req.method==="POST" && req.url==="/api/holding" && r36Selection) {
    requireCondition(n9ControlOrigin(req) && req.headers["content-type"]?.split(";")[0]==="application/json",
      "Productkeuze alleen vanuit de lokale HMI");
    const body=await readJson(req);
    requireCondition(!req.aborted && !res.destroyed,"Aanvraag onderbroken");
    const binding=scopedOwner?.productionLease?.read();
    if(binding?.startCommitted!==undefined)
      requireCondition(!binding.startCommitted && body.value===binding.target,
        "Het aantal in lokaal toezicht is "+binding.target+".");
    await r36Selection.submit(body);
    r36Receipt.observe(performance.now(),null);
    sendJson(res,200,await snapshot());
    return true;
  }
  if (req.method === "POST") {
    const programPath=field?.n9Operator && (req.url==="/api/program/end" || req.url==="/api/command")
      && n9ControlOrigin(req) && n9ProgramState(field.status()).programControl;
    requireCondition(!diagnosticOnly || programPath, "Alleen diagnose. Geen bediening beschikbaar.");
    requireCondition(!n9Trial || url.pathname === "/api/cabinet", "N9-proef beperkt tot reset en voeding");
    requireCondition(simulator || ["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(req.socket.remoteAddress),
      "Fysieke bediening alleen lokaal op de MiniPC");
    requireCondition(req.headers["content-type"]?.split(";")[0] === "application/json", "JSON vereist");
    requireCondition(!req.headers.origin || req.headers.origin === "http://" + req.headers.host,
      "Alleen bediening vanuit de HMI zelf");
  }
  if (field && req.method === "GET" && url.pathname === "/api/field") {
    sendJson(res, 200, fieldStatus());
    return true;
  }
  if (req.method === "POST" && url.pathname === "/api/cabinet") {
    sendJson(res,403,{error:"Geen actuele plaatselijke bediening."});
    return true;
  }
  if (req.method === "GET" && url.pathname === "/api/video/live") {
    liveImages.add(res);
    res.once("close",()=>liveImages.delete(res));
    cameraSource.proxyLive(req, res);
    return true;
  }

  if (req.method === "GET" && url.pathname === "/api/video/incidents") {
    sendJson(res, 200, {
      incidents: videoRecorder.listIncidents(),
      retentionDays: videoRecorder.config.retentionDays,
      maxIncidents: videoRecorder.config.maxIncidents,
    });
    return true;
  }

  const thumbnailMatch = /^\/api\/video\/incidents\/([A-Za-z0-9-]+)\/thumbnail$/.exec(url.pathname);
  if ((req.method === "GET" || req.method === "HEAD") && thumbnailMatch) {
    const incident = videoRecorder.getIncident(thumbnailMatch[1]);
    if (!incident || !incident.thumbnailAvailable) {
      sendJson(res, 404, { error: "Geen thumbnail beschikbaar" });
      return true;
    }
    await serveThumbnail(req, res, incident.thumbnailPath);
    return true;
  }

  const incidentMatch = /^\/api\/video\/incidents\/([A-Za-z0-9-]+)$/.exec(url.pathname);
  if ((req.method === "GET" || req.method === "HEAD") && incidentMatch) {
    const incident = videoRecorder.getIncident(incidentMatch[1]);
    if (!incident) {
      sendJson(res, 404, { error: "Storingvideo niet gevonden" });
      return true;
    }
    await serveVideoFile(req, res, incident.clipPath);
    return true;
  }

  if ((req.method === "GET" || req.method === "HEAD") && url.pathname === "/api/video/fault") {
    const latest = videoRecorder.latestIncident();
    if (!latest) {
      sendJson(res, 404, { error: "Geen storingvideo beschikbaar" });
      return true;
    }
    await serveVideoFile(req, res, latest.clipPath);
    return true;
  }

  if (req.method === "GET" && url.pathname === "/api/registers") {
    sendJson(res, 200, await snapshot());
    return true;
  }

  if (req.method === "POST" && url.pathname === "/api/software-stop/reset") {
    try {
      await resetSoftwareStop(req, res, await readJson(req));
    } catch (error) {
      pushLog("Reset software stop geweigerd of onbevestigd · " + error.message);
      throw error;
    }
    sendJson(res, 200, await snapshot());
    return true;
  }

  if (req.method === "POST" && url.pathname === "/api/program/end") {
    const body = await readJson(req);
    const local = "127.0.0.1:" + hmiServer.address().port;
    requireCondition(field && bindHost === "127.0.0.1" && req.headers.host === local
      && req.headers.origin === "http://" + local && body.confirmed === true && !robotStartupAction
      && typeof body.ticket === "string" && typeof body.program === "string" && Object.keys(body).length === 3,
      "Afzonderlijke lokale bevestiging van het programma-einde vereist");
    if(field.n9Operator) requireCondition(n9End?.phase==="waiting" && n9End.program===body.program
      && n9End.operator===field.n9Operator && n9End.counter===field.n9Operator.status().counter
      && values.coils.HMI_STOP_REQ===true && n9ProgramState(field.status()).programControl,
      "Programma-einde hoort niet bij deze stopaanvraag");
    const consume = programEnd.claim(endCell(), body.ticket, body.program);
    if(field.n9Operator) n9End.phase="finishing";
    let stopCheck,settle;
    try {
      await runRobotStartupAction(async () => {
        await fairinoRpc.programStopAndVerify(async state => {
          requireCondition(state === 2, cabinetLabel+" draait niet meer");
          const started = performance.now();
          const [mb, name, error] = await Promise.all([
            readModbusSnapshot(), fairinoRpc.getLoadedProgram(), fairinoRpc.getRobotErrorCode(),
            r37Host ? r37Host.checkIdle() : checkIdleProgram(fairinoHost), field.refresh(),
          ]);
          requireCondition(performance.now()-started < 1000 && name === body.program
            && error.mainCode === 0 && error.subCode === 0 && !req.aborted && !res.destroyed,
            "Controle van het wachtende programma is verlopen");
          if(r37Host){
            endingR37=true;
            settle=await r37Host.retire(()=>{
              requireCondition(!req.aborted && !res.destroyed && performance.now()-started<1000 &&
                n9End?.phase==="finishing" && n9End.operator===field.n9Operator &&
                n9ProgramState(field.status()).programControl && mb.requested && !mb.running &&
                !mb.otherRequest && !mb.glue && !mb.fault,"Cyclusstop niet meer bevestigd");
              consume(endCell(),mb,name);
              production.retiring(scopedOwner?.productionLease?.signal);
              orderChannel?.cancel?.();
              return true;
            });
          }else consume(endCell(), mb, name);
        });
        await refreshRobot();
        const [mb, error, program, loaded] = robotReadings();
        requireCondition(program?.value === 1 && loaded?.value === body.program
          && error?.value?.mainCode === 0 && error.value.subCode === 0 && mb?.value?.running === false
          && mb.value.requested && !mb.value.otherRequest && !mb.value.fault,
          "Einde "+cabinetLabel+" onbevestigd. Controleer de controller.");
        pushLog(cabinetLabel+"-programma gestopt · voeding, Wieland en slot ongewijzigd");
        // A stopped interpreter says nothing about the drive state. Record
        // one read-only observation, never reuse it to permit another action.
        try {
          await checkStandstill(fairinoHost, false);
          stopCheck = {confirmed:true, message:"FR5 meldt stilstand, een lege wachtrij en uitgeschakelde aandrijvingen."};
        } catch (error) {
          stopCheck = {confirmed:false, message:"Stilstand na programmastop onbevestigd · " + error.message};
        }
        stopCheck.measuredAt = Date.now();
        if(field.n9Operator) {
          requireCondition(stopCheck.confirmed && !req.aborted && !res.destroyed
            && n9ProgramState(field.status()).programControl && n9End.counter===field.n9Operator.status().counter,
            "Stilstand of N9-sessie na programma-einde onzeker");
          settle?.();
          n9End.phase="ended";
        }
        pushLog(stopCheck.message);
      });
    } finally {
      if(endingR37 && n9End?.phase!=="ended")r37Host?.cancel();
      if(field.n9Operator && n9End.phase!=="ended") field.n9Operator.interrupt();
      programEnd.invalidate();
    }
    sendJson(res, 200, {...await snapshot(), stopCheck});
    return true;
  }
  if (req.method === "POST" && url.pathname === "/api/command") {
    const body = await readJson(req);
    requireCondition(["start", "stop", "estop", "reset", "ack", ...(field ? ["enable"] : [])].includes(body.command),
      "Onbekende opdracht");
    if(field?.n9Operator) {
      requireCondition(body.command==="stop" && Object.keys(body).length===1 && n9CanStopCycle()
        && !req.aborted && !res.destroyed && n9ControlOrigin(req),"Geen afzonderlijke "+cabinetLabel+"-cyclusstop beschikbaar");
      const loaded=robotReadings()[3].value;
      n9End={phase:"sending",program:loaded,operator:field.n9Operator,counter:field.n9Operator.status().counter};
      try {
        await requestCycleStop();
        requireCondition(!req.aborted && !res.destroyed && n9ProgramState(field.status()).programControl,
          "Stopaanvraag onderbroken");
        n9End.phase="waiting";
      } catch(error) {
        field.n9Operator.interrupt();
        throw error;
      }
      sendJson(res,200,await snapshot());
      return true;
    }
    if (bridgeMode === "modbus") {
      programEnd.invalidate();
      const version = ++commandVersion;
      if (["stop", "estop"].includes(body.command)) {
        softwareStopRequest.invalidate();
        field.invalidateStart();
        field.invalidatePower();
      }
      requireCondition(motionReleased || ["stop", "estop"].includes(body.command),
        "Bewegingsblokkering actief. Start, activeren en reset zijn geblokkeerd.");
      if (["enable", "start", "ack"].includes(body.command)) {
        requireCondition(!robotStartupAction, "Robotopdracht actief");
        await requireProduction();
      }
      if (body.command === "enable") {
        try {
          await enableCell();
        } catch (error) {
          pushLog(`Cel inschakelen mislukt: ${error.message}`);
          throw error;
        }
      }
      if (body.command === "start") {
        await readModbusSnapshot();
        const [programState, loadedProgram] = await Promise.all([
          fairinoRpc.getProgramState(),
          fairinoRpc.getLoadedProgram(),
        ]);
        if (programState !== 2) {
          throw new FairinoRpcError(
            "Productiestart geweigerd: schakel de cel eerst in",
            409,
          );
        }
        if (normalizeProgramName(loadedProgram) !== normalizeProgramName(fairinoProgramName)) {
          throw new FairinoRpcError(
            `Productiestart geweigerd: onverwacht Lua-programma actief (${loadedProgram})`,
            409,
          );
        }
        const heartbeatBefore = Number(values.inputRegisters.CELL_ROBOT_HEARTBEAT || 0);
        await waitForLuaHeartbeat(heartbeatBefore, 3000);
        requireCondition(version === commandVersion && !robotStartupAction, "Startaanvraag vervallen");
        await setModbusCoil("HMI_STOP_REQ", false);
        await requireProduction();
        requireCondition(version === commandVersion && !robotStartupAction, "Startaanvraag vervallen");
        requireCondition(values.discreteInputs.CELL_READY && !values.coils.HMI_ESTOP_REQ, "Robot is niet gereed");
        await pulseModbusCoil("HMI_START_REQ", 500);
      }
      if (body.command === "stop") await requestCycleStop();
      if (body.command === "estop") {
        // An unavailable Modbus endpoint must not prevent the independent RPC request.
        const [coil, program] = await Promise.allSettled([
          setModbusCoil("HMI_ESTOP_REQ", true), fairinoRpc.programStopAndVerify(),
        ]);
        if (coil.status === "rejected") pushLog("Stopbit onbevestigd: " + coil.reason.message);
        if (program.status === "rejected") pushLog("Programmastop onbevestigd: " + program.reason.message);
        requireCondition(program.status === "fulfilled", "Programmastop niet bevestigd. Controleer de cel ter plaatse.");
        pushLog("FAIRINO programmastop bevestigd");
        requireCondition(coil.status === "fulfilled", "Programma gestopt, maar stopbit niet bevestigd");
      }
      if (body.command === "reset") {
        try {
          const cell = fieldStatus();
          requireCondition(cell.enabled && cell.m31.connected && cell.wieland.connected && !cell.busy,
            "Kastbediening of diagnose geblokkeerd");
          await resetRobot();
        } catch (error) {
          pushLog(`Fairino herstel mislukt: ${error.message}`);
          throw error;
        }
      }
      if (body.command === "ack") await pulseModbusCoil("HMI_ACK_REQ", 2000);
      sendJson(res, 200, await snapshot());
      return true;
    }

    return false;
  }

  if (req.method === "POST" && url.pathname === "/api/holding") {
    const body = await readJson(req);
    requireCondition(body.name === "HMI_BATCH_TARGET" && !(simulator?.running ?? values.discreteInputs.CELL_RUNNING), "Batchdoel geblokkeerd");
    requireCondition(!Object.hasOwn(body,"product"),"Geen handmatige productkeuze");
    if (field) await requireProduction();
    const value = normalizeBatchTarget(body.value);
    if (bridgeMode === "modbus") {
      const address = addressOf(holdingRegisters, body.name);
      if (address !== undefined) await writeHoldingRegister(address, value);
      sendJson(res, 200, await snapshot());
      return true;
    }

    if (Object.hasOwn(values.holdingRegisters, body.name)) {
      values.holdingRegisters[body.name] = value;
    }
    sendJson(res, 200, await snapshot());
    return true;
  }

  if (req.method === "POST" && url.pathname === "/api/coil") {
    sendJson(res, 403, { error: "Gebruik de bewaakte bedienknoppen" });
    return true;
  }

  return false;
}

const liveImages = new Set();
const hmiServer = createServer(async (req, res) => {
  if (shuttingDown) {
    res.writeHead(503,{"Connection":"close","Cache-Control":"no-store"});
    res.end();
    return;
  }
  const url = new URL(req.url || "/", `http://${bindHost}:${port}`);

  try {
    if (url.pathname.startsWith("/api/")) {
      if(!await handleApi(req,res,url))sendJson(res,404,{error:"Onbekende HMI-aanvraag."});
      return;
    }
  } catch (error) {
    sendJson(res, error.statusCode || 500, { error: error.message });
    return;
  }

  const rel = url.pathname === "/" ? "index.html" : url.pathname.slice(1);
  const file = normalize(join(root, rel));

  if (!file.startsWith(normalize(root)) || /\/(?:r37-(?:production\.mjs|program-session\.mjs|host(?:-bridge\.mjs|\/))|n9-valves\.mjs|service-air\.mjs)/i.test(file) || /[\\/]n9-(?:station(?:-io)?\.mjs|command-status\.mjs|ei-(consent\.mjs|test\.mjs|local\.sh)|local-relay\.mjs|session-host\.mjs|service\.mjs|stop-sample\.mjs)$/i.test(file)) {
    res.writeHead(403);
    res.end("Forbidden");
    return;
  }

  try {
    const data = await readFile(file);
    res.writeHead(200, {
      "Cache-Control": "no-store, no-cache, must-revalidate",
      "Content-Type": mime[extname(file)] || "application/octet-stream",
      "Pragma": "no-cache",
      "X-Frame-Options": "DENY",
    });
    res.end(data);
  } catch {
    res.writeHead(404);
    res.end("Not found");
  }
});

hmiServer.listen(port, bindHost, () => {
  // Register only after the normal HMI is listening. No HTTP right to attach.
  if (!shuttingDown) programSession.bind();
  console.log(`Longus R37 HMI http://${bindHost}:${hmiServer.address().port}/`);
});

async function shutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  programSession.cancel();
  r37Host?.cancel();
  n9Owner?.cancel?.();
  clearInterval(heartbeatTimer);
  orderChannel?.cancel?.();
  clearInterval(controllerTimer);
  originReader?.close();
  clearInterval(recorderMonitor);
  clearInterval(cameraSourceMonitor);
  clearInterval(remoteIoStatusTimer);
  field?.close();
  modbusClient.close();
  console.log(`HMI afsluiten na ${signal}`);
  await videoRecorder.shutdown().catch((error) => console.error(error));
  hmiServer.close(() => process.exit(0));
  // MJPEG never completes while a healthy camera and operator are connected.
  // Only release these long-lived GETs. In-flight controls must drain normally.
  for (const stream of liveImages) stream.destroy();
  setTimeout(() => process.exit(1), 7000).unref();
}

process.once("SIGINT", () => shutdown("SIGINT"));
process.once("SIGTERM", () => shutdown("SIGTERM"));
