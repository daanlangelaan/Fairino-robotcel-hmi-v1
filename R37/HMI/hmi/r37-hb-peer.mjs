// Finite communication check for R37_HB only. Caller provides a verified,
// exclusively owned connection. No connection setup, start or robot command.
import {readRegisters, writeSingle} from "./modbus-client.mjs";
import {setTimeout as delay} from "node:timers/promises";
const check=(ok,message)=>{if(!ok)throw Error(message);};
export async function heartbeatPeer({client,initial,prove,signal,now=()=>performance.now(),
    pause=ms=>delay(ms,undefined,{signal})}){
  const socket=client.socket;
  const good=()=>socket && socket===client.socket && socket.writable && !socket.destroyed &&
    client.unitId===1 && signal instanceof AbortSignal && !signal.aborted;
  check(good()&&typeof prove==="function"&&Array.isArray(initial)&&initial.length===2&&
    Array.from(initial).every(x=>Number.isInteger(x)&&x>=0&&x<=65535),"Geen geldige beginsituatie");
  const started=now();
  let time=started,previous=started,h=initial[0],r=initial[1],steps=0,settled=0,sent=false;
  const trace=[];
  function guard(){
    const t=now();
    check(good()&&Number.isFinite(t)&&t>=time&&t-previous<2200&&t-started<14000,
      "Hartslagmeting verlopen of verbinding verbroken");
    time=t;
  }
  while(settled<8){
    guard();
    const [hr,ir]=await client.runExclusive(async req=>{
      guard();
      const [x]=await readRegisters(req,3,101,1);
      const [y]=await readRegisters(req,4,105,1);
      guard();
      return [x,y];
    });
    check(hr===h,"Onverwachte andere schrijver op HR101");
    if(ir===r){await pause(24);continue;}
    const jump=(ir-r)&65535;
    check(jump===1||(steps===0&&jump===2),"Onverwachte sprong in IR105");
    steps+=jump;r=ir;previous=time;
    if(sent){settled++;sent=false;}
    trace.push({ms:Math.round(time-started),hr,ir,settled});
    if(settled===8)break;
    if(steps<2)continue;
    await pause(120);
    guard();
    check(await prove(socket)===true,"Programma of exclusieve sessie vervallen");
    guard();
    await client.runExclusive(async req=>{
      guard();
      const [prior]=await readRegisters(req,3,101,1);
      const [last]=await readRegisters(req,4,105,1);
      guard();
      check(prior===h&&last===r,"Hartslag gewijzigd vóór opdracht");
      const next=(h+1)&65535;
      await writeSingle(req,6,101,next);
      guard();
      const [echo]=await readRegisters(req,3,101,1);
      guard();
      check(echo===next,"HR101 niet teruggelezen");
      h=next;sent=true;
    });
  }
  return {settled,trace};
}
