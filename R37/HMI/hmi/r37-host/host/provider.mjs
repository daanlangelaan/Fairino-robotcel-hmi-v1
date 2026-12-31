import {readFileSync} from "node:fs";
import {createHash} from "node:crypto";
import {performance} from "node:perf_hooks";
import {Receipts,decodeFrame,program} from "./evidence.mjs";
import {robotSampleLifetime as ttl} from "./heartbeat-status.mjs";
import {decodeAutoRegisters} from "./auto-decoder.mjs";
const read=name=>readFileSync(new URL("../dist/"+name,import.meta.url));
const m=JSON.parse(read("manifest.json"));
const hash=createHash("sha256").update(read(program)).digest("hex");
const start=[0,-90,105,0,15,-15]; // R37P001, Tool 0 / Werkstuk 0
function must(x,why){if(!x)throw Error(why);}
must(m.program===program&&hash===m.bundleSha,"Bundel of manifest onjuist");
const valid=(t,at,limit=ttl)=>Number.isFinite(at)&&at>=0&&t>=at&&t-at<limit;
const name=x=>typeof x==="string"&&x.length>0&&x.length<=128&&x.trim()===x;
import {claimResource} from "../../r37-continuation.mjs";
const active=new WeakMap();
const abi=["motionApi","frameStep","AO","DO","M","motionResult","segmentTimeoutMs","maxFrameAgeMs","toleranceDeg"];
const shapes={open:[],current:[],permit:[],point:["name"],frame:["segment","origin"],
  receipt:["slot","target","done","beat"],close:[]};

// No sockets are opened. The existing owner's lease is a mandatory source,
// never a browser request, its own password, a bit, or an inferred permission.
export function bindProvider(lease){
  const {session,revision,signal,socket,stream,read:sample}=lease??{};
  must(name(session)&&Number.isSafeInteger(revision)&&revision>=0&&signal instanceof AbortSignal&&
    !signal.aborted&&socket&&typeof socket==="object"&&stream&&typeof stream==="object"&&
    socket!==stream&&typeof sample==="function","Afzonderlijke sessie ontbreekt");
  must(claimResource(active,socket,signal),"Afzonderlijke sessie ontbreekt");
  const receipts=new Receipts();
  let received,completion;
  let lastProof,profile,order,authorized=false,closed=false,opened=false,serial=0;
  let previous,frm,lastPair,seq=0,frameWait,previousSegment=-1,previousQuery;
  let consuming=false,previousOrigin;
  const atOrigin=f=>f.stopped && !f.queue && f.joints.every((v,i)=>Math.abs(v-start[i])<=profile.toleranceDeg);
  const cancel=(why="Sessie vervallen")=>{
    if(closed)return;
    closed=true;
    signal.removeEventListener("abort",revoke);
    if(frameWait){
      const f=frameWait; frameWait=undefined;
      clearTimeout(f.timer);
      f.reject(Error(why));
    }
  };
  function revoke(){cancel();}
  signal.addEventListener("abort",revoke,{once:true});
  function guard(){
    must(!closed&&!signal.aborted,"Sessie gesloten");
    const p=sample(),t=performance.now();
    must(!closed&&!signal.aborted&&lease.session===session&&lease.revision===revision&&
      lease.read===sample&&lease.signal===signal&&lease.socket===socket&&lease.stream===stream&&
      socket.destroyed===false&&socket.writable===true&&stream.destroyed===false&&stream.readable===true&&
      p?.socket===socket&&p.stream===stream&&p.session===session&&p.revision===revision&&
      (p.program===program||p.program==="/usr/local/etc/controller/lua/"+program||p.program==="/fruser/"+program)&&p.loadedSha===hash&&p.tableName===m.tableName&&p.tableSha===m.tableSha&&
      p.fixture!==true&&p.simulated!==true&&p.programControl===true&&p.socketId===m.socketId&&p.timeoutMs===m.timeoutMs&&
      p.singleWriter===true&&p.registerOwner===true&&p.programState===2&&p.fault===false&&
      p.peer===lease.peer&&p.clockAlias===m.clockAlias&&p.clockAddress===103&&p.clockOwner===true&&
      p.masterVerified===true&&p.slaveVerified===true&&p.m31Current===true&&
      valid(t,p.at)&&(lastProof===undefined||p.at>=lastProof&&valid(t,lastProof)),
      "Bron, sessie of eigendom vervallen");
    if(!profile){
      must([1,2].includes(p.frameStep)&&p.motionApi==="FR-3.9.5"&&
        ["one","true","void","detect"].includes(p.AO)&&["one","true","void","detect"].includes(p.DO)&&["M"].every(k=>["void","true","detect"].includes(p[k]))&&p.motionResult==="one-number"&&
        Number.isFinite(p.segmentTimeoutMs)&&p.segmentTimeoutMs>0&&
        Number.isFinite(p.maxFrameAgeMs)&&p.maxFrameAgeMs>0&&p.maxFrameAgeMs<ttl&&
        Number.isFinite(p.toleranceDeg)&&p.toleranceDeg>0&&p.toleranceDeg<=0.02,"Onbevestigde ABI of grenzen");
      profile=Object.fromEntries(abi.map(k=>[k,p[k]]));
    }
    must(abi.every(k=>p[k]===profile[k]),"Gewijzigde meetgrenzen of ABI");
    if(order)must(order.id===p.orderId&&order.target===p.target,"Andere order");
    if(authorized)must(p.startCommitted!==false&&p.permittedOrderId===order.id&&p.motionPermit===true&&previous?.drives===1,
      "Toestemming ingetrokken of aandrijving uit");
    const now=performance.now();
    must(valid(now,p.at)&&(!previous||valid(now,previous.at,profile.maxFrameAgeMs))&&
      (!opened||valid(now,lastPair,profile.maxFrameAgeMs))&&
      (receipts.at===undefined||valid(now,receipts.at)),"Oude meting");
    lastProof=p.at;
    return p;
  }
  function shield(fn){
    try{return fn();}catch(e){cancel(e.message);throw e;}
  }
  // at is the acquisition START in this process's performance.now() domain.
  // Feed every complete 20004 frame in stream order, including invalid frames.
  function onFrame(source,at,data){return shield(()=>{
    guard();
    const f=decodeFrame(data);
    must(source===stream&&valid(performance.now(),at,profile.maxFrameAgeMs),"Verlopen of vreemde FR5-meting");
    if(!opened)must(atOrigin(f),"Geen stilstand op R37P001");
    if(previous){
      const step=(f.counter-previous.counter+256)%256;
      must(at>previous.at&&(step===profile.frameStep||profile.frameStep===1&&step===2)&&previous.mode===f.mode,"FR5-framereeks verbroken");
      // +2 is a pair only on a verified +2 stream. No automatic detection.
      frm=step===profile.frameStep?{...f,at,seq:++seq}:undefined;
      if(frm)lastPair=at;
    }
    must(!authorized||f.drives===1,"Aandrijving uit tijdens order");
    previous={...f,at};
    if(frameWait)must(valid(performance.now(),frameWait.after,profile.maxFrameAgeMs),"FR5-antwoord te laat");
    if(frameWait&&frm&&at>frameWait.after){
      const w=frameWait;
      const out=w.reply({segment:w.segment,origin:w.origin,frameId:frm.seq,sampledAt:at,
        tableSha:m.tableSha,tool:f.tool,work:f.work,queue:f.queue,stopped:f.stopped,
        fault:f.fault,joints:[...f.joints]});
      clearTimeout(w.timer);frameWait=undefined;w.resolve(out);
    }
  });}
  // Call on BOTH good and failed polls. feedback is the actual combined
  // server.mjs result before rendering, never raw values persisted by a UI.
  function onPoll(source,at,raw,feedback){return shield(()=>{
    const p=guard();
    must(source===socket,"Andere HMI-verbinding");
    receipts.poll(at,performance.now(),raw,feedback,p.startCommitted===undefined?undefined:p.target);
    if(!opened){
      const idle=decodeAutoRegisters(raw);
      must(!idle.requested&&!idle.otherRequest&&!idle.running&&!idle.glue,"Geen rustbeeld bij start");
    }
    if(receipts.target!==undefined&&!order){
      must(name(p.orderId)&&p.target===receipts.target,"Onbekende orderherkomst");
      order={id:p.orderId,target:p.target};
    }
  });}
  function exchange(q){return shield(()=>{
    must(!consuming&&!closed&&q&&Object.hasOwn(shapes,q.op)&&q.id===serial+1&&Number.isSafeInteger(q.id),
      "Aanvraag ongeldig of herhaald");
    consuming=true;
    try{
      const {id,op}=q,open=op==="open";
      const fields=["id","op",...(open?[]:["session","revision"]),...shapes[op]];
      must(Object.keys(q).length===fields.length&&fields.every(k=>Object.hasOwn(q,k))&&
        (open?!opened&&id===1:opened&&q.session===session&&q.revision===revision),"Afwijkend transportbericht");
      const p=guard(),now=performance.now();
      must((previousQuery===undefined||valid(now,previousQuery))&&previous&&
        valid(now,previous.at,profile.maxFrameAgeMs)&&valid(now,receipts.at),"Meetbron niet actueel");
      serial=id;previousQuery=now;
      const reply=fields=>{
        guard();
        return {id,op,session,revision,at:performance.now(),...fields};
      };
      if(open){
        must(frm&&valid(now,frm.at,profile.maxFrameAgeMs),"Geen opeenvolgend FR5-paar");
        opened=true;
        return reply({...profile,program,programSha:m.programSha,tableName:m.tableName,
          tableSha:m.tableSha,designSha:m.designSha});
      }
      if(op==="current")return reply({});
      if(op==="close"){
        must(!frameWait,"Openstaande meting");
        // The owner rechecks this same session through the final send and
        // immediately cancels the source after the X reply.
        // Preserve the result only on an explicit clean close following
        // a confirmed R. A lost connection, CO102 or X alone cannot prove it.
        if(received && receipts.complete && receipts.valid(now) && valid(now,received.at))
          completion=received;
        return reply({closed:true});
      }
      must(order,"Geen onderbouwde order");
      if(op==="receipt"){
        const observed=receipts.observed(now,q);
        received=observed && authorized && receipts.complete
          ? Object.freeze({session,revision,orderId:order.id,target:q.target,done:q.done,at:now})
          : undefined;
        return reply({observed});
      }
      received=undefined;
      if(op==="permit"){
        must(p.startCommitted!==false&&p.permittedOrderId===order.id&&p.motionPermit===true&&previous.drives===1&&
          (authorized||receipts.valid(now)),"Geen onafhankelijke toestemming");
        authorized=true;
        return reply({permitted:true});
      }
      must(authorized,"Geen ordersessie");
      if(op==="point"){
        must(typeof q.name==="string"&&/^R37P\d{3}$/.test(q.name)&&p.points instanceof Set&&
          p.points.size===110&&p.points.has(q.name)&&Number(q.name.slice(4))>=1&&
          Number(q.name.slice(4))<=110,"Onbevestigde puntbinding");
        return reply({name:q.name});
      }
      const k=q.segment;
      const next=k===previousSegment+1&&(k===0?q.origin:!(previousOrigin&&q.origin));
      const continued=k===previousSegment&&!previousOrigin&&!q.origin;
      must(op==="frame"&&!frameWait&&Number.isSafeInteger(k)&&k>=0&&typeof q.origin==="boolean"&&
        (next||continued),"Andere meetaanvraag");
      previousSegment=k;previousOrigin=q.origin;
      // The local bridge must wait for the next acquisition, never reuse the
      // last snapshot even if it is recent. No motion acknowledgement here.
      return new Promise((resolve,reject)=>{
        frameWait={resolve,reject,segment:k,origin:q.origin,reply,after:now,
          timer:setTimeout(()=>cancel("FR5-meting te laat"),profile.maxFrameAgeMs)};
      });
    }finally{consuming=false;}
  });}
  function ready(){
    const p=guard();
    if(opened)return true;
    must(p.points instanceof Set && p.points.size===110 &&
      Array.from({length:110},(_,i)=>"R37P"+String(i+1).padStart(3,"0")).every(k=>p.points.has(k)),
      "Geen bevestiging van alle 110 punten");
    return !!frm && valid(performance.now(),frm.at,profile.maxFrameAgeMs) &&
      receipts.at!==undefined && receipts.valid(performance.now());
  }
  return Object.freeze({onFrame,onPoll,exchange,cancel,ready,get completion(){return completion;},get closed(){return closed;}});
}
