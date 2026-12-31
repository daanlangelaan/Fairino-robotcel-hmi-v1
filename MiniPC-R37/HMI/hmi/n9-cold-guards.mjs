// Keep the service survey and transition preflight on identical checks.
import { inputs } from "./m31-map.generated.mjs";
import { requireCondition as check } from "./m31-reader.mjs";
import { n9DiagnosticCrc } from "./wieland-profile.mjs";
export function checkModule(m, config) {
  check(m?.mac === config.M31_EXPECTED_MAC.toLowerCase() && m.health?.length === 4
    && [1,0,0,0].every((v,i)=>m.health[i]===v), "M31-identiteit of modulecontrole wijkt af");
  check(Array.isArray(m.doReadback) && m.doReadback.length === 16 && Array.isArray(m.di)
    && m.di.length === 32 && m.di[inputs.DI_AIR_PRESSURE_OK] === false,
    "Volledige M31-uitlezing met DI12 laag vereist");
}

export function checkIsolatedM31(m, config) {
  checkModule(m,config);
  check(Array.from(m.doReadback).every(v=>v===false),
    "N9-UIT vereist alle 16 M31-uitgangen laag, inclusief DO16. K1-contactstand onbekend.");
}

// Bound this one transition to the recorded quiet N9 image. No inference
// of standstill, mains isolation, relay position or a decoded 1300 bit.
export function checkN9(w, reference) {
  const raw = w?.rawWords;
  check(w?.crc === n9DiagnosticCrc && Array.isArray(raw) && raw.length === 4
    && [0x8308,0x830a].includes(raw[0]) && raw[2] === 0x7e3f && raw[3] === 0
    && w.alive === Boolean(raw[0] & 2) && w.inputWord === raw[2] && w.outputByte === 0
    && w.eventCounter === raw[1] && [raw[1],w.diagnosticWord].every(v=>Number.isInteger(v) && v>=0 && v<=65535)
    && ["s0Ok","activeLocked","passiveClosed","resetRequired"].every(k=>w[k]===true)
    && ["fault","ei","si","act","unlockCommand","access","resetInput","resetReleased",
      "startLowSeen","stopEcho","stopLatched"].every(k=>w[k]===false), "N9-identiteit of rustbeeld wijkt af");
  check(!reference || (w.eventCounter === reference.eventCounter && w.diagnosticWord === reference.diagnosticWord),
    "Wieland-teller of diagnosewoord gewijzigd");
}
