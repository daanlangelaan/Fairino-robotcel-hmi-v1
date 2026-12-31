// In-process only. Never accept a predecessor from JSON, the panel or the PLC.
// The first key is set only after the HMI reconciles a normal Lua close
// with its own start and observed cycle. A stop/withdrawal cannot mint one.
const finished=new WeakMap(),next=new WeakMap();
export function recordCompletion(signal,proof){
  if(signal instanceof AbortSignal && !signal.aborted && proof && !finished.has(signal))
    finished.set(signal,proof);
}
export function confirmed(signal,proof){
  return !!proof && !signal.aborted && finished.get(signal)===proof;
}
export function successor(signal,proof){
  if(!confirmed(signal,proof))throw Error("Geen bevestigde vorige order");
  finished.delete(signal);
  const claim=new AbortController();
  next.set(claim.signal,new WeakRef(signal));
  return claim;
}
export function follows(newSignal,prior){
  return !!prior && !newSignal?.aborted && next.get(newSignal)?.deref()===prior;
}
// Never release a consumed writer on timeout, a raw abort or socket reuse.
// Only the direct successor of a retired, confirmed order can replace it.
export function claimResource(map,key,signal){
  if(!signal || signal.aborted)return false;
  const previous=map.get(key);
  if(previous && (!previous.aborted || !follows(signal,previous)))return false;
  map.set(key,signal);
  return true;
}
