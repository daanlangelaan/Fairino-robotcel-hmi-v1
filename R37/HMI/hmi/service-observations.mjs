// Display and local export only. A change occurs somewhere between two samples.
// No inference across missing polls, clock discontinuities or a change of source.
import {automaticProgram} from "./r36-product.mjs";
import {recoveryDisplay} from "./operator-view.mjs";
import {n9DiagnosticCrc} from "./wieland-profile.mjs";

const axes=a=>Array.isArray(a) && a.length===6 && Array.from(a).every(Number.isFinite);
const channels=["DI6","DI7","DI8","DI9","DI10","DI11","DI12","DI14","DI15"];
const bit=b=>typeof b==="boolean";
const recent=(at,t)=>Number.isSafeInteger(at) && at>0 && Number.isSafeInteger(t) && t>=at && t-at<1500;
const time=at=>new Date(at).toLocaleTimeString("nl-NL",{hour12:false,hour:"2-digit",
  minute:"2-digit",second:"2-digit",fractionalSecondDigits:3});

// Report measured levels only. DI13 low alone does not establish a fitted sensor.
export function fieldSupply(snapshot) {
  const {mode,cell,controller,serviceAir:air,capturedAt}=snapshot??{};
  if(mode!=="modbus" || cell?.simulated!==false || controller?.configuredProgram!==automaticProgram)return;
  const m=cell.m31;
  const fresh=m?.connected===true && air?.source==="field" && air.fresh===true &&
    recent(m.measuredAt,capturedAt) && m.measuredAt===air.measuredAt &&
    Array.isArray(air.valveInputs) && air.valveInputs.length===2 && Array.from(air.valveInputs).every(bit);
  const level = index => !fresh ? "—" : air.valveInputs[index] ? "hoog" : "laag";
  const stock=fresh && Array.isArray(m.di) && m.di.length===32 &&
    Array.from(m.di).every(bit) ? m.di.slice(16,22).flatMap((b,i)=>b?["F"+(i+1)]:[]) : null;
  return {filters:"DI17–22 · "+(stock===null?"—":stock.join(" · ") || "geen voorraad gemeld"),
    valves:"Klep 1 · DI2 "+level(0)+" · Klep 2 · DI16 "+level(1),
    queue:"DI13 · "+(stock===null?"—":m.di[12]?"hoog":"laag")+" · FR5 verwacht vrij en bezet"};
}

// Retain only the pair that the existing FR5 reader has already judged.
// An older HMI may report only the largest deviation. Never expand it to a pose.
export function observedOrigin(snapshot) {
  const {mode,cell,capturedAt}=snapshot??{};
  const r=cell?.r37Origin,w=cell?.wieland;
  if(mode!=="modbus" || cell?.simulated!==false || w?.crc!==n9DiagnosticCrc ||
     !recent(w.measuredAt,capturedAt) || !recent(r?.measuredAt,capturedAt) ||
     capturedAt-r.measuredAt>=250 || !axes(r.joints) || !axes(r.target) ||
     r.tool!==0 || r.workpiece!==0 || recoveryDisplay(snapshot).state==="unknown")return;
  return {point:r.point,state:r.state,measuredAt:r.measuredAt,joints:[...r.joints],
    tool:r.tool,workpiece:r.workpiece,largestAxis:r.largestAxis,deviation:r.deviation};
}

// This value is never returned by observedOrigin or used for point recording.
export function displayAxes(snapshot) {
  const {cell:c,controller:fr,capturedAt:t}=snapshot??{};
  const p=c?.fr5Axes,w=c?.wieland;
  if(!p || snapshot?.mode!=="modbus" || snapshot.connected!==true || c.simulated!==false ||
      !axes(p.joints) || p.tool!==0 || p.workpiece!==0 || typeof p.stop!=="boolean" ||
      !recent(p.measuredAt,t) || t-p.measuredAt>=250 || !recent(w?.measuredAt,t) ||
      !w.connected || w.crc!==n9DiagnosticCrc || w.s0Ok!==true || w.fault!==false ||
      w.ei!==true || w.si!==!p.stop || fr?.programMatches!==false || !fr.loadedProgramKnown ||
      fr.configuredProgram!==automaticProgram || !fr.rpcConnected || fr.loadedProgram!==p.program ||
      fr.programState!==1 || fr.error?.mainCode!==0 || fr.error?.subCode!==0 ||
      typeof p.program!=="string" || !p.program)return;
  const name=p.program.split("/").pop();
  return {joints:p.joints,text:name+" gestopt · handmodus · aandrijvingen uit · "+
    (p.stop?"veiligheidsstop actief":"geen veiligheidsstop gemeld")+
    ". Alleen asmeting. R37_AUTO is niet geselecteerd."};
}

export function armReading(snapshot) {
  const infoAxes=displayAxes(snapshot);
  if(infoAxes)return {text:infoAxes.text,attention:true};
  const c=snapshot?.cell,r=c?.r37Origin;
  if(snapshot?.mode!=="modbus" || c?.simulated!==false || c?.wieland?.crc!==n9DiagnosticCrc ||
     !recent(c.wieland.measuredAt,snapshot.capturedAt))
    return {text:"Geen actuele positiecontrole.",attention:true};
  const status=recoveryDisplay(snapshot);
  if(status.state==="unknown")return {text:status.text,attention:true};
  const full=observedOrigin(snapshot);
  if(r.measuredAt!==undefined && !full)
    return {text:"Geen actuele stilstandsmeting.",attention:true};
  const info=full?" · Tool "+full.tool+" · werkstuk "+full.workpiece:"";
  return {attention:status.state!=="atOrigin",text:status.state==="atOrigin"
    ? "R37P001 gemeten"+info+". Geen automatische hervatting."
    : "Buiten R37P001 · J"+r.largestAxis+" wijkt "+r.deviation.toLocaleString("nl-NL",{maximumFractionDigits:3})+
      "° af"+info+". Handmatig herstel via FAIRINO."};
}

function valid(row) {
  const {m31:m,wieland:w}=row?.cell??{};
  return row?.mode==="modbus" && w?.crc===n9DiagnosticCrc && m?.connected===true && w.connected===true
    && recent(m.measuredAt,row.capturedAt) && recent(w.measuredAt,row.capturedAt)
    && Number.isInteger(w.eventCounter) && channels.every(k=>bit(m.air?.[k]));
}

// Only describe the N9 data in the poll that first showed a change.
// M31 and N9 have separate sampling times. Never infer a cylinder pressure.
function valveReading(row) {
  const {wieland:w}=row.cell;
  const r=w.rawWords;
  if(row.cell.simulated!==false || !Array.isArray(r) || r.length!==4 ||
    !Array.from(r).every(v=>Number.isInteger(v) && v>=0 && v<=65535) ||
    !bit(w.act) || (r[0]&1) || r[1]!==w.eventCounter || r[2]!==w.inputWord ||
    (r[3]&255)!==w.outputByte || !!(r[0]&0x4000)!==w.act || !!(r[3]&16)!==w.act)return;
  return "ACT "+Number(w.act)+" · I14/I15 "+((r[2]>>13)&1)+"/"+((r[2]>>14)&1);
}

// Use the same bounded browser series as 'Meetreeks opslaan'. No extra polling.
export function airChanges(frames) {
  let prev,up,down,clamp,press,gate1,gate2,upValve,downValve,interrupted=false;
  for(const {row,gap} of frames) {
    const {m31:m,wieland:w}=row?.cell??{};
    const p=prev?.cell.m31,v=prev?.cell.wieland;
    const ok=valid(row);
    const broken=gap || !ok || (prev && (row.cell.simulated!==prev.cell.simulated ||
      w.eventCounter!==v.eventCounter || !recent(prev.capturedAt,row.capturedAt) ||
      !recent(p.measuredAt,m.measuredAt) || !recent(v.measuredAt,w.measuredAt) ||
      (p.measuredAt===m.measuredAt && channels.some(k=>m.air[k]!==p.air[k]))));
    if(broken) {
      prev=up=down=clamp=press=gate1=gate2=upValve=downValve=undefined;
      interrupted=true;
    }
    if(prev && m.measuredAt>p.measuredAt) {
      const t=m.measuredAt;
      if(p.air.DI12!==m.air.DI12) {
        if(m.air.DI12){up=t;upValve=valveReading(row);}
        else {down=t;downValve=valveReading(row);}
      }
      if(p.air.DI6!==m.air.DI6 || p.air.DI7!==m.air.DI7)clamp=t;
      if(p.air.DI8!==m.air.DI8 || p.air.DI9!==m.air.DI9)press=t;
      if(p.air.DI10!==m.air.DI10 || p.air.DI11!==m.air.DI11)gate1=t;
      if(p.air.DI14!==m.air.DI14 || p.air.DI15!==m.air.DI15)gate2=t;
    }
    prev=ok ? row : undefined;
  }
  return {up,down,clamp,press,gate1,gate2,interrupted,upValve,downValve};
}

export function switchText(changes) {
  const {up,down,clamp,press,interrupted}=changes;
  const stamp=t=>t?time(t):"—";
  const sample=(t,v)=>stamp(t)+(t?" ("+(v || "dumpmeting onbekend")+")":"");
  return {pressure:"Laatst hoog geworden "+sample(up,changes.upValve)+" · laatst laag geworden "+sample(down,changes.downValve)+
      (interrupted?" · reeks onderbroken":""),
    pairs:"Laatste wijziging klem "+stamp(clamp)+" · aandrukker "+stamp(press)+
      " · schuif 1 "+stamp(changes.gate1)+" · schuif 2 "+stamp(changes.gate2)};
}
