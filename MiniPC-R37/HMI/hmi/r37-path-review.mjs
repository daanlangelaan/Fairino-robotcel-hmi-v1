// Display-only view of the existing R37 reference. No controller, I/O,
// live state or request interface. Never use the VM's during/end masks.
import {reference, checks, source} from "./r37-all.generated.mjs";
import {inputs, outputs} from "./m31-map.generated.mjs";

const sha="6730718a01a31f7afdf47c53ac3d810c0b99005cd23af46cfefb42f8f2c8f9a9";
const tableSha="0156c359e59e7a2712836b0cf8cc3c0c1052256dc869b627d3b5ae75de981016";
const vmSha="149f32f60d1b74512babba684d719e9a146ca8307fdcdcaca0d8b271a2104380";
export const reviewRoutes=Object.freeze(Object.keys(reference));

// The reference names the points in order but omits their speed and blend.
// These groups come from the pinned bundle. The regression compares all 563
// tuples to the literal Lua route bodies, including points with both kinds.
const profiles=new Map();
for (const [kind,speed,blend,suffixes] of [
  ["PTP",40,120,"002 006 018 025 029 033 050 054 060 069 079 083 092 099 104 107 109"],
  ["PTP",40,-1,"001 003 007 011 015 019 022 026 030 034 038 041 044 047 051 061 065 070 074 080 084 089 093 097 100 108"],
  ["PTP",40,60,"010 037"],
  ["PTP",20,-1,"066 067"],
  ["PTP",40,150,"105 110"],
  ["Lin",10,-1,"003 004 005 008 009 012 015 016 017 020 021 022 023 024 027 028 030 031 032 035 036 039 040 041 042 043 045 046 047 048 049 052 053 058 059 062 063 064 066 067 068 071 072 073 075 076 077 078 081 082 085 086 087 090 091 094 095 096 098 101 102 103 106"]
]) {
  for (const suffix of suffixes.split(" ")) {
    const point="R37P"+suffix;
    profiles.set(kind+" "+point,{kind,point,speed,blend});
  }
}

// The archived VM still has an occupancy switch. The installed rail has none.
const fitted = a => a.signal !== "DI_DRYING_POSITION_OCCUPIED";
const names={
  DI_CHECK_VALVE_PICK_PRESENT:"Keerklep 1 aanwezig",
  DI_CHECK_VALVE_2_STOCK_PRESENT:"Keerklep 2 op voorraad",
  DI_GRIPPER_OPEN:"Grijper open",
  DI_GRIPPER_FILTER_POSITION:"Filter in grijper",
  DI_GRIPPER_CHECK_VALVE_POSITION:"Keerklep in grijper",
  DI_FILTER_CLAMP_OPEN:"Klem open",
  DI_FILTER_CLAMP_CLOSED:"Klem dicht",
  DI_PRESS_HOME:"Aandrukker thuis",
  DI_PRESS_INSERTED:"Aandrukker ingedrukt",
  DI_CHECK_VALVE_GATE_OPEN:"Schuif 1 open",
  DI_CHECK_VALVE_GATE_CLOSED:"Schuif 1 dicht",
  DI_CHECK_VALVE_2_GATE_OPEN:"Schuif 2 open",
  DI_CHECK_VALVE_2_GATE_CLOSED:"Schuif 2 dicht",
  DI_AIR_PRESSURE_OK:"Toevoerdruk vóór ventiel",
  DO_GRIPPER_CLOSE:"Grijper sluiten",
  DO_CLAMP_CLOSE:"Klem sluiten",
  DO_CHECK_VALVE_PRESS:"Aandrukker",
  DO_CHECK_VALVE_FEED:"Aanvoer keerklep 1",
  DO_CHECK_VALVE_2_FEED:"Aanvoer keerklep 2",
  DO_GLUE_TRIGGER:"Lijmpuls",
};
for(let i=1;i<=6;i++) names["DI_FILTER_DISPENSER_"+i+"_PRESENT"]="Filtermagazijn "+i+" gevuld";

function describe(a) {
  if (a.waitMs) return "Wachttijd "+a.waitMs+" ms";
  const key=a.signal ?? a.output;
  const port=(a.signal ? inputs : outputs)[key];
  if (!Object.hasOwn(names,key) || !Number.isInteger(port) || typeof a.value!=="boolean")
    throw new Error("Onbekende processtap in de R37-referentie.");
  if(a.signal) return "DI"+(port+1)+" · "+names[key]+" = "+(a.value?"1":"0");
  // For DO8 the scanner ends the pulse. The "after" entry checks that it ended.
  if(key==="DO_GLUE_TRIGGER" && !a.value) return "DO"+(port+1)+" · Controle einde lijmpuls";
  return "DO"+(port+1)+" · "+names[key]+" · "+(a.value?"aan":"uit");
}

function notesFor(actions,moves) {
  const keys=actions.map(a=>a.signal ?? a.output ?? "");
  const notes=[];
  if (keys.some(key=>key.startsWith("DI_FILTER_DISPENSER_")))
    notes.push("Magazijnsensor ontbreekt. Voorraad onbekend.");
  if (keys.some(key=>key.includes("GRIPPER")))
    notes.push("Grijpersensoren ontbreken. Stand en grip onbekend.");
  if (keys.some(key=>key.includes("CHECK_VALVE") && !key.includes("GRIPPER") && key!=="DO_CHECK_VALVE_PRESS"))
    notes.push("Keerklepsensoren op DI2 en DI16. Een signaal bevestigt geen grip.");
  if (keys.includes("DO_GLUE_TRIGGER"))
    notes.push("Productie vraagt lijm. Er bestaat geen vrijgegeven lege cyclus met de lijmpuls uit.");
  if (keys.includes("DI_DRYING_POSITION_OCCUPIED"))
    notes.push("Wachtrij zonder sensor. Bezetting onbekend. Plaatsen en doorschuiven blijven in de baan.");
  if (keys.includes("DO_CLAMP_CLOSE") || keys.includes("DO_CHECK_VALVE_PRESS"))
    notes.push("De onbelaste slag moet nog worden beoordeeld.");
  if (moves.some(m=>m.point==="R37P074"))
    notes.push("De productie verwacht de aandrukker thuis vóór R37P074. De VM-melding 10/0 bij deze overgang is nog onverklaard.");
  return notes;
}

// The ID only selects a local view. No recipe, inputs or outputs are generated.
export function reviewPath(id="F1V1") {
  if (!reviewRoutes.includes(id)) throw new RangeError("Onbekende aanvoercombinatie.");
  if (source.tableSha!==tableSha || source.sha!==vmSha)
    throw new Error("De ontwerpversie en de R37-puntentabel komen niet overeen.");
  const initial=checks.filter(fitted);
  const counts={steps:reference[id].length,moves:0,ptp:0,lin:0,process:0,checks:initial.length};
  let point="R37P001";
  const steps=reference[id].map((step,i)=>{
    const {edge,label,path,hold,before,after}=step;
    const from=point;
    const moves=path ? path.split(" → ").map(name=>{
      const profile=profiles.get(name);
      if (!profile) throw new Error("Bewegingsgegevens ontbreken voor "+name);
      counts.moves++;
      counts[profile.kind==="PTP"?"ptp":"lin"]++;
      point=profile.point;
      return {...profile};
    }) : [];
    const actions=before.concat(after);
    counts.checks+=actions.filter(a=>a.signal && fitted(a)).length;
    counts.process+=actions.filter(a=>a.output).length;
    return {number:i+1,edge,label,path,moves,holdMs:hold,from,to:point,
      before:before.filter(fitted).map(describe),after:after.filter(fitted).map(describe),notes:notesFor(actions,moves)};
  });
  const summary=counts.steps+" stappen · "+counts.moves+" bewegingen · "+counts.ptp+" PTP · "+counts.lin+" Lin";
  const warnings=[
    "Alleen de geplande volgorde. Zonder materiaal ontbreken voorraad, grip en productbevestiging.",
    "Geen machineverbinding of vrijgave. De fysieke ruimte bij lege grijper, klem en aandrukker is niet bevestigd."
  ];
  return {id,source:"R37_AUTO.lua",sha,tableSha,summary,counts,initial:initial.map(describe),steps,warnings};
}

// Adjacent commands in the same source route. P001 is also the origin.
// These names are for impact review and never define a recovery motion.
export function pointUses(point) {
  const uses=[];
  for(const id of reviewRoutes) {
    const moves=reviewPath(id).steps.flatMap(s=>s.moves.map(x=>({point:x.point,number:s.number})));
    const path=[{point:"R37P001",number:1},...moves];
    for(const [i,p] of path.entries())if(p.point===point) {
      uses.push({id,step:p.number,previous:path[i-1]?.point??null,next:path[i+1]?.point??null});
    }
  }
  return uses;
}
