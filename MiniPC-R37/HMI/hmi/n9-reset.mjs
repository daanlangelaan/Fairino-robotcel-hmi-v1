// Shared read-only M31-U profile checks. The simulated event below is
// exclusive to the test rig. This module has no field trigger.
import { randomUUID } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";
import { cabinet as C, inputs as I } from "./m31-map.generated.mjs";
import { readRegisters } from "./modbus-client.mjs";
import { requireCondition as check } from "./m31-reader.mjs";
import { n9BootImage } from "./n9-startup.mjs";

const channel=C.DO_MONITORED_RESET;
const modelWidthMs=1000;
async function readPulseChannel(request, channel) {
  const read=async base=>(await readRegisters(request,3,base+channel,1))[0];
  return {mode:await read(13000), widthMs:await read(12500),
    count:await read(11000), enabled:await read(13500)};
}

export async function readResetSettings(request) {
  check(channel===13,"DO14 ontbreekt of is verschoven");
  return readPulseChannel(request,channel);
}

// The two channels have distinct readbacks and cannot substitute for each
// other. The start input is never requested during the EI-before-K1 sequence.
export async function readModuleSettings(request) {
  check(C.DO_NEW_START===11,"DO12 ontbreekt of is verschoven");
  return {resetSettings:await readResetSettings(request),
    startSettings:await readPulseChannel(request,C.DO_NEW_START)};
}
function checkStartIdle(s) {
  check(s?.mode===1 && s.count===1 && s.widthMs===modelWidthMs && s.enabled===0,
    "DO12 · verwacht één modulepuls van 1000 ms, pulsuitvoer uit");
}
export function checkModuleIdle(m) {
  checkStartIdle(m.startSettings);
  checkResetSettings(m.resetSettings,true);
}

export function checkModuleDuringReset(m) {
  checkStartIdle(m.startSettings);
  checkResetProfile(m.resetSettings,true,true);
}

// Select the source before reading the device. Never learn it from settings,
// try the other driver after failure, or accept a partly matching profile.
export function checkResetSettings(settings, local) {
  checkResetProfile(settings,local,false);
}
function checkResetProfile(settings,local,observing) {
  check(typeof local==="boolean" && settings?.mode===(local?1:0),
    "DO14 · werkmodus wijkt af van de gekozen pulsbron");
  check(settings.count===1 && settings.widthMs===modelWidthMs &&
    (settings.enabled===0 || (observing && local && settings.enabled===1)),
    "DO14 · controleer pulsduur, aantal en inactieve pulsuitvoer");
}

// Tests inject one model event, not a coil or an unverified register write.
// The simulated module owns both transitions. A failed request is spent.
export async function observeModelPulse({trigger, sample, current, now=()=>performance.now(), wait=sleep}) {
  check(typeof trigger==="function" && current(),"Geen bevestigde lokale simulatie");
  const id=randomUUID();
  const start=now();
  let deadline;
  try {
    const reply=await Promise.race([
      trigger(Object.freeze({id,kind:"one-model-pulse"})),
      new Promise((_,reject)=>{deadline=setTimeout(()=>reject(new Error("Pulsantwoord ontbreekt")),250);}),
    ]);
    check(reply?.id===id && reply.accepted===true && now()-start>=0 && now()-start<250 && current(),
      "Lokale modelpuls onbevestigd");
  } finally { clearTimeout(deadline); }
  const track=()=>({first:null,last:null,fall:null});
  // Enable is a separate FC03 observation. Only the claimed model event
  // may observe it high. Neither it nor FC01 substitutes for Wieland I7.
  const source=track(), coil=track(), input=track();
  const traces=[source,coil,input];
  function observe(edge, high, at) {
    check(typeof high==="boolean" && Number.isFinite(at) && at>=start && at<=now() &&
      now()-at<200 && (edge.at===undefined || (at>=edge.at && at-edge.at<200)),
      "Onderbroken terugmelding tijdens de modelpuls");
    edge.at=at;
    if (high) {
      check(edge.fall===null,"Tweede resetflank tijdens de modelpuls");
      edge.first??=at;
      edge.last=at;
    } else if (edge.first!==null && edge.fall===null) {
      check(edge.last-edge.first>=350,"Onvoldoende waarnemingen van de hoge resetpuls");
      edge.fall=at;
    }
  }
  // Bounds below apply solely to the 1 s model, never to hardware.
  while (now()-start<1400) {
    check(current(),"Pulsbevestiging onderbroken");
    const {m,w}=await sample();
    const phase=n9BootImage(w);
    check(current() && m.connected && m.di?.[I.DI_AIR_PRESSURE_OK]===false &&
      m.doReadback?.length===16 && Array.from(m.doReadback).every((v,i)=>i===channel || v===false)
      && ["cold","pulse","settling","ei"].includes(phase),
      "Afwijkende N9-terugmelding tijdens de modelpuls");
    checkModuleDuringReset(m);
    observe(source,m.resetSettings.enabled===1,m.checkedAt);
    observe(coil,m.doReadback[channel],m.checkedAt);
    observe(input,w.resetInput,w.checkedAt);
    const elapsed=now()-start;
    check(elapsed>=0 && elapsed<1400,"Modelpuls buiten de observatietijd");
    check(elapsed<300 || traces.every(e=>e.first!==null),"Pulsbit, DO14 of I7 niet tijdig hoog gezien");
    check((phase!=="ei" && phase!=="settling") || traces.every(e=>e.fall!==null),
      "EI vóór terugkeer van pulsbit, DO14 en I7");
    if (traces.every(e=>e.fall!==null)) {
      check(traces.every(e=>e.fall-start>=modelWidthMs && e.fall-start<1250),
        "Terugmeldingen passen niet bij de modelduur");
      return;
    }
    await wait(50);
  }
  check(false,"Pulsbit, DO14 en I7 niet alle drie terug laag gezien");
}
