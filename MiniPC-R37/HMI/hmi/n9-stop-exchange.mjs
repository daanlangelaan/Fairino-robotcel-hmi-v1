// One normal stop in the current controller session. No server route, power,
// door, reset, start or safety function. No default endpoint or output image.
import { setTimeout as delay } from "node:timers/promises";
import { ModbusTcpClient, readRegisters } from "./modbus-client.mjs";
import { DeviceMonitor, maxAge, requireCondition as check } from "./m31-reader.mjs";
import { readWieland } from "./wieland-reader.mjs";
import { cabinet as C, inputs as I } from "./m31-map.generated.mjs";
import { n9DiagnosticCrc, n9StopStatus } from "./wieland-profile.mjs";
import { stoppedFrame } from "./fr5-standstill.mjs";
import { stopProcessImage } from "./n9-cabinet.mjs";
import { localStopPermit,localAirPermit } from "./n9-wieland-owner.mjs";
import { acceptsStopPressure } from "./n9-pressure.mjs";
import { ShutdownSequence } from "./controlled-shutdown.mjs";

const dataSet = 2100 - 1;
const active = new Set();
const used = new WeakSet();
const words = (a,n,fn) => Array.isArray(a) && a.length === n && Array.from(a).every(fn);
const bit = v => typeof v === "boolean";
const recent = (at,now) => Number.isFinite(at) && at >= 0 && at <= now && now-at < maxAge;

// readContext({phase,after,signal}) must acquire *new* observations, without
// touching this client. checkedAt is performance.now() at acquisition start.
// session is the caller's unique command ID. exclusive is the caller's
// independent ownership check across clients. TCP alone cannot establish it.
// expectedMac is a configured pin, never a value learned from the M31.
// m31 is readM31 + connected/checkedAt. fr5 includes RPC programState,
// mainCode/subCode, connected/checkedAt and two successive raw status frames.
// s0Ok and eventCounter must match this scan. cycleRunning must be false.
function checkContext(c, after, previous, w, retained) {
  const now=performance.now(), m=c?.m31, f=c?.fr5;
  check(c?.exclusive===true && c.cycleRunning===false && c.s0Ok===true && w.s0Ok
    && c.eventCounter===w.eventCounter && typeof c.session==="string" && c.session.trim()
    && (!previous || (previous.session===c.session && previous.counter===c.eventCounter)),
    "Sessiewissel, S0, proces of exclusiviteit onbevestigd");
  for (const source of [m,f]) {
    check(source?.connected===true && recent(source.checkedAt,now) && source.checkedAt>=after,
      "Geen nieuwe meting van M31 en FR5");
  }
  check(typeof c.expectedMac==="string" && /^([a-f0-9]{2}:){5}[a-f0-9]{2}$/i.test(c.expectedMac)
    && c.expectedMac!==("00:".repeat(5)+"00") && !(parseInt(c.expectedMac,16)&1)
    && m.mac===c.expectedMac.toLowerCase() && (!previous || m.mac===previous.mac)
    && words(m.health,4,(v,i)=>v===Number(i===0)) && words(m.di,32,bit)
    && stopProcessImage(m.doReadback)===retained,
    "M31-identiteit, gezondheid of uitgangsbeeld wijkt af");
  check(f.programState===1 && f.mainCode===0 && f.subCode===0 && words(f.frames,2,Buffer.isBuffer),
    "Geen bevestigde FR5-programmastop");
  const siActive=f.frames[0][564]===1;
  const [a,b]=f.frames.map(frame=>stoppedFrame(frame,siActive));
  check((a+1)%256===b && (!previous || (m.checkedAt>previous.m && f.checkedAt>previous.f))
    && (!previous || (previous.end!==a && previous.end!==b))
    && (w.stopLatched || !siActive) && (!previous?.siActive || siActive), "FR5-stopstand niet eenduidig");
  return {session:c.session,counter:c.eventCounter,mac:m.mac,m:m.checkedAt,f:f.checkedAt,end:b,
    siActive,pressure:m.di[I.DI_AIR_PRESSURE_OK],coils:[...m.doReadback]};
}

// The provider must support cancellation. Bound the wait even if it fails
// to honour its signal. It never receives this session's write capability.
async function contextBeforeExpiry(readContext,phase,after,signal) {
  const local=AbortSignal.any([signal,AbortSignal.timeout(maxAge)]);
  local.throwIfAborted();
  let cancel;
  const timeout=new Promise((_,reject)=>{
    cancel=()=>reject(local.reason);
    local.addEventListener("abort",cancel,{once:true});
  });
  try {
    return await Promise.race([readContext({phase,after,signal:local}),timeout]);
  } finally { local.removeEventListener("abort",cancel); }
}

// image is the five independently specified idle words of dataset 1.
// authorized is a new, synchronous, short-lived validity callback for this
// attempt. A failed operation is final. sent may include an unconfirmed
// edge. Never deduce withdrawal from a zero echo or send a cleanup write.
export async function runN9StopExchange({client,readContext,authorized,image,signal,display,pressure:token,localStop,modelValves}={}) {
  const local=localStop!==undefined;
  const upstream=local || token!==undefined;
  const paired=modelValves!==undefined;
  const validModel=()=>!local && acceptsStopPressure(token,client) && modelValves?.request?.action==="releaseStop" &&
    modelValves.signal?.aborted===false && typeof modelValves.current==="function";
  check(!paired || validModel(),"Geen geïsoleerd paar voor de procesmeting");
  const retained=paired ? modelValves.request.processImage : local && localStopPermit(localStop) ? localStop.request.processImage : 0;
  const seq=ShutdownSequence.n9({ordinary:true,upstream,retained});
  const sent=[],confirmed=[],trace=[];
  let key, context, owned=false, queue;
  try {
    check(client instanceof ModbusTcpClient && client.unitId===1 && typeof client.host==="string"
      && client.host.length && Number.isInteger(client.port) && client.port>0 && client.port<=65535
      && Number.isFinite(client.timeout) && client.timeout>0 && !client.pending
      && (!client.socket || client.socket.readyState==="open"),
      "Geen vrije Modbus-sessie voor N9");
    check(typeof readContext==="function" && signal instanceof AbortSignal && typeof authorized==="function"
      && !used.has(authorized),"Geen nieuwe stopaanvraag");
    const idle=Array.isArray(image)?[...image]:null;
    check(words(idle,5,v=>Number.isInteger(v) && v>=0 && v<=65535) && !(idle[0]&1),
      "Vijf vastgelegde datasetwoorden met lage stopaanvraag vereist");
    const high=[idle[0]|1,...idle.slice(1)];
    key=client.host+":"+client.port;
    check(!active.has(key),"Stopuitwisseling al actief");
    active.add(key);
    owned=true;
    used.add(authorized);
    const valid=()=>{
      signal.throwIfAborted();
      check(authorized()===true && (!paired || validModel()),"Stopaanvraag vervallen");
      check(local ? token===undefined && localStopPermit(localStop)
        : !upstream || acceptsStopPressure(token,client),"Toezicht op toevoer ontbreekt");
      signal.throwIfAborted();
    };
    valid();
    const previousSocket=client.socket;
    let tx=client.nextTransactionId;
    const pending=client.runExclusive(async raw=>{
      const socket=client.socket;
      const guard=()=>{
        valid();
        check((!previousSocket || previousSocket===socket) && client.socket===socket && client.queue===queue
          && !socket.destroyed && socket.readable && socket.writable && client.unitId===1
          && socket.remotePort===client.port && key===client.host+":"+client.port
          && !client.receiveBuffer.length && !client.pending && client.nextTransactionId===tx,
          "Exclusieve N9-sessie onderbroken");
      };
      async function request(pdu) {
        guard();
        const at=performance.now();
        if (pdu[0]===16) {
          fresh();
          sent.push(pdu[7]&1);
        }
        const result=await raw(pdu);
        tx=tx===65535 ? 1 : tx+1;
        guard();
        check(recent(at,performance.now()),"Verlopen Modbus-antwoord");
        return result;
      }
      const line=async level=>{
        const expected=level?high:idle;
        const actual=await readRegisters(request,3,dataSet,5);
        check(actual.every((v,i)=>v===expected[i]),"Dataset 1 wijkt af van het vastgelegde beeld");
      };
      const identity=async()=>{
        const crc=await readRegisters(request,3,1199,2);
        check(crc.map(n=>n.toString(16).padStart(4,"0")).join("")===n9DiagnosticCrc,
          "Afwijkende Wieland-projectidentiteit");
      };
      // DI12 is upstream. Keep the pressureless profile's separate exclusion,
      // but retain which electrical returns were actually seen after withdrawal.
      // Diagnostics never satisfy the requested sequence or authorize a next step.
      let decoded, lineAt, restored=0, resetSeen=false, supplyWasLow=false, heldAt;
      const monitor=new DeviceMonitor({runExclusive:fn=>fn(request)},async req=>{
        decoded=await readWieland(req,n9DiagnosticCrc,true,true,true);
        return decoded;
      },{heartbeat:true});
      const fresh=()=>{
        const now=performance.now();
        check(monitor.status().connected && recent(context?.m,now) && recent(context?.f,now),
          "Status of heartbeat verlopen");
      };
      async function edge(level) {
        check(seq.phase===(level?"stopIdle":"stopLatchedRise"),"Geen passende voorafgaande N9-fase");
        await line(!level);
        await identity();
        fresh();
        const pdu=Buffer.alloc(16);
        pdu[0]=16;
        pdu.writeUInt16BE(dataSet,1);
        pdu.writeUInt16BE(5,3);
        pdu[5]=10;
        (level?high:idle).forEach((v,i)=>pdu.writeUInt16BE(v,6+2*i));
        check((await request(pdu)).equals(pdu.subarray(0,5)),"FC16 niet bevestigd");
        const at=performance.now();
        await line(level);
        fresh();
        seq.confirmRequest(level,context.session,at);
        lineAt=at;
        confirmed.push(Number(level));
        trace.push({phase:level?"request":"withdraw",at});
      }
      let sample=0;
      const began=performance.now();
      async function scan(step) {
        decoded=undefined;
        await monitor.refresh();
        check(decoded,monitor.error || "Onvolledige N9-meting");
        const w=monitor.status();
        const warmup=step==="stopIdle" && !w.connected;
        if (warmup) {
          check(recent(began,performance.now()) && monitor.error==="Wacht op wijziging Wieland-heartbeat"
            && n9StopStatus({...decoded,connected:true}).phase==="idle","N9-rustbeeld of heartbeat ontbreekt");
        } else check(w.connected,monitor.error || "N9-meting vervallen");
        const phase=warmup?"prime":step==="rise"?(w.stopLatched?"stopLatchedRise":"stopRequestHigh"):step;
        const after=performance.now();
        const c=await contextBeforeExpiry(readContext,phase,after,signal);
        guard();
        context=checkContext(c,after,context,decoded,retained);
        if(local || paired)check((localStop??modelValves).request.ticket===context.session &&
          (localStop??modelValves).request.counter===context.counter,"Afwijkende lokale stopregistratie");
        if(warmup) return false;
        display?.(c.m31,w);
        fresh();
        const {session,counter,pressure,coils,siActive}=context;
        const feedback=n9StopStatus(w);
        check(!["unknown","access","conflict"].includes(feedback.phase),feedback.message);
        // A PLC scan can lag a successful FC16 reply. Only poll the same
        // connection. No delayed sample may undo an observation already
        // made, extend the original deadline, or cause a second write.
        if (lineAt!==undefined) {
          check(recent(lineAt,performance.now()),"Stopterugmelding verlopen");
          if (w.stopLatched) {
            const returns=w.inputWord&0x6c00;
            check((returns&restored)===restored && (!resetSeen || w.resetRequired),
              "Terugval tijdens stopterugmelding");
            check(upstream || !supplyWasLow || !pressure,"Terugval · DI12 toevoer weer hoog tijdens drukloze kastbediening");
            restored=returns;
            resetSeen ||= w.resetRequired;
            supplyWasLow ||= !pressure;
          }
          const lag = step==="rise" && feedback.phase==="idle"
            || step==="stopLatchedRise" && seq.phase==="stopRequestHigh" && feedback.phase==="echo"
            || step==="stopRequestLow" && ["latched","returnPending"].includes(feedback.phase) && w.stopEcho
            || step==="stopLatchedHeld" && !w.stopEcho && w.stopLatched
              && (feedback.phase!=="held" || !siActive || (!upstream && pressure));
          if(lag) {
            await line(confirmed.at(-1)===1);
            fresh();
            const returnsObserved=step==="stopLatchedHeld" && feedback.phase==="held" &&
              siActive && confirmed.length===2 && confirmed[0]===1 && confirmed[1]===0;
            trace.push({phase:"waiting",for:step,at:w.checkedAt,rawWords:[...w.rawWords],siActive,pressure,
              returnsObserved,supplyHigh:pressure,cylinderPressure:null});
            return false;
          }
        }
        if (phase==="stopLatchedHeld") heldAt=performance.now();
        if (phase==="returnsStable") {
          check(Math.min(w.checkedAt,context.m,context.f)-heldAt>=250,
            "Nog geen twee stabiele retourbeelden");
          await line(false);
          await identity();
          fresh();
        }
        // programStopped in ShutdownSequence is a *shutdown step*. The
        // ordinary path never enters it. FR5 stop is checked independently.
        const processImage=stopProcessImage(coils);
        const proof=local ? localStop.current() : paired ? modelValves.current() : undefined;
        seq.observe(phase,{
          sample:++sample,session,counter,now:performance.now(),wieland:w,
          fresh:true,heartbeatValid:true,identityValid:true,guardsClosed:w.activeLocked && w.passiveClosed,
          s0Ok:c.s0Ok,fault:w.fault,cycleRunning:c.cycleRunning,processOff:processImage===0,processImage,
          ...(paired?{pair:{token,client,proof}}:{}),
          ...(local && localAirPermit(localStop,"releaseStop") ?
            {guardedStop:{proof,session:localStop.request.session}}:{}),
          airIsolated:proof?.airIsolated,motionBlocked:proof?.motionBlocked,
          externalStartBlocked:proof?.externalStartBlocked,exclusive:proof?.exclusive,fr5Stopped:proof?.fr5Stopped,
          controllerOnline:c.fr5.connected,programStopped:false,osAccepted:false,
          shutdownConfirmed:false,powerOffConfirmed:false,pressure,
          stopRequest:w.stopEcho,stopLatched:w.stopLatched,resetRequired:w.resetRequired,
          resetReleased:w.resetReleased,i7:w.resetInput,i8:w.access,i9:Boolean(w.inputWord&256),
          ku:w.unlockCommand,ei:w.ei,si:w.si,act:w.act,inputWord:w.inputWord,outputByte:w.outputByte,
          do11:coils[C.DO_ACCESS_REQUEST],do12:coils[C.DO_NEW_START],do14:coils[C.DO_MONITORED_RESET],
          do16:coils[C.DO_ROBOT_POWER],returnsStable:feedback.phase==="held" && siActive && (upstream || !pressure),
        });
        trace.push({phase,at:w.checkedAt,rawWords:[...w.rawWords],siActive,pressure,processImage,processOff:processImage===0,
          supplyHigh:pressure,cylinderPressure:null});
        return true;
      }
      async function until(step) {
        while (!await scan(step)) {
          await delay(25,undefined,{signal});
          guard();
        }
      }
      await until("stopIdle");
      await edge(true);
      await until("rise");
      if(seq.phase==="stopRequestHigh") await until("stopLatchedRise");
      await scan("stopLatchedRise");
      await edge(false);
      await until("stopRequestLow");
      await until("stopLatchedHeld");
      check(context.siActive,"FR5-stopretour ontbreekt");
      // Same 250 ms observed interval as the cabinet exchanges. This is
      // telemetry stability, not a physical stopping time.
      while(performance.now()-heldAt<250) {
        await delay(Math.ceil(250-(performance.now()-heldAt)),undefined,{signal});
        guard();
      }
      await scan("returnsStable");
      guard();
      fresh();
      return {phase:seq.phase,session:context.session,counter:context.counter,trace,
        processImage:retained,processOff:retained===0};
    });
    queue=client.queue;
    return await pending;
  } catch (error) {
    seq.invalidate();
    throw Object.assign(new Error(error?.message || "N9-stop onbevestigd",{cause:error}),
      {statusCode:409,phase:"unknown",sent,confirmed,trace});
  } finally {
    if(owned) active.delete(key);
  }
}
