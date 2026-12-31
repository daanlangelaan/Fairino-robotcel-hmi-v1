// Q4 is a fixed, non-wrapping elapsed-time word local to one session.
export const duration=180000,quantum=4,expiry=2200;
export function tickAt(epoch,at){
  if(!Number.isFinite(epoch)||epoch<0||!Number.isFinite(at)||at<epoch||at-epoch>=duration)
    throw Error("HR103 buiten sessietijd");
  return Math.floor((at-epoch)/quantum);
}
export function checkProof(t,now){
  if(!t||t.timebase!=="Q4"||t.value!==tickAt(t.epoch,t.at)||now<t.at||
     now-t.at>=expiry||tickAt(t.epoch,now)<t.value)throw Error("HR103 klokbewijs");
}
