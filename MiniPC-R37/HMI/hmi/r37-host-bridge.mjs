// R37 6730718a / Q4-B1. No listener on import. The existing session owner
// supplies the trusted evidence, including explicit rights and their revocation.
import net from "node:net";
import {performance} from "node:perf_hooks";
import {readFileSync} from "node:fs";
import {listenFR5,station} from "./r37-host/host/listen.mjs";
import {decodeFrame,program} from "./r37-host/host/evidence.mjs";
import {readAutoRegisters} from "./r37-modbus.mjs";
import {robotSampleLifetime as ttl} from "./heartbeat-status.mjs";
const m=JSON.parse(readFileSync(new URL("./r37-host/dist/manifest.json",import.meta.url)));
const now=()=>performance.now();
const check=(ok,message)=>{if(!ok)throw Error(message);};
const fresh=(at,t,ms=ttl)=>Number.isFinite(at)&&at>=0&&t>=at&&t-at<ms;
const names=[program,"/fruser/"+program,"/usr/local/etc/controller/lua/"+program];
const used=new WeakSet();
check(program==="R37_AUTO.lua"&&m.program===program&&ttl===2200&&m.timeoutMs===1800&&
  m.bundleSha==="6730718a01a31f7afdf47c53ac3d810c0b99005cd23af46cfefb42f8f2c8f9a9"&&
  m.tableSha==="0156c359e59e7a2712836b0cf8cc3c0c1052256dc869b627d3b5ae75de981016",
  "Andere R37-kandidaat");

// Timestamp the first bytes of each frame. Never repair a bad header or
// give queued measurements synthetic timestamps to make a fresh pair.
function receiveFrames(stream,accept,fail){
  let bytes=Buffer.alloc(1236),filled=0,at,prior;
  stream.on("data",chunk=>{
    const received=now();
    try{
      check(Buffer.isBuffer(chunk)&&chunk.length>0,"FR5-frame ontbreekt");
      for(let offset=0;offset<chunk.length;){
        if(!filled){
          at=received;
          check(prior===undefined||at>prior,"FR5-frames zonder afzonderlijk meetbegin");
        }
        const n=chunk.copy(bytes,filled,offset);
        offset+=n;filled+=n;
        if(filled!==1236)continue;
        prior=at;
        accept(at,bytes);
        filled=0;bytes=Buffer.alloc(1236);
      }
    }catch(error){fail(error);}
  });
}

export async function startR37Host({client,owner,checkScope}={}){
  const {signal,session,revision,read,revoke}=owner??{};
  const socket=client?.socket;
  const modbus=()=>client?.host===station.controller&&client.port===502&&client.unitId===1&&
    typeof client.runExclusive==="function"&&socket&&socket===client.socket&&!socket.destroyed&&
    socket.writable&&socket.readable&&socket.remoteAddress===station.controller&&socket.remotePort===502&&
    socket.localAddress===station.host;
  check(modbus()&&typeof socket.once==="function"&&signal instanceof AbortSignal&&!signal.aborted&&
    typeof checkScope==="function"&&typeof read==="function"&&typeof revoke==="function"&&typeof session==="string"&&
    /^[A-Za-z0-9_.-]{1,48}$/.test(session)&&session!=="-"&&Number.isSafeInteger(revision)&&
    revision>=0&&revision<=0x7fffffff&&owner.fixture!==true&&owner.simulated!==true&&!used.has(signal),
    "Geen eenmalige lokale R37-sessie op de bestaande FR5-verbinding");
  let listening,peer,stream,link,readyAt,pending,sample,frame,lastProof,fault,ended=false,closing=false;
  let frames=0,images=0;
  let resolveEnd;
  const finished=new Promise(resolve=>{resolveEnd=resolve;});
  function stop(reason){
    if(ended||closing)return;
    closing=true;
    ended=true;
    fault=reason instanceof Error?reason.message:reason;
    pending=undefined;
    signal.removeEventListener("abort",withdraw);
    for(const ev of ["end","close","error"])socket.off(ev,disconnect);
    listening?.cancel();
    stream?.destroy();
    // Never close the HMI's shared Modbus socket here. The owner withdraws
    // all claims, including its HR100/101 writer, in the same local session.
    try{revoke.call(owner,fault??"R37-verbinding gesloten");}
    catch{fault="Intrekking bij sessie-eigenaar mislukt";}
    resolveEnd(Object.freeze({phase:fault?"refused":"closed",reason:fault,frames,images}));
  }
  const withdraw=()=>stop("Lokale R37-sessie ingetrokken");
  const disconnect=()=>stop("FR5-Modbusverbinding verbroken");
  function proof(){
    check(!ended&&!signal.aborted&&checkScope()===true&&modbus()&&owner.signal===signal&&owner.session===session&&
      owner.revision===revision&&owner.read===read&&owner.revoke===revoke&&
      owner.fixture!==true&&owner.simulated!==true,"R37-eigenaar of verbinding gewijzigd");
    const p=read.call(owner);
    const t=now();
    check(!ended&&!signal.aborted&&p?.session===session&&p.revision===revision&&p.socket===socket&&
      p.simulated!==true&&p.fixture!==true&&names.includes(p.program)&&
      p.programControl===true&&p.singleWriter===true&&p.registerOwner===true&&p.clockOwner===true&&
      p.loadedSha===m.bundleSha&&p.tableName===m.tableName&&p.tableSha===m.tableSha&&
      p.masterVerified===true&&p.slaveVerified===true&&p.m31Current===true&&
      p.clockAddress===103&&p.clockAlias===m.clockAlias&&p.socketId===m.socketId&&p.timeoutMs===m.timeoutMs&&
      fresh(p.at,t)&&(lastProof===undefined||p.at>=lastProof&&fresh(lastProof,t)),
      "Geen actueel R37-bronbewijs of afzonderlijke schrijfrechten");
    lastProof=p.at;
    return p;
  }
  function evidence(){
    const p=proof();
    check(sample&&fresh(sample.at,now())&&
      (p.programState===undefined||p.programState===sample.programState)&&
      (p.fault===undefined||p.fault===sample.fault)&&
      (p.stream===undefined||p.stream===stream)&&(p.peer===undefined||p.peer===peer),
      "Geen gelijklopende FR5-status");
    return {...p,socket,stream,peer,program:sample.loaded,programState:sample.programState,
      fault:sample.fault,at:Math.min(sample.at,p.at)};
  }
  function liveStream(){
    return stream?.remoteAddress===station.controller&&stream.remotePort===20004&&
      stream.localAddress===station.host&&!stream.destroyed&&stream.readable;
  }
  function acquire(){
    check(!stream.connecting&&!stream.remoteAddress,"Tweede FR5-stroom geweigerd");
    stream.once("connect",()=>{
      if(!liveStream())stop("Andere FR5-statusbron");
    });
    receiveFrames(stream,(at,data)=>{
      check(!ended&&liveStream(),"Verbinding met FR5-statusbron verloren");
      const parsed=decodeFrame(data);
      frame={at,...parsed,programState:data[5],robotState:data[6],motionDone:data.readInt32LE(550),
        si0:data[564],si1:data[565],maxAgeMs:proof().maxFrameAgeMs,accepted:false};
      link.onFrame(stream,at,data);
      frame.accepted=true;frames++;
    },stop);
    stream.connect({host:station.controller,port:20004,localAddress:station.host});
  }
  async function claim(s){
    check(!peer&&s.remoteAddress===station.controller&&s.localAddress===station.host&&
      s.localPort===station.port,"Andere FR5-peer");
    proof();
    peer=s;
    // Keep a single stream identity from claim to end. Acquisition starts
    // only AFTER the first new combined RPC/Modbus image, not before Run.
    stream=new net.Socket();
    for(const ev of ["end","close","error"])stream.once(ev,()=>stop("FR5-statusstroom onderbroken"));
    return Object.freeze({session,revision,signal,socket,stream,peer,program,read:evidence});
  }
  proof();used.add(signal);
  signal.addEventListener("abort",withdraw,{once:true});
  for(const ev of ["end","close","error"])socket.once(ev,disconnect);
  try{
    listening=await listenFR5({client,signal,claim});
    if(ended){listening.cancel();throw Error(fault);}
  }catch(e){stop(e);throw e;}
  const connected=listening.connected.then(bound=>{
    check(!ended&&!bound.closed,"Opstartvenster gesloten");
    link=bound;readyAt=now();
    bound.signal.addEventListener("abort",()=>stop(bound.phase==="closed"?undefined:bound.reason||"R37-host geweigerd"),{once:true});
  });
  connected.catch(stop);

  // One ticket per existing refreshRobot cycle, captured before Promise.allSettled.
  // Never reuse a poll already underway at the moment of connection.
  function beginPoll(started){
    if(ended)return null;
    if(!link){
      // While waiting for the controller, keep checking the original owner.
      // A stopped program is not a running receipt. Never update p.at here.
      try{proof();}catch(e){stop(e);}
      return null;
    }
    if(pending||!fresh(started,now())||started<readyAt||(sample&&started<=sample.at)){
      stop("Overlappende of oude R37-meting");return null;
    }
    const token=pending={};
    let raw,reading=false;
    const valid=()=>!ended&&pending===token&&modbus()&&fresh(started,now());
    return Object.freeze({
      async read(request){
        try{
          check(valid()&&!reading,"Andere R37-registerlezing");
          reading=true;
          const image=await readAutoRegisters(request);
          check(valid(),"R37-meting onderbroken");
          raw=structuredClone(image);
          return image;
        }catch(e){stop(e);throw e;}
      },
      finish({socket:source,feedback,loaded,error,program:state}={}){
        if(ended)return false;
        try{
          check(valid()&&raw&&source===socket&&names.includes(loaded)&&state===2&&
            error?.mainCode===0&&error.subCode===0&&feedback?.matches===true&&
            feedback.programState===state&&feedback.fault===false&&
            (feedback.program===undefined||names.includes(feedback.program)),
            "Onvolledige R37-meting of onverwachte programma-identiteit");
          sample={at:started,programState:state,loaded,fault:feedback.fault,hr101:raw.holding[1],ir105:raw.input[5]};
          link.onPoll(source,started,raw,feedback);
          if(images++===0)acquire();
          pending=undefined;return true;
        }catch(e){stop(e);return false;}
      },
      fail:()=>stop("R37-meetronde afgebroken"),
    });
  }
  function view(){
    const t=now();
    return {phase:ended?(fault?"refused":"closed"):link?.phase??"listening",reason:fault,
      frames,images,domain:"performance.now",program,bundleSha:m.bundleSha,tableName:m.tableName,tableSha:m.tableSha,
      current:!ended&&!!sample&&frames>=2&&frame?.accepted===true&&fresh(lastProof,t)&&
        fresh(sample.at,t)&&fresh(frame.at,t,frame.maxAgeMs)&&!!liveStream()&&!!modbus(),
      lastPoll:sample&&{...sample,ageMs:t-sample.at},
      lastFrame:frame&&{...frame,joints:[...frame.joints],ageMs:t-frame.at}};
  }
  return Object.freeze({connected,finished,beginPoll,view,cancel:withdraw});
}
