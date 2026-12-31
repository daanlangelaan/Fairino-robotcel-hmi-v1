// Producer side of n9-site-source. No launcher, listener, field connection,
// command or policy selection. Call only from the independent local monitor.
// The host authenticates the Unix peer and the active service BEFORE binding.
// Revoke source.signal on loss of custody, monitoring or operating conditions.
// The separate fr5Reachable signal trips on first reachability. Only after
// powerObserved can FR5 isolation change while the read-only stream remains.
import {cabinetPolicy} from "./n9-local-source.mjs";
import {readFrames,sendFrame} from "./n9-site-source.mjs";
import {readWieland} from "./wieland-reader.mjs";
import {readRegisters} from "./modbus-client.mjs";
import {n9DiagnosticCrc} from "./wieland-profile.mjs";
import {n9BootImage} from "./n9-startup.mjs";
import {maxAge,requireCondition as check} from "./m31-reader.mjs";

export const inputPath="/run/fairino-hmi-n9-input.sock";
const now=()=>Number(process.hrtime.bigint())/1e6;
const names=["exclusive","motionBlocked","airIsolated","externalStartBlocked","cycleRunning","fr5Isolated"];
const binding=["session","invocation","program","crc","revision","review"];
const exact=(v,ks)=>v && Object.getPrototypeOf(v)===Object.prototype &&
  Object.keys(v).length===ks.length && ks.every(k=>Object.hasOwn(v,k));
const fresh=(t,at)=>Number.isFinite(at) && at>=0 && t>=at && t-at<maxAge;
const used=new WeakSet();

// peer is the accepted, credential-checked IPC stream. service is obtained
// independently of the observe line. Never populate it from a client message.
// source is a host-bound, revocable feed. No environment/HTTP fallback.
// scan is called INSIDE the monitor's existing Unit 1 exclusive interval.
export function bindN9Input({peer,service,policy,source,client}) {
  const life=new AbortController(), signal=life.signal;
  let key,started,seq=0,busy=false,previous,beat,edge,counter,timer,readOnly=false;
  const recent=new Map();
  const close=reason=>{
    if(signal.aborted)return;
    clearInterval(timer);
    life.abort(reason instanceof Error?reason:Error("N9-meetbron verbroken"));
    peer.destroy();
  };
  try {
    const cfg=cabinetPolicy(policy);
    const {invocation,pid,uid,gid}=service;
    const {signal:loss,fr5Reachable,fixture}=source;
    const origins=Object.freeze({...source.origins});
    const wire=client.socket;
    check(cfg.profile==="attended" && service.path===inputPath && service.peer===peer &&
      [pid,uid,gid].every(x=>Number.isSafeInteger(x) && x>0) &&
      typeof invocation==="string" && /^[a-f0-9]{32}$/.test(invocation) && !/^0+$/.test(invocation) &&
      source.invocation===invocation && fixture===false && loss instanceof AbortSignal && !loss.aborted &&
      fr5Reachable instanceof AbortSignal && !fr5Reachable.aborted &&
      exact(origins,names) && names.every(k=>typeof origins[k]==="string" && origins[k].trim()) &&
      !used.has(source) && !used.has(peer),"Geen onafhankelijke lokale dienstbinding");
    used.add(source);used.add(peer);
    const valid=()=>{
      check(!signal.aborted && !loss.aborted && !peer.destroyed && peer.writable &&
        service.peer===peer && service.invocation===invocation && service.pid===pid &&
        service.uid===uid && service.gid===gid && service.path===inputPath &&
        source.signal===loss && source.fixture===fixture && source.invocation===invocation &&
        source.fr5Reachable===fr5Reachable && (readOnly || !fr5Reachable.aborted) &&
        names.every(k=>source.origins?.[k]===origins[k]) &&
        client.socket===wire && wire?.readyState==="open" && !wire.destroyed &&
        client.unitId===1 && client.host==="192.0.2.30" && client.port===502,
        "Binding of onafhankelijke N9-verbinding verloren");
      const t=now();
      check(fresh(t,previous?.at??started) && (edge===undefined || fresh(t,edge)),
        "Meetreeks of N9-klok verlopen");
      return t;
    };
    started=now();
    valid();
    const lost=()=>close();
    loss.addEventListener("abort",lost,{once:true,signal});
    fr5Reachable.addEventListener("abort",()=>{if(!readOnly)lost();},{once:true,signal});
    wire.once("close",lost).once("end",lost).once("error",lost);
    signal.addEventListener("abort",()=>{
      for(const name of ["close","end","error"])wire.off(name,lost);
    },{once:true});
    timer=setInterval(()=>{try{valid();}catch(e){close(e);}},100);
    timer.unref();
    readFrames(peer,f=>{
      const t=valid();
      if(key) {
        const sample=recent.get(f?.sequence);
        check(!readOnly && exact(f,["type",...binding,"sequence","at","counter"]) &&
          f.type==="powerObserved" && binding.every(k=>f[k]===key[k]) &&
          f.counter===counter && sample?.ei && previous.ei && f.at===sample.at &&
          fresh(t,f.at),"K1-overdracht ontbreekt of hoort bij een andere meting");
        readOnly=true;
        recent.clear();
        return;
      }
      check(!key && exact(f,["type",...binding]) && f.type==="observe" &&
        typeof f.session==="string" && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(f.session) &&
        f.invocation===invocation && f.program===cfg.program && f.crc===cfg.crc &&
        f.revision===cfg.revision && f.review===cfg.review,"Andere KAST-sessie");
      started=t;
      key=Object.freeze(Object.fromEntries(binding.map(k=>[k,f[k]])));
    },lost);

    // Every local observation is stamped by its actual source, in Linux
    // CLOCK_MONOTONIC ms. A later receipt, poll or console heartbeat cannot
    // extend its lifetime. Reuse is rejected even if the value is identical.
    async function scan(request,local) {
      try {
        const begin=valid();
        check(key && !busy && typeof request==="function" &&
          exact(local,[...binding,"sequence","fixture","facts"]) && local.fixture===fixture &&
          binding.every(k=>local[k]===key[k]) && local.sequence===seq+1 &&
          exact(local.facts,names),"Onjuiste lokale waarneming");
        busy=true;
        const values={},stamps={};
        for(const name of names) {
          const obs=local.facts[name];
          check(exact(obs,["source","at","value"]),"Ontbrekende bron voor "+name);
          const {source:id,at,value}=obs;
          check(id===origins[name] &&
            fresh(begin,at) && at>=started && (!previous || at>previous.stamps[name]) &&
            (readOnly && name==="fr5Isolated" ? (value===null || typeof value==="boolean") :
              value===(name!=="cycleRunning")),"Lokale voorwaarde vervallen: "+name);
          stamps[name]=at;
          values[name]=value;
        }
        const at=Math.min(begin,...Object.values(stamps));
        const allowed=["0304af0002","03044b0004","0305130001","0304af0002"];
        const fc03=async pdu=>{
          valid();
          check(pdu.toString("hex")===allowed.shift(),"Onverwachte N9-leesvraag");
          const result=await request(pdu);
          valid();
          return result;
        };
        const w=await readWieland(fc03,n9DiagnosticCrc,true,true,true);
        const end=await readRegisters(fc03,3,1199,2);
        check(!allowed.length && end.map(n=>n.toString(16).padStart(4,"0")).join("")===w.crc &&
          w.diagnosticWord===0xffff && !w.fault && w.s0Ok && (w.inputWord&3)===3 &&
          (counter===undefined || counter===w.eventCounter) && fresh(valid(),at),
          "Ongeldige N9-meting");
        // Preserve the original four words. The existing receiver still checks
        // signal consistency and requires an actual clock edge before takeover.
        if(beat!==w.alive)edge=at;
        beat=w.alive;counter=w.eventCounter;
        const connected=wire.readyState==="open" && !wire.destroyed;
        const ei=n9BootImage({...w,connected})==="ei";
        const t=valid();
        check(!readOnly || ei,"EI-beeld verloren tijdens waarnemen");
        previous={stamps,at,ei};
        if(!readOnly) {
          for(const [id,p] of recent)if(!fresh(t,p.at))recent.delete(id);
          recent.set(seq+1,{at,ei});
        } else if(values.fr5Isolated!==false)values.fr5Isolated=null;
        sendFrame(peer,{...key,type:"sample",sequence:++seq,at,fixture,connected,
          rawWords:w.rawWords,diagnosticWord:w.diagnosticWord,reference:cfg.stopImage,
          ...values,fr5Stopped:null,powerOffConfirmed:null,lockAreaClear:null,programControl:null});
      } catch(e) {close(e);throw e;}
      finally {busy=false;}
    }
    return Object.freeze({get key(){return signal.aborted?undefined:key;},
      get readOnly(){return readOnly && !signal.aborted;},signal,scan,close});
  } catch(e) {close(e);throw e;}
}
