// Process-local input to the existing cabinet owner. No device client, no HTTP
// grant and no fallback to cached readings. All clocks refer to this Linux boot.
import {randomUUID} from "node:crypto";
import {cabinetJournal} from "./n9-cabinet-journal.mjs";
import {automaticProgram as program} from "./r36-product.mjs";
import {n9DiagnosticCrc as crc} from "./wieland-profile.mjs";
import {maxAge,requireCondition as check} from "./m31-reader.mjs";

const sameKeys=(x,keys)=>x && Object.getPrototypeOf(x)===Object.prototype &&
  Object.keys(x).sort().join(",")===[...keys].sort().join(",");
const word=x=>Number.isInteger(x) && x>=0 && x<=65535;
const image=x=>Array.isArray(x) && x.length===5 && Array.from(x).every(word) && !(x[0]&1);
const time=()=>Number(process.hrtime.bigint())/1e6;
const limits=["exclusive","motionBlocked","airIsolated","externalStartBlocked"];
const facts=[...limits,"cycleRunning","fr5Isolated","fr5Stopped","powerOffConfirmed","lockAreaClear","programControl"];
const cfgKeys=["version","profile","program","crc","revision","review","stopImage"];
const binding=["session","invocation","program","crc","revision","review"];
const head=[...binding,"type","sequence","at"];
const strings=x=>typeof x==="string" && /^[A-Za-z0-9._/-]{1,120}$/.test(x);
export function cabinetPolicy(p) {
  const enclosed=p?.profile==="wieland" && p.maintenance==="closedCell";
  check(sameKeys(p,enclosed?[...cfgKeys,"maintenance"]:cfgKeys) && p.version===1 && p.program===program && p.crc===crc,
    "Ongeldige R37-kastconfiguratie");
  if(p.profile==="diagnosis" && p.revision===null && p.review===null && p.stopImage===null)
    return Object.freeze({...p});
  // Power controls have no gateway write path. They do not consume or
  // approve a stop dataset. Never promote this to an attended session.
  if(p.profile==="power" && p.revision===1 && p.review===null && p.stopImage===null)
    return Object.freeze({...p});
  if(p.profile==="wieland") {
    check(Number.isSafeInteger(p.revision) && p.revision>0 && strings(p.review) && image(p.stopImage),
      "Afzonderlijke beoordeling van de vijf stopwoorden ontbreekt");
    return Object.freeze({...p,stopImage:Object.freeze([...p.stopImage])});
  }
  check(p.profile==="attended" && Number.isSafeInteger(p.revision) && p.revision>=0 &&
    strings(p.review) && image(p.stopImage),"Beoordeelde N9-stopgegevens ontbreken");
  return Object.freeze({...p,stopImage:Object.freeze([...p.stopImage])});
}

// The external producer reports the OLDEST contributing measurement using
// CLOCK_MONOTONIC milliseconds. Never use time of receipt as a measurement.
// The local foreground peer independently renews custody, never the sensors.
export function localCabinetInput(policy,invocation,stateDirectory) {
  const cfg=cabinetPolicy(policy);
  check(cfg.profile==="attended" && typeof invocation==="string" && /^[a-f0-9]{32}$/.test(invocation)
    && !/^0+$/.test(invocation),"Geen lokale R37-opdracht");
  const session=randomUUID(), life=new AbortController(), signal=life.signal;
  const {revision,review,stopImage}=cfg;
  const key=Object.freeze({session,invocation,program,crc,revision,review});
  const journal=cabinetJournal(stateDirectory,signal);
  // Read performance.now first. Delayed clock acquisition may only make
  // the measured input look older, never newer than the actual observation.
  const baseline=performance.now();
  const started=time(), delta=baseline-started, wall=Date.now()-started;
  const stamps=new Map();
  let granted=false, grantAt, current, counter, heartbeat, changedAt, taken=false, notify,activated=false;
  const revoke=()=>life.abort();
  function requireLive(ok) {
    if(!ok || signal.aborted) {
      revoke();
      throw Error("Lokale N9-bron ingetrokken of ongeldig");
    }
  }
  function fresh(t) {
    requireLive(!signal.aborted && Math.abs(Date.now()-t-wall)<maxAge);
    for(const entry of stamps.values())requireLive(t>=entry.at && t-entry.at<maxAge);
    if(changedAt!==undefined)requireLive(t>=changedAt && t-changedAt<maxAge);
  }
  function header(frame,kind,t) {
    const prev=stamps.get(kind);
    requireLive(binding.every(k=>frame[k]===key[k]) && Number.isSafeInteger(frame.sequence) &&
      frame.sequence===(prev?prev.sequence+1:1) && Number.isFinite(frame.at) &&
      frame.at>=started && frame.at<=t && t-frame.at<maxAge &&
      (!prev || (frame.at>prev.at && frame.at-prev.at<maxAge)));
    stamps.set(kind,{at:frame.at,sequence:frame.sequence});
  }
  function accept(kind,f) {
    try {
      const t=time();
      fresh(t);
      if(kind==="console") {
        requireLive(sameKeys(f,head) && f.type===(granted?"present":"grant"));
        header(f,kind,t);
        grantAt??=f.at;
        granted=true;
      } else {
        requireLive(kind==="monitor" && granted && sameKeys(f,[...head,"fixture","connected","rawWords",
          "diagnosticWord","reference",...facts]) && f.type==="sample" && f.fixture===false &&
          f.connected===true && f.diagnosticWord===65535 && image(f.reference) &&
          f.reference.every((x,i)=>x===stopImage[i]) &&
          Array.isArray(f.rawWords) && f.rawWords.length===4 && Array.from(f.rawWords).every(word) &&
          facts.every(k=>typeof f[k]==="boolean" || f[k]===null) &&
          limits.every(k=>f[k]===true) && !(f.fr5Isolated===true && f.fr5Stopped===true));
        header(f,kind,t);
        requireLive(f.at>=grantAt);
        const [bits,count,inputs,outputs]=f.rawWords;
        // Only S0 and the event counter are used as facts. All command-specific
        // live checks in EiAttempt, N9FieldCommands and the field bus still apply.
        requireLive((bits&9)===8 && (inputs&3)===3 && (counter===undefined || count===counter) &&
          (bits&0x800 ? 64 : 0)+(bits&0x1000 ? 1 : 0)+(bits&0x2000 ? 4 : 0)+(bits&0x4000 ? 16 : 0)===outputs &&
          !!(inputs&0x40)===!!(bits&4) && !!(inputs&0x80)===!!(bits&0x400) &&
          (!(bits&0x80) || !(bits&0xc00)));
        if(!taken) requireLive(f.fr5Isolated===true && f.cycleRunning===false);
        if(heartbeat!==undefined && heartbeat!==(bits&2))activated=true;
        if(heartbeat!==(bits&2))changedAt=f.at;
        heartbeat=bits&2;counter=count;
        current=Object.freeze({...key,fixture:false,s0Ok:Boolean(bits&8),counter,
          ...Object.fromEntries(facts.map(k=>[k,f[k]])),stopImage,checkedAt:f.at+delta});
        notify?.();
      }
    } catch(error) {revoke();throw error;}
  }
  function read() {
    fresh(time());
    requireLive(activated && current && granted && current.checkedAt>=0);
    return current;
  }
  const watch=setInterval(()=>{try{fresh(time());}catch{revoke();}},100);
  watch.unref();
  signal.addEventListener("abort",()=>{clearInterval(watch);notify=undefined;},{once:true});
  function take() {
    requireLive(!taken && granted && activated && !!current);
    read();
    taken=true;
    return Object.freeze({...key,fixture:false,afterEi:true,signal,stopImage,read,journal,
      bindObserver(fn){requireLive(!notify && typeof fn==="function");notify=fn;},
      revoke});
  }
  return Object.freeze({key,signal,accept,take,revoke,
    get ready(){return !signal.aborted && granted && activated && !taken;}});
}
