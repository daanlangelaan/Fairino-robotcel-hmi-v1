// Calculation 5, SolidWorks R1 sync R2. This is a coverage run, not 6 complete products.
// The simulator, route importer and Lua build consume the same ordered checkpoints.
import { inputs as I, outputs as O } from "./m31-map.generated.mjs";

export const revision = 29;
const step = (state, label, before = [], after = []) => ({ state, label, before, after });
const check = (signal, value = true) => ({ signal, value });
const write = (output, value) => ({ output, value });
const simulated = event => ({ event });
const pair = (prefix, open) => [check(prefix + "_OPEN", open), check(prefix + "_CLOSED", !open)];
const clamp = closed => [
  write("DO_CLAMP_CLOSE", closed), ...pair("DI_FILTER_CLAMP", !closed),
];
const grip = product => [
  write("DO_GRIPPER_CLOSE", product !== "open"),
  check("DI_GRIPPER_OPEN", product === "open"),
  check("DI_GRIPPER_FILTER_POSITION", product === "filter"),
  check("DI_GRIPPER_CHECK_VALVE_POSITION", product === "valve"),
];
const press = inserted => [check("DI_PRESS_HOME", !inserted), check("DI_PRESS_INSERTED", inserted)];
const dry = occupied => check("DI_DRYING_POSITION_OCCUPIED", occupied);
const steps = [];
for (let n = 1; n <= 6; n++) {
  const name = "Filter " + n + " · ";
  const present = check("DI_FILTER_DISPENSER_" + n + "_PRESENT");
  steps.push(
    step(40, name + "naar magazijn", [], n > 1 ? [
      ...clamp(true), ...clamp(false), simulated("Klem leegmaken voor volgend filter"),
    ] : []),
    step(50, name + "hendel uitlijnen"),
    step(50, name + "hendel indrukken"),
    step(50, name + "hendel loslaten", [], [present]),
    step(60, name + "oppakken", [present, check("DI_GRIPPER_OPEN")], grip("filter")),
  );
  if (n === 6) steps.push(step(60, name + "vrijloop", [check("DI_GRIPPER_FILTER_POSITION")]));
  steps.push(step(70, name + "in klem", [check("DI_GRIPPER_FILTER_POSITION"),
    ...pair("DI_FILTER_CLAMP", true), ...press(false)], grip("open")));
}

for (const n of [1, 2]) {
  const valve = "Keerklep " + n + " · ";
  const queue = "Droogrij " + n + " · ";
  const gate = n === 1 ? "DI_CHECK_VALVE_GATE" : "DI_CHECK_VALVE_2_GATE";
  const feed = n === 1 ? "DO_CHECK_VALVE_FEED" : "DO_CHECK_VALVE_2_FEED";
  const prepare = [
    ...(n === 1 ? [] : [simulated("Nieuw filter in klem voor keerklep 2"), check("DI_CHECK_VALVE_2_STOCK_PRESENT")]),
    ...press(false), check("DI_GRIPPER_OPEN"), ...pair(gate, false),
    write(feed, true), ...pair(gate, true),
    ...(n === 1 ? [check("DI_CHECK_VALVE_PICK_PRESENT")] : []),
  ];
  steps.push(
    step(90, valve + "aanvoeren en pakken", prepare, [...clamp(true), ...grip("valve")]),
    step(100, valve + "neerleggen", [check("DI_GRIPPER_CHECK_VALVE_POSITION")],
      [write(feed, false), ...pair(gate, false), ...grip("open")]),
    step(100, valve + "boven hergrip"),
    step(100, valve + "dalen"),
    step(100, valve + "herpakken", [check("DI_GRIPPER_OPEN")], grip("valve")),
    step(100, valve + "lichten", [check("DI_GRIPPER_CHECK_VALVE_POSITION")]),
    step(110, valve + "naar lijmpen"),
    step(110, valve + "lijmen", [check("DI_GRIPPER_CHECK_VALVE_POSITION"), write("DO_GLUE_TRIGGER", true)],
      [write("DO_GLUE_TRIGGER", false)]),
    step(120, valve + "boven filter", [...press(false), ...pair("DI_FILTER_CLAMP", false)]),
    step(120, valve + "plaatsen", [check("DI_GRIPPER_CHECK_VALVE_POSITION")], grip("open")),
    step(120, valve + "grijper vrij", [check("DI_GRIPPER_OPEN")]),
    step(130, valve + "pers indraaien", [...press(false), ...pair("DI_FILTER_CLAMP", false),
      write("DO_CHECK_VALVE_PRESS", true)]),
    step(130, valve + "aandrukken", [], press(true)),
    step(130, valve + "pers lichten", [write("DO_CHECK_VALVE_PRESS", false)]),
    step(130, valve + "pers parkeren", [], press(false)),
    step(150, valve + "boven product", press(false)),
    step(150, valve + "product grijpen", [...press(false), ...pair("DI_FILTER_CLAMP", false)], grip("filter")),
    step(140, valve + "vrij van klemlip", [check("DI_GRIPPER_FILTER_POSITION"), ...clamp(false)]),
    step(150, valve + "uit klem", [...pair("DI_FILTER_CLAMP", true), check("DI_GRIPPER_FILTER_POSITION")]),
    step(160, queue + "voor invoer", [dry(false)]),
    step(160, queue + "zijdelings invoeren", [dry(false), check("DI_GRIPPER_FILTER_POSITION")]),
    step(160, queue + "loslaten", [], [...grip("open"), dry(true)]),
    step(160, queue + "grijper lichten", [check("DI_GRIPPER_OPEN")]),
    step(170, queue + "uitlijnen"),
    step(170, queue + "duwcontact"),
    step(170, queue + "52 mm doorschuiven", [dry(true)]),
    step(170, queue + "oudste filter afvoeren", [], [dry(false)]),
    step(170, queue + "terugtrekken"),
  );
}
steps.push(step(180, "Terug naar start", [check("DI_GRIPPER_OPEN"), ...press(false)]));

export const initialChecks = [
  check("DI_AIR_PRESSURE_OK"), ...press(false), check("DI_GRIPPER_OPEN"),
  ...pair("DI_FILTER_CLAMP", true), ...pair("DI_CHECK_VALVE_GATE", false),
  ...pair("DI_CHECK_VALVE_2_GATE", false), dry(false),
];

export const pairs = [
  [I.DI_GRIPPER_OPEN, I.DI_GRIPPER_FILTER_POSITION, I.DI_GRIPPER_CHECK_VALVE_POSITION],
  [I.DI_FILTER_CLAMP_OPEN, I.DI_FILTER_CLAMP_CLOSED], [I.DI_PRESS_HOME, I.DI_PRESS_INSERTED],
  [I.DI_CHECK_VALVE_GATE_OPEN, I.DI_CHECK_VALVE_GATE_CLOSED],
  [I.DI_CHECK_VALVE_2_GATE_OPEN, I.DI_CHECK_VALVE_2_GATE_CLOSED],
];
export const cycle = steps.map((s, i) => ({ ...s, number: i + 1 }));
if (cycle.length !== 94) throw new Error("Onvolledige R2-cyclus");
for (const { before, after } of cycle) {
  for (const action of [...before, ...after]) {
    if ((action.signal && !Object.hasOwn(I, action.signal)) || (action.output && !Object.hasOwn(O, action.output))) {
      throw new Error("Onbekend R2-signaal: " + JSON.stringify(action));
    }
  }
}

// A production batch counts single assemblies. Selection is latched until the
// product has cleared the drying row. DI2 senses the pickup, DI16 the stock.
export function selectStock(di, previous = {}) {
  if (!Array.isArray(di) || di.length !== 32 || Array.from(di).some(bit => typeof bit !== "boolean")) return null;
  const next = (slots, last = 0) => {
    for (let i = 0; i < slots.length; i++) {
      const index = (last + i) % slots.length;
      if (di[slots[index]]) return index + 1;
    }
  };
  const filter = next(Array.from({ length: 6 }, (_, i) => I["DI_FILTER_DISPENSER_" + (i + 1) + "_PRESENT"]), previous.filter);
  const valve = next([I.DI_CHECK_VALVE_PICK_PRESENT, I.DI_CHECK_VALVE_2_STOCK_PRESENT], previous.valve);
  return filter && valve ? { filter, valve } : null;
}

// A missing link is explicit even in a dry run. Never reverse a path or join
// by distance: the held product, fixture and approach side matter.
export function productRoute({ filter, valve }) {
  if (!Number.isInteger(filter) || filter < 1 || filter > 6 || ![1, 2].includes(valve)) {
    throw new Error("Ongeldige stationkeuze");
  }
  const first = (filter - 1) * 6;
  const pick = cycle.slice(first, filter === 6 ? 37 : first + 6);
  const assemble = cycle.slice(valve === 1 ? 37 : 65, valve === 1 ? 65 : 94);

  // The R2 test tour clears five filters and reloads a separate assembly.
  // Never bring these substitutions into an actual one-product recipe.
  pick[0] = { ...pick[0], after: [] };
  if (filter !== 1) pick[0].link = "F" + filter;
  const side = filter <= 3 ? 1 : 2;
  const link = "C" + side + "V" + valve;
  const pickValve = assemble[0];
  const withdrawal = {
    ...step(80, "Grijper terugtrekken en klem sluiten", [check("DI_GRIPPER_OPEN")], clamp(true)),
    number: pickValve.number, link, part: "withdraw",
  };
  assemble[0] = {
    ...pickValve, link, part: "approach",
    before: [...pair("DI_FILTER_CLAMP", false),
      ...(valve === 1 ? [check("DI_CHECK_VALVE_PICK_PRESENT")] : []),
      ...pickValve.before.filter(a => !a.event)],
    after: [...(valve === 1 ? [check("DI_CHECK_VALVE_PICK_PRESENT")] : []), ...grip("valve")],
  };
  assemble.unshift(withdrawal);
  // The importer verifies that steps 57–65 and 85–93 have identical joint paths.
  if (valve === 1) assemble.push(cycle.at(-1));
  return [...pick, ...assemble];
}
