// Display and audit only. Never accept a command, replay a ticket or settle a claim.
const titles = Object.freeze({newStart:"Wieland Start",releaseStop:"Wieland Stop",access:"Toegang",
  lock:"Vergrendelen",power:"Voeding aan",powerOff:"Voeding uit",reset:"Reset"});
const reasons = Object.freeze({
  timing:"meetinterval of tijdsgrens",
  source:"lokale bediening of actuele meetbron",
  pulse:"puls of beginstand",
  feedback:"SI, ACT of groepsretouren",
  sensor:"M31 of drukmelding",
  fr5:"controllerstatus",
  final:"eindmeting",
  transport:"communicatie",
  other:"oorzaak niet geregistreerd"
});
export function reasonCode(error) {
  const text=error?.message||"";
  if(/eindtoestand|na verzending/i.test(text))return "final";
  if(/FR5|programma|stilstand/i.test(text))return "fr5";
  if(/M31|DI12/i.test(text))return "sensor";
  if(/tijd|te laat|meetreeks/i.test(text))return "timing";
  if(/retour|stabiel|SI of ACT|Start of vrijgave/i.test(text))return "feedback";
  if(/puls|uitgangspositie/i.test(text))return "pulse";
  if(/bediening|toestemming|opdracht|onderbroken|sessie/i.test(text))return "source";
  if(/socket|tcp|modbus|ECONN|timeout/i.test(text))return "transport";
  return "other";
}
const steps=Object.freeze({initial:"voorcontrole",pulse:"modulepuls en retouren",
  stop:"stopuitwisseling",controller:"FR5 na de puls",receipt:"ontvangstcontrole",final:"eindmeting"});
export function eventDescription(action,code,step){
  const name=Object.hasOwn(titles,action)?titles[action]:"Kastopdracht";
  const reason=Object.hasOwn(reasons,code)?reasons[code]:reasons.other;
  return [name+" onbevestigd",Object.hasOwn(steps,step)?steps[step]:"",reason].filter(Boolean).join(" · ")+".";
}
export function openCommand(rows) {
  // An incomplete journal still blocks every action. Only display an action
  // name if it is unambiguous. Never forward JSON, ticket, path or session.
  const fallback=eventDescription();
  try{
    if(typeof rows!=="string"||rows.length>16384)return fallback;
    const r=rows.trim().split("\n").map(line=>JSON.parse(line));
    if(r.length!==3)return fallback;
    const [a,b,c]=r;
    if(a.type!=="claim"||b.type!=="reserve"||c.type!=="settle"||c.result!=="uncertain"||
      !a.commandId||a.commandId!==b.ticket||b.action!==c.action||c.ticket!==b.ticket||
      !["session","program","counter","revision"].every(k=>a[k]!=null && a[k]===b[k]&&a[k]===c[k]))return fallback;
    return eventDescription(c.action,c.reason,c.step);
  }catch{return fallback;}
}
