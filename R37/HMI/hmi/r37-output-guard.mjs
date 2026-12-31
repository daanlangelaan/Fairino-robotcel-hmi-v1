import {maxAge} from "./m31-reader.mjs";
import {outputs as O} from "./m31-map.generated.mjs";

const processBits=[O.DO_GRIPPER_CLOSE,O.DO_CLAMP_CLOSE,O.DO_CHECK_VALVE_2_FEED,
  O.DO_CHECK_VALVE_PRESS,O.DO_CHECK_VALVE_FEED,O.DO_GLUE_TRIGGER];

// Only veto new orders. Never change heartbeat, trigger a stop or write coils.
// The observer is called on every M31 poll, including unsuccessful polls.
export function outputGuard(revoke,now=()=>performance.now()){
  let last, lost=false, reason="Wacht op de M31-uitgangen";
  function valid(m,t){
    return m?.connected===true && Number.isFinite(m.checkedAt) && Number.isFinite(t) &&
      t>=m.checkedAt && t-m.checkedAt<maxAge && Array.isArray(m.doReadback) &&
      m.doReadback.length===16 && Array.from(m.doReadback).every(x=>typeof x==="boolean");
  }
  function invalidate(){
    lost ||= last!==undefined;
    reason=lost ? "M31 onderbroken · geen nieuwe order in deze sessie" : "Geen actuele M31-uitgangen";
    revoke();
  }
  function observe(m){
    if(lost)return;
    if(!valid(m,now()) || (last!==undefined && (m.checkedAt<=last || m.checkedAt-last>=maxAge))){
      invalidate();return;
    }
    last=m.checkedAt;
    const active=processBits.filter(i=>m.doReadback[i]).map(i=>"DO"+(i+1));
    reason=active.length?"Nieuwe order geblokkeerd · hoog op "+active.join(", "):"";
    if(reason)revoke();
  }
  function check(m){
    if(!lost && last!==undefined && !valid(m,now()))invalidate();
    // A cabinet transaction may expose a different, still fresh pair.
    // Withhold the offer until the monitor agrees without declaring a lost link.
    return !lost && !reason && last!==undefined && m.checkedAt===last &&
      processBits.every(i=>m.doReadback[i]===false);
  }
  return {observe,check,get reason(){return reason;}};
}
