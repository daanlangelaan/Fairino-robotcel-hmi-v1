// The R3.6 data contract is independent from the permission to move. No I/O.
import { BATCH_MIN, BATCH_MAX } from "./batch-selector.mjs";
import { robotSampleLifetime, r37CounterStatus } from "./heartbeat-status.mjs";

export const r36Program = "R36_M31.lua";
export const r37Program = "R37_M31_F1V1.lua";
export const r37FirstProgram = "R37_ALL_FIRST.lua";
export const r37AllProgram = "R37_M31.lua";
export const automaticProgram = "R37_AUTO.lua";
// Exact program identities only. The VM returns its full controller path.
export const matchesLoadedProgram=(name,expected)=>typeof expected==="string" &&
  /^[A-Za-z0-9_-]+[.]lua$/.test(expected) && (name===expected || name==="/fruser/"+expected ||
    (expected===automaticProgram && name==="/usr/local/etc/controller/lua/"+expected));
export const isR37 = program => program===automaticProgram || program===r37Program || program===r37AllProgram;
export function allowedSelection(program,product,target) {
  return program===r37Program ? product==="F1V1" && target===1
    : (program===r36Program || program===r37AllProgram) && Boolean(orderRegisters(product,target));
}
export const recipeFeedback = Object.freeze({ address:106, name:"CELL_ACTIVE_RECIPE", label:"Geaccepteerd product" });
export const products = Object.freeze(Array.from({length:12}, (_,i) => {
  const filter = 1 + Math.floor(i/2), valve = 1 + i%2;
  return Object.freeze({id:"F"+filter+"V"+valve, filter, valve, recipe:filter*10+valve});
}));
export const byRecipe = value => products.find(p=>p.recipe === value);
export const byProduct = id => products.find(p=>p.id === id);
export const validTarget = n => Number.isInteger(n) && n>=BATCH_MIN && n<=BATCH_MAX;
export function orderRegisters(product,target) {
  const choice = byProduct(product);
  if (!choice || !validTarget(target)) return null;
  return {HMI_BATCH_TARGET:target, HMI_RECIPE:choice.recipe};
}
export const heartbeatPeriod = 700;
const word = n => Number.isInteger(n) && n>=0 && n<=65535;

// Read once per acquired poll, never per browser GET. Require changes on BOTH
// sides of a coherent receipt. Counter wrap is normal. A reconnect, a change
// of job or a new selection must collect its own pair of observations.
export class R36Receipt {
  #program;
  constructor(program=r36Program) {
    if (![r36Program,r37Program,r37AllProgram].includes(program)) throw Error("Onbekend productprogramma");
    this.#program=program;
  }
  #previous;
  #state;
  observe(at, data) {
    const prior = this.#previous;
    this.#previous = undefined;
    this.#state = undefined;
    if (!Number.isFinite(at) || !data || data.program !== this.#program || data.programState !== 2 ||
        data.comms !== true || data.fault !== false || !word(data.hmi) || !word(data.lua) ||
        typeof data.running !== "boolean" || !word(data.done) || data.done > data.target ||
        !validTarget(data.target) || !word(data.echo) || !word(data.recipe) || !word(data.active)) return;
    const requested = byRecipe(data.recipe)?.id ?? null;
    const reported = byRecipe(data.active)?.id ?? null;
    const coherent = allowedSelection(this.#program,requested,data.target) && requested===reported && data.target===data.echo;
    const base = {requested, reported, target:data.target, echo:data.echo, done:data.done,
      hmi:data.hmi, lua:data.lua, running:data.running};
    this.#state = {at, base, phase:data.active===0 ? "waiting" : "mismatch"};
    if (!coherent) return;
    const same = prior && prior.recipe===data.recipe && prior.target===data.target &&
      at>prior.at && at-prior.at<robotSampleLifetime &&
      (!isR37(this.#program) || (at-(prior.luaAt??prior.since)<robotSampleLifetime &&
        at-(prior.hmiAt??prior.since)<robotSampleLifetime));
    const next = {at, since:same?prior.since:at, recipe:data.recipe, target:data.target, hmi:data.hmi, lua:data.lua};
    for (const key of ["hmi","lua"]) {
      const changed = key+"At";
      next[changed] = same ? (prior[key]===data[key] ? prior[changed] : at) : undefined;
    }
    this.#previous = next;
    this.#state = {at, base, phase:"waiting", ...next};
  }
  status(now, idleMs, motionMs) {
    const s = this.#state;
    const unknown = {phase:"unknown", requested:null, reported:null, confirmed:null,
      target:null, echo:null, done:null, hmiFresh:false, luaFresh:false};
    if (!s || !Number.isFinite(now) || now<s.at || now-s.at>=robotSampleLifetime) return unknown;
    // The Lua reader expires HR101 after 2.2 s, even during a long move.
    const strict = isR37(this.#program);
    const hmiFresh = strict ? r37CounterStatus(s.hmiAt,now,idleMs).fresh
      : now-s.hmiAt < Math.min(robotSampleLifetime,idleMs);
    const limit=s.base.running ? motionMs : idleMs;
    const luaFresh = strict ? r37CounterStatus(s.luaAt,now,limit).fresh : now-s.luaAt < limit;
    const fresh = hmiFresh && luaFresh;
    return {...s.base, hmiFresh, luaFresh, phase:fresh?"confirmed":s.phase,
      confirmed:fresh?s.base.reported:null};
  }
}

// A filename check is diagnostic only. A matching name is insufficient to
// establish Lua contents, the selected table, motion permission or readiness.
export function r36Identity(controller,expected=r36Program) {
  const name=controller?.configuredProgram;
  const loaded=controller?.loadedProgramKnown===true && typeof controller.loadedProgram==="string"
    ? controller.loadedProgram.split(/[\\/]/).at(-1) || null : null;
  const version=isR37(expected) ? "R3.7" : "R3.6";
  if (name!==expected) return {
    code:/^mini_cell_gripper_recovery_hmi_/.test(name)?"legacy-gripper":"configuration",
    message:/^mini_cell_gripper_recovery_hmi_/.test(name)
      ? "Oude grijperconfiguratie. "+version+" alleen lokaal." : "HMI niet ingesteld op "+version+"."
  };
  if (!loaded) return {code:"unknown",message:"Geladen programma onbekend."};
  if (loaded!==expected || (expected===automaticProgram && !matchesLoadedProgram(controller.loadedProgram,expected))) return {code:"other",message:"Ander programma geladen. Alleen lokale keuze."};
  return {code:"name-only",message:""};
}

// A whole HMI register sample must belong to a single product state.
// Accept the empty startup state without interpreting it as an order.
export function r36Counts(x) {
  if (!x || !word(x.done) || x.count!==x.done || typeof x.complete!=="boolean" ||
      typeof x.running!=="boolean" || !word(x.target) || x.done>x.target) return false;
  if (x.complete) return !x.running && x.done>0 && x.done===x.target && x.state===850;
  return x.state!==850 && (!x.target ? x.done===0 && !x.running : x.done<x.target);
}

// Quantity reception is independent of which dispenser has stock.
// The Lua makes that decision at the start of each individual product.
export class QuantityReceipt {
  #last;
  observe(at,s){
    const p=this.#last;
    this.#last=undefined;
    if(!Number.isFinite(at) || s?.program!==automaticProgram || s.programState!==2 ||
        !r36Counts(s) || !validTarget(s.target) || !word(s.hmi) || !word(s.lua) ||
        !word(s.echo) || s.fault!==false || s.comms!==true || s.softwareStop!==false ||
        s.recipe!==undefined || s.active!==undefined)return;
    const same=p && at>p.at && at-p.at<robotSampleLifetime &&
      at-(p.hAt??p.since)<robotSampleLifetime && at-(p.lAt??p.since)<robotSampleLifetime &&
      p.target===s.target && p.echo===s.target && s.echo===s.target;
    this.#last={at,since:same?p.since:at,target:s.target,echo:s.echo,done:s.done,hmi:s.hmi,lua:s.lua,
      hAt:same?(p.hmi!==s.hmi?at:p.hAt):undefined,lAt:same?(p.lua!==s.lua?at:p.lAt):undefined};
  }
  status(now){
    const p=this.#last;
    const fresh=t=>Number.isFinite(t) && now>=t && now-t<robotSampleLifetime;
    if(!p||!fresh(p.at))return {phase:"unknown",confirmed:null,hmiFresh:false,luaFresh:false};
    const hmiFresh=fresh(p.hAt),luaFresh=fresh(p.lAt);
    const confirmed=hmiFresh && luaFresh && p.echo===p.target ? p.target:null;
    return {...p,hmiFresh,luaFresh,confirmed,phase:confirmed?"confirmed":p.echo && p.echo!==p.target?"mismatch":"waiting"};
  }
}
