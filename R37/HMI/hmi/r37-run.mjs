// Start the already selected, byte-checked Lua exactly once on an explicit
// local request. This path cannot change mode, enable drives or load a file.
import {createConnection} from "node:net";
import {station} from "./r37-host/host/listen.mjs";
import {matchesLoadedProgram,automaticProgram} from "./r36-product.mjs";
const check=(v,m)=>{if(!v)throw Error(m);};
const home=[0,-90,105,0,15,-15];
function validate(b){
  check(b.readUInt16LE(0)===0x5a5a && b.readUInt16LE(3)===1229 &&
    b.readUInt16LE(1234)===(b.subarray(0,1234).reduce((n,v)=>n+v,0)&65535),
    "Geen geldig statusframe van de FR5");
  const i=at=>b.readInt32LE(at);
  check(b[5]===1 && b[6]===1 && !i(7) && !i(11) && b[15]===0 && i(771)===1 &&
    !i(432) && !i(436) && !b[549] && i(550)===1 && !i(555) && !b[559] &&
    !b[564] && !b[565] && home.every((q,j)=>Math.abs(b.readDoubleLE(16+8*j)-q)<=0.02),
    "Controleer P001, AUTO, aandrijving, SI, stilstand, Tool 0 en werkstuk 0 op de FR5");
  return b[2];
}
export async function readyPair(stream){
  let bytes=Buffer.alloc(0),last,first,at;
  for await (const chunk of stream){
    const t=performance.now();
    if(bytes.length===0)at=t;
    bytes=Buffer.concat([bytes,chunk]);
    if(bytes.length<1236)continue;
    check(bytes.length===1236 && t-at<200,"Geen afzonderlijke actuele FR5-meting");
    const id=validate(bytes);
    if(last!==undefined){
      const step=(id-last+256)%256;
      check((step===1||step===2) && at>first && t-first<200,"FR5-meetreeks gewijzigd");
      if(step===1)return first;
    }
    last=id;first=at;bytes=Buffer.alloc(0);
  }
  throw Error("Onvolledige FR5-status");
}
async function livePair(signal){
  const wire=createConnection({host:station.controller,port:20004,localAddress:station.host,signal});
  const timer=setTimeout(()=>wire.destroy(Error("Geen actuele FR5-status")),900);
  try{
    const stamp=await readyPair(wire);
    return stamp;
  }finally{clearTimeout(timer);wire.destroy();}
}
export async function startLoaded(rpc,signal,valid,commit,pair=livePair){
  const guard=()=>check(!signal.aborted && valid() && rpc.host===station.controller && rpc.port===20003,
    "Lokale overdracht of verbinding gewijzigd");
  guard();
  const [state,name,e]=await Promise.all([rpc.getProgramState(),rpc.getLoadedProgram(),rpc.getRobotErrorCode()]);
  check(state===1 && matchesLoadedProgram(name,automaticProgram) && e?.mainCode===0 && e.subCode===0,
    "De geladen en gestopte R37_AUTO of de foutvrije controller ontbreekt");
  guard();
  const at=await pair(signal);
  guard();
  check(Number.isFinite(at) && at>=0 && performance.now()>=at && performance.now()-at<200,"FR5-meting verlopen");
  commit();
  check(await rpc.call("ProgramRun")===0,"ProgramRun onbevestigd. Controleer de FR5. Geen herhaling.");
}
