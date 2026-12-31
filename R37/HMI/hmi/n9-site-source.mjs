// Local IPC only. No installation action, no field traffic and no API that
// sets an output. The console and the independent producer are separate peers.
import {enclosedConsole,closedPolicy} from "./n9-closed-air.mjs";
import {lstatSync,readFileSync} from "node:fs";
import {createConnection} from "node:net";
import {pathToFileURL} from "node:url";
import {cabinetPolicy} from "./n9-local-source.mjs";
import {openCommand} from "./n9-command-status.mjs";
import {startN9Diagnostics,startPowerService} from "./n9-service.mjs";
import {isEiSite,previousEiTest} from "./n9-ei-test.mjs";
import {randomUUID} from "node:crypto";
import {requireCondition as check,maxAge} from "./m31-reader.mjs";

export const consolePath="/run/fairino-hmi-n9-custody.sock";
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
    "n9-k1-observation","n9-command-status","n9-station","n9-station-io","r37-production","r37-local-production","r37-fr5-files","r37-start-edge","n9-closed-air"])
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
// This is an operator declaration, not a sensor or a safety function.
export function siteSupervision(cfg) {
  check(installed && closedPolicy(cfg),"Lokale HMI vereist");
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
    c.closed?.expire();c.s.destroy();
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
  let orderHandler;
  current.onProduction=cb=>{
    check(!orderHandler && typeof cb==="function","Dubbele productiekoppeling");
    orderHandler=cb;
  };
  current.airInput=true;
  current.onWithdrawal=f=>{check(!withdrawal && typeof f==="function","Dubbele kastbewaking");withdrawal=f;};
  function inspect(){
    if(channel){
      current();
      return;
    }
    const id=identity();
    if(!id || id===used)return;
    const key={session:randomUUID(),invocation,program:cfg.program,crc:cfg.crc,
      revision:cfg.revision,review:cfg.review};
    const prompt=closedPolicy(cfg)?display?.():undefined;
    if(closedPolicy(cfg) && !prompt)return;
    // Do not spend the socket before the first valid measurement exists.
    used=id;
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
      if(f.type==="order"){
        const p=current();
        check(channel===c && c.closed && c.sequence && p?.session===key.session &&
          f.session===key.session && Object.keys(f).length===4 && typeof f.line==="string" &&
          f.line.length<=48 && !c.orderPending && Number.isFinite(f.at) && f.at>=c.at && f.at<=t &&
          t-f.at<maxAge && f.at>(c.previousOrder??0),"Ongeldige opdracht uit lokaal toezicht");
        c.orderPending=true;
        c.previousOrder=f.at;
        function reply(message){
          c.orderPending=false;
          if(channel!==c || !current())return;
          sendFrame(s,{type:"orderStatus",session:key.session,
            message:String(message).replace(/[^\x20-\x7e]/g," ").slice(0,480)});
        }
        Promise.resolve().then(()=>orderHandler ? orderHandler(f.line,p) :
          "Externe stationsbron geselecteerd.").then(reply,e=>reply(e.message)).catch(()=>stop(c));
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
      check(channel===c && id===identity() && t-c.at<maxAge &&
        f.type===(c.sequence?"present":"wieland") && Object.keys(key).every(k=>key[k]===f[k]) &&
        f.sequence===c.sequence+1 && Number.isFinite(f.at) && c.at<=f.at && f.at<=t && t-f.at<maxAge &&
        JSON.stringify(f.stopImage)===JSON.stringify(cfg.stopImage),"Toezicht niet actueel");
      const fields=["motionBlocked","airIsolated","externalStartBlocked","exclusive"];
      check(fields.every(n=>f[n]===true) && Object.keys(f).length===Object.keys(key).length+4+fields.length,
        "Plaatselijke verklaring onvolledig");
      c.sequence=f.sequence;
      c.at=f.at;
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

export async function launchN9(guard,survey,pending,start,station) {
  const normal=()=>startN9Diagnostics(guard,survey,start);
  if(!installed || pending || survey)return normal();
  const cfg=localPolicy();
  if(!cfg)return normal();
  const env=process.env,gid=process.getgid();
  if(closedPolicy(cfg)) {
    safe(root+"/hmi/n9-local-power.mjs");
    const previous=previousEiTest();
    check(process.getuid()!==0 && gid>0 && isEiSite(env,true) && guard===cfg.crc+"\n" &&
      (!previous || previous.phase==="done")
      && !stat("/opt/fairino-hmi-backups/n9-pending"),"Controleer de voedingsconfiguratie of onafgesloten opdracht");
    // Keep an incomplete transaction completely out of the command path.
    // The operator must still be able to see the real inputs after a reboot.
    const file=env.STATE_DIRECTORY+"/n9-74600eeb-cabinet.pending";
    const pendingCommand=stat(file);
    if(pendingCommand){
      let detail;
      if(pendingCommand.isFile() && pendingCommand.nlink===1 && pendingCommand.uid===process.getuid() &&
          (pendingCommand.mode&0o077)===0 && pendingCommand.size<=16384){
        try{detail=readFileSync(file,"utf8");}catch{}
      }
      return startN9Diagnostics(guard,false,start,openCommand(detail));
    }
    {
      for(const module of ["n9-wieland-owner","n9-pulse-exchange","n9-stop-exchange","n9-field-commands",
        "n9-operation-session","n9-fr5-context","r37-origin","n9-closed-air","n9-air-owner","n9-valves","n9-pressure"])safe(root+"/hmi/"+module+".mjs");
      return startPowerService(guard,env.INVOCATION_ID,start,{cfg,supervision:siteSupervision(cfg),station});
    }
  }
  // Old commissioning credentials are never converted to an operational grant.
  return normal();
}
