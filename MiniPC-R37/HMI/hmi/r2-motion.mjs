import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { cycle, revision, productRoute } from "./r2-cycle.mjs";

const sourceHash = "7394b203f30db671251f420123649c8741b879ea5ffb1b70fd4569098920020d";
const destination = new URL("./r2-motion.json", import.meta.url);
export const sha256 = bytes => createHash("sha256").update(bytes).digest("hex");
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const pose = q => Array.isArray(q) && q.length === 6 && q.every(Number.isFinite);

export function check(condition, message) {
  if (!condition) throw new Error("R2 · " + message);
}

export function validateMotion(data) {
  check(data.sha256 === sourceHash && data.revision === revision && data.previewOnly === true,
    "afwijkende herkomst");
  check(data.edges.length === cycle.length && data.waypoints.length === 91, "onvolledige route");
  const points = new Map(data.waypoints.map(p => [p.name, p]));
  check(points.size === 91 && data.waypoints.every(p => pose(p.joints_deg)
    && data.tcps.some(t => t.id === p.tcp_id)), "onbekend TCP of ongeldig werkpunt");
  let previous = points.get("Start");
  let count = 0;
  for (const [i, edge] of data.edges.entries()) {
    const target = points.get(edge.to);
    check(previous.name === edge.from && edge.joints.length >= 2 && edge.joints.every(pose)
      && same(previous.joints_deg, edge.joints[0]) && same(target?.joints_deg, edge.joints.at(-1)),
      "onderbroken baan bij stap " + (i + 1));
    previous = target;
    count += edge.joints.length;
  }
  check(count === 3754 && same(previous.joints_deg, points.get("Start").joints_deg),
    "aantal gewrichtsstanden of terugkeer naar Start klopt niet");
  for (let n = 0; n < 9; n++) {
    check(same(data.edges[56 + n].joints, data.edges[84 + n].joints), "droogrijbanen zijn niet gelijk");
  }
  return data;
}

export async function loadMotion() {
  const bytes = await readFile(destination);
  check(sha256(bytes) === "f2e2bb3091d277382a829d518d4bafc88320cb82b5ad0d561bd20336cbf00a17", "gewijzigde bewegingsdata. Importeer opnieuw uit de gepinde bron");
  const data = validateMotion(JSON.parse(bytes));
  const links = await readFile(new URL("./r2-links.json", import.meta.url));
  check(sha256(links) === "9395cb119f0c06be059cd77495d22ef4ebee520b05a6e2b93b162adb90509c0d", "afwijkende voorraadbanen");
  const extra = JSON.parse(links);
  check(extra.sha256 === data.sha256 && extra.previewOnly === true, "afwijkende bron voorraadbanen");
  data.links = extra.links;
  for (let filter = 1; filter <= 6; filter++) {
    for (const valve of [1, 2]) validateProductRoute(data, { filter, valve });
  }
  return data;
}

export function motionEdge(motion, step) {
  if (!step.link) return motion.edges[step.number - 1];
  const link = motion.links[step.link];
  check(link, "ontbrekende baan " + step.link);
  if (!step.part) return link;
  const split = link.clampAfterIndex;
  check(Number.isInteger(split) && split > 0 && split < link.joints.length - 1, "klemovergang ontbreekt");
  return step.part === "withdraw"
    ? { from: link.from, to: "Grijper vrij van klem", joints: link.joints.slice(0, split + 1) }
    : { from: "Grijper vrij van klem", to: link.to, joints: link.joints.slice(split) };
}

export function validateProductRoute(motion, selection) {
  let previous = motion.edges[0].joints[0];
  for (const step of productRoute(selection)) {
    const edge = motionEdge(motion, step);
    check(edge?.joints.length > 1 && edge.joints.every(pose) && same(previous, edge.joints[0]),
      "niet-aansluitende productbaan bij " + step.label);
    previous = edge.joints.at(-1);
  }
  check(same(previous, motion.edges[0].joints[0]), "productbaan eindigt niet bij Start");
}
