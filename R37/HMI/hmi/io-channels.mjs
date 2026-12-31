import { cabinet as C, inputs as I, outputs as O } from "./m31-map.generated.mjs";

const el = id => document.getElementById(id);
const names = {
  DI_CHECK_VALVE_PICK_PRESENT: "Keerklep 1 op pakpositie",
  DI_GRIPPER_OPEN: "Grijper open",
  DI_GRIPPER_FILTER_POSITION: "Grijper in filterstand",
  DI_GRIPPER_CHECK_VALVE_POSITION: "Grijper in keerklepstand",
  DI_FILTER_CLAMP_OPEN: "Klem open", DI_FILTER_CLAMP_CLOSED: "Klem dicht",
  DI_PRESS_HOME: "Pers thuis", DI_PRESS_INSERTED: "Pers ingedrukt",
  DI_CHECK_VALVE_GATE_OPEN: "Schuif 1 open", DI_CHECK_VALVE_GATE_CLOSED: "Schuif 1 dicht",
  DI_AIR_PRESSURE_OK: "Toevoerdruk · vóór ventiel", DI_DRYING_POSITION_OCCUPIED: "Droogpositie bezet · DI13",
  DI_CHECK_VALVE_2_GATE_OPEN: "Schuif 2 open", DI_CHECK_VALVE_2_GATE_CLOSED: "Schuif 2 dicht",
  DI_CHECK_VALVE_2_STOCK_PRESENT: "Voorraad keerklep 2",
  DO_GRIPPER_CLOSE: "Grijper sluiten", DO_CLAMP_CLOSE: "Filter klemmen",
  DO_CHECK_VALVE_2_FEED: "Keerklep 2 aanvoeren", DO_CHECK_VALVE_FEED: "Keerklep 1 aanvoeren",
  DO_CHECK_VALVE_PRESS: "Keerklep aandrukken", DO_GLUE_TRIGGER: "Lijm doseren",
  DO_LAMP_BLUE: "Lamp blauw", DO_LAMP_GREEN: "Lamp groen", DO_LAMP_ORANGE: "Lamp geel", DO_LAMP_RED: "Lamp rood",
  DO_ACCESS_REQUEST: "Toegang aanvragen", DO_NEW_START: "Nieuwe start",
  DO_MONITORED_RESET: "Bewaakte reset", DO_ROBOT_POWER: "Voedingsrelais robot",
};
for (let n = 1; n <= 6; n++) names["DI_FILTER_DISPENSER_" + n + "_PRESENT"] = "Voorraad filter " + n;

export function node(tag, label, parent) {
  const child = document.createElement(tag);
  child.textContent = label;
  parent.append(child);
  return child;
}

export function bit(target, value) {
  target.textContent = value === true ? "1" : value === false ? "0" : "—";
  target.dataset.bit = String(value);
}

export const rows = [];
for (const [title, table, offset, output] of [
  ["M31 · Ingangen host", I, 0, false], ["M31 · Ingangen uitbreiding", I, 16, false],
  ["M31 · Spoelen teruggelezen", { ...O, ...C }, 0, true],
]) {
  const panel = node("section", "", el("cellChannels"));
  panel.className = "panel";
  node("h2", title, panel);
  for (let n = 0; n < 16; n++) {
    const addr = offset + n;
    const signal = Object.keys(table).find(k => table[k] === addr);
    const row = node("div", "", panel);
    row.title = (signal || "Vrij") + " · Modbus " + addr;
    row.className = "channel" + (Object.hasOwn(C, signal) ? " cabinet" : "");
    node("span", (output ? "DO" : "DI") + (n + 1), row);
    node("small", "@" + addr, row);
    node("span", names[signal] || (!output && addr === 0 ? "Gereserveerd" : "Vrij"), row);
    rows.push({ target: node("b", "—", row), addr, output, signal, row, label: names[signal] });
  }
}

let previous;
const history = el("ioHistory");
el("ioClear").onclick = () => history.replaceChildren();

export function recordChange(ms, label, from, to) {
  const entry = document.createElement("li");
  const time = new Date(ms ?? Date.now()).toLocaleTimeString("nl-NL", { hour12: false });
  entry.textContent = time + "   " + label + "   " + Number(from) + " → " + Number(to);
  history.prepend(entry);
  if (history.childElementCount > 64) history.lastChild.remove();
}

export function renderChannels(m) {
  const ok = m?.connected && m.di?.length === 32 && m.doReadback?.length === 16;
  const bits = ok ? m.di.concat(m.doReadback) : [];
  rows.forEach(({ target, addr, output, label, row }, i) => {
    bit(target, bits[i]);
    if (ok && previous && previous[i] !== bits[i]) {
      const bank = output ? "DO" : addr < 16 ? "Host DI" : "Uitbreiding DI";
      recordChange(m.measuredAt, bank + (addr % 16 + 1) + " · " + (label || "Vrij / gereserveerd"), previous[i], bits[i]);
      row.classList.remove("changed");
      void row.offsetWidth;
      row.classList.add("changed");
    }
  });
  previous = ok ? bits : undefined;
}
