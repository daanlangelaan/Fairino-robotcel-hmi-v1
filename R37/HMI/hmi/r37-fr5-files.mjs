// Read-only FR SDK file exchange. The transfer checksum is followed by
// comparison against the installed R37 manifest. No upload or file selection.
import {createHash} from "node:crypto";
import {createConnection} from "node:net";
import {readFileSync} from "node:fs";
import {station} from "./r37-host/host/listen.mjs";
import {matchesLoadedProgram} from "./r36-product.mjs";
const m=JSON.parse(readFileSync(new URL("./r37-host/dist/manifest.json",import.meta.url)));
const check=(v,why)=>{if(!v)throw Error(why);};
const hash=(data,alg="sha256")=>createHash(alg).update(data).digest("hex");
const table=readFileSync(new URL("./r37-host/"+m.tableName,import.meta.url));
const lua=readFileSync(new URL("./r37-host/dist/"+m.program,import.meta.url));
export function unpackFR5(data,width){
  check(Buffer.isBuffer(data) && [8,10].includes(width) && data.length>width+40 &&
    data.subarray(0,4).toString()==="/f/b" && data.subarray(-4).toString()==="/b/f",
    "Ongeldige FR5-bestandsomsluiting");
  const field=data.subarray(4,4+width).toString();
  check(/^ *[0-9]+$/.test(field) && Number(field)===data.length,"Onvolledig FR5-bestand");
  const bytes=data.subarray(width+36,-4);
  check(hash(bytes,"md5")===data.subarray(4+width,width+36).toString().toLowerCase(),
    "Overdrachtscontrole van de FR5 mislukt");
  return bytes;
}
function receive(width,size,signal){
  return new Promise((resolve,reject)=>{
    const wire=createConnection({host:station.controller,port:20011,localAddress:station.host,signal});
    const chunks=[];
    let length=0,finished=false;
    const timeout=setTimeout(()=>fail(Error("FR5-bestandsontvangst verlopen")),5000);
    function fail(error){
      if(finished)return;
      clearTimeout(timeout);finished=true;wire.destroy();reject(error);
    }
    wire.on("error",fail).once("close",()=>fail(Error("Bestandsverbinding onderbroken")));
    wire.on("data",chunk=>{
      try{
        length+=chunk.length;
        check(length<=size+width+40,"Bestand op FR5 groter dan de R37-referentie");
        chunks.push(chunk);
        if(length<width+4)return;
        const data=Buffer.concat(chunks);
        const count=data.subarray(4,4+width).toString();
        check(/^ *\d+$/.test(count) && Number(count)===size+width+40,"Afwijkende FR5-bestandsgrootte");
        if(length<Number(count))return;
        const bytes=unpackFR5(data,width);
        clearTimeout(timeout);finished=true;
        wire.end("SUCCESS");wire.destroySoon();resolve(bytes);
      }catch(e){fail(e);}
    });
  });
}
export async function inspectFR5(rpc,signal,read=receive){
  check(rpc.host===station.controller && rpc.port===20003,"Andere FR5-verbinding");
  async function program(){
    signal.throwIfAborted();
    check(await rpc.getProgramState()===1 && matchesLoadedProgram(await rpc.getLoadedProgram(),m.program),
      "R37_AUTO.lua moet geladen en gestopt zijn");
  }
  await program();
  const version=await rpc.call("GetSoftwareVersion");
  check(Array.isArray(version) && version[0]===0 && version.slice(1).some(
    v=>typeof v==="string" && /(^|\D)3\.9\.5(\D|$)/.test(v)),"FR5-software 3.9.5 niet herkend");
  async function get(name,method,args,width,expected,sha){
    signal.throwIfAborted();
    check(hash(expected)===sha,"Lokaal bestand wijkt af · "+name);
    check(await rpc.call(method,args)===0,"FR5 weigert uitlezen van "+name);
    signal.throwIfAborted();
    const bytes=await read(width,expected.length,signal);
    signal.throwIfAborted();
    check(hash(bytes)===sha && expected.equals(bytes),"Bestand op FR5 wijkt af · "+name);
    return bytes;
  }
  const bytes=await get(m.tableName,"PointTableDownload",[m.tableName],8,table,m.tableSha);
  await get(m.program,"FileDownload",[0,m.program],10,lua,m.bundleSha);
  await program();
  // Only inspect names in a byte-identical copy of the vetted SQLite file.
  const points=new Set(bytes.toString("latin1").match(/R37P[0-9]{3}/g));
  check(points.size===110 && [...points].every(k=>Number(k.slice(4))>=1 && Number(k.slice(4))<=110),
    "Geen volledige R37-puntenset");
  return {loadedSha:m.bundleSha,tableName:m.tableName,tableSha:m.tableSha,points,
    motionApi:"FR-3.9.5",program:m.program,clockAlias:m.clockAlias,clockAddress:103,
    socketId:m.socketId,timeoutMs:m.timeoutMs};
}
