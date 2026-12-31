// Bind the installed monitor stream to the exact attended owner. No lookup
// by program name, status bit, ticket, previous service, or client request.
import {requireCondition as check} from "./m31-reader.mjs";
const streams=new WeakMap(),owners=new WeakMap();
const observing=new WeakSet();
export const k1ReadOnly=signal=>observing.has(signal);

export function withK1Observation(source,notify) {
  let settled=false,sent=false;
  const wrapped=Object.freeze({...source,read(){
    const p=source.read();
    if(!settled)return p;
    // Mask even samples already in the pipe. Never renew a timestamp.
    return Object.freeze({...p,fr5Isolated:p.fr5Isolated===false?false:null,
      fr5Stopped:null,programControl:null,powerOffConfirmed:null,lockAreaClear:null});
  }});
  streams.set(wrapped,(request,receipt)=>{
    const current=source.read();
    check(!settled && !source.signal.aborted && request.session===source.session &&
      request.phase==="ei" && request.action==="power" && request.counter===current.counter &&
      current.fr5Isolated===true && current.cycleRunning===false &&
      receipt?.phase==="observed" && receipt.sent===true && receipt.level===true &&
      receipt.do16===true && receipt.counter===current.counter &&
      Number.isFinite(receipt.stableMs) && receipt.stableMs>=250,"K1-overdracht ontbreekt");
    settled=true;
    return ()=>{
      const last=source.read();
      check(!sent && !source.signal.aborted && last.counter===current.counter &&
        last.fr5Isolated===true && last.cycleRunning===false,"K1-overdracht vervallen");
      sent=true;
      notify(current.counter);
    };
  });
  return wrapped;
}

export function linkK1Observation(source,owner) {
  const follow=streams.get(source);
  if(!follow)return;
  check(!owner.fixture && owner.session===source.session && !owner.signal.aborted &&
    !owners.has(owner.signal),"Andere eigenaar van K1-overdracht");
  streams.delete(source);
  owners.set(owner.signal,follow);
}

// Called only AFTER authority.finish(observed) persisted the matching
// reservation and result. The returned one-shot closure awaits HTTP finish.
export function settledK1(signal,request,receipt) {
  const follow=owners.get(signal);
  if(!follow)return;
  check(!signal.aborted,"Kastsessie ingetrokken");
  const acknowledge=follow(request,receipt);
  observing.add(signal);
  return acknowledge;
}
