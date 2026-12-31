// One authenticated HMI peer per service lifetime. No field defaults.
import {createServer} from "node:net";
import {lstatSync} from "node:fs";
import {chmod,chown} from "node:fs/promises";
import {execFileSync} from "node:child_process";
import {once} from "node:events";
import {pathToFileURL} from "node:url";
import {monitorIdentity} from "../hmi/n9-ei-consent.mjs";
import {inputPath,publishStation} from "../hmi/n9-station-io.mjs";
import {localPolicy} from "../hmi/n9-site-source.mjs";

const expect=(v,msg)=>{if(!v)throw Error(msg);};
const own=(f)=>lstatSync(f,{throwIfNoEntry:false});
const adapter="/etc/fairino-hmi-n9-source.mjs";

// Called after SO_PEERCRED, systemd PID, invocation and executable verification.
// The source must supply actual samples and retain ownership of the start request.
export function attachStation({peer,identity,policy,source,current}){
  expect(source?.signal instanceof AbortSignal && !source.signal.aborted &&
    source.fixture===false && !source.simulated && typeof source.read==="function" &&
    typeof source.subscribe==="function" && typeof current==="function" && current(),
    "Onafhankelijke meetbron ontbreekt");
  const {signal,read,subscribe,requestStart}=source;
  const service=Object.freeze({...identity,peer,path:inputPath,program:policy.program,
    crc:policy.crc,revision:policy.revision,review:policy.review});
  const valid=()=>!signal.aborted && source.signal===signal && source.read===read &&
    source.subscribe===subscribe && source.requestStart===requestStart &&
    source.fixture===false && !source.simulated && current()===true;
  return publishStation({peer,service,source:Object.freeze({
    signal,fixture:false,
    verifyPeer(s,h){return h===service && s===peer && valid();},
    read(key){
      const f=read.call(source,key);
      expect(valid() && f?.cell?.stopImage?.length===5 &&
        policy.stopImage.every((v,i)=>v===f.cell.stopImage[i]),"Afwijkend N9-stopbeeld");
      return f;
    },
    subscribe(key,publish,end){return subscribe.call(source,key,publish,end);},
    ...(typeof requestStart==="function"?{requestStart(q){
      expect(valid() && q.current(),"Startaanvraag niet meer geldig");
      return requestStart.call(source,q);
    }}:{})
  })});
}

async function serve(){
  expect(process.platform==="linux" && process.getuid()===0 &&
    process.execPath==="/usr/bin/node" && process.argv.length===2 &&
    import.meta.url==="file:///opt/fairino-robotcel-hmi/tools/station-service.mjs",
    "Alleen de lokale stationsdienst kan dit kanaal gebruiken");
  const policy=localPolicy();
  expect(policy && !own(inputPath),"Geen lokaal profiel of stationskanaal al in gebruik");
  const file=own(adapter);
  expect(file?.isFile() && file.nlink===1 && file.uid===0 && !(file.mode&0o022),
    "Geen beschermde stationsbron op "+adapter);
  const gid=Number(execFileSync("/usr/bin/id",["-g","fairino"],{encoding:"utf8",timeout:1000}));
  expect(Number.isSafeInteger(gid)&&gid>0,"HMI-groep ontbreekt");
  const {openSource}=await import(pathToFileURL(adapter).href);
  expect(typeof openSource==="function","openSource ontbreekt");
  const origin=new AbortController();
  const {signal}=origin;
  let peer,binding,ready=false;
  const server=createServer({pauseOnConnect:true},socket=>{
    if(!ready || peer || signal.aborted)return socket.destroy();
    peer=socket;
    socket.on("error",end).once("end",()=>end()).once("close",()=>end());
    void bind(socket).catch(end);
  });
  const current=()=>{
    const s=own(adapter);
    return !signal.aborted && !!s && file.ino===s.ino && file.dev===s.dev &&
      file.ctimeMs===s.ctimeMs && JSON.stringify(localPolicy())===JSON.stringify(policy);
  };
  function end(e){
    if(signal.aborted)return;
    if(e instanceof Error){process.exitCode=1;console.error("Stationsdienst · "+e.message);}
    origin.abort();binding?.close();peer?.destroy();
    if(server.listening)server.close();
  }
  async function bind(socket){
    const identity=await monitorIdentity(socket,policy.program);
    expect(current() && identity.gid===gid && !socket.destroyed,"Procesidentiteit gewijzigd");
    const source=await openSource(Object.freeze({identity,policy,signal}));
    expect(!socket.destroyed && current(),"HMI-verbinding verloren");
    binding=attachStation({peer:socket,identity,policy,source,current});
    binding.signal.addEventListener("abort",()=>end(),{once:true});
    socket.resume();
  }
  for(const name of ["SIGINT","SIGTERM"])process.once(name,()=>end());
  server.on("error",end);
  try{
    process.umask(0o077);
    server.listen(inputPath);
    await once(server,"listening");
    await chown(inputPath,0,gid);
    await chmod(inputPath,0o660);
    ready=true;
    console.log("Stationsdienst wacht op de lokale HMI.");
  }catch(e){end(e);}
}
if(process.argv[1] && pathToFileURL(process.argv[1]).href===import.meta.url)
  serve().catch(e=>{console.error(e.message);process.exitCode=1;});
