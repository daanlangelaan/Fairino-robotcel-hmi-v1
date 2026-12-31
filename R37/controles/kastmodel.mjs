// All three transports stay in memory, including the readbacks after a command.
import assert from "node:assert/strict";
import {mkdtempSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {randomUUID} from "node:crypto";
import {ModbusTcpClient} from "../HMI/hmi/modbus-client.mjs";
import {readWieland} from "../HMI/hmi/wieland-reader.mjs";
import {localWielandOwner} from "../HMI/hmi/n9-wieland-owner.mjs";
import {N9FieldCommands} from "../HMI/hmi/n9-field-commands.mjs";
import {n9Controls} from "../HMI/hmi/n9-operation-session.mjs";
import {valveService} from "../HMI/hmi/n9-valves.mjs";
import {createServiceAir} from "../HMI/hmi/service-air.mjs";
import {cabinetPolicy} from "../HMI/hmi/n9-local-source.mjs";
import {enclosedConsole,closedFrames} from "../HMI/hmi/n9-closed-air.mjs";
import {stopFrames} from "./frame-voorbeeld.mjs";

const mac="02:00:00:aa:bb:01", crc="74600eeb",program="R37_AUTO.lua";
const policy={version:2,program,crc,maintenance:"closedCell",revision:2,review:"test",stopImage:[0,0,0,0,0]};
const stamp=()=>({connected:true,measuredAt:Date.now(),checkedAt:performance.now()});
const shape=()=>({di:Array.from({length:32},(_,i)=>[2,3,6,8,11,12,15,17].includes(i+1)),
  doReadback:[...Array(15).fill(false),true],health:[1,0,0,0],mac,...stamp()});
const words=v=>Buffer.from([3,v.length*2,...v.flatMap(n=>[n>>8,n&255])]);
function bits(code,v){
  const b=Buffer.alloc(v.length/8+2);
  b[0]=code;b[1]=b.length-2;
  v.forEach((on,i)=>{if(on)b[2+(i>>3)]|=1<<(i%8);});
  return b;
}
function clientFor(reply){
  const c=new ModbusTcpClient({host:"unused.invalid"});
  c.socket={readable:true,writable:true,readyState:"open",remotePort:c.port,destroyed:false};
  c.ensureConnected=async()=>c.socket;
  c.requestOnSocket=async(s,pdu)=>{
    assert.equal(s,c.socket);c.nextTransactionId++;
    return reply(pdu[0],pdu.readUInt16BE(1),pdu.readUInt16BE(3),pdu);
  };
  return c;
}
async function bench(t,already=false,external){
  const directory=mkdtempSync(tmpdir()+"/r37-");
  t.after(()=>rmSync(directory,{recursive:true,force:true}));
  const cfg=cabinetPolicy(policy),invocation="1".repeat(32);
  const frames=closedFrames(),writes=[],bank=shape();
  const door={passive:true};
  let pair,active=already,held=false,line=0,pulse,alive=0,m,w,seq=0,dry,withdraw;
  const key={session:randomUUID(),invocation,program,crc,revision:2,review:"test"};
  let consoleSession=enclosedConsole(cfg,key);
  const supervision=Object.assign(()=>dry || consoleSession.read(),{airInput:true,onWithdrawal:f=>withdraw=f});
  if(external?.local)supervision.productionOperator=()=>external.maintenance?undefined:supervision();
  let previousTick;
  function tick(){
    const at=performance.now();
    if(at-previousTick>=250)t.diagnostic("Onderbreking in gesimuleerde FR5-frames · "+Math.round(at-previousTick)+" ms");
    previousTick=at;
    if(!dry)consoleSession.accept({...key,type:seq?"present":"closedPresence",sequence:++seq,
      at:Number(process.hrtime.bigint())/1e6,stopImage:cfg.stopImage,supervising:true,exclusive:true,
      areaClear:true,otherControlsExcluded:true});
    pair=stopFrames(!active);
    for(const f of pair){
      if(external){
        [0,-90,105,0,15,-15].forEach((q,i)=>f.writeDoubleLE(q,16+8*i));
        f.writeUInt16LE(f.subarray(0,-2).reduce((a,b)=>a+b,0)&65535,1234);
      }
      frames.frame(f);
    }
  }
  tick();
  const timer=setInterval(tick,36);
  t.after(()=>clearInterval(timer));
  const owner=localWielandOwner({cfg,supervision,invocation,directory,current:()=>true,pauseQueries(){throw Error()},
    transport:external?.transport,productionRuntime:external?.runtime,
    station:external?.station,canTransfer:counter=>external?.allow===true && counter===42 && active && !held &&
      owner.airStarted && op.status().valveSession===true && op.status().guardedAir===true &&
      !op.status().supplyLost && !op.status().busy && !valves.busy,
    checkStart:async()=>{},readStopped:async()=>{tick();return {...stamp(),programState:1,mainCode:0,subCode:0,frames:pair};},
    controller:()=>({fr5Stopped:true,cycleRunning:false,rest:frames.read()})});
  t.after(()=>owner.cancel());
  const client=clientFor((code,a,v,pdu)=>{
    if(pulse && performance.now()-pulse.at>=1000){
      bank.doReadback[pulse.channel]=false;
      active=pulse.channel===11;held=false;pulse=undefined;tick();
    }
    if(code===3){
      if(a===0x7534)return words([0x0200,0x00aa,0xbb01]);
      if(a===0x7586)return words([1,0,0,0]);
      for(const i of [11,13]){
        if(a===13000+i||a===11000+i)return words([1]);
        if(a===12500+i)return words([1000]);
        if(a===13500+i)return words([Number(pulse?.channel===i)]);
      }
      if([13000,13001,13002,13005,13006,13010,13510].includes(a))return words([0]);
    }
    if(code===1)return bits(code,bank.doReadback);
    if(code===2)return bits(code,bank.di);
    if(code===6 && [13511,13513].includes(a) && v===1 && !pulse){
      pulse={channel:a-13500,at:performance.now()};bank.doReadback[pulse.channel]=true;
    }else if(code===5 && [0,1,2,5,6].includes(a)){
      assert(active && !held && !line && bank.doReadback[15]);
      assert(v===0 || v===65280);
      bank.doReadback[a]=v!==0;
    }
    else if(code===5 && a===10){
      assert.ok(held && !line && !active && bank.doReadback[15]);
      bank.doReadback[10]=v!==0;door.at=performance.now();
    }
    else assert.fail("Onverwachte M31-opdracht "+[code,a,v]);
    writes.push([code,a,v]);
    if(bank.loseReply && code===5)throw Error("Antwoord op FC05 weg");
    return Buffer.from(pdu);
  });
  const gateway=clientFor((code,a,v,pdu)=>{
    if(code===16 && a===2099){
      line=pdu[7];active=false;held=true;tick();
      writes.push([code,a,line]);return pdu.subarray(0,5);
    }
    assert.equal(code,3);
    const ku=bank.doReadback[10] && performance.now()-door.at>=5000;
    const [status,inputs,outputs]=ku ? [door.passive?0x1e48:0x1c48,door.passive?0x6cbb:0x6cab,0x41]
      :bank.doReadback[10] ? [0x1748,0x7cbf,1]
      :held ? [(line?0x13c8:0x9348)|(pulse?4:0),0x7c3f|(pulse?64:0),1]
      :active ? [0x7338,0x103f,0x15] : [0x1338,0x7c3f|(pulse?256:0),1];
    alive^=2;
    if(a===1099)return words([status|alive,42,inputs,outputs]);
    if(a===1199)return words([0x7460,0x0eeb]);
    if(a===1299)return words([65535]);
    if(a===2099)return words([line,0,0,0,0]);
    assert.fail("Onbekend register "+a);
  });
  const io={client,gateway,expectedMac:mac,restart:{remaining:()=>0,observe(){},reset(){}},
    readM31:async()=>m={...structuredClone(bank),...stamp()},
    readWieland:async()=>w={...await readWieland(p=>gateway.request(p),crc,true,true,true),...stamp(),stopIdle:!line},
    status:()=>({m31:m,wieland:w})};
  const op=new N9FieldCommands(io,owner),valves=valveService(op,owner);
  async function poll(){
    await io.readM31();await io.readWieland();op.observe(m,w);valves.observe(m,w);
    const cell=n9Controls({m31:m,wieland:w,motionReleased:false,resetFault:false,simulated:false,busy:false,powerUncertain:false},
      op,owner,true,"stopped",{stopHeld:false,programControl:owner.programControl(op.status())});
    const air=valves.view(createServiceAir({mode:"modbus"}).status(cell),cell);
    return {cell,air,tickets:air.items.flatMap(i=>i.actions).filter(a=>a.ticket)};
  }
  async function choose(action){
    const {cell}=await poll();
    assert(cell.permitted[action],action+" · "+JSON.stringify(cell.n9Operation));
    try{return await op.issue(action,cell.n9Operation.offers[action].ticket,()=>true);}
    catch(e){
      const now=performance.now(),rest=frames.read();
      t.diagnostic(JSON.stringify({action,phase:op.status().phase,frameAge:rest?now-rest.at:null,
        epoch:rest?.epoch,sinceTick:now-previousTick,console:owner.consoleStatus(),writes}));
      throw e;
    }
  }
  return {poll,choose,bank,writes,owner,op,valves,door,
    loseHandFrames(){frames.lost();},
    handFrames(){tick();},
    fresh(){withdraw();dry=undefined;seq=0;key.session=randomUUID();
      consoleSession=enclosedConsole(cfg,key);tick();},
    dry(){withdraw();dry={session:randomUUID(),motionBlocked:true,externalStartBlocked:true,exclusive:true,airIsolated:true};}};
}

export {bench,mac,policy,shape};
