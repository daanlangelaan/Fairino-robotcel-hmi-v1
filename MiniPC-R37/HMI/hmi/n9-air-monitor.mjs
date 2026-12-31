// Separate from the operator console. Transport for independent, measured
// site conditions only. No Modbus client, operator override or default permit.
import {maxAge,requireCondition as check} from "./m31-reader.mjs";
const now=()=>Number(process.hrtime.bigint())/1e6;
const names=["motionBlocked","externalStartBlocked","exclusive","areaClear","airService"];
const keys=["session","invocation","program","crc","revision","review"];
const fresh=(t,at)=>Number.isFinite(at) && at>=0 && t>=at && t-at<maxAge;
const exact=(x,list)=>!!x && Object.getPrototypeOf(x)===Object.prototype &&
  Object.keys(x).length===list.length && list.every(k=>Object.hasOwn(x,k));
const consumed=new WeakSet(), samples=new WeakSet();
export const isAirSample=p=>samples.has(p);

// Receiver behind the root-owned local monitor socket. No grant from
// operator presence, a retained snapshot, the machine CRC or DI12 alone.
export function airReceiver(binding,clock=now){
  const first=clock();
  let stamp,sequence=0,source,failed=false,last;
  function expire(){failed=true;last=undefined;}
  return Object.freeze({expire,
    accept(frame){
      const t=clock();
      if(failed || !fresh(t,stamp??first) || !exact(frame,[...keys,...names,"sequence","at","type","source"]) ||
         !keys.every(k=>binding[k]===frame[k]) || frame.type!=="airSample" ||
         !names.every(k=>frame[k]===true) || !Number.isSafeInteger(frame.sequence) ||
         frame.sequence!==sequence+1 || !fresh(t,frame.at) || frame.at<first ||
         (stamp!==undefined && frame.at<=stamp) || typeof frame.source!=="string" ||
         !frame.source.trim() || (source!==undefined && frame.source!==source)){
        expire();throw Error("Onafhankelijke onderhoudsmeting vervallen");
      }
      stamp=frame.at;source=frame.source;sequence++;
      last=Object.freeze({...frame});samples.add(last);
    },
    read(){
      if(!fresh(clock(),stamp??first))expire();
      return failed ? undefined : last;
    }});
}

// Producer for the existing authenticated local monitor. scan() only takes
// actual site observations. The HMI does not produce or attest these facts.
export function airProducer({service,source,policy,peer,listen,send}){
  const {signal,invocation,origins,identity}=source;
  const life=new AbortController();
  const close=()=>{life.abort();peer.destroy();};
  let key,started=now(),previous,sequence=0;
  check(!consumed.has(source) && !consumed.has(peer) && service.peer===peer &&
    source.fixture===false && policy.profile==="wieland" && invocation===service.invocation &&
    signal instanceof AbortSignal && !signal.aborted && exact(origins,names) &&
    typeof identity==="string" && identity.trim() && names.every(k=>typeof origins[k]==="string" && origins[k].trim()),
    "Geen onafhankelijke meetbron voor onderhoud");
  consumed.add(source);consumed.add(peer);
  const pin={...origins};
  signal.addEventListener("abort",close,{once:true,signal:life.signal});
  listen(peer,frame=>{
    if(key || !exact(frame,[...keys,"type"]) || frame.type!=="observeAir" ||
       !fresh(now(),started) || frame.invocation!==invocation ||
       !["program","crc","revision","review"].every(k=>frame[k]===policy[k]) ||
       typeof frame.session!=="string" || !/^[a-f0-9-]{36}$/.test(frame.session))return close();
    key=Object.freeze(Object.fromEntries(keys.map(k=>[k,frame[k]])));
  },close);
  return Object.freeze({signal:life.signal,close,get key(){return key;},readOnly:true,
    scan(_unused,frame){
      try{
        const t=now();
        check(key && !life.signal.aborted && !signal.aborted && source.signal===signal &&
          source.fixture===false && source.identity===identity && source.invocation===invocation &&
          service.invocation===invocation && service.peer===peer && !peer.destroyed &&
          fresh(t,previous?.min??started) && frame.fixture===false &&
          frame.sequence===sequence+1 && keys.every(k=>frame[k]===key[k]) &&
          exact(frame.facts,names),"Onderhoudsbron gewijzigd");
        const values={},stamps={};
        for(const k of names){
          const x=frame.facts[k];
          check(exact(x,["at","source","value"]) && source.origins[k]===pin[k] &&
            x.source===pin[k] && fresh(t,x.at) && x.at>=started &&
            (!previous || x.at>previous[k]) && x.value===true,"Onderhoud niet bevestigd");
          values[k]=x.value;stamps[k]=x.at;
        }
        stamps.min=Math.min(...Object.values(stamps));previous=stamps;
        send(peer,{...key,type:"airSample",source:identity,at:stamps.min,sequence:++sequence,...values});
      }catch(e){close();throw e;}
    }});
}
