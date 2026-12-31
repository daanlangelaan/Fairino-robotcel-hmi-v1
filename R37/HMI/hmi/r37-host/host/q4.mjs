// Full ticks travel on the bound text socket. HR103 carries only the
// remainder. Never accept a raw remainder as evidence of elapsed time.
export const period=30000,quantum=4,expiry=2200;
export const registerWord=tick=>tick%period;
export function tickAt(epoch,at){
  if(!Number.isFinite(epoch)||epoch<0||!Number.isFinite(at)||at<epoch||!Number.isSafeInteger(Math.floor((at-epoch)/quantum)))
    throw Error("HR103 buiten sessietijd");
  return Math.floor((at-epoch)/quantum);
}
export function checkProof(t,now){
  if(!t||t.timebase!=="Q4"||t.value!==tickAt(t.epoch,t.at)||now<t.at||
     now-t.at>=expiry||tickAt(t.epoch,now)<t.value)throw Error("HR103 klokbewijs");
}
