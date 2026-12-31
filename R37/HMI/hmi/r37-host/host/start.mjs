// One ordered duplex. No connection is opened at import.
// Socket identity is externally attested; a session name is not a credential.
import {performance} from "node:perf_hooks";
import {bindProvider} from "./provider.mjs";
import {readFileSync} from "node:fs";
import {randomBytes} from "node:crypto";
import {clockSource} from "./clock.mjs";
import {assemble} from "../build.mjs";
const m=JSON.parse(readFileSync(new URL("../dist/manifest.json",import.meta.url)));
const requireOk=(v,msg="R37 transport")=>{if(!v)throw Error(msg);};
const names={O:"open",C:"current",P:"permit",N:"point",F:"frame",R:"receipt",X:"close"};
import {checkProof,expiry,duration} from "./q4.mjs";
const number=(s,max=0x7fffffff)=>{
  requireOk(/^(0|[1-9][0-9]{0,9})$/.test(s)&&Number(s)<=max,"Ongeldig geheel getal");
  return Number(s);
};
function parse(line,key){
  requireOk(/^[a-zA-Z0-9._|-]+$/.test(line)&&line.length<=192);
  const [k,id,session,rev,tick,...args]=line.split("|");
  requireOk(Object.hasOwn(names,k));
  const q={op:names[k],id:number(id)};
  if(k==="O")requireOk(key&&session==="-"&&rev==="0"&&args.shift()==="Q4"&&args.shift()===key,"Andere startpoging");
  else {q.session=session;q.revision=number(rev);}
  requireOk(args.length===({N:1,F:2,R:3}[k]??0));
  if(k==="N"){requireOk(/^R37P\d{3}$/.test(args[0]));q.name=args[0];}
  if(k==="F"){q.segment=number(args[0]);q.origin=number(args[1],1)===1;}
  if(k==="R"){q.slot=0;q.target=number(args[0],250);q.done=number(args[1],250);q.beat=number(args[2],65535);}
  return [k,q,number(tick,44999)];
}
function encode(k,r){
  const v=[k,r.id,r.session,r.revision,r.at];
  if(k==="O")v.push(r.programSha,r.tableSha,r.designSha,r.AO,r.DO,r.M,r.motionResult,
    r.segmentTimeoutMs,r.maxFrameAgeMs,r.toleranceDeg,m.clockAlias,m.timebase,r.motionApi);
  if(k==="P")v.push(Number(r.permitted));
  if(k==="N")v.push(r.name);
  if(k==="R")v.push(Number(r.observed));
  if(k==="X")v.push(Number(r.closed));
  if(k==="F")v.push(r.segment,Number(r.origin),r.frameId,r.sampledAt,r.tool,r.work,
    Number(r.fault),Number(r.stopped),r.queue,...r.joints,r.tableSha);
  requireOk(v.every(x=>typeof x==="number"?Number.isFinite(x):typeof x==="string"&&/^[a-zA-Z0-9_.-]+$/.test(x)));
  const line=v.join("|")+"\n";
  requireOk(line.length<=512);
  return line;
}

// clock.proof returns the most recent *confirmed* HR103 value and start time
// from the one real owner, on lease.socket and using performance.now().
const expected=assemble({socketId:m.socketId,timeoutMs:m.timeoutMs}).manifest;
requireOk(JSON.stringify(m)===JSON.stringify(expected),"Andere opstartbundel");
const used=new WeakSet();
export function bindStart({client,lease,connectedAt=performance.now()}){
  const peer=lease?.peer;
  const began=performance.now();
  requireOk(Number.isFinite(connectedAt)&&connectedAt>=0&&connectedAt<=began&&began-connectedAt<m.timeoutMs,
    "Opstartvenster verlopen");
  requireOk(m.timebase==="Q4"&&m.tickMs===4&&m.durationMs===duration&&peer&&peer!==lease.socket&&peer!==lease.stream&&
    client?.socket===lease.socket&&client.unitId===1&&typeof client.runExclusive==="function"&&
    typeof lease.session==="string"&&lease.session!=="-"&&/^[A-Za-z0-9_.-]{1,48}$/.test(lease.session)&&
    lease.fixture!==true&&lease.simulated!==true&&lease.revision<=0x7fffffff&&lease.signal instanceof AbortSignal&&!lease.signal.aborted&&
    peer.readable&&peer.writable&&!peer.destroyed&&!peer.readableLength&&!peer.listenerCount("data")&&
    !used.has(peer)&&!used.has(lease.signal),"Geen eenmalige, exclusieve startsessie");
  used.add(peer);used.add(lease.signal);
  const host=bindProvider(lease);
  const ended=new AbortController();
  let buffer="",timer,closed=false,lastTick,lastChange,epoch,lastReported,clock,job,key,first;
  let parking=false;
  let phase="measure",reasonText,queries=0;
  const revoke=()=>stop("Ingetrokken");
  function stop(reason){
    if(closed)return;
    closed=true;reasonText=reason;phase=reason?"refused":"closed";
    clearTimeout(timer);clearTimeout(job);host.cancel(reason);clock?.cancel();
    lease.signal.removeEventListener("abort",revoke);
    peer.off("data",feed);
    if(reason)peer.destroy();
    else peer.end();
    ended.abort(reason);
  }
  function current(){
    return !closed && !lease.signal.aborted && client.socket===lease.socket &&
      peer===lease.peer && peer.readable && peer.writable && !peer.destroyed &&
      (phase==="serving" || performance.now()-connectedAt<m.timeoutMs) && host.ready();
  }
  async function pulse(){
    try{
      if(closed||parking)return;
      if(!clock){
        if(!current())return;
        epoch=performance.now();
        clock=clockSource(client,lease,m.clockAlias,epoch,current);
      }
      const written=await clock.tick();
      if(closed)return;
      if(written){
        const proof=guard();
        if(!first)first=proof;
        else if(phase==="measure"&&proof.value>first.value){
          key=randomBytes(16).toString("hex");
          lastReported=proof.value;
          phase="invited";
          peer.write(["B",key,lease.session,lease.revision,proof.value,"Q4","AI3"].join("|")+"\n");
        }
      }
      if(!parking)job=setTimeout(pulse,15);
    }catch(e){stop(e.message||"Klokfout");}
  }
  function guard(){
    const t=clock.proof(),now=performance.now();
    checkProof(t,now);
    epoch??=t.epoch;
    requireOk(t.epoch===epoch&&!closed&&!lease.signal.aborted&&lease.peer===peer&&peer.readable&&peer.writable&&
      !peer.destroyed&&t&&t.socket===lease.socket&&t.session===lease.session&&t.revision===lease.revision&&
      t.alias===m.clockAlias,"HR103-bron ongeldig");
    if(lastTick!==undefined)requireOk(t.at>=lastTick&&now-lastChange<expiry,"HR103 verlopen");
    if(lastTick===undefined||t.at>lastTick)lastChange=t.at;
    lastTick=t.at;
    return t;
  }
  function arm(){
    clearTimeout(timer);
    timer=setTimeout(()=>stop("Reactietijd"),epoch===undefined?expiry:Math.min(expiry,Math.max(0,epoch+duration-performance.now())));
  }
  let processing=false;
  async function feed(data){
    try{
      requireOk(phase==="invited"||phase==="serving","Geen geldige uitnodiging");
      const proof=guard();
      requireOk(!processing&&Buffer.isBuffer(data)&&data.length>0&&buffer.length+data.length<=193&&
        data.every(b=>b===10||b>=33&&b<=126));
      buffer+=data.toString("ascii");
      if(!buffer.includes("\n"))return;
      requireOk(buffer.indexOf("\n")===buffer.length-1);
      const [k,q,word]=parse(buffer.slice(0,-1),key);
      requireOk((phase==="invited")===(k==="O"),"Dubbele of ontbrekende opening");
      buffer="";processing=true;
      const began=performance.now();
      requireOk(lastReported===undefined||word>=lastReported,"HR103 teruggelopen");
      const verified=typeof clock.accepts==="function"?await clock.accepts(word):word===proof.value;
      requireOk(verified===true,"HR103 niet teruggelezen");
      lastReported=word;
      guard();
      const r=await host.exchange(q);
      guard();
      requireOk(performance.now()-began<expiry);
      const line=encode(k,r);
      if(k==="O"){key=undefined;phase="serving";}
      if(k==="C")queries++;
      processing=false;
      peer.write(line);
      if(k==="X")stop();else if(!closed)arm();
    }catch(e){stop(e?.message||"Transportfout");}
  }
  const input=(fn,args)=>{
    try{
      requireOk(!closed && args[1]>=began,"Meting voor begin sessie");
      fn(...args);
      if(!clock&&current())void pulse();
    }catch(e){stop(e.message||"Meetfout");throw e;}
  };
  peer.on("data",feed);
  for(const name of ["close","end","error"])peer.once(name,revoke);
  lease.signal.addEventListener("abort",revoke,{once:true});
  timer=setTimeout(()=>stop("Onvolledige opstart"),m.timeoutMs-(began-connectedAt));
  return Object.freeze({onFrame:(...a)=>input(host.onFrame,a),onPoll:(...a)=>input(host.onPoll,a),
    // Called only for a consumed, independently checked CO102 end.
    // No resumption. Let in-flight register work drain before ProgramStop.
    park(){
      requireOk(!parking && phase==="serving" && current(),"R37-afsluiting verlopen");
      guard();parking=true;clearTimeout(job);
    },
    // Only at the irreversible, explicitly claimed program stop. Complete
    // all earlier transactions first. The FR5 may have another C in transit
    // when it is stopped. Do not process new calls on a retired stream.
    // Abort, Modbus loss, deadline and post-stop readback remain independent.
    finishInput(){
      requireOk(parking && phase==="serving" && current() && !processing &&
        buffer==="" && !peer.writableEnded,"Onvolledige R37-uitwisseling bij overdracht");
      guard();
      peer.pause();
      peer.off("data",feed);
      phase="retiring";
      clock.cancel();
    },
    cancel:revoke,signal:ended.signal,get closed(){return closed;},get phase(){return phase;},
    get remainingMs(){return !closed && epoch!==undefined ? Math.max(0,epoch+duration-performance.now()) : undefined;},
    get completion(){return phase==="closed"?host.completion:undefined;},
    get reason(){return reasonText;},get currentCalls(){return queries;}});
}
