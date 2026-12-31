// Station input on the existing dedicated local peer, separate from the
// operator terminal. No web, environment, disk or last-known-value fallback.
import {lstatSync,readFileSync} from "node:fs";
import {createConnection} from "node:net";
import {readFrames,sendFrame} from "./n9-site-source.mjs";
import {maxAge,requireCondition as check} from "./m31-reader.mjs";
import {localProduction} from "./r37-local-production.mjs";
import {validTarget} from "./r36-product.mjs";

export const inputPath="/run/fairino-hmi-n9-input.sock";
const manifest=JSON.parse(readFileSync(new URL("./r37-host/dist/manifest.json",import.meta.url)));
const now=()=>Number(process.hrtime.bigint())/1e6;
const word=n=>Number.isSafeInteger(n)&&n>=0&&n<=65535;
const exact=(obj,keys)=>obj && Object.getPrototypeOf(obj)===Object.prototype &&
  Object.keys(obj).length===keys.length && keys.every(k=>Object.hasOwn(obj,k));
const ok=(b)=>check(b,"Ongeldige of onderbroken lokale stationsmeting");
const recent=(at,t=now())=>Number.isFinite(at)&&at>=0&&at<=t&&t-at<maxAge;
const binding=["session","invocation","program","crc","revision","review"];
const facts=["exclusive","externalStartBlocked","motionBlocked","airIsolated","fr5Isolated","fr5Stopped",
  "powerOffConfirmed","cycleRunning","doorControl","lockAreaClear","programControl","productionApproved","s0Ok"];
const common=["sourceRevision","counter","stopImage",...facts];
const fields=["program","loadedSha","tableName","tableSha","masterVerified","slaveVerified","m31Current",
  "registerOwner","clockOwner","singleWriter","clockAddress","clockAlias","socketId","timeoutMs",
  "motionApi","motionResult","frameStep","AO","DO","M","toleranceDeg","segmentTimeoutMs","maxFrameAgeMs"];
const work=["points","orderId","target","permittedOrderId","motionPermit"];
const code="n9.station.1";
const same=(o,key)=>binding.every(k=>o[k]===key[k]);
const keyOf=o=>Object.fromEntries(binding.map(k=>[k,o[k]]));
function identity(){
  const p=lstatSync(inputPath,{throwIfNoEntry:false});
  if(p?.isSocket() && p.nlink===1 && p.uid===0 && p.gid===process.getgid() && (p.mode&0o7777)===0o660)
    return [p.dev,p.ino,p.ctimeMs].join("/");
}
function validate(p,program) {
  ok(exact(p,common)&&Number.isSafeInteger(p.sourceRevision)&&p.sourceRevision>=0&&p.sourceRevision<=2147483647&&
    word(p.counter)&&Array.isArray(p.stopImage)&&p.stopImage.length===5&&p.stopImage.every(word)&&!(p.stopImage[0]&1)&&
    facts.every(k=>typeof p[k]==="boolean" || p[k]===null)&&!(p.doorControl&&p.programControl));
  if(!program){ok(p.programControl===false&&p.productionApproved===false);return;}
  const a=program;
  ok(exact(a,[...fields,...work]) && p.programControl===true && p.productionApproved===true &&
    p.doorControl===false && p.externalStartBlocked===true && p.s0Ok===true && p.exclusive===true &&
    p.fr5Isolated===false && p.motionBlocked===false && p.airIsolated===false &&
    a.program===manifest.program && a.loadedSha===manifest.bundleSha && a.tableName===manifest.tableName &&
    a.tableSha===manifest.tableSha && a.clockAddress===103 && a.clockAlias===manifest.clockAlias &&
    a.socketId===manifest.socketId && a.timeoutMs===manifest.timeoutMs &&
    ["masterVerified","slaveVerified","m31Current","singleWriter","registerOwner","clockOwner"].every(k=>a[k]===true) &&
    a.motionApi==="FR-3.9.5" && a.motionResult==="one-number" && [1,2].includes(a.frameStep)&&
    ["one","true","void"].includes(a.AO)&&["one","true","void"].includes(a.DO)&&["true","void"].includes(a.M)&&
    Number.isFinite(a.toleranceDeg)&&a.toleranceDeg>0&&a.toleranceDeg<=0.02&&
    Number.isFinite(a.segmentTimeoutMs)&&a.segmentTimeoutMs>0&&Number.isFinite(a.maxFrameAgeMs)&&
    a.maxFrameAgeMs>0&&a.maxFrameAgeMs<2200&&typeof a.motionPermit==="boolean");
  // The actual point names must accompany the verified file identity.
  // Never synthesize missing points from the bundle or trust a count alone.
  ok(Array.isArray(a.points)&&a.points.length===110&&new Set(a.points).size===110&&
    Array.from(a.points).every(k=>typeof k==="string"&&/^R37P[0-9]{3}$/.test(k)&&
      Number(k.slice(4))>=1&&Number(k.slice(4))<=110));
  ok(a.orderId===null ? a.target===null&&a.permittedOrderId===null&&!a.motionPermit :
    typeof a.orderId==="string"&&/^[a-zA-Z0-9._-]{1,80}$/.test(a.orderId)&&validTarget(a.target)&&
    (a.motionPermit ? a.permittedOrderId===a.orderId : a.permittedOrderId===null));
}
const stamp=(type,key)=>({type,protocol:code,...keyOf(key)});

// Clock values across processes are CLOCK_MONOTONIC milliseconds. Preserve
// the acquisition age in the HMI's performance.now domain. Never refresh it
// on read. Only a new producer frame can move it forward.
export function stationForSite(key,signal,transport,site) {
  // Select exactly once. Never switch sources on a disconnect.
  const external=()=>!!lstatSync(inputPath,{throwIfNoEntry:false});
  if(site?.supervision?.productionOperator && site.runtime && !external())
    return localProduction(key,signal,transport,{...site,external});
  const life=new AbortController();
  const localStart=performance.now(),began=now(),offset=began-localStart;
  let listener,at,source,wire,id,sequence=0,claim,attempt,expiry,baseline,attached,deadline;
  function close(){
    if(life.signal.aborted)return;
    life.abort(); clearInterval(timer); clearTimeout(expiry);clearTimeout(deadline);
    claim?.abort(); wire?.destroy();attempt?.reject(Error("Productiestart onbevestigd"));
  }
  function valid(){
    ok(!signal.aborted&&!life.signal.aborted&&wire&&!wire.destroyed&&wire.writable&&wire.readable&&
      identity()===id&&recent(at));
  }
  function sample(){
    if(!source || life.signal.aborted)return;
    try{valid();return source.cell;}catch{close();}
  }
  function readProgram(){
    valid();
    const local=transport();
    ok(claim&&!claim.signal.aborted&&source.program&&local?.socket===attached&&
      !local.socket.destroyed&&local.socket.writable&&local.socket.readable&&local.fault===false);
    return Object.freeze({...source.program,points:new Set(source.program.points),session:key.session,revision:source.cell.sourceRevision,
      at:Math.min(source.cell.checkedAt,local.at),socket:attached,programControl:true,
      programState:local.programState,fault:local.fault,fixture:false});
  }
  function verifyStart(req){
    const p=readProgram();
    ok(req.current()&&req.session===key.session&&req.signal===claim.signal&&
      p.revision===req.revision&&source.cell.counter===req.counter&&req.orderId===p.orderId&&
      req.target===p.target&&p.permittedOrderId===p.orderId&&p.motionPermit===true&&p.programState===2&&
      source.cell.fr5Stopped===true&&source.cell.cycleRunning===false);
  }
  function requestStart(req){
    ok(!attempt);
    verifyStart(req);
    return new Promise((resolve,reject)=>{
      attempt={req,at:now(),resolve,reject};
      deadline=setTimeout(close,maxAge);
    });
  }
  // An earlier sample may still be in the socket when the operator confirms.
  // Wait within the original deadline for a post-confirmation measurement.
  // Consume the ticket once, with that exact sequence, or cancel the request.
  function dispatch(){
    const a=attempt;
    if(!a || a.sentAt!==undefined || life.signal.aborted)return;
    try{
      const req=a.req;
      verifyStart(req);
      ok(recent(a.at));
      if(at<a.at || a.queued)return;
      a.queued=true;
      setImmediate(()=>{
        if(life.signal.aborted)return;
        try{
          verifyStart(req);
          ok(attempt===a&&a.sentAt===undefined&&recent(a.at)&&at>=a.at);
          a.sentAt=now();
          sendFrame(wire,{...stamp("start",key),at:a.sentAt,sequence,ticket:req.ticket,
            orderId:req.orderId,target:req.target,counter:req.counter});
        }catch{close();}
      });
    }catch{close();}
  }
  function accept(f) {
    const t=now();
    ok(!life.signal.aborted&&!signal.aborted&&identity()===id&&same(f,key)&&f.protocol===code&&recent(f.at,t));
    if(f.type==="receipt"){
      valid();
      const p=readProgram(),q=attempt?.req;
      ok(q&&!attempt.received&&recent(attempt.at,t)&&f.at>=attempt.sentAt&&q.current()&&
        exact(f,[...binding,"type","protocol","at","ticket","orderId","sent"])&&f.sent===true&&
        q.ticket===f.ticket&&f.orderId===q.orderId&&q.orderId===p.permittedOrderId&&p.motionPermit);
      clearTimeout(deadline);attempt.received=true;
      attempt.resolve({sent:true,orderId:f.orderId,ticket:f.ticket});return;
    }
    ok(exact(f,[...binding,"protocol","type","sequence","at","cell","owner"])&&
      f.sequence===sequence+1&&f.at>=began&&(at===undefined||recent(at,t)&&f.at>at)&&
      (f.type==="measurement"||f.type==="transfer")&&(f.owner===null||typeof f.owner==="object"&&!!f.owner));
    validate(f.cell,f.owner);
    if(source)ok(f.cell.counter===source.cell.counter&&f.cell.sourceRevision===source.cell.sourceRevision&&
      JSON.stringify(f.cell.stopImage)===JSON.stringify(source.cell.stopImage));
    if(f.type==="transfer"){
      ok(!claim&&listener&&f.owner&&!f.owner.motionPermit&&f.cell.fr5Stopped===true&&f.cell.cycleRunning===false);
      const measured=transport();
      ok(measured?.socket&&measured.programState===1&&!measured.fault);
      attached=measured.socket;
      baseline=fields.map(k=>f.owner[k]);
    }else ok(!!claim===!!f.owner);
    if(f.owner)ok(fields.every((k,i)=>f.owner[k]===baseline[i]));
    if(source?.program?.orderId)ok(f.owner.orderId===source.program.orderId && f.owner.target===source.program.target);
    if(source?.program?.motionPermit)ok(f.owner.motionPermit);
    const checkedAt=f.at-offset;
    ok(checkedAt>=0&&checkedAt<=performance.now());
    source={cell:Object.freeze({...key,...f.cell,checkedAt,fixture:false}),
      program:f.owner&&Object.freeze({...f.owner})};
    sequence=f.sequence;at=f.at;
    clearTimeout(expiry);expiry=setTimeout(close,Math.max(1,Math.ceil(maxAge-(t-at))));
    if(f.type==="measurement")dispatch();
    if(f.type==="transfer"){
      claim=new AbortController();
      const handle=Object.freeze({fixture:false,session:key.session,revision:f.cell.sourceRevision,
        read:readProgram,revoke:close,signal:claim.signal,requestStart});
      Promise.resolve(listener(handle)).then(()=>{
        valid();sendFrame(wire,{...stamp("attached",key),at:now()});
      }).catch(close);
    }
  }
  function connect(){
    try{
      if(wire){if(id!==identity())close();return;}
      id=identity();
      if(!id)return;
      wire=createConnection(inputPath);
      expiry=setTimeout(close,maxAge);
      readFrames(wire,accept,close);
      wire.once("connect",()=>{
        try{ok(identity()===id);sendFrame(wire,{...stamp("observe",key),pid:process.pid});}catch{close();}
      });
    }catch{close();}
  }
  const timer=setInterval(connect,200);timer.unref();
  signal.addEventListener("abort",close,{once:true});
  if(signal.aborted)close();else connect();
  return Object.freeze({...key,fixture:false,signal:life.signal,read:sample,
    bindProgramRequest(fn){
      ok(!listener&&typeof fn==="function");
      listener=fn;
      return ()=>{listener=undefined;};
    }});
}

// Producer half for the independently supervised local input owner. The
// caller authenticates the existing HMI process and supplies live evidence.
// This function creates neither a listener, a permit nor a Modbus writer.
const used=new WeakSet();
export function publishStation({peer,service,source}) {
  const {signal,verifyPeer,read,subscribe,requestStart}=source;
  ok(signal instanceof AbortSignal && !signal.aborted && source.fixture===false && !source.simulated &&
    !used.has(peer)&&!used.has(source)&&typeof verifyPeer==="function"&&typeof read==="function"&&
    typeof subscribe==="function"&&service?.path===inputPath&&service.peer===peer&&
    [service.pid,service.uid,service.gid].every(x=>Number.isSafeInteger(x)&&x>0)&&
    typeof service.invocation==="string"&&/^[a-f0-9]{32}$/.test(service.invocation)&&!/^0+$/.test(service.invocation));
  const credentials=Object.freeze({...keyOf(service),pid:service.pid,uid:service.uid,gid:service.gid});
  used.add(peer); used.add(source);
  const end=new AbortController();
  let key,off,seq=0,latest,program,attached,asked,expiry;
  function close(){
    if(end.signal.aborted)return;
    end.abort();clearTimeout(expiry);peer.destroy();
    signal.removeEventListener("abort",close);
    try{off?.();}catch{}
  }
  function guard(){
    ok(!signal.aborted&&!end.signal.aborted&&source.signal===signal&&source.read===read&&
      source.verifyPeer===verifyPeer&&source.requestStart===requestStart&&source.fixture===false&&!source.simulated&&
      service.peer===peer&&service.path===inputPath&&Object.keys(credentials).every(k=>service[k]===credentials[k])&&
      peer.writable&&peer.readable&&!peer.destroyed&&verifyPeer.call(source,peer,service)===true);
  }
  function publish(event){
    try{
      guard();
      const f=read.call(source,key);
      const handover=event==="transfer";
      ok((event==="measurement"||handover)&&f?.fixture===false&&!f.simulated&&recent(f.at)&&
        (!latest||f.at>latest.at&&recent(latest.at))&&f.at>=opened);
      validate(f.cell,f.owner);
      ok(f.owner===null||f.owner);
      if(handover){
        ok(!program&&!attached&&f.owner&&!f.owner.motionPermit&&typeof requestStart==="function");
        program=true;
      }
      ok(!!program===!!f.owner);
      latest=structuredClone(f);
      guard();
      sendFrame(peer,{...stamp(event,key),sequence:++seq,at:f.at,cell:f.cell,owner:f.owner});
      clearTimeout(expiry); expiry=setTimeout(close,Math.max(1,Math.ceil(maxAge-now()+f.at)));
    }catch{close();}
  }
  function matchesRequest(q){
    guard();
    const p=latest.owner;
    return recent(q.at)&&recent(latest.at)&&p?.motionPermit===true&&q.orderId===p.orderId&&
      q.orderId===p.permittedOrderId&&q.target===p.target&&q.counter===latest.cell.counter;
  }
  const opened=now();
  signal.addEventListener("abort",close,{once:true});
  expiry=setTimeout(close,maxAge);
  readFrames(peer,q=>{
    guard();
    ok(q.protocol===code && (key?same(q,key):
      binding.slice(1).every(k=>q[k]===service[k])&&typeof q.session==="string"&&/^[a-f0-9-]{36}$/.test(q.session)));
    if(!key){
      ok(exact(q,[...binding,"type","protocol","pid"])&&q.type==="observe"&&q.pid===service.pid);
      key=Object.freeze(keyOf(q));
      off=subscribe.call(source,key,publish,end.signal);
      ok(typeof off==="function");return;
    }
    if(q.type==="attached"){
      ok(program&&!attached&&exact(q,[...binding,"type","protocol","at"])&&recent(q.at));
      attached=true;return;
    }
    ok(attached&&!asked&&exact(q,[...binding,"type","protocol","at","sequence","ticket","orderId","target","counter"])&&
      q.type==="start"&&q.sequence===seq&&typeof q.ticket==="string"&&/^[0-9a-f-]{36}$/.test(q.ticket)&&matchesRequest(q));
    asked=true;
    const current=()=>{try{return matchesRequest(q);}catch{return false;}};
    const request=Object.freeze({session:key.session,revision:latest.cell.sourceRevision,
      ticket:q.ticket,orderId:q.orderId,target:q.target,counter:q.counter,signal:end.signal,current});
    Promise.resolve(requestStart.call(source,request)).then(result=>{
      ok(current()&&result?.sent===true&&result.ticket===q.ticket&&result.orderId===q.orderId);
      sendFrame(peer,{...stamp("receipt",key),at:now(),ticket:q.ticket,orderId:q.orderId,sent:true});
    }).catch(close);
  },close);
  return Object.freeze({close,signal:end.signal});
}
