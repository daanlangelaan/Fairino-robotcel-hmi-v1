import { renderChannels, node } from "./io-channels.mjs";
import { cabinet as C, inputs as I } from "./m31-map.generated.mjs";
const el = id => document.getElementById(id);
const clock = ms => new Date(ms).toLocaleTimeString("nl-NL",{ hour12: false });
const cards = [
  ["Robotvoeding · DO16 → K1", C.DO_ROBOT_POWER], ["Toegangsaanvraag · DO11 → I8", C.DO_ACCESS_REQUEST],
  ["Nieuwe start · DO12 → I9", C.DO_NEW_START], ["Reset · DO14 → K3 → I7", C.DO_MONITORED_RESET],
].map(([label, port]) => {
  const card = node("div", label, el("ioSummary"));
  return { port, value: node("b", "—", card) };
});

el("ioRead").onclick = async () => {
  const result = el("ioResult");
  el("ioRead").disabled = true;
  result.textContent = "Programmadiagnose opvragen…";
  result.dataset.warning = "false";
  try {
    const response = await fetch("/api/diagnosis", {
      headers: { "X-IO-Diagnosis": "read" }, cache: "no-store", signal: AbortSignal.timeout(6000),
    });
    if (!response.ok) throw new Error();
    const { measuredAt, robot, gateway } = await response.json();
    const state = ({1:"gestopt", 2:"actief", 3:"gepauzeerd"})[robot.state] || "onbekend";
    result.dataset.warning = String(robot.state !== 1);
    result.textContent = "Momentopname " + new Date(measuredAt).toLocaleString("nl-NL") +
      " · FAIRINO " + robot.host + " · programmastatus " + state + " · " +
      (robot.program === null ? "programmanaam onbekend" : robot.program || "geen programma geladen") +
      "\nWieland " + gateway.host + ":" + gateway.port +
      (gateway.tcp ? " · TCP bereikbaar" : " · geen TCP-verbinding") + " · deurstatus onbekend";
  } catch {
    result.textContent = "Uitlezen mislukt. Programmastatus en deurstatus onbekend.";
    result.dataset.warning = "true";
  } finally {
    el("ioRead").disabled = false;
  }
};

let stale;
function render(data) {
  const m = data?.m31;
  if (data?.canCheck) el("ioCheck").hidden = false;
  const ok = m?.connected && !data.simulated && m.di?.length === 32 && m.doReadback?.length === 16;
  const bits = ok ? m.di.concat(m.doReadback) : [];
  el("ioDevice").textContent = ok
    ? "M31 · " + m.host + " · " + (m.mac ?? "Identiteit onbekend") + " · 32 DI / 16 DO"
    : m?.error || "Geen actuele gegevens";
  el("ioStatus").textContent = ok ? "Live · M31" : "Geen meting";
  el("ioStatus").className = "status-pill " + (ok ? "status-running" : "status-fault");
  el("ioTime").textContent = ok ? clock(m.measuredAt) : "—";
  for (const {port, value} of cards) {
    value.textContent = ok ? (m.doReadback[port] ? "Opdracht hoog" : "Opdracht laag") : "—";
    value.dataset.bit = String(bits[32 + port]);
  }
  renderChannels(ok ? m : null);
  const notes = [];
  if (ok && !m.di[I.DI_AIR_PRESSURE_OK]) notes.push("DI12 laag · toevoerdruk niet bevestigd.");
  if (ok && (m.doReadback[C.DO_NEW_START] || m.doReadback[C.DO_MONITORED_RESET])) notes.push("Start of reset staat hoog.");
  if (!data?.wieland?.connected) notes.push("Geen bevestigde Wieland-diagnose.");
  if (data?.readOnly) notes.push("Dit scherm kan geen uitgangen schakelen.");
  notes.push("Een spoelstand bewijst geen netspanning of ontgrendelde deur.");
  el("ioWarning").textContent = notes.join(" ");
}

async function refresh() {
  try {
    const response = await fetch("/api/field", {cache:"no-store", signal: AbortSignal.timeout(1000)});
    if (!response.ok) throw new Error();
    const data = await response.json();
    clearTimeout(stale);
    render(data);
    stale = setTimeout(() => render(null), 1500);
  } catch {
    render(null);
  } finally {
    setTimeout(refresh, 300);
  }
}
refresh();
