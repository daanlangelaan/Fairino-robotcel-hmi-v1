// Local IPC only. No installation action, no field traffic and no API that
// sets an output. The console and the independent producer are separate peers.
import {enclosedConsole,closedPolicy} from "./n9-closed-air.mjs";
import {airReceiver} from "./n9-air-monitor.mjs";
import {lstatSync,readFileSync,watch} from "node:fs";
import {createConnection} from "node:net";
import {pathToFileURL} from "node:url";
import {cabinetPolicy,localCabinetInput} from "./n9-local-source.mjs";
import {withK1Observation} from "./n9-k1-observation.mjs";
import {startN9CabinetService,startN9ServiceTarget,startPowerService} from "./n9-service.mjs";
import {isEiSite,previousEiTest} from "./n9-ei-test.mjs";
import {randomUUID} from "node:crypto";
import {requireCondition as check,maxAge} from "./m31-reader.mjs";

export const consolePath="/run/fairino-hmi-n9-custody.sock";
const monitorPath="/run/fairino-hmi-n9-input.sock";
const file="/etc/fairino-hmi-n9-session.json";
const root="/opt/fairino-robotcel-hmi";
const installed=process.platform==="linux" && import.meta.url===pathToFileURL(root+"/hmi/n9-site-source.mjs").href;
const stat=p=>lstatSync(p,{throwIfNoEntry:false});
function safe(p,dir=false){
  const s=stat(p);
  check(s?.uid===0 && !(s.mode&0o022) && (dir?s.isDirectory():s.isFile() && s.nlink===1),
    "Geen beveiligde lokale N9-configuratie");
}
export function localPolicy(){
  if(!installed || !stat(file))return;
  for(const d of ["/etc","/run","/opt",root,root+"/hmi",root+"/tools"])safe(d,true);
  for(const n of ["n9-local-source","n9-cabinet-journal","n9-site-source","n9-ei-consent","n9-service","n9-site-terminal",
    "n9-k1-observation","n9-input-provider","n9-monitor-host","n9-closed-air"])
    safe(root+"/hmi/"+n+".mjs");
  safe(root+"/tools/start-hmi.mjs");safe(file);
  check(stat(file).size<=2048,"Ongeldige N9-configuratie");
  return cabinetPolicy(JSON.parse(readFileSync(file,"utf8")));
}
const matches=(p,gid)=>{
  const s=stat(p);
  return s?.isSocket() && s.uid===0 && s.gid===gid && (s.mode&0o7777)===0o660 && s.nlink===1;
};
export function readFrames(socket,accept,lost){
  let bytes="";
  socket.on("error",lost).once("end",lost).once("close",lost);
  socket.on("data",chunk=>{
    try {
      check(chunk.length<=16384 && chunk.every(n=>n===10 || n>=32 && n<=126),"Ongeldig N9-bericht");
      bytes+=chunk.toString("ascii");
      for(let end;(end=bytes.indexOf("\n"))>=0;){
        check(end>0 && end<=4096,"Ongeldige berichtlengte");
        const line=bytes.slice(0,end);
        bytes=bytes.slice(end+1);
        const data=JSON.parse(line);
        check(JSON.stringify(data)===line,"Dubbele of ongeldige velden");
        accept(data);
      }
      check(bytes.length<4096,"Onvolledig bericht");
    } catch {lost();}
  });
}
export function sendFrame(s,data){
  check(!s.destroyed && s.writable && s.write(JSON.stringify(data)+"\n"),"Lokale verbinding onderbroken");
}
function waitConsole(gid) {
  return new Promise((resolve,reject)=>{
    const files=watch("/run",(_,name)=>{if(!name || name===consolePath.slice(5))inspect();});
    function end(error){files.close();if(error)reject(error);else resolve();}
    function inspect(){
      try {if(matches(consolePath,gid))end();}catch(e){end(e);}
    }
    files.once("error",end);
    inspect();
  });
}
// Private in-memory tests exercise this transport using paired streams. A
// deployed source always gets its streams through the protected local paths.
export function receiveLocalInput(input,operator,openMonitor,ready) {
  const {key,signal,revoke}=input;
  let monitoring=false,monitor,launching=false,connected=false,last;
  const timer=setTimeout(()=>{if(!launching)revoke();},10000);
  signal.addEventListener("abort",()=>{
    clearTimeout(timer);
    operator.destroy();monitor?.destroy();
  },{once:true});
  readFrames(operator,f=>{
    input.accept("console",f);
    if(monitoring)return;
    monitoring=true;
    monitor=openMonitor();
    readFrames(monitor,x=>{
      if(!connected || signal.aborted)return revoke();
      input.accept("monitor",x);
      last={sequence:x.sequence,at:x.at};
      if(!launching && input.ready) {
        launching=true;
        clearTimeout(timer);
        ready(withK1Observation(input.take(),counter=>{
          check(!signal.aborted && connected,"N9-meetbron verbroken");
          sendFrame(monitor,{type:"powerObserved",...key,...last,counter});
        }));
      }
    },revoke);
    monitor.once("connect",()=>{
      try {sendFrame(monitor,{type:"observe",...key});connected=true;}catch{revoke();}
    });
  },revoke);
  operator.once("connect",()=>{
    try {sendFrame(operator,{type:"hello",...key,pid:process.pid});} catch {revoke();}
  });
}

// The operator's independent foreground console supervises this HMI process.
// A code, saved file, past approval or HTTP body cannot stand in for it.
// This is an operator declaration, not a sensor or a safety function.
export function siteSupervision(cfg) {
  check(installed && cfg.profile==="wieland","Lokale HMI vereist");
  const gid=process.getgid(),invocation=process.env.INVOCATION_ID;
  const now=()=>Number(process.hrtime.bigint())/1e6;
  let channel,used,withdrawal,display;
  // Before the existing authenticated exchange, the console can display
  // a fact. There is no proof or capability during this stage.
  function sameSupply(c) {
    const value=display?.();
    return !!value && value.di12===c.prompt.di12 && value.counter===c.prompt.counter;
  }
  function identity(path=consolePath){
    try {
      if(!matches(path,gid))return;
      const s=stat(path);
      return [s.dev,s.ino,s.ctimeMs].join("/");
    }catch{return;}
  }
  function stop(c) {
    if(channel!==c)return;
    channel=undefined;
    c.closed?.expire();c.air?.expire();c.monitor?.destroy();c.s.destroy();
    if(c.proof)withdrawal?.();
  }
  function current(){
    const c=channel;
    if(!c)return;
    if(c.awaiting){
      if(now()-c.at>=180000 || c.id!==identity() || !sameSupply(c))stop(c);
      return;
    }
    if(c.s.destroyed || !c.s.readable || !c.s.writable || c.id!==identity() ||
       now()-c.at>=maxAge || now()<c.at){stop(c);return;}
    if(c.closed){
      const p=c.closed.read();
      if(!p)stop(c);
      return p;
    }
    if(c.air){
      if(!c.proof)return;
      const sample=c.air.read();
      if(!sample || c.monitor.destroyed || !matches(monitorPath,gid) ||
        c.identity!==identity(monitorPath)){stop(c);return;}
      return sample;
    }
    return c.proof;
  }
  // An operator may request this supervision. Only an independently
  // authenticated observation can sustain the session.
  if(closedPolicy(cfg)){
    current.displaySupply=reader=>{
      check(!display && typeof reader==="function","Dubbele weergave van de luchttoevoer");
      display=reader;
    };
    current.checkDisplay=()=>{
      if(channel?.prompt && !channel.sequence && !sameSupply(channel))stop(channel);
    };
  }
  current.airInput=true;
  current.onWithdrawal=f=>{check(!withdrawal && typeof f==="function","Dubbele kastbewaking");withdrawal=f;};
  function inspect(){
    if(channel){
      // Initial connection may still be gathering its first sample.
      if(channel.air && !channel.proof){
        if(now()-channel.at>=maxAge)stop(channel);
      }else current();
      return;
    }
    const id=identity();
    if(!id || id===used)return;
    used=id;
    const key={session:randomUUID(),invocation,program:cfg.program,crc:cfg.crc,
      revision:cfg.revision,review:cfg.review};
    const prompt=closedPolicy(cfg)?display?.():undefined;
    if(closedPolicy(cfg) && !prompt)return;
    const s=createConnection(consolePath),c=channel={s,id,at:now(),sequence:0,prompt,awaiting:!!prompt};
    const hello=()=>sendFrame(s,{type:"hello",...key,pid:process.pid,stopImage:cfg.stopImage});
    readFrames(s,f=>{
      const t=now();
      if(c.awaiting){
        check(channel===c && id===identity() && sameSupply(c) && t-c.at<180000 &&
          f.type==="acknowledged" && f.session===key.session && f.di12===prompt.di12 &&
          Object.keys(f).length===3,"Geen actuele lokale bevestiging");
        c.awaiting=false;
        c.at=t;
        hello();
        return;
      }
      if(prompt && !c.sequence)check(sameSupply(c) && f.type===(prompt.di12?"closedPresence":"wieland"),
        "Weergegeven en bevestigde toestand verschillen");
      if(c.closed || (!c.sequence && f.type==="closedPresence")){
        check(closedPolicy(cfg) && channel===c && id===identity() && t-c.at<maxAge &&
          (c.sequence || f.at>=c.at),"Geen lokale bediening voor gesloten cel");
        c.closed??=enclosedConsole(cfg,key);
        c.closed.accept(f);
        c.proof=c.closed.read();
        check(c.proof,"Lokale bediener afwezig");
        c.at=f.at;
        if(!c.sequence++)sendFrame(s,{type:"ready",...key});
        return;
      }
      const air=!c.sequence ? f.type==="airPresence" : !!c.air;
      check(!air || !closedPolicy(cfg),"Verkeerde lokale onderhoudsbron");
      check(channel===c && id===identity() && t-c.at<maxAge &&
        f.type===(c.sequence?"present":air?"airPresence":"wieland") && Object.keys(key).every(k=>key[k]===f[k]) &&
        f.sequence===c.sequence+1 && Number.isFinite(f.at) && c.at<=f.at && f.at<=t && t-f.at<maxAge &&
        JSON.stringify(f.stopImage)===JSON.stringify(cfg.stopImage),"Toezicht niet actueel");
      const fields=air?["supervising"]:["motionBlocked","airIsolated","externalStartBlocked","exclusive"];
      check(fields.every(n=>f[n]===true) && Object.keys(f).length===Object.keys(key).length+4+fields.length,
        "Plaatselijke verklaring onvolledig");
      c.sequence=f.sequence;
      c.at=f.at;
      if(air){
        if(c.air)return;
        check(matches(monitorPath,gid),"Onafhankelijke meetbron ontbreekt");
        c.identity=identity(monitorPath);
        c.air=airReceiver(key);
        const monitor=c.monitor=createConnection(monitorPath);
        readFrames(monitor,x=>{
          check(channel===c && c.identity && c.identity===identity(monitorPath) &&
            identity()===c.id && now()>=c.at && now()-c.at<maxAge,"Onderhoudsbron vervallen");
          c.air.accept(x);
          if(!c.proof){
            c.proof=c.air.read();
            check(c.proof,"Geen onderhoudsmeting");
            sendFrame(s,{type:"ready",...key});
          }
        },()=>stop(c));
        monitor.once("connect",()=>{
          try{check(c.identity && c.identity===identity(monitorPath) && channel===c,"Meetbron vervallen");
            sendFrame(monitor,{type:"observeAir",...key});}catch{stop(c);}
        });
        return;
      }
      if(!c.proof){
        c.proof=Object.freeze({...Object.fromEntries(fields.map(n=>[n,f[n]])),session:key.session});
        sendFrame(s,{type:"ready",...key});
      }
    },()=>stop(c));
    s.once("connect",()=>{
      try{
        check(channel===c && identity()===id,"Toezicht gewijzigd");
        if(prompt)sendFrame(s,{type:"supply",...key,pid:process.pid,stopImage:cfg.stopImage,di12:prompt.di12});
        else hello();
      }catch{stop(c);}
    });
  }
  setInterval(inspect,250).unref();
  return current;
}

export async function launchN9(guard,survey,pending,start) {
  const normal=()=>startN9ServiceTarget(guard,survey,pending,start);
  if(!installed || pending || survey)return normal();
  const cfg=localPolicy();
  if(!cfg || cfg.profile==="diagnosis")return normal();
  const env=process.env,gid=process.getgid();
  if(closedPolicy(cfg)) {
    safe(root+"/hmi/n9-local-power.mjs");
    const previous=previousEiTest();
    check(process.getuid()!==0 && gid>0 && isEiSite(env,true) && guard===cfg.crc+"\n" &&
      (!previous || previous.phase==="done") && !stat(env.STATE_DIRECTORY+"/n9-74600eeb-cabinet.pending")
      && !stat("/opt/fairino-hmi-backups/n9-pending"),"Controleer de voedingsconfiguratie of onafgesloten opdracht");
    if(cfg.profile==="wieland") {
      for(const module of ["n9-wieland-owner","n9-pulse-exchange","n9-stop-exchange","n9-field-commands",
        "n9-operation-session","n9-fr5-context","r37-origin","n9-closed-air","n9-air-monitor","n9-air-owner","n9-valves","n9-pressure"])safe(root+"/hmi/"+module+".mjs");
      return startPowerService(guard,env.INVOCATION_ID,start,{cfg,supervision:siteSupervision(cfg)});
    }
  }
  // Old commissioning credentials are never converted to an operational grant.
  return normal();
}
