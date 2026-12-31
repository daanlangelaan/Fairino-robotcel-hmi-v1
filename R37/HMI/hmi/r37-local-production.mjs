// Attended order source for the installed MiniPC. No independent output
// channel. Operator declarations are not measurements of safety functions.
import {randomUUID} from "node:crypto";
import {maxAge,requireCondition as check} from "./m31-reader.mjs";
import {closedPresence,verifiedRest} from "./n9-closed-air.mjs";
import {productionInputs} from "./r37-production.mjs";
import {validTarget} from "./r36-product.mjs";
import {stopProcessImage} from "./n9-cabinet.mjs";
import {inspectFR5} from "./r37-fr5-files.mjs";
import {sendOrderEdge} from "./r37-start-edge.mjs";

const origin=q=>q?.length===6 && [0,-90,105,0,15,-15].every((v,i)=>
  Number.isFinite(q[i]) && Math.abs(q[i]-v)<=0.02);
const fresh=(t,age=maxAge)=>Number.isFinite(t) && t>=0 && performance.now()>=t && performance.now()-t<age;
const setup=/^PRODUCTIE ([1-9]\d{0,2}) (one|true|void) (one|true|void) (true|void)$/;
const release=/^VRIJ ([1-9]\d{0,2})$/;
export function localProduction(key,signal,transport,site,download){
  const life=new AbortController(),claim=new AbortController();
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
    if(!order)return issue || "Productie voorbereiden via het lokale toezichtvenster.";
    if(!permit){
      const h=site.runtime().host;
      if(h?.phase==="listening")return "HMI luistert op 18737. Wacht op handmatige start van R37_AUTO.lua op de FR5.";
      return "Controleer aantal "+order.target+" in de HMI en wacht op bevestiging. Daarna VRIJ "+order.target+" in lokaal toezicht.";
    }
    return "";
  }
  function inputs(operator){
    check(!signal.aborted && !life.signal.aborted && !site.external(),"Stationsbron gewijzigd");
    const p=site.supervision(),{m,w}=site.readBank(),r=transport(),device=site.runtime();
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
    check(site.canTransfer(w.eventCounter)===true && r.programState===1 && c?.fr5Stopped &&
      c.cycleRunning===false && verifiedRest(c.rest) && !c.rest.stop && origin(c.rest.q) &&
      !r.mb.otherRequest && !r.mb.requested && !r.mb.running && !r.mb.glue,
      "Eerst Wieland Start in deze onderhoudssessie en gestopte FR5 op R37P001");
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
    check(r.programState===2 && h?.current && h.phase==="serving" && f?.accepted && f.mode===0 &&
      f.drives===1 && f.stopped && f.queue===0 && !f.fault && f.si0===0 && f.si1===0 &&
      f.tool===0 && f.work===0 && fresh(f.at,f.maxAgeMs) && origin(f.joints),
      "Wacht op de aangesloten R37_AUTO in AUTO, stil op R37P001 met aandrijving aan");
    check(b.target===order.target && b.echo===order.target && b.state===30 && b.comms &&
      !b.running && !b.complete && !b.otherRequest && !b.requested && !b.glue &&
      b.count===0 && b.done===0,"Wacht op aantal "+order.target+" en gereedmelding van de FR5");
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
  async function command(line,p){
    const now=site.supervision();
    check(!pending && listener && closedPresence(p) && closedPresence(now) && now.session===p.session &&
      now.opened===p.opened && !life.signal.aborted,
      "Lokaal toezicht of HMI nog niet beschikbaar");
    const grant=release.exec(line);
    if(grant){
      check(order && p.session===order.operator && +grant[1]===order.target && !permit && ready(),
        "Geen passende voorbereide order");
      permit=true;
      return "Order "+order.target+" bevestigd. Kies Start productie in de HMI.";
    }
    const match=setup.exec(line);
    check(!order && match && validTarget(+match[1]),"Controleer de order en de drie retourtypen");
    pending=true;
    try{
      const first=before(p.session);
      const files=await inspectFR5(first.device.rpc,signal,download);
      const last=before(p.session);
      check(listener && first.w.eventCounter===last.w.eventCounter && first.r.socket===last.r.socket &&
        first.device.client===last.device.client && first.device.rpc===last.device.rpc,
        "FR5 of kast gewijzigd tijdens de bestandscontrole");
      const [,n,AO,DO,M]=match;
      order=Object.freeze({id:randomUUID(),operator:p.session,counter:last.w.eventCounter,
        target:+n,files,declared:true,socket:last.r.socket,client:last.device.client,
        profile:{AO,DO,M,frameStep:1,motionResult:"one-number",maxFrameAgeMs:200,
          segmentTimeoutMs:3000,toleranceDeg:0.02}});
      await listener(Object.freeze({session:key.session,revision:key.revision,fixture:false,
        signal:claim.signal,read,requestStart,revoke:close}));
      live();
      return "Bestanden gelijk. HMI luistert voor R37_AUTO.lua. De FR5 is niet gestart. "+
        "Na koppeling aantal "+n+" bevestigen in de HMI, daarna VRIJ "+n+".";
    }catch(e){
      issue=e.message;
      if(order)close();
      throw e;
    }finally{pending=false;}
  }
  site.supervision.onProduction(command);
  return Object.freeze({...key,local:true,fixture:false,signal:life.signal,read:sample,message,
    bindProgramRequest(fn){
      check(!listener && typeof fn==="function","Dubbele aansluiting op productie");
      listener=fn;
      return ()=>{listener=undefined;close();};
    }});
}
