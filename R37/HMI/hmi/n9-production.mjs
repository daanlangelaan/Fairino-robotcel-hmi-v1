// Read-only assessment. No field adapter, command queue, grants or retries.
import { automaticProgram, byProduct, r36Program, r37Program, isR37 } from "./r36-product.mjs";
import { reference as r36Steps } from "./r36-reference.generated.mjs";
import { inputs, outputs, cabinet } from "./m31-map.generated.mjs";
import { initialChecks, pairs, productRoute, revision } from "./r2-cycle.mjs";
import { products } from "./r2-products.generated.mjs";
import { BATCH_MIN, BATCH_MAX } from "./batch-selector.mjs";
import { maxAge } from "./m31-reader.mjs";
import { robotSampleLifetime } from "./heartbeat-status.mjs";
import { n9StopStatus } from "./wieland-profile.mjs";

// HR102 is already reserved for HMI_RECIPE. Do not treat the old default
// (1) or an offline cached register value as an F1V1 request.
export const firstProduct = Object.freeze({ id: "F1V1", filter: 1, valve: 1, recipe: 11, target: 1 });
export const r2Program = "mini_cell_production_m31_latest.lua";

export function fixedProduct(di, product) {
  if (!Array.isArray(di) || di.length !== 32 || typeof product !== "string" || !/^F[1-6]V[12]$/.test(product)) return null;
  const filter = Number(product[1]), valve = Number(product[3]);
  const filterBit = inputs["DI_FILTER_DISPENSER_" + filter + "_PRESENT"];
  const valveBit = valve === 1 ? inputs.DI_CHECK_VALVE_PICK_PRESENT : inputs.DI_CHECK_VALVE_2_STOCK_PRESENT;
  return di[filterBit] === true && di[valveBit] === true ? { filter, valve } : null;
}

// The same R2 source pin as loadMotion(). Calibration and joint feedback on
// the actual controller are separate evidence and not part of this snapshot.
const source = "7394b203f30db671251f420123649c8741b879ea5ffb1b70fd4569098920020d";
const requests = [cabinet.DO_MONITORED_RESET, cabinet.DO_NEW_START, cabinet.DO_ACCESS_REQUEST];
const bits = (a, n) => Array.isArray(a) && a.length === n && Array.from(a).every(x=>typeof x === "boolean");
const word = n => Number.isInteger(n) && n >= 0 && n <= 65535;
const code = id => typeof id === "string" && /^F[1-6]V[12]$/.test(id);
const quantity = n => Number.isInteger(n) && n >= BATCH_MIN && n <= BATCH_MAX;
const recent = (at, now) => Number.isFinite(at) && Number.isFinite(now) && at <= now && now-at < maxAge;

// Recorded in bewaking-f1v1.csv by check-r2-product-vm. Spans of VM lines,
// not a measured physical move duration or a reason to extend a timeout.
const gaps = [
  ["R2P041",8000], ["R2P069",3172], ["R2P083",10234], ["R2P123",6406],
  ["R2P128",3328], ["R2P145",2907], ["R2P001",2360],
];

const bindings = [["DI",0], ...Object.values(outputs).map(i=>["DO",i])];
// A separate, saved master record in the format of --check-master. The
// register GET does not contain this table. Never infer it from CELL_COMMS_OK.
function aliases(record) {
  const m = record?.master;
  const valid = m?.station === "Modbus_0" && m.ip === "192.168.58.7" && m.port === 502
    && m.unit === 1 && Array.isArray(m.registers);
  const missing = [], conflicts = [];
  if (valid) for (const [type,address] of bindings) {
    const name = "M31_" + type + "_" + address;
    const matches = m.registers.filter(r=>r?.alias === name || (r?.type === type && r.address === address));
    if (!matches.length) missing.push(name);
    else if (matches.length !== 1 || matches[0].alias !== name ||
        matches[0].type !== type || matches[0].address !== address) conflicts.push(name);
  }
  return {source: !record ? "unknown" : valid ? "archive" : "invalid", required:bindings.length,
    matched:valid ? bindings.length-missing.length-conflicts.length : null, missing, conflicts, live:false};
}

// Reject duplicate names as well as an alias at an unexpected address.
function value(rows, name, address) {
  if (!Array.isArray(rows)) return;
  const found = rows.filter(r=>r?.name === name || r?.address === address);
  if (found.length === 1 && found[0].name === name && found[0].address === address) return found[0].value;
}

function readSample(s) {
  const di = (name,i)=>value(s.discreteInputs,"CELL_"+name,100+i);
  const ir = (name,i)=>value(s.inputRegisters,"CELL_"+name,100+i);
  const hr = (name,i)=>value(s.holdingRegisters,"HMI_"+name,100+i);
  const coil = (name,i)=>value(s.coils,"HMI_"+name+"_REQ",100+i);
  return {
    running:di("RUNNING",1), fault:di("FAULT_ACTIVE",2), glue:di("GLUE_ACTIVE",4),
    complete:di("BATCH_COMPLETE",7), comms:di("COMMS_OK",8), state:ir("STATE",0),
    faultCode:ir("FAULT_CODE",1), count:ir("CYCLE_COUNT",2), echo:ir("BATCH_TARGET_ECHO",3),
    done:ir("BATCH_DONE",4), heartbeat:ir("ROBOT_HEARTBEAT",5), target:hr("BATCH_TARGET",0),
    recipe:hr("RECIPE",2), start:coil("START",0), stop:coil("STOP",2),
    other:["RESET","AUTO_MODE","ACK","ESTOP"].some((key,i)=>coil(key,[1,3,4,5][i]) !== false),
  };
}

function checkController(s, r, issues, expected) {
  const label = isR37(expected) ? "R3.7" : expected===r36Program ? "R3.6" : "R2";
  const c = s.controller;
  if (s.connected !== true || c?.rpcConnected !== true) issues.push("FR5 Modbus en RPC niet beide bereikbaar");
  if (c?.error?.mainCode !== 0 || c.error.subCode !== 0)
    issues.push("FR5-fout " + (c?.error ? c.error.mainCode+"/"+c.error.subCode : "onbekend"));
  if (c?.configuredProgram !== expected || c.expectedProgram !== expected || c.configurationMatches !== true)
    issues.push("Ingesteld programma wijkt af van "+label);
  if (c?.loadedProgramKnown !== true || c.programMatches !== true || typeof c.loadedProgram !== "string"
      || c.loadedProgram.split(/[\\/]/).at(-1) !== expected) issues.push("Geladen "+label+"-programma niet bevestigd");
  if (c?.programState === 1) {
    if (r.running !== false) issues.push("Programmastop zonder lage CELL_RUNNING");
    return issues.length === 0;
  }
  if (c?.programState !== 2) issues.push(c?.programState === 3 ? "FR5 gepauzeerd" : "Programmastatus onbekend");
  if (c?.luaHeartbeatFresh !== true || !Number.isFinite(c.luaHeartbeatAgeMs) || c.luaHeartbeatAgeMs < 0
      || !Number.isFinite(c.luaHeartbeatTimeoutMs) || c.luaHeartbeatAgeMs >= c.luaHeartbeatTimeoutMs)
    issues.push("Actuele Lua-heartbeat ontbreekt");
  return false;
}

function checkIO(m, product, idle, end, off, issues) {
  if (m?.connected !== true || !bits(m.di,32) || !bits(m.doReadback,16)) {
    issues.push("Volledige M31-meting ontbreekt");
    return;
  }
  if (requests.some(i=>m.doReadback[i])) issues.push("Kastverzoek actief op DO11, DO12 of DO14");
  if (m.doReadback[cabinet.DO_ROBOT_POWER] !== !off) issues.push("DO16 wijkt af van de verwachte opdracht");
  if (pairs.some(group=>group.filter(i=>m.di[i]).length > 1)) issues.push("Tegenstrijdige eindstanden");
  if (m.di[inputs.DI_AIR_PRESSURE_OK] !== !end) issues.push(end ? "Drukmelding DI12 nog hoog" : "Drukmelding DI12 ontbreekt");
  if (idle && product && !fixedProduct(m.di,product)) issues.push("Voorraad " + product + " niet bevestigd");
  if (idle || end) {
    const wrong = initialChecks.filter(a=>a.signal !== "DI_AIR_PRESSURE_OK" && m.di[inputs[a.signal]] !== a.value);
    if (wrong.length) issues.push("Controleer ruststand " + wrong.map(a=>"DI"+(inputs[a.signal]+1)).join(", "));
  }
  if ((idle || end) && m.doReadback.slice(0,8).some(Boolean)) issues.push("Procesuitgang nog actief");
  if (end && m.doReadback.some((v,i)=>v && i !== cabinet.DO_ROBOT_POWER)) issues.push("M31 niet in eindstand");
}

// Position names and the expected process bits come from the same
// per-product fixture as the offline VM comparison, never the tour.
const origin = [0,-90,105,0,15,-15];
function checkModel(p, selection, route, r, m, issues) {
  if (p?.source !== source || p.mode !== "stock") issues.push("R2-productbaan niet bevestigd");
  const actual = p?.selection;
  const id = "F" + actual?.filter + "V" + actual?.valve;
  const step = route[(p?.progress ?? 0)-1];
  if (p?.fixed && p.fixed !== selection) issues.push("Andere vaste productkeuze");
  if (!r.running && r.done === 0) return null;
  if (!code(id) || id !== selection || !Number.isInteger(actual.filter) || !Number.isInteger(actual.valve))
    issues.push("Modelproduct wijkt af van de keuze");
  if (!step || !Number.isInteger(p?.progress) || p.total !== route.length || p.number !== step.number
      || p.link !== step.link || p.part !== step.part || p.state !== r.state
      || (r.running && r.state !== step.state) || !Number.isFinite(p.fraction) || p.fraction < 0 || p.fraction > 1)
    issues.push("R2-traject of processtap wijkt af");
  const ref = products[selection]?.samples[p?.progress-1];
  if (!ref || p?.target !== ref[0] || !Array.isArray(p?.jointDegrees)
      || p.jointDegrees.length !== 6 || !Array.from(p.jointDegrees).every(Number.isFinite))
    issues.push("Modeldoel of gewrichtswaarden ontbreken");
  if (ref && r.running && bits(m?.doReadback,16) && bits(m.di,32)) {
    // Stock on unselected dispensers may differ from the single-stock fixture.
    const di = [...Array(14)].map((_,i)=>i+1).concat(15+Number(selection[1]));
    if (selection[3] === "2") di.push(inputs.DI_CHECK_VALVE_2_STOCK_PRESENT);
    if (di.some(i=>m.di[i] !== Boolean(ref[2] & 2**i))
        || m.doReadback.slice(0,8).some((v,i)=>v !== Boolean(ref[3] & 2**i)))
      issues.push("Proces-I/O wijkt af bij R2-stap " + p.progress);
  }
  if (!r.running && (p?.progress !== route.length || p?.fraction !== 1 ||
      !origin.every((q,i)=>Math.abs(q-p?.jointDegrees?.[i]) < 1e-8)))
    issues.push("Terugkeer naar Start niet bevestigd");
  return code(id) ? id : null;
}

// Assess only the supplied GET. Every phase is observational. A successful
// offline run cannot make an action available on the physical installation.
export function n9Production(snapshot, options = {}) {
  const s = snapshot ?? {}, cell = s.cell ?? {}, w = cell.wieland, m = cell.m31;
  const sim = s.mode === "mock" && cell.simulated === true;
  const field = s.mode === "modbus" && cell.simulated === false;
  const mode = sim ? "simulation" : field ? "diagnostic" : "unknown";
  const stock=field && s.product?.program===automaticProgram;
  const product = !stock && code(options?.product) ? options.product : null;
  const target = quantity(options?.target) ? options.target : null;
  const r37=stock || field && isR37(s.controller?.configuredProgram);
  const r36 = r37 || (field && s.controller?.configuredProgram === r36Program);
  const extended = r36 || (sim && s.product?.profile==="R3.6" && !s.product.automatic);
  const program = stock ? automaticProgram : r37 ? s.controller.configuredProgram : r36 ? r36Program : r2Program;
  const recipe = extended ? byProduct(product)?.recipe ?? null : product === firstProduct.id && target === firstProduct.target ? firstProduct.recipe : null;
  const route = product && !r36 ? productRoute({filter:Number(product[1]),valve:Number(product[3])}) : [];
  const sections = {product:[], M31:[], Wieland:[], FAIRINO:[], physical:[]};
  const r = readSample(s);
  const issues = sections.product;
  const saved = aliases(options?.aliasRecord);
  if(program===r37Program && (product!=="F1V1" || target!==1)) issues.push("R3.7 alleen F1V1 × 1");
  if (stock ? !target : !product || !target) issues.push(stock ? "Aantal 1–250 nog onbekend" : "Kies F1–F6, V1–V2 en een geheel aantal 1–250");
  if (s.connected !== true || mode === "unknown") issues.push("Bron ontbreekt of is tegenstrijdig");
  const stoppedAfterPiece=stock && r.stop===true && r.running===false && r.echo===0 && (r.state===30 || r.state===850);
  if (r.target !== target || (!stoppedAfterPiece && r.echo !== target)) issues.push("Aantal HR100 en terugmelding IR103 komen niet overeen");
  if (!stock && (!word(r.recipe) || ((field || extended) && recipe && r.recipe !== recipe))) issues.push("Recept HR102 niet bevestigd");
  if (!bits([r.running,r.complete,r.start,r.stop,r.glue],5) || r.other || r.start && r.stop
      || !word(r.state) || !word(r.heartbeat) || r.comms !== true)
    issues.push("Onvolledige procesmeting of conflicterende opdracht");
  if (r.fault !== false || r.faultCode !== 0 || s.machine?.faultCode !== 0)
    issues.push(r.faultCode === 906 ? "906 · bewegingsopdracht of bewaking onderbroken" : "Processtoring of foutstatus onbekend");
  if (!word(r.done) || r.count !== r.done || r.done > target || r.running !== s.machine?.running
      || r.count !== s.machine?.cycleCount || r.done !== s.machine?.batchDone
      || r.complete !== (r.done === target) || (r.complete && r.running))
    issues.push("Producttellers of batchstatus niet consistent");
  const shutdown = sim && cell.controlledShutdown?.simulated === true ? cell.controlledShutdown.phase : null;
  if (sim && (cell.controlledShutdown && !["cycleComplete","returnsStable","maintenanceEnd"].includes(shutdown)
      || (r.running && shutdown) || r.start || (!r.running && r.stop)
      || s.controller?.cycleStop !== (r.stop ? "running" : null))) issues.push("Onjuist stop- of startbeeld in model");
  if (r.running === false && r.glue !== false) issues.push("Lijm actief buiten de cyclus");
  if (!r36 && r.running === true && !route.some(step=>step.state === r.state))
    issues.push("Processtatus buiten de gekozen route");
  const end = ["returnsStable","maintenanceEnd"].includes(shutdown);
  if (sim && !r.running && r.state !== (r.complete ? 850 : end ? 20 : 30))
    issues.push("R2-ruststatus wijkt af");
  const plc = n9StopStatus(w);
  if (plc.phase !== (end ? "held" : "idle")) sections.Wieland.push(plc.message);
  if (sim && w?.simulated !== true || field && w?.simulated === true) sections.Wieland.push("Afwijkende diagnosebron");
  if (field) {
    if (!recent(m?.measuredAt,s.capturedAt) || !Array.isArray(m.health) || m.health.length !== 4 || [1,0,0,0].some((v,i)=>m.health[i] !== v)
        || cell.commissioning?.identityConfigured !== true) sections.M31.push("Actuele M31-identiteit of modulecontrole ontbreekt");
    if (!recent(w?.measuredAt,s.capturedAt)) sections.Wieland.push("N9-meting ontbreekt of is verlopen");
  }
  checkIO(m, r.done === 0 ? product : null, r.running === false, end, shutdown === "maintenanceEnd", sections.M31);
  const stopped = field && checkController(s,r,sections.FAIRINO,program);
  if (sim && (cell.motionReleased === true || cell.diagnosticOnly === true || cell.busy !== false))
    issues.push("Geen vrije, geïsoleerde simulatie");
  let observedProduct = sim ? checkModel(s.r2,product,route,r,m,issues) : null;
  if (stock && !stopped) {
    if (!target || (!stoppedAfterPiece && s.product.confirmed!==target) || !s.product.hmiFresh || !s.product.luaFresh ||
        s.product.source!=="modbus" || s.controller?.configuredProgram!==automaticProgram)
      issues.push("Wacht op aantal en beide heartbeats");
  } else if (r36 && !stopped) {
    const feedback = s.product;
    if (product && target && feedback?.source==="modbus" && feedback.program===program &&
        feedback.phase==="confirmed" && feedback.hmiFresh===true && feedback.luaFresh===true &&
        feedback.requested===product && feedback.reported===product && feedback.confirmed===product &&
        value(s.inputRegisters, "CELL_ACTIVE_RECIPE", 106)===recipe &&
        !sections.FAIRINO.length && !issues.length) observedProduct = product;
    else issues.push("Wacht op IR106, aantal en beide heartbeats");
  }
  const blocked = sections.physical;
  if (!sim) {
    blocked.push("N9 alleen diagnose · geen fysieke productiestart");
    if (!stock && !recipe) blocked.push("Geen vaste Lua-receptkoppeling voor deze keuze en dit aantal");
    if (!r36) blocked.push("Actief product niet afzonderlijk teruggemeld door Lua");
    if(r37) blocked.push("R3.7 · controle van de volledige baan en fysieke kalibratie open");
    const overlaps=r36 && !r37 && r36Steps[product]?.filter(s=>s.overlap).map(s=>s.overlap.part);
    if (overlaps?.length) blocked.push("R3.6 · overlap in het model bij "+overlaps.join(", "));
    if (r36 && !r37 && r36Steps[product]?.some(step=>step.gapMm<0.20))
      blocked.push("R3.6 · onvoldoende speling bij plaatsen van de keerklep in het model");
    blocked.push(
      "M31-aliassen niet live bewezen" + (saved.matched === null ? "" : " · archief " + saved.matched + "/" + saved.required),
      (r37?"R3.7 diagnose":r36?"R3.6 diagnose":"R2 alleen voorvertoning")+" · actieve Lua-inhoud, punttabel en traject niet fysiek bevestigd",
      "Bewegingsbewaking tijdens PTP niet bewezen · risico op 906");
  }
  const observationIssues = Object.values(sections).filter(a=>a!==blocked).flat();
  const phase = observationIssues.length ? "unknown" : stopped ? "programStopped" : shutdown ||
    (r.running ? r.stop ? "stopPending" : "running" : r.complete ? "batchComplete" : "idle");
  return {mode, product, target, recipe, program, phase, observedProduct, programStopped:stopped,
    batchDone:word(r.done) ? r.done : null, startAllowed:false, motionReleased:false, orderedEnd:false,
    aliases:saved, route:r37 ? {revision:"R3.7",steps:program===r37Program && product!=="F1V1"?null:r36Steps[product]?.length ?? null,previewOnly:true} : r36 ? {revision:"R3.6",steps:r36Steps[product]?.length ?? null,previewOnly:true} : {revision, steps:route.length, previewOnly:true,
      ...(product === firstProduct.id ? {ptp:140,lin:26,distinctPoints:164, gapsMs:gaps.map(([point,ms])=>({point,ms}))} : {})},
    sections, issues:[...observationIssues,...blocked]};
}

// Observe receipts, never commands. Supply the first snapshot AFTER each
// deliberate operation, and each intermediate model checkpoint. A browser
// poll that skipped a step cannot establish execution of a complete path.
// Only the simulator supplies a product identity and a verified shutdown
// sequence. Physical status stays diagnostic even for a perfect register set.
export class N9ProductionTransaction {
  #options;
  #last;
  #changed;
  #failure;
  constructor({product, target} = {}) {
    this.#options = {product, target};
  }
  invalidate(reason = "Productwaarneming onderbroken") {
    this.#failure ??= reason;
    return {phase:"unknown", issues:[this.#failure], startAllowed:false, motionReleased:false,
      orderedEnd:false, programStopped:false};
  }
  observe(snapshot, {session, at, event} = {}) {
    if (this.#failure) return this.invalidate();
    const assessment = n9Production(snapshot,this.#options);
    if (assessment.mode !== "simulation" || assessment.issues.length)
      return this.invalidate(assessment.issues[0] ?? "Onvoldoende bewijs van het actieve product");
    const {phase, batchDone:done, target, route, observedProduct} = assessment;
    const {wieland:w} = snapshot.cell;
    const {progress, fraction} = snapshot.r2;
    const {heartbeat, recipe} = readSample(snapshot);
    const prev = this.#last;
    const fail = () => this.invalidate("Niet-aansluitende product- of stopvolgorde");
    if (typeof session !== "string" || !session.trim() || !Number.isFinite(at) || at < 0 ||
        prev && (prev.session !== session || at <= prev.at || at-prev.at >= maxAge
          || prev.counter !== w.eventCounter || prev.recipe !== recipe)) return fail();
    if (!prev || heartbeat !== prev.heartbeat) this.#changed = at;
    if (at-this.#changed >= robotSampleLifetime) return this.invalidate("Modelheartbeat verlopen");

    if (!prev) {
      if (event || phase !== "idle" || done !== 0 || snapshot.cell.startAllowed !== true) return fail();
    } else if (prev.phase === "idle") {
      if (event === "start") {
        if (phase !== "running" || done !== 0 || progress !== 1) return fail();
      } else if (event || phase !== "idle" || done !== 0 || snapshot.cell.startAllowed !== true) return fail();
    } else if (prev.phase === "running" || prev.phase === "stopPending") {
      const asking = event === "stopAfterCycle" && prev.phase === "running";
      if (event && !asking) return fail();
      const pending = asking || prev.phase === "stopPending";
      if (done === prev.done) {
        if (phase !== (pending ? "stopPending" : "running")
            || (progress !== prev.progress && progress !== prev.progress+1)
            || (progress === prev.progress && fraction < prev.fraction)) return fail();
      } else {
        if (prev.progress !== route.steps || done !== prev.done+1 || asking) return fail();
        if (pending) {
          if (phase !== "cycleComplete") return fail();
        } else if (done === target) {
          if (phase !== "batchComplete") return fail();
        } else if (phase !== "running" || progress !== 1) return fail();
      }
    } else {
      const transition = {
        batchComplete:["stopAfterCycle","cycleComplete"],
        cycleComplete:["programStop","returnsStable"],
        returnsStable:["powerOff","maintenanceEnd"],
      }[prev.phase];
      if (prev.phase === "maintenanceEnd" || done !== prev.done || progress !== prev.progress
          || (event === undefined ? phase !== prev.phase
            : !transition || transition[0] !== event || transition[1] !== phase)) return fail();
    }
    this.#last = {session, at, phase, done, progress, fraction, heartbeat, recipe, counter:w.eventCounter};
    return {phase, mode:"simulation", issues:[], observedProduct, batchDone:done, target,
      startAllowed:false, motionReleased:false, programStopped:["returnsStable","maintenanceEnd"].includes(phase),
      orderedEnd:phase === "maintenanceEnd"};
  }
}
