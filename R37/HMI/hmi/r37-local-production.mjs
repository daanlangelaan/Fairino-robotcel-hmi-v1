// Attended order source for the installed MiniPC. No independent output
// channel. Operator declarations are not measurements of safety functions.
import {confirmed,successor} from "./r37-continuation.mjs";
import {randomUUID} from "node:crypto";
import {maxAge,requireCondition as check} from "./m31-reader.mjs";
import {closedPresence,verifiedRest} from "./n9-closed-air.mjs";
import {productionInputs} from "./r37-production.mjs";
import {validTarget} from "./r36-product.mjs";
import {stopProcessImage} from "./n9-cabinet.mjs";
import {inspectFR5} from "./r37-fr5-files.mjs";
import {startLoaded} from "./r37-run.mjs";
import {sendOrderEdge} from "./r37-start-edge.mjs";

const origin=q=>q?.length===6 && [0,-90,105,0,15,-15].every((v,i)=>
  Number.isFinite(q[i]) && Math.abs(q[i]-v)<=0.02);
const fresh=(t,age=maxAge)=>Number.isFinite(t) && t>=0 && performance.now()>=t && performance.now()-t<age;
export function localProduction(key,signal,transport,site,download,pair){
  const life=new AbortController();
  let claim=new AbortController(),completed,stoppedAfter=false;
  let ticket,runSent=false;
  let listener,order,pending=false,permit=false,committed=false,issue;
  function close(){
    if(life.signal.aborted)return;
    claim.abort();life.abort();
  }
  signal.addEventListener("abort",close,{once:true});
  if(signal.aborted)close();
  function message(){
    if(life.signal.aborted)return "Lokale overdracht afgesloten.";
    if(pending)return "FR5-programma en punttabel controleren.";
    if(!order)return issue || (closedPresence(site.supervision.productionOperator())
      ? "Kies het aantal op het bedienpaneel en druk op Order voorbereiden."
      : "Onderhoud. Kies CEL PRODUCTIE bij de lokale aanmelding voor productiebediening.");
    if(completed)return "Order gereed. Na programma-einde kun je op het paneel een volgende order kiezen.";
    if(!permit){
      const h=site.runtime().host;
      if(h?.phase==="listening")return runSent?"Lua aangevraagd. Wacht op de FR5.":
        "HMI luistert. Controleer AUTO en aandrijvingen op de FR5. Kies Lua starten.";
      return "Controleer aantal "+order.target+" in de HMI. Na bevestiging kun je de order vrijgeven.";
    }
    return "";
  }
  function inputs(operator){
    check(!signal.aborted && !life.signal.aborted && !site.external(),"Stationsbron gewijzigd");
    const p=site.supervision.productionOperator(),{m,w}=site.readBank(),r=transport(),device=site.runtime();
    check(closedPresence(p) && p.session===operator && p.exclusive && p.areaClear &&
      p.otherControlsExcluded && ["invocation","program","crc","revision","review"].every(k=>p[k]===key[k]),
      "Lokaal toezicht ontbreekt of is gewijzigd");
    check(m?.connected && w?.connected && fresh(m.checkedAt) && fresh(w.checkedAt) &&
      w.stopIdle===true && w.stopEcho===false && w.stopLatched===false && w.s0Ok && !w.fault &&
      w.activeLocked && w.passiveClosed && !w.access && !w.unlockCommand && w.si && w.act && w.ei &&
      (w.rawWords?.[0]&0xfffd)===0x7338 && w.inputWord===0x103f && w.outputByte===0x15 &&
      w.diagnosticWord===0xffff && m.di?.[11]===true,"Controleer Wieland N9, deuren, SI/ACT en DI12");
    const image=stopProcessImage(m.doReadback);
    check(image!==null && (committed || image===0),"Controleer M31-uitgangen en DO16");
    check(r?.socket && !r.socket.destroyed && r.socket.readable && r.socket.writable &&
      device.client.socket===r.socket && fresh(r.at) && r.fault===false && [1,2].includes(r.programState) &&
      r.mb?.fault===false && r.mb.softwareStop===false,"Geen actuele FR5-meting");
    return {p,m,w,r,device,at:Math.min(m.checkedAt,w.checkedAt,r.at)};
  }
  function before(operator){
    const v=inputs(operator),{w,m,r}=v;
    const c=site.controller();
    check(r.programState===1 && c?.fr5Stopped && c.cycleRunning===false,
      "Order voorbereiden wacht op gestopte FR5 en einde cyclus.");
    check(verifiedRest(c.rest) && !c.rest.stop,
      "Geen actuele stilstandsmeting in handmodus met aandrijvingen uit en vrijgegeven SI.");
    check(origin(c.rest.q),"FR5 staat buiten de startpositie R37P001.");
    check(!r.mb.otherRequest && !r.mb.requested && !r.mb.running && !r.mb.glue,
      "Vorige aanvraag, cyclus of lijmopdracht nog actief.");
    check(site.canTransfer(w.eventCounter)===true,
      "Overdracht wacht op de lokale Wieland Start en afronding van de handbediening.");
    const problems=productionInputs(m.di);
    check(!problems.length,problems[0]);
    return v;
  }
  function live(){
    try{
      const v=inputs(order.operator);
      check(v.r.socket===order.socket && v.device.client===order.client && v.w.eventCounter===order.counter,
        "Verbinding of Wieland-teller gewijzigd");
      return v;
    }catch(e){close();throw e;}
  }
  function sample(){
    if(!order || life.signal.aborted)return;
    const {w,r,p,at}=live();
    if(completed){
      if(r.programState===1)stoppedAfter=true;
      else if(stoppedAfter){close();return;}
    }
    return Object.freeze({...key,fixture:false,sourceRevision:key.revision,checkedAt:at,
      counter:w.eventCounter,stopImage:site.cfg.stopImage,exclusive:p.exclusive,s0Ok:w.s0Ok,
      externalStartBlocked:p.otherControlsExcluded,fr5Stopped:r.programState===1,cycleRunning:r.mb.running,
      airIsolated:false,fr5Isolated:false,motionBlocked:false,doorControl:false,lockAreaClear:false,
      powerOffConfirmed:false,programControl:order.declared,productionApproved:order.declared});
  }
  function read(){
    const {r,at,m,p}=live();
    return Object.freeze({...order.files,points:new Set(order.files.points),...order.profile,
      session:key.session,revision:key.revision,fixture:false,socket:r.socket,at,programState:r.programState,
      fault:r.fault,programControl:order.declared,singleWriter:p.exclusive && order.declared,
      clockOwner:order.declared,registerOwner:order.declared,masterVerified:order.declared,
      slaveVerified:order.declared,m31Current:m.connected && fresh(m.checkedAt),
      orderId:order.id,target:order.target,motionPermit:permit,permittedOrderId:permit?order.id:null,
      startCommitted:committed});
  }
  function ready(){
    const {r,m,device}=live(),h=device.host,f=h?.lastFrame,b=r.mb;
    check(r.programState===2 && h?.current && h.phase==="serving" && f?.accepted && fresh(f.at,f.maxAgeMs),
      "Wacht op een actuele verbinding met de gestarte R37_AUTO.");
    check(f.mode===0 && f.drives===1,"FR5 meldt geen AUTO met aandrijvingen aan.");
    check(!f.fault && f.si0===0 && f.si1===0,"Controleer FR5-storing en beide SI-signalen.");
    check(f.stopped && f.queue===0,"Wacht op stilstand met lege FR5-wachtrij.");
    check(f.tool===0 && f.work===0,"FR5 verwacht gereedschap 0 en werkstuk 0.");
    check(origin(f.joints),"FR5 staat buiten de startpositie R37P001.");
    check(b.target===order.target && b.echo===order.target,
      "Controleer aantal "+order.target+". Kies Instellen als het afwijkt en wacht op bevestiging door de FR5.");
    check(b.state===30 && b.comms,"Wacht op Lua-status 30 en communicatiebevestiging.");
    check(!b.running && !b.complete && !b.otherRequest && !b.requested && !b.glue &&
      b.count===0 && b.done===0,"Controleer vorige opdracht, cyclus, lijm en beide producttellers.");
    const issues=productionInputs(m.di);
    check(!issues.length,issues[0]);
    return true;
  }
  async function requestStart(q){
    check(order && permit && !committed && q.signal===claim.signal && q.session===key.session &&
      q.counter===order.counter && q.revision===key.revision && q.orderId===order.id &&
      q.target===order.target && q.current() && ready(),"Start hoort niet bij deze order");
    try{
      return await sendOrderEdge(order.client,order.socket,q,ready,()=>{committed=true;});
    }catch(e){close();throw e;}
  }
  function completeOrder(proof){
    if(!order || !committed || !permit || completed || life.signal.aborted ||
        !confirmed(claim.signal,proof) || proof.orderId!==order.id || proof.session!==key.session ||
        proof.revision!==key.revision || proof.target!==order.target || proof.done!==order.target)return false;
    live();
    completed=proof;
    permit=false;ticket=undefined;
    return true;
  }
  function between(operator,forOrder=true){
    const v=live(),b=v.r.mb;
    check(completed && confirmed(claim.signal,completed) && operator===order.operator &&
      v.device.host?.phase==="closed" && v.r.programState===1,
      "Order gereed. Wacht tot de FR5 het programma heeft afgesloten.");
    check(b.complete && b.state===850 && b.count===order.target && b.done===order.target &&
      b.echo===order.target && b.target===order.target && !b.running && !b.glue &&
      !b.requested && !b.otherRequest && stopProcessImage(v.m.doReadback)===0,
      "Controleer de eindtelling en vrije procesuitgangen na de vorige order.");
    if(forOrder){
      const issues=productionInputs(v.m.di);
      check(!issues.length,issues[0]);
    }
    return v;
  }
  // Release only to the independently monitored, explicit N9 Stop. No
  // production path can issue a valve or unlock request here.
  function handBack(signalOfOrder,counter,consume){
    if(pending || !completed || !order || claim.signal!==signalOfOrder ||
       order.counter!==counter || signal.aborted || life.signal.aborted)return false;
    try{
      between(order.operator,false);
      if(!consume)return true;
      const previous=claim;
      claim=successor(previous.signal,completed);
      order=completed=ticket=issue=undefined;
      permit=runSent=committed=stoppedAfter=false;
      previous.abort();
      return true;
    }catch{return false;}
  }
  function action(p){
    if(!closedPresence(p) || pending || !listener || signal.aborted || life.signal.aborted || (committed && !completed) || permit)return;
    if(completed){
      between(p.session);
      return {step:"next",counter:order.counter,socket:order.socket};
    }
    if(!order){
      const v=before(p.session);
      return {step:"prepare",counter:v.w.eventCounter,socket:v.r.socket};
    }
    const {device,r}=live();
    if(device.host?.phase==="listening" && r.programState===1 && !runSent)
      return {step:"run",counter:order.counter,socket:order.socket,target:order.target};
    if(ready())return {step:"permit",counter:order.counter,socket:order.socket,target:order.target};
  }
  function view(){
    try{
      const p=site.supervision.productionOperator();
      const a=action(p);
      if(!a){ticket=undefined;return {target:completed?undefined:order?.target};}
      if(!ticket || !fresh(ticket.at,20000) || ticket.operator!==p.session ||
         a.step!==ticket.step || a.counter!==ticket.counter || a.socket!==ticket.socket)
        ticket={...a,id:randomUUID(),at:performance.now(),operator:p.session};
      return {step:a.step,ticket:ticket.id,target:a.target};
    }catch(e){ticket=undefined;return {issue:e.message,target:completed?undefined:order?.target};}
  }
  async function submit(body,attached){
    const offered=view(),t=ticket;
    check(t && body && Object.keys(body).sort().join(",")==="confirmed,step,target,ticket" &&
      body.confirmed===true && offered.ticket===body.ticket && body.step===t.step &&
      validTarget(body.target) && (!order || t.step==="next" || order.target===body.target) && attached(),
      "Orderkeuze verlopen of ander aantal");
    ticket=undefined;
    pending=true;
    const valid=()=>{
      const p=site.supervision.productionOperator();
      return !signal.aborted && !life.signal.aborted && fresh(t.at,20000) && closedPresence(p) &&
        p.session===t.operator && attached();
    };
    try{
      if(t.step==="permit"){
        check(valid() && !permit && ready(),"Ordervrijgave verlopen");
        permit=true;
        return;
      }
      if(t.step==="run"){
        const {device}=live();
        const allowed=()=>{
          if(!valid() || runSent || permit || committed)return false;
          const v=live(),b=v.r.mb;
          return v.device.rpc===device.rpc && v.device.host?.phase==="listening" &&
            v.r.programState===1 && !b.running && !b.glue && !b.otherRequest && !b.requested &&
            !productionInputs(v.m.di).length;
        };
        check(allowed(),"Programmakeuze vervallen");
        await inspectFR5(device.rpc,claim.signal,download);
        await startLoaded(device.rpc,claim.signal,allowed,()=>{runSent=true;},pair);
        return;
      }
      const again=t.step==="next",checkStart=again?between:before;
      const first=checkStart(t.operator);
      const files=await inspectFR5(first.device.rpc,signal,download);
      const last=checkStart(t.operator);
      check(valid() && listener && t.counter===last.w.eventCounter && t.socket===last.r.socket &&
        first.w.eventCounter===last.w.eventCounter && first.r.socket===last.r.socket &&
        first.device.client===last.device.client && first.device.rpc===last.device.rpc,
        "FR5 of kast gewijzigd tijdens de bestandscontrole");
      const prior=again?claim:undefined;
      if(again){
        claim=successor(prior.signal,completed);
        completed=undefined;stoppedAfter=committed=runSent=permit=false;issue=undefined;
      }
      order=Object.freeze({id:randomUUID(),operator:t.operator,counter:t.counter,
        target:body.target,files,declared:true,socket:t.socket,client:last.device.client,
        profile:{AO:"detect",DO:"detect",M:"detect",frameStep:1,motionResult:"one-number",maxFrameAgeMs:200,
          segmentTimeoutMs:3000,toleranceDeg:0.02}});
      const own=claim;
      try{
        await listener(Object.freeze({session:key.session,revision:key.revision,fixture:false,
          signal:own.signal,read:()=>{check(own===claim,"Order afgesloten");return read();},requestStart,
          completeOrder:proof=>own===claim && completeOrder(proof),
          revoke:()=>{if(own===claim)close();}}));
      }finally{prior?.abort();}
      live();
    }catch(e){
      issue=e.message;
      if(t.step==="prepare" && order || t.step==="run" && runSent || t.step==="next" && !completed)close();
      throw e;
    }finally{pending=false;}
  }
  const orderPanel=Object.freeze({view,submit});
  return Object.freeze({...key,local:true,orderPanel,handBack,fixture:false,signal:life.signal,read:sample,message,
    bindProgramRequest(fn){
      check(!listener && typeof fn==="function","Dubbele aansluiting op productie");
      listener=fn;
      return ()=>{listener=undefined;close();};
    }});
}
