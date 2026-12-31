import {observedOrigin,airChanges} from "./service-observations.mjs";
import {inputs as I} from "./m31-map.generated.mjs";
import { stopDiagnosticProfile } from "./wieland-profile.mjs";

// Browser memory only. Never copy a complete snapshot, log, error or ticket.
const limit = 240;
const airInputs = [I.DI_FILTER_CLAMP_OPEN,I.DI_FILTER_CLAMP_CLOSED,
  I.DI_PRESS_HOME,I.DI_PRESS_INSERTED,I.DI_AIR_PRESSURE_OK,
  I.DI_CHECK_VALVE_PICK_PRESENT,I.DI_CHECK_VALVE_2_STOCK_PRESENT,
  I.DI_CHECK_VALVE_GATE_OPEN,I.DI_CHECK_VALVE_GATE_CLOSED,
  I.DI_CHECK_VALVE_2_GATE_OPEN,I.DI_CHECK_VALVE_2_GATE_CLOSED];
const fresh=(d,t)=>d.connected && timestamp(d.measuredAt) && timestamp(t) &&
  t>=d.measuredAt && t-d.measuredAt<1500;
const timestamp = n => Number.isSafeInteger(n) && n > 0;
const word = n => Number.isInteger(n) && n >= 0 && n <= 0xffff;
const bits = ["alive","stopEcho","stopLatched","resetReleased","startLowSeen",
  "resetRequired","ei","si","act","access","unlockCommand"];

function measured(device) {
  const result = {connected:device?.connected === true};
  if (result.connected && timestamp(device.measuredAt)) result.measuredAt = device.measuredAt;
  return result;
}

function sample(snapshot) {
  const {mode,cell,capturedAt}=snapshot;
  const w = cell.wieland;
  const wieland = measured(w);
  if (wieland.connected) {
    wieland.crc = w.crc;
    if (Number.isFinite(w.checkedAt) && w.checkedAt >= 0) wieland.checkedAt = w.checkedAt;
    if (Array.isArray(w.rawWords) && w.rawWords.length === 4 && Array.from(w.rawWords).every(word))
      wieland.rawWords = [...w.rawWords];
    for (const key of bits) if (typeof w[key] === "boolean") wieland[key] = w[key];
    for (const key of ["eventCounter","inputWord","outputByte"]) if (word(w[key])) wieland[key] = w[key];
  }
  const m31 = measured(cell.m31);
  const coils = cell.m31?.doReadback;
  if (m31.connected && Array.isArray(coils) && coils.length === 16
      && Array.from(coils).every(x=>typeof x === "boolean")) m31.doReadback = [...coils];
  // Only selected connected inputs on the N9. Never fill gaps,
  // export the absent gripper switches or infer a position from a coil.
  if(stopDiagnosticProfile(wieland.crc)==="N9" && fresh(m31,capturedAt) && fresh(wieland,capturedAt)
    && wieland.rawWords && m31.doReadback && cell.m31.health?.length===4 &&
    [1,0,0,0].every((v,i)=>cell.m31.health[i]===v) && Array.isArray(cell.m31.di) &&
    cell.m31.di.length===32 && Array.from(cell.m31.di).every(v=>typeof v==="boolean"))
    m31.air=Object.fromEntries(airInputs.map(i=>["DI"+(i+1),cell.m31.di[i]]));
  const result = {mode,cell:{simulated:cell.simulated,motionReleased:cell.motionReleased,wieland,m31}};
  // The N9 test rig deliberately uses the Modbus field adapter. Never
  // label its data as a machine measurement or include confirmation tokens.
  if (cell.n9Operation?.fixture === true) {
    result.cell.simulated=true;
    result.cell.n9Operation={fixture:true};
  } else if (cell.n9Startup?.trial === true) {
    const {relayPhase}=cell.n9Startup;
    result.cell.simulated=true;
    result.cell.n9Startup={trial:true};
    if (["idle","pending","on","ended","uncertain"].includes(relayPhase))
      result.cell.n9Startup.relayPhase=relayPhase;
  }
  if (timestamp(capturedAt)) result.capturedAt = capturedAt;
  if (m31.air && result.cell.simulated===false) {
    const origin=observedOrigin(snapshot);
    if(origin) result.cell.r37Origin=origin;
  }
  return result;
}

function download(doc,rows,profile) {
  const url = URL.createObjectURL(new Blob([JSON.stringify(rows)],{type:"application/json"}));
  try {
    const link = doc.createElement("a");
    link.href = url;
    link.download = profile + "-HMI-diagnose.json";
    link.click();
  } finally {
    setTimeout(()=>URL.revokeObjectURL(url),1000);
  }
}

// Called only by the existing GET refresh. POST replies and UI re-renders
// never contribute samples. A failed GET has no server time and adds no row.
export function bindN8Series(doc) {
  const panel = doc.getElementById("n8Series");
  const save = doc.getElementById("saveN8Series");
  const info = doc.getElementById("n8SeriesInfo");
  if (!panel || !save || !info) return () => {};
  const frames = [];
  let missed = false;
  let profile;
  save.onclick = () => {
    if (frames.length) download(doc,frames.map(f=>f.row),profile);
  };
  return snapshot => {
    const cell = snapshot?.cell;
    const w = cell?.wieland;
    const source = w?.connected === true && stopDiagnosticProfile(w.crc);
    // The operator fixture uses the field adapter with n9Startup.trial=false.
    // Keep its synthetic samples apart from both the relay rig and the cell.
    const fixture = cell?.n9Operation?.fixture;
    const simulation = fixture === true ? "N9-SIMULATIE-KAST"
      : cell?.n9Startup?.trial === true ? "N9-SIMULATIE" : undefined;
    const observed = simulation ? (source==="N9" && simulation) : source;
    const priorSimulation = profile?.startsWith("N9-SIMULATIE") ? profile : undefined;
    const switchWithoutIdentity = profile && !observed && simulation !== priorSimulation;
    const missingOrigin = cell?.n9Operation != null && typeof fixture !== "boolean";
    if (snapshot && (missingOrigin || switchWithoutIdentity || snapshot.mode !== "modbus" || cell?.simulated !== false
      || typeof cell.motionReleased !== "boolean" || (w?.connected && !observed))) {
      frames.length = 0;
      profile = undefined;
      missed = false;
      panel.hidden = true;
      return;
    }
    if (observed && profile !== observed) {
      frames.length = 0;
      missed = false;
      profile = observed;
    }
    if (!profile) return;
    if (!snapshot) missed = true;
    else {
      const row = sample(snapshot);
      const prev = frames.at(-1)?.row;
      const dt = row.capturedAt - prev?.capturedAt;
      const {wieland,m31} = row.cell;
      const gap = missed || !row.capturedAt || !m31.measuredAt || !wieland.measuredAt
        || !wieland.rawWords || !m31.doReadback || dt < 0 || dt >= 1500
        || wieland.checkedAt < prev?.cell.wieland.checkedAt
        || (profile.startsWith("N9") && (!m31.air || m31.measuredAt<prev?.cell.m31.measuredAt
          || wieland.measuredAt<prev?.cell.wieland.measuredAt));
      if (gap && profile.startsWith("N9")) row.interrupted=true;
      frames.push({row,gap});
      if (frames.length > limit) frames.shift();
      missed = false;
    }
    panel.hidden = false;
    const interrupted = missed || frames.some(f=>f.gap);
    info.dataset.gap = String(interrupted);
    info.textContent = profile + " · HMI-diagnose · " + frames.length + " van " + limit
      + " laatste metingen · alleen lokaal · geen vrijgave"
      + (interrupted ? " · Onderbreking of ontbrekende gegevens" : "");
    if (snapshot && profile.startsWith("N9")) return airChanges(frames);
  };
}
