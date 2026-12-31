// Inputs only. Existing FR5 20004 data, existing approved HMI poll, no client or writer.
import {decodeAutoRegisters} from "./auto-decoder.mjs";
import {QuantityReceipt,automaticProgram} from "./r36-product.mjs";
import {observeLuaHeartbeat,r37CounterView,robotSampleLifetime as limit} from "./heartbeat-status.mjs";
const check=(x,message)=>{if(!x)throw Error(message);};
const bit=n=>n===0||n===1;
export const word=n=>Number.isInteger(n)&&n>=0&&n<=65535;
export const program=automaticProgram;
const age=(now,at)=>Number.isFinite(at)&&at>=0&&now>=at&&now-at<limit;

// tools/r2_observation.py decode_frame + hmi/fr5-standstill.mjs.
// motionDone is int32. A throwing decoder must invalidate the entire caller session.
export function decodeFrame(buf){
  check(Buffer.isBuffer(buf)&&buf.length===1236&&buf.readUInt16LE(0)===0x5a5a&&
    buf.readUInt16LE(3)+7===buf.length,"Onbekend FR5-formaat");
  const sum=buf.subarray(0,-2).reduce((a,v)=>a+v,0)&65535;
  check(sum===buf.readUInt16LE(1234),"FR5-controlesom");
  const i=o=>buf.readInt32LE(o);
  const tool=i(432),work=i(436),queue=i(555),done=i(550),drives=i(771);
  const joints=Array.from({length:6},(_,k)=>buf.readDoubleLE(16+8*k));
  check(buf[5]===2&&[1,2].includes(buf[6])&&bit(buf[15])&&i(7)===0&&i(11)===0&&
    buf[549]===0&&bit(done)&&queue>=0&&buf[559]===0&&buf[564]===0&&buf[565]===0&&
    bit(drives)&&joints.every(Number.isFinite)&&tool===0&&work===0,"FR5-status ongeldig");
  return {counter:buf[2],tool,work,queue,stopped:done===1&&buf[6]===1,
    fault:false,joints,drives,mode:buf[15]};
}

export class Receipts {
  #h; #r; #at; #target; #offer=new QuantityReceipt(); #running=false; #stopping=false; #done=0;
  #end; #beats=new Map(); #first; #last; #latest; #ready=false;
  get at(){return this.#at;}
  get target(){return this.#target;}
  get complete(){
    return this.#ready && this.#running && !this.#stopping && this.#done===this.#target &&
      this.#latest?.complete===true && this.#latest?.state===850;
  }
  #counters(now){
    return r37CounterView(this.#h,now).fresh && r37CounterView(this.#r,now).fresh;
  }
  valid(now){
    return age(now,this.#at)&&(!this.#target||this.#counters(now));
  }
  // Accept the same complete register image the normal HMI just consumed.
  // Never count a mere FC04 transaction as delivery of the end result.
  poll(at,now,raw,feedback,expectedTarget){
    const v=decodeAutoRegisters(raw);
    check(age(now,at)&&(this.#at===undefined||at>this.#at&&this.valid(at)),"HMI-meetgat");
    check(feedback?.matches===true&&feedback.programState===2&&!v.softwareStop&&!v.fault&&
      Object.entries(v).every(([k,x])=>k==="observedInputs"?
        Array.isArray(feedback[k])&&feedback[k].length===6&&x.every((w,i)=>w===feedback[k][i]):
        feedback[k]===x),"HMI heeft geen gelijk, geldig AUTO-beeld");
    const tick=(old,counter)=>observeLuaHeartbeat(old,{time:at,program,state:2,counter,strict:true});
    this.#h=tick(this.#h,v.hmi); this.#r=tick(this.#r,v.lua); this.#at=at;
    if(!this.#target){
      if((expectedTarget!==undefined&&expectedTarget!==v.target)||!v.target||!this.#counters(now)||!v.comms||v.otherRequest||v.requested||v.running||
        v.complete||v.done||v.count||v.glue||v.target>250||v.echo!==v.target||v.state!==30){
        this.#offer.observe(at,null);
        return;
      }
      this.#offer.observe(at,{...v,program,programState:feedback.programState});
      if(this.#offer.status(now).confirmed===v.target)this.#target=v.target;
      return;
    }
    check(this.#counters(now)&&v.target===this.#target&&v.count===v.done&&v.done>=this.#done&&
      v.done<=v.target&&(!this.#stopping||v.requested),"Order of teller gewijzigd");
    this.#done=v.done;
    if(v.requested)this.#stopping=true;
    // A snapshot taken mid-publication is unusable as a receipt.
    if(!v.comms||v.otherRequest){this.#first=undefined;this.#ready=false;return;}
    if(v.running){
      check(!this.#end&&v.echo===v.target&&!v.complete,"Onverwachte hervatting");
      this.#running=true;
    }
    this.#latest=v;
    if(!this.#end)return;
    const complete=v.done===this.#target;
    const match=!v.running&&!v.glue&&v.complete===complete&&v.done===this.#end.done&&
      v.state===(complete?850:30)&&v.echo===(v.requested?0:this.#target)&&
      (v.requested||complete)&&(this.#running||v.requested&&v.done===0);
    // Ignore a poll already underway when Lua first announced its final state.
    if(at<=this.#end.at)return;
    if(!match||!this.#beats.has(v.lua)||this.#beats.get(v.lua)>at){
      this.#first=undefined;this.#ready=false;return;
    }
    if(this.#first?.requested!==v.requested){this.#first=v;this.#ready=false;return;}
    this.#ready=this.#first.hmi!==v.hmi&&this.#first.lua!==v.lua;
  }
  observed(now,{slot,target,done,beat}){
    check(slot===0&&word(beat)&&target===this.#target&&word(done)&&done<=target&&this.valid(now),
      "Geen actuele eindorder");
    if(!this.#end)this.#end={target,done,at:now};
    check(this.#end.done===done&&(this.#last===undefined||beat===((this.#last+1)&65535)),
      "Eindstand of IR105 niet opeenvolgend");
    this.#last=beat;
    this.#beats.set(beat,now);
    for(const [b,t] of this.#beats)if(!age(now,t))this.#beats.delete(b);
    check(this.#beats.size<=48,"Ongeldige eindscanfrequentie");
    // Match an actual IR105 observed by the HMI to this session's completed scans.
    // Lua can already be several scans ahead of the asynchronous HMI.
    return this.#ready&&this.#beats.has(this.#latest.lua)&&this.#beats.get(this.#latest.lua)<=this.#at;
  }
}
