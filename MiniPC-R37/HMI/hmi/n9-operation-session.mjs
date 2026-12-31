// Bind the operator to one HMI process at construction only. No HTTP body,
// command-line option, environment flag or observed register can install it.
import { inputs as I } from "./m31-map.generated.mjs";
import { AsyncLocalStorage } from "node:async_hooks";
import { requireCondition as check } from "./m31-reader.mjs";
import { readN9Stopped } from "./n9-fr5-context.mjs";
import { takeEiDelivery } from "./n9-field-commands.mjs";
import { takeCabinetService,takePowerService } from "./n9-service.mjs";
import { localWielandOwner } from "./n9-wieland-owner.mjs";
import { localPowerOwner } from "./n9-local-power.mjs";
import { k1ReadOnly } from "./n9-k1-observation.mjs";
import { eiReceiver } from "./n9-cabinet-session.mjs";
import { r2Program } from "./n9-production.mjs";
import { r36Program, r37AllProgram, automaticProgram } from "./r36-product.mjs";
import { n9DiagnosticCrc } from "./wieland-profile.mjs";

const scope=new AsyncLocalStorage();
const actions=["access","lock","reset","power","powerOff","newStart","releaseStop"];
export function supervisedN9(owner,start) {
  check(!scope.getStore() && typeof start==="function" && owner && typeof owner.available==="function",
    "Geen plaatselijke N9-sessie");
  return scope.run({owner},start);
}
export function takeN9Scope(env,root,checkStart,preview,power) {
  const local=scope.getStore();
  const mode=takePowerService(env,root,preview,!!local);
  if(mode) {
    const settings={invocation:env.INVOCATION_ID,directory:env.STATE_DIRECTORY,
      readStopped:({signal})=>readN9Stopped({host:env.FAIRINO_HOST,rpcPort:Number(env.FAIRINO_RPC_PORT||20003),signal}),
      current:power?.current,pauseQueries:power?.pauseQueries};
    if(mode===true)return localPowerOwner(settings);
    check(env.FAIRINO_PROGRAM_NAME===automaticProgram && !local && env.FAIRINO_HOST==="192.0.2.2" && env.WIELAND_HOST==="192.0.2.30" && env.M31_REMOTE_IO_HOST==="192.0.2.7",
      "Wieland vereist de geïnstalleerde R37-toepassing");
    if(mode.cfg.maintenance==="closedCell"){
      check(typeof power?.readMonitored==="function","FR5-waarnemer ontbreekt");
      const direct=settings.readStopped;
      const owner=localWielandOwner({...settings,...mode,checkStart,controller:power.controller,
        readStopped:opts=>owner.airMode?power.readMonitored(opts):direct(opts)});
      return owner;
    }
    return localWielandOwner({...settings,...mode,checkStart,controller:power?.controller});
  }
  const attended=takeCabinetService(env,root,preview,!!local);
  if(!local && !attended) return;
  const owner=attended ?? local.owner;
  if(local) delete local.owner;
  check(owner && env.WIELAND_CRC_WIRE?.toLowerCase()===n9DiagnosticCrc
    && env.HMI_BIND_HOST==="127.0.0.1" && env.HMI_BRIDGE_MODE==="modbus"
    && (env.FAIRINO_UNIT_ID??"1")==="1" && env.FAIRINO_HOST && typeof owner.fixture==="boolean"
    && owner.signal instanceof AbortSignal && !owner.signal.aborted, "Ongeldige N9-sessie");
  // A test fixture can never attach to a field or the installed service.
  if(owner.fixture) check(!root.startsWith("/opt/") && env.PORT==="0"
    && ["M31_REMOTE_IO_HOST","WIELAND_HOST","FAIRINO_HOST"].every(k=>env[k]==="127.0.0.1")
    && ["M31_REMOTE_IO_PORT","WIELAND_PORT","FAIRINO_PORT","FAIRINO_RPC_PORT"].every(k=>
      Number.isInteger(+env[k]) && +env[k]>1023 && +env[k]<65536),"Afgeschermde lokale proef vereist");
  // Bind once at process construction. A filename by itself cannot opt
  // an existing installation or the R2 control paths into R3.6.
  const program=owner.program??r2Program;
  check((attended && !owner.fixture && program===automaticProgram && eiReceiver(owner) &&
      typeof checkStart==="function") ||
    (owner.fixture && [r37AllProgram,automaticProgram].includes(program) && env.FAIRINO_PROGRAM_NAME===program) ||
    program===r2Program || (program===r36Program && env.FAIRINO_PROGRAM_NAME===r36Program),
    "Afwijkend N9-programmaprofiel");
  const receive=eiReceiver(owner);
  // Handoff only at the protected installed console. A test owner, a
  // standalone EI grant or a relay trial can never upgrade itself.
  if(receive) check(!owner.fixture && !owner.n9Relay && root==="/opt/fairino-robotcel-hmi/hmi/"
    && env.FAIRINO_PROGRAM_NAME===program, "Onafhankelijke lokale kastsessie ontbreekt");
  const register=owner.bindProgramRequest;
  const bindable=!!attended && owner.fixture===false && !owner.n9Relay && !owner.powerOnly && !owner.localWieland &&
    !owner.simulated && program===automaticProgram && typeof owner.programControl==="function" &&
    typeof register==="function";
  const host=env.FAIRINO_HOST, rpcPort=Number(env.FAIRINO_RPC_PORT||20003);
  return Object.freeze({
    fixture:owner.fixture,session:owner.session,signal:owner.signal,checkStart,program,
    ...(bindable ? {bindProgramRequest:handler=>{
      check(register===owner.bindProgramRequest && !owner.signal.aborted,"Programma-eigenaar gewijzigd");
      return register.call(owner,handler);
    }} : {}),
    ...(owner.fixture && owner.virtualPressure===true ? {virtualPressure:true,
      ...(owner.valves && program===automaticProgram ? {valves:owner.valves} : {})} : {}),
    ...(receive ? {receiveEi:attended ? receipt=>{
      if(!takeEiDelivery(receipt)) {
        owner.cancel();
        throw Error("Actuele EI-overdracht ontbreekt");
      }
      receive(receipt);
    } : receive} : {}),
    ...(attended ? {beforeEi:()=>{
      owner.observe();
      return !owner.signal.aborted;
    }} : {}),
    stopImage:Array.isArray(owner.stopImage)?Object.freeze([...owner.stopImage]):undefined,
    consume:request=>owner.consume(request),finish:(request,result)=>owner.finish(request,result),
    available:(action,state)=>owner.available(action,state)===true,
    observe:()=>owner.observe?.(),cancel:()=>owner.cancel?.(),
    programControl:state=>!owner.signal.aborted && owner.programControl?.(state)===true,
    readStopped:({signal})=>readN9Stopped({host,rpcPort,signal}),
    // The site profile and the EI/relay owner never supply a lab channel.
    ...(owner.fixture?{restart:owner.restart,orderChannel:owner.orderChannel,registerLease:owner.registerLease}:{}),
  });
}

export function n9Controls(base,op,owner,idle,online,program) {
  const state=op.status(),offers={},permitted={};
  const observing=k1ReadOnly(owner.signal);
  const enabled=!observing && idle && !base.motionReleased && !base.resetFault && !base.powerUncertain
    && !state.busy && !base.busy && state.phase!=="uncertain" && state.phase!=="observing" && !owner.signal.aborted;
  for (const action of actions) {
    // All online controller commands need positive standstill. A negative
    // network observation by itself never establishes isolation for the rest.
    const robotRequired=action==="newStart" || action==="releaseStop"
      || (action==="reset" && state.phase==="held");
    const permit=enabled && (!program.stopHeld || !["power","newStart","reset"].includes(action))
      && (owner.powerOnly ? ["reset","power","powerOff"].includes(action) :
        owner.localWieland ? (robotRequired ? online==="stopped" : ["power","powerOff","reset"].includes(action)) :
        robotRequired ? online==="stopped" : online==="off")
      && owner.available(action,state);
    if(!permit) op.discard(action);
    const offer=permit && op.offer(action);
    if(offer) offers[action]=offer;
    permitted[action]=!!offer;
  }
  const reading=state.measuredPower;
  const observed=reading && reading.m===base.m31?.measuredAt && reading.w===base.wieland?.measuredAt &&
    reading.counter===base.wieland?.eventCounter && reading.di12===base.m31?.di?.[I.DI_AIR_PRESSURE_OK];
  const observation=observed ? "EI en DO16 hoog. SI en ACT laag. DI12 "+
    (state.supplyChanged ? (reading.di12?"hoog":"laag")+" vóór V1. Alleen meting. De eerdere keuze is vervallen. Er is geen opdracht verstuurd." :
      reading.di12 ? "hoog vóór V1. Alleen meting. Geen bevestigde onderhoudssessie of nieuwe Start." :
      "laag vóór V1. Geen bevestigde bediensessie.") : "";
  return {...base,enabled,busy:state.busy || base.busy,permitted,diagnosticOnly:observing,
    motionReleased:false,startAllowed:false,ready:false,powerAllowed:permitted.power,
    powerOffAllowed:permitted.powerOff,lockRequestAllowed:permitted.lock,resetAllowed:permitted.reset,
    n9Operation:{...state,offers,fixture:owner.fixture,
      ...(owner.powerOnly?{powerOnly:true,supplyIssue:owner.issue}:{}),
      ...(owner.enclosed && owner.localWieland ? {closedCellConfigured:true} : {}),
      ...(owner.localWieland?{localWieland:true,supplyIssue:owner.issue,station:owner.reason(state),observation}:{}),
      ...(owner.n9Relay?{n9Relay:true,relayState:state.phase==="uncertain"?"uncertain":owner.relayState}:{}),
      ...(observing?{powerObservation:true}:{}),
      programControl:!observing && program.programControl,stopAfterCycle:!observing && program.stopAfterCycle,stopHeld:program.stopHeld}};
}

export async function n9Post(req,res,body,access) {
  const {operator,cell,port,idle}=access;
  const local="127.0.0.1:"+port;
  check(req.url==="/api/cabinet" && req.method==="POST" && req.socket.remoteAddress==="127.0.0.1"
    && req.socket.localAddress==="127.0.0.1" && req.headers.host===local
    && req.headers.origin==="http://"+local && req.headers["content-type"]?.split(";")[0]==="application/json"
    && req.headers["content-length"]>0 && req.headers["content-length"]<=512 && !req.headers["transfer-encoding"],
    "Alleen bediening op de lokale HMI");
  const b=await body(req);
  check(b && Object.keys(b).length===4 && actions.includes(b.command) && b.confirmed===true
    && typeof b.n9Ticket==="string" && Number.isInteger(b.eventCounter),
    "Afzonderlijke N9-opdracht vereist");
  const state=cell(),offer=state.n9Operation?.offers[b.command];
  check(state.enabled && !state.motionReleased && !state.diagnosticOnly && !state.busy && !state.simulated
    && state.permitted[b.command]===true && offer?.ticket===b.n9Ticket && offer.counter===b.eventCounter,
    "N9-keuze vervallen");
  if(access.handoff) check(req.headers["sec-fetch-site"]==="same-origin" &&
    !Object.keys(req.headers).some(k=>/^(forwarded|x-forwarded-)/i.test(k)), "Alleen bediening op de lokale HMI");
  if(state.n9Operation.n9Relay) check(req.headers["sec-fetch-site"]==="same-origin"
    && !Object.keys(req.headers).some(k=>/^(forwarded|x-forwarded-)/i.test(k))
    && ["power","powerOff"].includes(b.command),"Alleen een lokale K1-keuze");
  const attached=()=>!req.aborted && !res.destroyed && !req.socket.destroyed && idle();
  check(attached(),"Bediening onderbroken");
  res.once("close",()=>{ if(!res.writableFinished) operator.interrupt(); });
  // Leave status port 20004 to the fresh, independent standstill reader.
  // issue() takes the busy flag synchronously, before any asynchronous I/O.
  access.releaseDisplay?.();
  await operator.issue(b.command,b.n9Ticket,attached);
  operator.awaitResponse(res);
  return b.command;
}
