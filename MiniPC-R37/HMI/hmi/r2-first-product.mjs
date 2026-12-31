import { inputs, outputs, cabinet } from "./m31-map.generated.mjs";
import { initialChecks } from "./r2-cycle.mjs";
import { eiStartupIssue, n7DiagnosticCrc } from "./cell-io.mjs";
import { stopDiagnosticProfile } from "./wieland-profile.mjs";

import { firstProduct, r2Program } from "./n9-production.mjs";
export { firstProduct, r2Program, fixedProduct, n9Production, N9ProductionTransaction } from "./n9-production.mjs";

// Evaluate the existing samples only. A matching pair of values does not
// establish a physical contact, an accepted reset or a safety permission.
const bits = (array, size) => Array.isArray(array) && array.length === size
  && Array.from(array).every(value => typeof value === "boolean");

function powerReason(cell) {
  const { commissioning: cfg, m31: m, wieland: w } = cell;
  if (!m?.connected) return "Geen actuele M31-meting";
  if (cell.power?.code !== "off") return cell.power?.text || "Voedingsstatus onbekend";
  if (cell.diagnosticOnly) return "Alleen diagnose · K1-bediening uitgeschakeld";
  if (cell.firstPower) return cell.firstPower.ticket && !cell.powerAllowed
    ? "K1 geblokkeerd · controleer de HMI-stop en kastvoorwaarden" : cell.firstPower.message;
  if (cell.resetFirst) {
    if (cell.resetFault) return "Resetpuls onbevestigd · controleer DO14 en I7 ter plaatse";
    if (cell.resetFirst.ticket && !cell.powerAllowed && !cell.resetAllowed) return "Controleer HMI-stop en kastvoorwaarden";
    return cell.resetFirst.message;
  }
  if (cell.powerAllowed) return "Robotvoeding aan is beschikbaar";
  if (cfg?.cabinet === false && cfg.power === false) return "Kastbediening en K1 staan uit in de HMI-configuratie";
  if (cfg?.cabinet === false) return "Kastbediening staat uit in de HMI-configuratie";
  if (cfg?.power === false) return "K1 staat uit in de HMI-configuratie";
  if (cfg?.identityConfigured === false) return "M31-identiteit ontbreekt";
  if (!w?.connected) return "Geen actuele Wieland-meting";
  if (cell.resetFault) return "Terugmelding resetpuls ontbreekt";
  if (w.fault) return "Wieland meldt een storing";
  if (w.access || w.unlockCommand) return "Toegangsaanvraag of ontgrendeling actief";
  if (!w.activeLocked || !w.passiveClosed) return "S1 of S2 niet bevestigd";
  if (w.si || w.act) return "Wieland SI of ACT actief";
  if (w.resetInput) return "Wieland I7 actief";
  const eiIssue = eiStartupIssue(w);
  if (eiIssue) return eiIssue;
  const requests = [cabinet.DO_ACCESS_REQUEST,cabinet.DO_NEW_START,cabinet.DO_MONITORED_RESET];
  const active = m.doReadback?.flatMap((b,i) => b && (i < 8 || requests.includes(i)) ? ["DO"+(i+1)] : []);
  return active?.length ? "M31 actief · " + active.join(", ") : "K1 niet beschikbaar";
}

function connections(snapshot, m, w) {
  const links = [];
  function pair(label, sent, received) {
    const known = typeof sent === "boolean" && typeof received === "boolean";
    links.push({ label, sent: sent ?? null, received: received ?? null,
      different: known ? sent !== received : null });
  }
  const raw = w?.inputWord;
  const word = Number.isInteger(raw) && raw >= 0 && raw <= 65535;
  const coils = m?.doReadback;
  pair("Toegang · DO11 → I8", coils?.[cabinet.DO_ACCESS_REQUEST], w?.access);
  pair("Reset · DO14 → I7", coils?.[cabinet.DO_MONITORED_RESET], w?.resetInput);
  pair("Start · DO12 → I9", coils?.[cabinet.DO_NEW_START], word ? Boolean(raw & 256) : null);
  const c = snapshot.controller;
  const active = snapshot.connected === true && c?.rpcConnected === true && c.programState === 2
    && c.programMatches === true && c.expectedProgram === r2Program && c.luaHeartbeatFresh === true;
  const value = name => {
    const result = active ? snapshot.discreteInputs?.find(d => d.name === name)?.value : null;
    return typeof result === "boolean" ? result : null;
  };
  const comms = value("CELL_COMMS_OK");
  const feedback = name => comms === true ? value(name) : null;
  pair("Lijm · DO8 → Lua", coils?.[outputs.DO_GLUE_TRIGGER], feedback("CELL_GLUE_ACTIVE"));
  pair("Klem · DI7 → Lua", m?.di[inputs.DI_FILTER_CLAMP_CLOSED], feedback("CELL_CLAMP_CLOSED"));
  pair("Grijper · DI4 of DI5 → Lua", m && (m.di[inputs.DI_GRIPPER_FILTER_POSITION]
    || m.di[inputs.DI_GRIPPER_CHECK_VALVE_POSITION]), feedback("CELL_GRIPPER_OK"));
  return { links, comms, powerReason: powerReason(snapshot.cell) };
}

// Inspect the existing bridge sample. Nothing here may grant a permission,
// load a program or infer actuator position from the output coil image.
export function firstProductStatus(snapshot) {
  if (snapshot?.mode !== "modbus") return null;
  const { cell, controller } = snapshot;
  const { m31: m, wieland: w } = cell;
  const sections = { M31: [], Wieland: [], FAIRINO: [] };
  let issues = sections.M31;
  const validM31 = m?.connected === true && Number.isFinite(m.measuredAt) && bits(m.di,32) && bits(m.doReadback,16);
  const validN7 = w?.connected === true && w.crc === n7DiagnosticCrc;
  const profile = w?.connected === true && stopDiagnosticProfile(w.crc);
  const feedback = connections(snapshot, validM31 ? m : null, validN7 || profile ? w : null);
  if (!validM31) {
    issues.push("M31-meting ontbreekt");
  } else if (snapshot.machine?.running !== true) {
    if (!m.di[inputs.DI_FILTER_DISPENSER_1_PRESENT]) issues.push("Filter 1 ontbreekt op uitbreiding DI1");
    if (!m.di[inputs.DI_CHECK_VALVE_PICK_PRESENT]) issues.push("Keerklep 1 niet op pakpositie DI2");
    if (!m.di[inputs.DI_AIR_PRESSURE_OK]) issues.push("Geen drukmelding DI12");
    if (!m.di[inputs.DI_PRESS_HOME] || m.di[inputs.DI_PRESS_INSERTED]) issues.push("Pers niet thuis gemeld op DI8/9");
    const remaining = initialChecks.filter(a => !["DI_PRESS_HOME","DI_PRESS_INSERTED","DI_AIR_PRESSURE_OK"].includes(a.signal));
    const missing = remaining.filter(a => m.di[inputs[a.signal]] !== a.value)
      .map(a => "DI" + (inputs[a.signal] + 1) + "=" + Number(a.value));
    for (const address of [inputs.DI_GRIPPER_FILTER_POSITION, inputs.DI_GRIPPER_CHECK_VALVE_POSITION]) {
      if (m.di[address]) missing.push("DI" + (address + 1) + "=0");
    }
    if (missing.length) issues.push("Verwachte beginstand " + missing.join(", "));
    const high = Object.values(outputs).filter(i => i < 8 && m.doReadback[i]);
    if (high.length) issues.push("Procesuitgang actief " + high.map(i=>"DO"+(i+1)).join(", "));
    if (!m.doReadback[cabinet.DO_ROBOT_POWER]) issues.push("K1 niet aangestuurd");
    if ([cabinet.DO_ACCESS_REQUEST,cabinet.DO_NEW_START,cabinet.DO_MONITORED_RESET].some(i=>m.doReadback[i])) {
      issues.push("Kastverzoek actief");
    }
  }
  issues = sections.Wieland;
  if (profile) issues.push(profile + " · alleen diagnose. Productie niet vrijgegeven.");
  if (!validN7 && !profile) issues.push("Geen actuele N7-meting");
  else {
    if (!w.activeLocked || !w.passiveClosed) issues.push("Deurmelding ontbreekt " +
      [!w.activeLocked && "S1", !w.passiveClosed && "S2"].filter(Boolean).join(", "));
    if (w.s0Ok !== true) issues.push("S0 niet vrij gemeld");
    if (w.fault !== false) issues.push("Wieland niet foutvrij gemeld");
    if (w.access !== false || w.unlockCommand !== false) issues.push("I8 of KU niet laag bevestigd");
    if (w.resetRequired === true) issues.push("Wieland meldt reset nodig");
    if (w.resetReleased !== true) issues.push("Resetvrijgave [4] ontbreekt");
    if (w.startLowSeen !== true) issues.push("Start laag gezien [5] ontbreekt");
    if (!Number.isInteger(w.inputWord) || w.inputWord < 0 || w.inputWord > 65535) {
      issues.push("Ingangswoord 1102 ontbreekt");
    } else {
      for (const [i, label] of ["S0","S1","S2"].entries()) {
        if (!(w.inputWord & (2 << (i*2)))) issues.push("Paarfout " + label);
      }
      if (w.inputWord & 256) issues.push("I9 nu hoog");
    }
    const low = ["ei","si","act"].filter(k => w[k] !== true);
    if (low.length) issues.push("Wieland niet actief · " + low.join(", ").toUpperCase());
  }
  issues = sections.FAIRINO;
  const online = snapshot.connected === true && controller?.rpcConnected === true;
  if (!online) issues.push(snapshot.connected ? "FAIRINO RPC ontbreekt"
    : controller?.rpcConnected ? "FAIRINO Modbus ontbreekt" : "FAIRINO offline");
  else {
    if (controller.programMatches !== true || controller.programState !== 2 || !controller.luaHeartbeatFresh
        || controller.expectedProgram !== r2Program) {
      issues.push("Actief R2-programma niet bevestigd");
    }
    const read = name => snapshot.holdingRegisters?.find(r => r.name === name)?.value;
    if (read("HMI_RECIPE") !== firstProduct.recipe || read("HMI_BATCH_TARGET") !== firstProduct.target) {
      issues.push("Recept 11 en batch 1 niet teruggelezen");
    }
  }
  const configured = controller?.configuredProgram ?? controller?.expectedProgram;
  if (configured !== r2Program) {
    issues.push("Ingesteld programma wijkt af van R2 · " + (configured || "onbekend"));
  }
  if (feedback.comms === false) issues.push("Lua ontvangt geen volledige M31-meting");
  if (cell.motionReleased !== true) issues.push("Fysieke beweging niet vrijgegeven");
  return { ...firstProduct, ...feedback, sections, issues: Object.values(sections).flat() };
}
