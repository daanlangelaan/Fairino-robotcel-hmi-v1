// Local file comparison only. No WebApp calls, storage or permission changes.
// Use file.text() for the unrounded decimal values and duplicate-key checks.
import {rows, byRoute} from "./teach-reference.generated.mjs";

const names = new Set(rows.map(r => r.name));
const members = Object.entries(byRoute);
const routesByPoint = Object.freeze(Object.fromEntries(rows.map(({name}) => [
  name, Object.freeze(members.filter(([,points]) => points.includes(name)).map(([id]) => id)),
])));

function pointRows(input) {
  const values = Array.isArray(input) ? input : Object.entries(input ?? {}).map(([key,row]) => {
    if (row?.name !== key) throw Error("Sleutel en puntnaam komen niet overeen.");
    return row;
  });
  const result = new Map();
  for (const row of values) {
    if (typeof row?.name !== "string" || !row.name.trim() || row.name !== row.name.trim())
      throw Error("Ongeldige puntnaam in de export.");
    if (result.has(row.name)) throw Error("Dubbele puntnaam in de export.");
    result.set(row.name,row);
  }
  result.delete("CurrentPos");
  if (!result.size) throw Error("Geen vaste punten in de export.");
  return result;
}

function readText(text) {
  if (text.length > 16 * 1024 * 1024) throw Error("De export is te groot.");
  text = text.replace(/^\uFEFF/, "");
  let parsed;
  try { parsed = JSON.parse(text); }
  catch { throw Error("Kies een geldige get_points JSON-export."); }
  pointRows(parsed); // Check structure and names before preserving numeric tokens.
  // JSON.parse alone silently rounds long numbers and keeps only the last
  // occurrence of each key. The grammar has already been checked above.
  const scopes = [];
  const exact = text.replace(/"(?:\\.|[^"\\])*"(?:\s*:)?|[{}]|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/g, token => {
    if (token === "{") scopes.push(new Set());
    else if (token === "}") scopes.pop();
    else if (token.endsWith(":")) {
      const field = JSON.parse(token.slice(0,-1));
      const keys = scopes.at(-1);
      if (keys.has(field)) throw Error("Dubbele JSON-sleutel in de export.");
      keys.add(field);
    } else if (!token.startsWith('"')) return JSON.stringify(token);
    return token;
  });
  return JSON.parse(exact);
}

// As in vergelijk_fr5.py, compare exact decimals, including metadata and E1–4.
// Leading/trailing zeros and exponent notation do not change the value.
function decimal(value) {
  if (typeof value !== "string" && typeof value !== "number") return null;
  const s = String(value);
  if (s.length > 80) return null;
  const parts = /^([+-]?)(?:(\d+)(?:\.(\d*))?|\.(\d+))(?:[eE]([+-]?\d{1,4}))?$/.exec(s);
  if (!parts) return null;
  const fraction = parts[3] ?? parts[4] ?? "";
  const digits = ((parts[2] ?? "") + fraction).replace(/^0+/, "");
  if (!digits) return "0";
  const significant = digits.replace(/0+$/, "");
  const exponent = Number(parts[5] ?? 0) - fraction.length + digits.length - significant.length;
  return (parts[1] === "-" ? "-" : "") + significant + "e" + exponent;
}

export function comparePoints(json) {
  const actual = pointRows(typeof json === "string" ? readText(json) : json);
  const missing = [], changes = [], changedFields = {};
  const extra = Array.from(actual.keys()).filter(name => !names.has(name)).sort();
  const matched = new Set();
  for (const ref of rows) {
    const point = ref.name, got = actual.get(point);
    if (!got) { missing.push(point); continue; }
    const fields = [];
    for (const field of new Set([...Object.keys(ref),...Object.keys(got)])) {
      if (field === "name") continue;
      const before = Object.hasOwn(ref,field) ? ref[field] : null;
      const after = Object.hasOwn(got,field) ? got[field] : null;
      if (before === null || decimal(before) !== decimal(after))
        fields.push({field,before,after:typeof after === "object" ? null : after});
    }
    if (fields.length) {
      changes.push({point,fields,routes:routesByPoint[point]});
      changedFields[point] = fields.map(f => f.field).sort();
    } else matched.add(point);
  }
  const routeTargets = rows.filter(r => routesByPoint[r.name].length);
  const routes = Object.fromEntries(members.map(([id,points]) => [id, {
    required:points.length, matched:points.filter(name => matched.has(name)).length,
  }]));
  return {
    required:rows.length, matched:matched.size, missing, extra, changedFields, changes,
    routePoints:routeTargets.length, routeMatches:routeTargets.filter(r => matched.has(r.name)).length,
    routes, routesByPoint, affectedRoutes:Object.keys(routes).filter(k => routes[k].required !== routes[k].matched),
    match:matched.size === rows.length && !extra.length,
  };
}
