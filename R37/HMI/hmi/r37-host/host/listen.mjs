// No listener on import or on HMI boot. One explicitly requested, local,
// supervised session. Network location is NOT permission to run the cell.
import net from "node:net";
import {performance} from "node:perf_hooks";
import {readFileSync} from "node:fs";
import {bindStart} from "./start.mjs";
const m=JSON.parse(readFileSync(new URL("../dist/manifest.json",import.meta.url)));
export const station=Object.freeze({host:"192.168.58.20",port:18737,controller:"192.168.58.2"});
const opened=new WeakSet();
function need(v,msg){if(!v)throw Error(msg);}

// claim must come from the trusted owner. A callback is never obtained
// from the network. Returning a lease grants nothing without fresh inputs.
export async function listenFR5({client,signal,claim}){
  need(signal instanceof AbortSignal && !signal.aborted && !opened.has(signal) &&
    typeof claim==="function" && client?.unitId===1 && typeof client.runExclusive==="function",
    "Geen afzonderlijke sessie voor de FR5");
  opened.add(signal);
  const srv=net.createServer({pauseOnConnect:true});
  let peer,accepted=false,stopped=false,link,ready,fail,resolve,reject,deadline;
  const listening=new Promise((yes,no)=>{ready=yes;fail=no;});
  const connected=new Promise((yes,no)=>{resolve=yes;reject=no;});
  // A bind failure can precede receipt of the handle.
  connected.catch(()=>{});
  function stop(reason){
    if(stopped)return;
    stopped=true;
    clearTimeout(deadline);
    signal.removeEventListener("abort",cancel);
    if(srv.listening)srv.close();
    if(link&&!link.closed)link.cancel();
    if(!link||link.phase!=="closed")peer?.destroy();
    const problem=reason instanceof Error?reason:Error("FR5-sessie beëindigd");
    fail(problem);reject(problem);
  }
  function cancel(){stop(Error("FR5-sessie ingetrokken"));}
  signal.addEventListener("abort",cancel,{once:true});
  srv.on("error",stop);
  srv.on("connection",async socket=>{
    if(stopped||accepted||signal.aborted||socket.remoteAddress!==station.controller||
       socket.localAddress!==station.host||socket.localPort!==station.port){
      socket.destroy();return;
    }
    accepted=true;peer=socket;srv.close();
    const start=performance.now();
    clearTimeout(deadline);
    deadline=setTimeout(()=>stop(Error("Geen tijdige eigenaar")),m.timeoutMs);
    socket.once("error",stop);
    socket.once("close",cancel);
    try{
      socket.setNoDelay(true);
      const lease=await claim(socket);
      need(!stopped&&!signal.aborted&&performance.now()-start<m.timeoutMs&&lease?.signal===signal&&
        lease.peer===socket&&client.socket===lease.socket,"Geen bevestigde FR5-eigenaar");
      link=bindStart({client,lease,connectedAt:start});
      clearTimeout(deadline);
      link.signal.addEventListener("abort",cancel,{once:true});
      socket.resume();
      resolve(link);
    }catch(e){stop(e);}
  });
  // Stop accepting peers when this attempt expires, never reopen automatically.
  deadline=setTimeout(()=>stop(Error("Geen FR5-verbinding binnen het venster")),m.connectTimeoutMs);
  try{
    srv.listen({host:station.host,port:station.port,exclusive:true},()=>{
      if(stopped){srv.close();return;}
      ready();
    });
    await listening;
    return Object.freeze({connected,cancel,get closed(){return stopped;}});
  }catch(e){stop(e);throw e;}
}
