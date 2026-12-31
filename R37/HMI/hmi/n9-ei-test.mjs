// Preserve the once-only record across restart. No pulse writer.
import {lstatSync,readFileSync} from "node:fs";
import {cabinet as C, inputs as I} from "./m31-map.generated.mjs";
import {n9DiagnosticCrc} from "./wieland-profile.mjs";
// Pinned separately from the service environment by the installer.
// Never discover or enroll a controller based on its network response.
export function validMac(value){
  return typeof value==="string" && /^[a-f0-9]{2}(:[a-f0-9]{2}){5}$/i.test(value) &&
    !(parseInt(value.slice(0,2),16)&1) && !/^(00:){5}00$|^02:00:00:00:00:01$/i.test(value);
}
function siteMac(){
  try{
    const path="/etc/fairino-hmi-n9.mac",s=lstatSync(path);
    if(!s.isFile() || s.nlink!==1 || s.uid!==0 || (s.mode&0o022) || s.size>19)return;
    const value=readFileSync(path,"utf8").trim();
    if(validMac(value))return value.toLowerCase();
  }catch{}
}
const reset = C.DO_MONITORED_RESET;
export function takeEiResult(){throw Error("Geen losse EI-overdracht beschikbaar");}
const stateDir="/var/lib/fairino-hmi";
const record=stateDir+"/n9-74600eeb-ei-once";
export function previousEiTest() {
  const unknown={phase:"uncertain",message:"Eerdere EI-proef onderbroken of registratie onvolledig. Geen nieuwe reset. Controleer de installatie ter plaatse."};
  let info;
  try {
    info=lstatSync(record,{throwIfNoEntry:false});
    if(!info) return null;
    if(info.isFile() && info.nlink===1 && info.size<160) {
      const saved=readFileSync(record,"utf8");
      if(saved==="reserved\nobserved\nclosed\n" ||
          saved==="reserved\nobserved\nrelay\nrequest-on\nobserved-on\nrequest-off\nobserved-off\nclosed\n")
        return {phase:"done",message:"Eerdere metingen afgerond. Geen lopende bediening. K1-contactstand onbekend."};
    }
  } catch { /* No readable record is not proof of an unused attempt. */ }
  return unknown;
}
const target = { HMI_BRIDGE_MODE:"modbus", HMI_BIND_HOST:"127.0.0.1", PORT:"8787",
  M31_REMOTE_IO_HOST:"192.168.58.7", M31_REMOTE_IO_PORT:"502",
  WIELAND_HOST:"192.168.58.30", WIELAND_PORT:"502", WIELAND_CRC_WIRE:n9DiagnosticCrc,
  WIELAND_ACCESS_PROFILE:"s0-event-v1", FAIRINO_HOST:"192.168.58.2", FAIRINO_PORT:"502",
  FAIRINO_UNIT_ID:"1", M31_CABINET_COMMISSIONED:"0", M31_RESET_COMMISSIONED:"0",
  M31_POWER_COMMISSIONED:"0", M31_ACCESS_COMMISSIONED:"0" };

// This only selects the console listener. No flag, network request or
// observed device identity can authorize an attempt.
export function matchesEiProfile(env, preview, pin) {
  return validMac(pin) && validMac(env.M31_EXPECTED_MAC) && pin.toLowerCase()===env.M31_EXPECTED_MAC.toLowerCase() &&
    preview === true && env.STATE_DIRECTORY===stateDir && reset === 13 && C.DO_NEW_START === 11 && C.DO_ROBOT_POWER === 15
    && I.DI_AIR_PRESSURE_OK === 11
    && Object.entries(target).every(([k,v])=>env[k]===v)
    && (env.FAIRINO_RPC_PORT ?? "20003")==="20003"
    && ["false","0"].includes(env.HMI_OUTPUT_TESTS_ENABLED)
    && Object.entries(env).every(([k,v])=>!/^M31_.*_COMMISSIONED$/.test(k) || v==="0")
    && /^[0-9a-f]{32}$/.test(env.INVOCATION_ID || "");
}


export function isEiSite(env,preview){return matchesEiProfile(env,preview,siteMac());}
