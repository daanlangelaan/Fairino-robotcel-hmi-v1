// Display only. The physical recovery path cannot be inferred from six angles.
// In particular an emergency stop, reset or change to SI never requests motion.
import {createConnection} from "node:net";
import {stoppedFrame} from "./fr5-standstill.mjs";

const size=1236;
const home=Object.freeze([0,-90,105,0,15,-15]);
export function originPair(one,two) {
  return measuredPair(one,two,1);
}
function measuredPair(one,two,advance) {
  const stop=one[564]===1;
  const a=stoppedFrame(one,stop),b=stoppedFrame(two,stop);
  if((b-a+256)%256!==advance)throw Error("Geen aansluitende FR5-metingen");
  let deviation=0,axis=0;
  for(const frame of [one,two]) {
    if(frame.readInt32LE(432)!==0 || frame.readInt32LE(436)!==0)
      throw Error("Gereedschap of werkstuk wijkt af");
    for(let i=0;i<6;i++) {
      const q=frame.readDoubleLE(16+8*i);
      const old=one.readDoubleLE(16+8*i);
      if(!Number.isFinite(q) || Math.abs(q-old)>0.02)throw Error("Geen stabiele asstand");
      if(Math.abs(q-home[i])>deviation){deviation=Math.abs(q-home[i]);axis=i;}
    }
  }
  return {point:"R37P001",state:deviation<=0.02?"atOrigin":"recovery",stop,
    tool:two.readInt32LE(432),workpiece:two.readInt32LE(436),
    joints:home.map((_,i)=>two.readDoubleLE(16+8*i)),target:[...home],
    largestAxis:axis+1,deviation:Math.round(deviation*1000)/1000};
}

// One receive-only stream. Do not start it from an HTTP status request.
// A +2 may begin the next pair, as in readN9Stopped. It cannot certify
// origin or extend the lifetime of the last pair. Drop any positive status
// on a gap. An unchanged out-of-position warning can stay until expiry.
export function originDisplay(host,open=createConnection,observer) {
  let foreign,stream,previous,last,checked=-Infinity,seen=-Infinity,buffer=Buffer.alloc(0),retry=0;
  function clear(){last=previous=undefined;checked=seen=-Infinity;}
  function close(){
    const socket=stream;
    observer?.lost();
    stream=undefined;clear();buffer=Buffer.alloc(0);socket?.destroy();
  }
  // A different program may be displayed but can never supply an R37
  // origin or a pair for the maintenance monitor. Never share buffered data.
  function update(online,displayOnlyProgram){
    const t=performance.now();
    if(!online){close();return;}
    if(displayOnlyProgram!==foreign){
      close();
      foreign=displayOnlyProgram;
    }
    if(stream || retry>t)return;
    const s=open({host,port:20004});
    stream=s;retry=t+2500;
    const drop=()=>{if(s===stream)close();};
    s.once("error",drop).once("close",drop).once("end",drop);
    s.setTimeout(1200,drop);
    s.on("data",chunk=>{
      if(s!==stream)return;
      if(!Buffer.isBuffer(chunk) || chunk.length>size*64)return drop();
      buffer=Buffer.concat([buffer,chunk]);
      while(buffer.length>=size) {
        const f=buffer.subarray(0,size);
        buffer=buffer.subarray(size);
        // The enclosed-cell observer decodes raw frames independently.
        // Origin labels and recovery advice never authorize an action.
        if(foreign===undefined)observer?.frame(f);
        const now=performance.now();
        if(now-seen>=250)clear();
        try {
          if(previous) {
            if((f[2]-previous[2]+256)%256===2) {
              const next=measuredPair(previous,f,2);
              if(last?.state!=="recovery" || next.state!=="recovery" || now-checked>=250)last=undefined;
            } else {
              last={...originPair(previous,f),measuredAt:Date.now()};
              checked=now;
            }
          }
          previous=f;
          seen=now;
        } catch {clear();}
      }
    });
  }
  function measured(w) {
    if(!w?.connected || w.fault || !w.s0Ok || !w.ei || !stream || stream.destroyed ||
       !last || w.si!==!last.stop || performance.now()-checked>=250)
      return {point:"R37P001",state:"unknown"};
    return {...last};
  }
  function view(w) {
    return foreign===undefined ? measured(w) : {point:"R37P001",state:"unknown"};
  }
  function displayAxes(w,loaded) {
    if(typeof foreign!=="string" || !foreign || loaded!==foreign)return;
    const pair=measured(w);
    if(pair.state==="unknown")return;
    // The pair decoder requires hand mode, disabled drives, no emergency
    // stop, SI channels equal, program stopped and the motion queue empty.
    return {program:foreign,measuredAt:pair.measuredAt,joints:[...pair.joints],
      stop:pair.stop,tool:pair.tool,workpiece:pair.workpiece};
  }
  return {update,close,view,displayAxes};
}
