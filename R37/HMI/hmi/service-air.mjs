// A separately supervised Modbus transaction is handled in n9-valves.mjs.
import { inputs as I, outputs as O, cabinet as C } from "./m31-map.generated.mjs";
import { maxAge, requireCondition } from "./m31-reader.mjs";

const gripper = {
  id:"gripper", label:"Grijper", output:"DO_GRIPPER_CLOSE", commands:["Openen","Sluiten"],
  sensors:[[I.DI_GRIPPER_OPEN,"Open"],[I.DI_GRIPPER_FILTER_POSITION,"Filter"],
    [I.DI_GRIPPER_CHECK_VALVE_POSITION,"Keerklep"]],
};
const clamp = {
  id:"clamp", label:"Filterklem", output:"DO_CLAMP_CLOSE", commands:["Openen","Sluiten"],
  sensors:[[I.DI_FILTER_CLAMP_OPEN,"Open"],[I.DI_FILTER_CLAMP_CLOSED,"Dicht"]],
};
const press = {
  id:"press", label:"Aandrukker", output:"DO_CHECK_VALVE_PRESS", commands:["Terug","Aandrukken"],
  sensors:[[I.DI_PRESS_HOME,"Thuis"],[I.DI_PRESS_INSERTED,"Ingedrukt"]],
};
const gate1 = {
  id:"gate1", label:"Keerklepschuif 1", output:"DO_CHECK_VALVE_FEED", commands:["Sluiten","Openen"],
  sensors:[[I.DI_CHECK_VALVE_GATE_CLOSED,"Dicht"],[I.DI_CHECK_VALVE_GATE_OPEN,"Open"]],
};
const gate2 = {
  id:"gate2", label:"Keerklepschuif 2", output:"DO_CHECK_VALVE_2_FEED", commands:["Sluiten","Openen"],
  sensors:[[I.DI_CHECK_VALVE_2_GATE_CLOSED,"Dicht"],[I.DI_CHECK_VALVE_2_GATE_OPEN,"Open"]],
};
const all = [gripper, clamp, press, gate1, gate2];
const bits = (v,n) => Array.isArray(v) && v.length===n && Array.from(v).every(b=>typeof b==="boolean");
const sampleValid = m => m?.connected===true && bits(m.di,32) && bits(m.doReadback,16);

function fieldFresh(m,now) {
  return sampleValid(m) && Number.isSafeInteger(m.measuredAt) && m.measuredAt>0 &&
    m.measuredAt<=now && now-m.measuredAt<maxAge && Array.isArray(m.health) &&
    m.health.length===4 && [1,0,0,0].every((v,i)=>m.health[i]===v);
}

function display(spec,m) {
  const {id,label,sensors,output} = spec;
  const inputs = sensors.map(([index,label])=>({channel:"DI"+(index+1),label,
    value:m ? m.di[index] : null}));
  const value = m ? m.doReadback[O[output]] : null;
  const base = {id,label,channel:"DO"+(O[output]+1),value,inputs};
  const show = (state,feedback) => ({...base,state,feedback});
  if (!m) return show("stale","Geen actuele M31-meting.");
  if (spec===gripper) {
    const active=inputs.filter(i=>i.value);
    if(active.length>1)return show("conflict","Meerdere grijperstanden actief · controleer DI3–DI5.");
    if(!active.length)return show("unknown","Geen grijperstand gemeld op DI3–DI5.");
    const {channel,label}=active[0];
    return show("known",channel+" hoog · "+label+" gemeld. Grip niet gemeten.");
  }
  const [rest,work]=inputs;
  if (rest.value && work.value) return show("conflict","Tegenstrijdig · beide eindstanden actief.");
  if (!rest.value && !work.value) return show("unknown","Geen eindstand bevestigd.");
  const measured=work.value ? work : rest;
  const mismatch=work.value!==value;
  const expected=value ? work : rest;
  const comparison=mismatch ? " · "+measured.channel+" hoog, verwacht "+expected.channel+
    " ("+expected.label.toLowerCase()+") bij "+base.channel+(value?" hoog":" laag") : "";
  return {...show("known",measured.label+comparison),mismatch};
}

// Readback only. Only n9-valves can supply a real ticket.
export function createServiceAir({mode,now=Date.now}) {
  function status(cell) {
    const m=cell?.m31;
    const valid=mode==="modbus" && cell?.simulated===false && fieldFresh(m,now());
    const reason=!valid?"Geen actuele M31-meting." : "Alleen uitlezen · nog geen actuele toestemming voor de ventielen.";
    const items = all.map(s=>display(s,valid ? m : null));
    for (const [i,spec] of all.entries()) {
      items[i].reason=reason;
      items[i].actions=spec.commands.map((label,j)=>({label,value:!!j,reason}));
    }
    const valveInputs=valid ? [m.di[I.DI_CHECK_VALVE_PICK_PRESENT],m.di[I.DI_CHECK_VALVE_2_STOCK_PRESENT]] : null;
    return {valveInputs,source:"field",fresh:valid,pressure:valid ? m.di[I.DI_AIR_PRESSURE_OK] : null,
      measuredAt:valid ? m.measuredAt : null,reason,active:false,items};
  }
  return Object.freeze({status});
}
