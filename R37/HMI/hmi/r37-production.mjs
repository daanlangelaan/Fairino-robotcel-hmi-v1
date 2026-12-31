// One independently confirmed start per order. The installed maintenance console
// cannot create a motion permit. Never send a coil from the browser.
import {readFileSync} from "node:fs";
import {randomUUID} from "node:crypto";
import {n9Cabinet,stopProcessImage} from "./n9-cabinet.mjs";
import {automaticProgram,validTarget,matchesLoadedProgram} from "./r36-product.mjs";
import {robotSampleLifetime as ttl} from "./heartbeat-status.mjs";
import {requireCondition as check} from "./m31-reader.mjs";
const bundle=JSON.parse(readFileSync(new URL("./r37-host/dist/manifest.json",import.meta.url)));
export const expectedProgram=Object.freeze({name:bundle.program,sha:bundle.bundleSha,tableSha:bundle.tableSha});
const origin=[0,-90,105,0,15,-15];
const fresh=(age,max)=>Number.isFinite(age)&&age>=0&&age<max;
const read=(a,name)=>a?.find(x=>x.name===name)?.value;

export function productionInputs(di){
  if(di?.length!==32 || !Array.from(di).every(x=>typeof x==="boolean"))return ["Geen volledig M31-ingangsbeeld"];
  const issues=[];
  // Terminal numbers, matching R36_INITIAL and R36_PAIRS of the supplied R37_AUTO.
  for(const [label,on,...off] of [["Grijper open",3,4,5],["Klem open",6,7],["Aandrukker boven",8,9],
    ["Schuif 1 dicht",11,10],["Schuif 2 dicht",15,14],["Toevoerdruk",12]]){
    if(!di[on-1]||off.some(k=>di[k-1]))issues.push(label+" niet bevestigd (DI"+[on,...off].join("/")+")");
  }
  if(di[12])issues.push("Droogpositie bezet gemeld (DI13)");
  if(!di.slice(16,22).some(Boolean))issues.push("Geen filtervoorraad gemeld (DI17–22)");
  if(!di[1]&&!di[15])issues.push("Geen keerklepvoorraad gemeld (DI2/16)");
  return issues;
}

export function doorStatus(c){
  const op=c?.n9Operation,w=c?.wieland;
  if(!op || op.fixture!==false || !op.localWieland)return "";
  const d=n9Cabinet(c);
  if(d.phase==="unknown")return d.message;
  if(op.busy)return "Wacht op de terugmelding.";
  if(c.permitted?.lock)return "Toegang aangevraagd. Vergrendelen is een aparte keuze.";
  if(c.permitted?.access)return "Deur openen kan worden aangevraagd.";
  if(w.access && !w.passiveClosed)return "S2 open. De vergrendelkeuze is vervallen.";
  if(op.phase==="uncertain")return "Lopende deur- of kastopdracht onbevestigd.";
  if(op.guardedAir){
    if(op.processIssue)return "Deur · "+op.processIssue;
    if(op.supplyLost)return "Deur · toevoermelding tijdens onderhoud weggevallen.";
    if(op.phase==="released")return "Deur · SI of ACT actief. Eerst Wieland Stop. DI12 meet vóór V1.";
    if(op.phase==="powered")return "Deur · nog geen bevestigde onderhoudsstop in deze sessie.";
    if(["held","openAttended"].includes(op.phase)){
      if(w.stopEcho || w.stopIdle!==true)return "Deur · terugname van de stopaanvraag onbevestigd.";
      if(op.localConsole!=="attended")return "Deur · oorspronkelijk lokaal toezicht ontbreekt.";
      if(!d.signals.di12)return "Deur · toevoermelding DI12 gewijzigd sinds onderhoud.";
      return "Deur · controleer dezelfde onderhoudssessie, FR5-stilstand en stopretouren.";
    }
  }
  const reasons=[];
  if(w.si || w.act)reasons.push("SI of ACT actief");
  if(d.signals.do16)reasons.push("voedingsopdracht aan");
  if(d.signals.di12)reasons.push("DI12 hoog vóór V1 bij de route met uitgeschakelde voeding");
  if(op.stationInput?.issue)reasons.push(op.stationInput.issue);
  else if(!op.doorBound)reasons.push("lokale deurbediening niet gekoppeld");
  else if(!reasons.length)reasons.push("geen passende opdracht voor deze fase");
  return "Deur · "+reasons.join(" · ");
}

const word=v=>Number.isInteger(v) && v>=0 && v<=65535;
function currentController(s){
  const r=s.controller,h=r?.r37Host,reading=h?.lastPoll;
  if(!r?.rpcConnected || r.programState!==2 || r.error?.mainCode!==0 || r.error?.subCode!==0 ||
      !r.programMatches || r.configuredProgram!==automaticProgram || !r.loadedProgramKnown ||
      !matchesLoadedProgram(r.loadedProgram,automaticProgram) || r.r37Session?.phase!=="attached" ||
      !h?.current || h.phase!=="serving" || h.program!==bundle.program || h.bundleSha!==bundle.bundleSha ||
      h.tableName!==bundle.tableName || h.tableSha!==bundle.tableSha)return false;
  return word(reading?.hr101) && word(reading.ir105) && fresh(performance.now()-reading.at,ttl) &&
    read(s.holdingRegisters,"HMI_HEARTBEAT")===reading.hr101 &&
    read(s.inputRegisters,"CELL_ROBOT_HEARTBEAT")===reading.ir105;
}

function qualify(s,lease,idle) {
  const {cell:c,controller:r,product:p}=s,op=c?.n9Operation,w=c?.wieland,h=r?.r37Host,f=h?.lastFrame;
  const inputs=productionInputs(c?.m31?.di);
  const deny=message=>({message,inputs});
  if(h?.phase==="refused" && h.reason)return deny("FR5-koppeling · "+h.reason);
  if(op?.stationInput?.connected===false)return deny(op.stationInput.issue || "Productie wacht op de lokale stationsdienst.");
  if(!op?.productionBound || !lease)return deny("Productiebediening niet gekoppeld aan de FR5.");
  if(op.guardedAir || op.valveSession)return deny("Onderhoud heeft de ventielbediening.");
  if(!idle || op.fixture!==false || !op.programControl || op.phase!=="released" || op.busy!==false ||
      op.counter!==w?.eventCounter || op.stopHeld || op.supplyLost || op.pressureIssue || c.enabled!==true ||
      c.busy!==false || c.simulated!==false || c.diagnosticOnly!==false || c.motionReleased!==false ||
      s.mode!=="modbus" || s.connected!==true || c.resetFault || c.powerUncertain ||
      n9Cabinet(c).phase!=="siAct" || w.stopIdle!==true || w.stopEcho || w.stopLatched ||
      !w.activeLocked || !w.passiveClosed || w.access || w.unlockCommand ||
      (w.rawWords[0]&0xfffd)!==0x7338 || w.inputWord!==0x103f || w.outputByte!==0x15 ||
      w.diagnosticWord!==0xffff || stopProcessImage(c.m31.doReadback)!==0)
    return deny("Geen actuele N9-productietoestand met vrije uitgangen.");
  if(inputs.length)return deny(inputs[0]);
  if(h?.phase==="listening")return deny(op.stationInput?.issue || "De HMI luistert. Wacht op de FR5.");
  if(!currentController(s))
    return deny("Wacht op R37_AUTO, punttabel en actuele FR5-koppeling.");
  if(!validTarget(p?.confirmed) || p.program!==automaticProgram || p.automatic!==true || p.preparing!==false ||
      p.confirmed!==p.targetEcho || p.hmiFresh!==true || p.luaFresh!==true || p.outputIssue ||
      read(s.holdingRegisters,"HMI_BATCH_TARGET")!==p.confirmed ||
      read(s.inputRegisters,"CELL_BATCH_TARGET_ECHO")!==p.confirmed ||
      read(s.inputRegisters,"CELL_BATCH_DONE")!==0 || read(s.inputRegisters,"CELL_FAULT_CODE")!==0 ||
      !["CELL_RUNNING","CELL_FAULT_ACTIVE","CELL_GLUE_ACTIVE","CELL_BATCH_COMPLETE"].every(k=>read(s.discreteInputs,k)===false) ||
      read(s.discreteInputs,"CELL_COMMS_OK")!==true || s.coils?.length!==6 ||
      !Array.from(s.coils).every(x=>x?.value===false))return deny(p?.outputIssue || (op.stationInput?.local && op.stationInput.issue) ||
      "Wacht op bevestigd aantal, beide heartbeats en ruststand.");
  const a=lease.read(),at=performance.now();
  if(lease.signal.aborted || lease.fixture!==false || lease.simulated || a?.fixture || a?.simulated ||
      !fresh(at-a?.at,ttl) || a.session!==lease.session || a.revision!==lease.revision ||
      !a.orderId || typeof a.orderId!=="string" || a.target!==p.confirmed || a.permittedOrderId!==a.orderId ||
      a.motionPermit!==true || a.programControl!==true || a.singleWriter!==true || a.registerOwner!==true ||
      a.clockOwner!==true || a.masterVerified!==true || a.slaveVerified!==true || a.m31Current!==true ||
      a.loadedSha!==bundle.bundleSha || a.tableSha!==bundle.tableSha || a.tableName!==bundle.tableName ||
      a.programState!==2 || a.fault!==false || typeof lease.requestStart!=="function")
    return deny(op.stationInput?.issue || "Geen afzonderlijke starttoestemming voor deze order.");
  if(!f?.accepted || f.stopped!==true || f.fault!==false || f.drives!==1 || f.queue!==0 || f.si0!==0 || f.si1!==0 ||
      f.tool!==0 || f.work!==0 || !fresh(at-f.at,f.maxAgeMs) || !fresh(at-h.lastPoll?.at,ttl) ||
      !(a.toleranceDeg>0 && a.toleranceDeg<=0.02) || f.joints?.length!==6 ||
      !origin.every((v,i)=>Number.isFinite(f.joints[i])&&Math.abs(v-f.joints[i])<=a.toleranceDeg))
    return deny("R37P001 en stilstand niet bevestigd.");
  return {inputs,message:"Aantal en beginstand bevestigd. Start productie is een aparte keuze.",
    orderId:a.orderId,target:a.target,counter:op.counter,session:lease.session,revision:lease.revision};
}

// Dispatch is a request to the sole owner. Never pulse, reset or retry
// on a timeout. Only a later independent register poll confirms running.
import {recordCompletion,follows} from "./r37-continuation.mjs";
export function productionRequest(source) {
  let offer,attempt;
  function view(s,idle){
    const c=s.cell,op=c?.n9Operation,lease=source();
    const detail={door:doorStatus(c)};
    const status=(phase,message,inputs=[])=>{offer=undefined;return {...detail,phase,message,inputs};};
    const blocked=(message,inputs)=>status("unavailable",message,inputs);
    if(attempt){
      if(attempt.stopped)return {...status("cycleStopped",attempt.stopMessage),historical:true,done:attempt.done};
      if(attempt.retiring)return status("ending","Wacht op de bevestiging van programma-einde.");
      if(attempt.final)return {...status("complete","Order gereed."),historical:true,done:attempt.target};
      // Status only. Never infer a successful cycle from a falling RUN bit,
      // an expired poll, a different station or a reconnected controller.
      const lost=message=>{
        attempt.failed=true;
        const reason=s.controller?.r37Host?.reason;
        return status("uncertain",message || (reason?"FR5-koppeling · "+reason+". ":"")+
          "Productiestatus onbevestigd. Geen automatische herhaling.");
      };
      const r=s.controller,reading=r?.r37Host?.lastPoll;
      const now=performance.now(),w=c?.wieland;
      if(attempt.failed || lease!==attempt.owner || lease.signal.aborted || !currentController(s) ||
          s.connected!==true || s.machine?.faultCode!==0 || op?.programControl!==true ||
          op.phase!=="released" || op.counter!==attempt.counter || w?.eventCounter!==attempt.counter ||
          n9Cabinet(c).phase!=="siAct" || w.stopEcho || w.stopLatched ||
          read(s.discreteInputs,"CELL_FAULT_ACTIVE")!==false || read(s.inputRegisters,"CELL_FAULT_CODE")!==0 ||
          read(s.holdingRegisters,"HMI_BATCH_TARGET")!==attempt.target ||
          reading.at<attempt.last || reading.at-attempt.last>=ttl)return lost();
      attempt.last=reading.at;
      if(!attempt.observed && !fresh(now-attempt.at,ttl))
        return lost("Start niet tijdig bevestigd. Geen nieuwe opdracht.");
      const running=read(s.discreteInputs,"CELL_RUNNING"),done=read(s.inputRegisters,"CELL_BATCH_DONE");
      const echo=read(s.inputRegisters,"CELL_BATCH_TARGET_ECHO");
      const stop=read(s.coils,"HMI_STOP_REQ")===true;
      const complete=read(s.discreteInputs,"CELL_BATCH_COMPLETE");
      const state=read(s.inputRegisters,"CELL_STATE");
      if(!word(done) || done>attempt.target || done<attempt.done || typeof running!=="boolean" ||
          done!==read(s.inputRegisters,"CELL_CYCLE_COUNT") || (attempt.stopping && !stop) ||
          (echo!==attempt.target && !(stop && echo===0 && !running)))return lost();
      attempt.stopping ||= stop;
      attempt.done=done;
      const receipt=s.product?.confirmed===attempt.target && s.product?.hmiFresh===true && s.product?.luaFresh===true;
      const published=read(s.discreteInputs,"CELL_COMMS_OK")===true &&
        ["HMI_START_REQ","HMI_RESET_REQ","HMI_AUTO_MODE_REQ","HMI_ACK_REQ","HMI_ESTOP_REQ"]
          .every(k=>read(s.coils,k)===false);
      if(!published){
        attempt.end=undefined;
        return status("publishing","Wacht op de volgende volledige Lua-meting.");
      }
      if(!attempt.observed && attempt.sent && reading.at>attempt.sentAt &&
          reading.hr101!==attempt.hr && reading.ir105!==attempt.ir && receipt && running && complete===false)
        attempt.observed=reading.at;
      if(!attempt.observed)return status("requested","Start aangevraagd. Wacht op de FR5.");
      if(running){
        if(attempt.end || !receipt || complete!==false)return lost();
        return status(stop?"stopping":"running",stop?"Stop na cyclus aangevraagd. Productie actief.":"Productie actief.");
      }
      const finished=done===attempt.target;
      const consistent=reading.at>attempt.observed && read(s.discreteInputs,"CELL_GLUE_ACTIVE")===false &&
        complete===finished && state===(finished?850:30) && (stop?echo===0:finished && receipt);
      if(!consistent){
        attempt.end=undefined;
        return status("ending","Productie niet actief. Einde nog onbevestigd.");
      }
      const e=attempt.end;
      if(!e || e.stop!==stop || e.done!==done)attempt.end={at:reading.at,ir:reading.ir105,hr:reading.hr101,stop,done};
      if(!e || e!==attempt.end || reading.at<=e.at || reading.ir105===e.ir || reading.hr101===e.hr)
        return status("ending","Wacht op de tweede eindmeting.");
      if(stop){
        if(r.cycleStop!=="idle" || !r.cycleStopRequestedHere)
          return status("unconfirmed","CO102 hoog. Eigen cyclusstop nog onbevestigd.");
        attempt.stopMessage="Cyclusstop bevestigd. "+done+" van "+attempt.target+" gereed.";
        return status("cycleStopped",attempt.stopMessage);
      }
      return status("complete","Order gereed.");
    }
    let q;
    try{q=qualify(s,lease,idle);}catch{return blocked("Meting van de productiebron onderbroken.");}
    if(!q.orderId)return blocked(q.message,q.inputs);
    const now=performance.now();
    if(!offer || now>=offer.until || lease!==offer.owner || lease.requestStart!==offer.send ||
        ["orderId","target","revision","session","counter"].some(k=>q[k]!==offer[k]))
      offer={...q,owner:lease,send:lease.requestStart,until:now+5000,ticket:randomUUID()};
    return {...detail,phase:"offered",message:q.message,inputs:q.inputs,ticket:offer.ticket,target:q.target};
  }
  // Private handoff from the server, never the browser. Closing the
  // one-shot transport withdraws rights, but need not erase a proven order.
  function finish(result,signal){
    const a=attempt,proof=result?.completion;
    if(!a || a.owner.signal!==signal || a.ended)return;
    a.ended=true;
    a.retiring=false;
    const stop=result?.stopped;
    if(a.sent && !a.failed && a.stopping && a.stopMessage && a.observed && result?.phase==="closed" &&
        !result.reason && stop && stop.session===a.owner.session && stop.revision===a.owner.revision &&
        stop.orderId===a.orderId && stop.target===a.target && stop.at>a.observed && fresh(performance.now()-stop.at,ttl)){
      a.stopMessage+=" Programma gestopt.";
      a.stopped=true;return;
    }
    if(!a.sent || a.failed || a.stopping || !a.observed || result?.phase!=="closed" || result.reason ||
        proof?.session!==a.owner.session || proof.revision!==a.owner.revision ||
        proof.orderId!==a.orderId || proof.target!==a.target || proof.done!==a.target ||
        !(proof.at>a.observed) || !fresh(performance.now()-proof.at,ttl)){
      a.failed=true;return;
    }
    a.final=true;
    recordCompletion(signal,proof);
  }
  function takeNext(signal){
    check(attempt?.final && !attempt.failed && !attempt.stopping &&
      source()?.signal===signal && follows(signal,attempt.owner.signal),"Vorige order niet bevestigd.");
    attempt=offer=undefined;
  }
  function retiring(signal){
    if(attempt && attempt.owner.signal===signal && attempt.stopMessage && !attempt.ended && !attempt.failed)
      attempt.retiring=true;
  }
  return Object.freeze({view,finish,retiring,takeNext,get completed(){return attempt?.final===true;},get spent(){return !!attempt;},
    async submit(body,s,idle,attached){
      const result=view(s,idle());
      check(!attempt && offer && body && Object.keys(body).length===3 && body.confirmed===true &&
        result.ticket===body.ticket && body.target===result.target && attached(),"Startkeuze vervallen.");
      const {owner,send,session,revision,orderId,counter,target,until}=offer;
      const poll=s.controller.r37Host.lastPoll;
      offer=undefined;
      const a=attempt={owner,orderId,at:performance.now(),counter,target,last:poll.at,done:0,hr:poll.hr101,ir:poll.ir105};
      try{
        const current=()=>!a.failed && attached() && !owner.signal.aborted && source()===owner &&
          owner.requestStart===send && performance.now()<until && idle();
        check(current(),"Startkeuze verlopen.");
        const reply=await send.call(owner,Object.freeze({orderId,session,revision,counter,target,
          ticket:body.ticket,signal:owner.signal,current}));
        check(reply?.orderId===orderId && reply?.ticket===body.ticket && reply.sent===true &&
          attached() && !owner.signal.aborted && source()===owner && !a.failed && fresh(performance.now()-a.at,ttl),
          "Startaanvraag niet bevestigd. Geen herhaling.");
        a.sentAt=performance.now();
        a.sent=true;
      }catch(e){a.failed=true;throw e;}
    }
  });
}
