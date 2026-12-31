// Operator presence and physical controller status are different inputs.
// Neither is a safety function. No default permission, no network address,
// no command, and no use of HTTP, saved snapshots or a simulated HMI.
import {isCellConfig} from "./n9-local-source.mjs";
import {PassThrough} from "node:stream";
import {stoppedFrame} from "./fr5-standstill.mjs";
import {maxAge,requireCondition as check} from "./m31-reader.mjs";
const mono=()=>Number(process.hrtime.bigint())/1e6;
const presence=new WeakSet(),readings=new WeakMap();
const declarations=["supervising","exclusive","areaClear","otherControlsExcluded"];
const keys=["session","invocation","program","crc","revision","review"];
export const closedPolicy=isCellConfig;
export const closedPresence=p=>presence.has(p);
export function enclosedConsole(cfg,key) {
  check(closedPolicy(cfg) && ["program","crc","revision","review"].every(k=>key[k]===cfg[k]) &&
    /^[a-f0-9-]{36}$/.test(key.session) && /^[a-f0-9]{32}$/.test(key.invocation),"Verkeerde lokale onderhoudssessie");
  let next=1,at=mono(),last,opened,ended=false;
  const expire=()=>{last=undefined;ended=true;};
  return Object.freeze({expire,
    accept(f){
      try{
        const t=mono();
        check(!ended && f?.type===(next===1?"closedPresence":"present") &&
          f.sequence===next && Number.isFinite(f.at) && (next===1 || f.at>at) && f.at<=t && t-f.at<maxAge && t-at<maxAge &&
          Object.keys(f).length===keys.length+declarations.length+4 &&
          keys.every(k=>Object.hasOwn(f,k) && f[k]===key[k]) &&
          declarations.every(k=>Object.hasOwn(f,k) && f[k]===true) &&
          JSON.stringify(f.stopImage)===JSON.stringify(cfg.stopImage),"Toezicht op de gesloten cel onderbroken");
        at=f.at;next++;
        opened??=at;
        last=Object.freeze({...key,at,opened,source:"closedCell",exclusive:f.exclusive,
          areaClear:f.areaClear,otherControlsExcluded:f.otherControlsExcluded});
        presence.add(last);
      }catch(e){expire();throw e;}
    },
    read(){
      if(mono()-at>=maxAge)expire();
      return last;
    }});
}

// Direct feed from the FR5 stream, distinct from the position display.
// Existing direct checks require a fresh +1 pair after each request. A
// reader gets future whole frames only. +2 never establishes a pair.
export function closedFrames(onLoss){
  let previous,sample,epoch=0,seen=-Infinity;
  const readers=new Set();
  function lost(){
    const hadFrames=!!previous;
    epoch++;previous=sample=undefined;seen=-Infinity;
    if(hadFrames)onLoss?.();
    for(const pipe of readers)pipe.destroy();
    readers.clear();
  }
  function frame(f){
    const t=performance.now();
    if(t-seen>=250 || (sample && t-sample.at>=250))lost();
    try{
      const stop=f[564]===1,id=stoppedFrame(f,stop);
      const q=Array.from({length:6},(_,i)=>f.readDoubleLE(16+8*i));
      check(q.every(Number.isFinite),"Ongeldige assen");
      if(previous){
        const d=(id-previous.id+256)%256;
        check((d===1 || d===2) && q.every((x,i)=>Math.abs(x-previous.q[i])<=0.02),
          "Onderbroken robotmeting of gewijzigde stand");
        if(d===1 && stop===previous.stop){
          sample=Object.freeze({at:previous.at,since:previous.since,epoch,stop,q:Object.freeze(q)});
          const version=epoch;
          readings.set(sample,()=>version===epoch);
        }
      }
      previous={at:t,since:mono(),q,id,stop};seen=t;
      for(const pipe of readers)if(!pipe.destroyed && !pipe.write(Buffer.from(f)))pipe.destroy();
    }catch{lost();}
  }
  function read(){
    if(sample && performance.now()-sample.at>=250)lost();
    if(!sample)return;
    return sample;
  }
  function subscribe(){
    check(read(),"Geen actuele stilstandsmeting");
    const pipe=new PassThrough();
    readers.add(pipe);
    pipe.once("close",()=>readers.delete(pipe));
    return pipe;
  }
  return Object.freeze({lost,frame,read,subscribe});
}

export function verifiedRest(p){
  return readings.has(p) && performance.now()>=p.at && performance.now()-p.at<250 && readings.get(p)();
}

