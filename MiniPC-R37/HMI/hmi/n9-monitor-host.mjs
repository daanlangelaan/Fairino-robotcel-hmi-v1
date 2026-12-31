// Producer side, inside the independent site monitor. Nothing on import.
// The monitor supplies a real source, its existing N9 client and each scan.
// No default readings, bus requests outside a scan, automatic retry or CLI.
import {airProducer} from "./n9-air-monitor.mjs";
import {readFrames,sendFrame} from "./n9-site-source.mjs";
import {execFile} from "node:child_process";
import {once} from "node:events";
import {lstatSync} from "node:fs";
import {chmod,chown} from "node:fs/promises";
import {createServer} from "node:net";
import {promisify} from "node:util";
import {monitorIdentity} from "./n9-ei-consent.mjs";
import {inputPath,bindN9Input} from "./n9-input-provider.mjs";
import {localPolicy} from "./n9-site-source.mjs";
import {requireCondition as check} from "./m31-reader.mjs";

export async function openN9Monitor({signal,connectSource}) {
  const policy=localPolicy();
  check(process.platform==="linux" && process.getuid()===0 && ["attended","wieland"].includes(policy?.profile) &&
    typeof connectSource==="function" && signal instanceof AbortSignal && !signal.aborted,
    "Onafhankelijke N9-bron of beoordeelde configuratie ontbreekt");
  const {stdout}=await promisify(execFile)("/usr/bin/id",["-g","fairino"],
    {timeout:1000,env:{PATH:"/usr/bin:/bin",LC_ALL:"C"}});
  const gid=Number(stdout.trim());
  check(Number.isSafeInteger(gid) && gid>0 && !signal.aborted &&
    !lstatSync(inputPath,{throwIfNoEntry:false}),"Lokaal N9-kanaal niet beschikbaar");
  const life=new AbortController();
  let peer,provider,fixture,ready=false,sequence=0,scanning=false;
  const server=createServer({pauseOnConnect:true},socket=>{
    if(peer || !ready || life.signal.aborted)return socket.destroy();
    peer=socket;
    socket.once("error",close).once("close",close).once("end",close);
    bind(socket).catch(close);
  });
  function close(reason) {
    if(life.signal.aborted)return;
    life.abort(reason instanceof Error?reason:Error("N9-meetkanaal afgesloten"));
    provider?.close();peer?.destroy();
    if(server.listening)server.close();
  }
  const valid=()=>!life.signal.aborted && !signal.aborted &&
    JSON.stringify(localPolicy())===JSON.stringify(policy);
  async function bind(socket) {
    const identity=await monitorIdentity(socket,policy.program);
    check(identity.gid===gid && valid(),"Andere N9-dienst");
    const service=Object.freeze({...identity,path:inputPath,peer:socket});
    const {source,client}=await connectSource(identity,life.signal);
    check(valid() && !socket.destroyed,"N9-meetkanaal vervallen");
    fixture=source.fixture;
    provider=policy.profile==="wieland"
      ? airProducer({peer:socket,service,policy,source,listen:readFrames,send:sendFrame})
      : bindN9Input({peer:socket,service,policy,source,client});
    provider.signal.addEventListener("abort",()=>close(provider.signal.reason),{once:true});
    socket.resume();
  }
  server.on("error",close);
  signal.addEventListener("abort",close,{once:true,signal:life.signal});
  try {
    // Never unlink an existing endpoint. Only admit the verified process
    // after ownership and mode have been set.
    server.listen(inputPath);
    await once(server,"listening");
    await chmod(inputPath,0o600);
    await chown(inputPath,0,gid);
    await chmod(inputPath,0o660);
    check(valid(),"N9-meetkanaal ingetrokken");
    ready=true;
  } catch(e) {close(e);if(server.listening)server.close();throw e;}
  return Object.freeze({signal:life.signal,close,
    get observing(){return !!provider?.key && !life.signal.aborted;},
    get readOnly(){return !!provider?.readOnly && !life.signal.aborted;},
    // Called inside the monitor's existing Unit 1 exclusive interval.
    async scan(request,facts) {
      try {
        check(valid() && provider?.key && !scanning,"Geen actuele gebonden N9-meting");
        scanning=true;
        await provider.scan(request,{...provider.key,sequence:++sequence,fixture,facts});
      } catch(e) {close(e);throw e;} finally {scanning=false;}
    }
  });
}
