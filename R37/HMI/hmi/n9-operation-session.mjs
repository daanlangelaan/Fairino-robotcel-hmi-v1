// Bind the operator to one HMI process at construction only. No HTTP body,
// command-line option, environment flag or observed register can install it.
import { inputs as I } from "./m31-map.generated.mjs";
import { requireCondition as check } from "./m31-reader.mjs";
import { readN9Stopped } from "./n9-fr5-context.mjs";
import { takePowerService } from "./n9-service.mjs";
import { localWielandOwner } from "./n9-wieland-owner.mjs";
import { k1ReadOnly } from "./n9-k1-observation.mjs";
import {automaticProgram} from "./r36-product.mjs";

const actions=["access","lock","reset","power","powerOff","newStart","releaseStop"];
export function takeN9Scope(env,root,checkStart,preview,power) {
  const mode=takePowerService(env,root,preview,false);
  if(!mode)return;
  const settings={invocation:env.INVOCATION_ID,directory:env.STATE_DIRECTORY,
    readStopped:({signal})=>readN9Stopped({host:env.FAIRINO_HOST,rpcPort:Number(env.FAIRINO_RPC_PORT||20003),signal}),
    productionRuntime:power?.productionRuntime,transport:power?.transport,canTransfer:power?.canTransfer,current:power?.current,pauseQueries:power?.pauseQueries};
  check(env.FAIRINO_PROGRAM_NAME===automaticProgram && env.FAIRINO_HOST==="192.168.58.2" && env.WIELAND_HOST==="192.168.58.30" && env.M31_REMOTE_IO_HOST==="192.168.58.7",
    "Wieland vereist de geïnstalleerde R37-toepassing");
  check(mode.cfg.maintenance==="closedCell" && typeof power?.readMonitored==="function","FR5-waarnemer ontbreekt");
  const direct=settings.readStopped;
  const owner=localWielandOwner({...settings,...mode,checkStart,controller:power.controller,
    readStopped:opts=>owner.airMode?power.readMonitored(opts):direct(opts)});
  return owner;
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
    const door=action==="access" || action==="lock";
    const attended=state.guardedAir===true && state.valveSession===false &&
      (state.phase==="held" && action==="access" || state.phase==="openAttended" && action==="lock");
    const permit=enabled && (!program.stopHeld || !["power","newStart","reset"].includes(action))
      && (owner.powerOnly ? ["reset","power","powerOff"].includes(action) :
        owner.localWieland ? (door ? !program.programControl && (attended
          ? online==="stopped" && !program.stopHeld : owner.doorBound===true && online==="off") :
          robotRequired ? online==="stopped" : ["power","powerOff","reset"].includes(action)) :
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
      ...(owner.enclosed && owner.localWieland ? {closedCellConfigured:true,
        stationInput:owner.stationStatus?.(state),localConsole:owner.consoleStatus?.(),doorBound:owner.doorBound===true,productionBound:owner.productionBound===true} : {}),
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
