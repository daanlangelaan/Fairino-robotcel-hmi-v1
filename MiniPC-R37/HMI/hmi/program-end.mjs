import { randomUUID } from "node:crypto";
import { robotSampleLifetime } from "./heartbeat-status.mjs";
import { maxAge, requireCondition } from "./m31-reader.mjs";
import { cabinet as C, outputs as O } from "./m31-map.generated.mjs";
import { n7DiagnosticCrc, n9StopStatus } from "./wieland-profile.mjs";
import { r36Program, r37AllProgram, matchesLoadedProgram,automaticProgram, byRecipe, validTarget, r36Counts } from "./r36-product.mjs";
import { r2Program } from "./n9-production.mjs";

const lamps = new Set(Object.entries(O).filter(([key]) => key.startsWith("DO_LAMP_")).map(([,i]) => i));
const expired = "Programmabevestiging vervallen. Controleer de actuele toestand.";

// Compare the accepted order before CO102 with the same two holding
// registers and the completed count throughout shutdown. The Lua clears
// IR103 on idle under CO102. The legacy profile also clears IR106.
function r36Job(sample,auto) {
  if (!sample || (auto ? sample.recipe!==undefined || sample.active!==undefined : !byRecipe(sample.recipe)) || !validTarget(sample.target)
      || !Number.isInteger(sample.done) || sample.done < 0 || sample.done > sample.target
      || sample.recipe !== sample.active || sample.target !== sample.echo
      || sample.requested !== false || sample.otherRequest !== false || sample.fault !== false
      || sample.softwareStop !== false || sample.comms !== true
      || typeof sample.running !== "boolean" || (sample.running && sample.done===sample.target)) return;
  return {auto,recipe:sample.recipe, target:sample.target, done:sample.done, running:sample.running};
}

function sameJob(job, sample, previous) {
  if (!sample || sample.recipe!==job.recipe || sample.target!==job.target
      || !Number.isInteger(sample.done) || sample.done<job.done
      || sample.done>Math.min(job.target,job.done+Number(job.running))) return false;
  if (sample.running) return job.running && sample.active===job.recipe &&
    sample.echo===job.target && sample.done===job.done && !previous;
  return sample.active===(job.auto?undefined:0) && sample.echo===0 && sample.done===job.done+Number(job.running)
    && sample.state===(sample.done===job.target ? 850 : 30)
    && (!previous || sample.done===previous.done);
}

// Check six FC04 words for automatic stock, seven for the legacy profile. A cleared echo
// after CO102 is meaningful only with matching counts, phase and heartbeat.
const word = n => Number.isInteger(n) && n >= 0 && n <= 0xffff;
function r37Words(s,auto) {
  const raw=s?.observedInputs;
  return Array.isArray(raw) && raw.length===(auto?6:7) && r36Counts(s) && word(s.hmi)
    && s.lua===s.heartbeat && [s.state,0,s.count,s.echo,s.done,s.heartbeat,...(auto?[]:[s.active])]
      .every((v,i)=>word(v) && raw[i]===v);
}
function pulseWindow(s,at) {
  return !s.pulses || s.pulses.every(p=>at>=p.at && at-p.at<robotSampleLifetime);
}

// N9 is authorised by the explicitly bound program session, never by the PLC identity or by
// persistent cabinet permissions. Recheck even after a ticket was claimed.
function n9ProgramSession(cell) {
  const {commissioning:c, n9Operation:op} = cell;
  return c.cabinet === false && c.power === false && cell.diagnosticOnly === false
    && op?.phase === "released" && op.busy === false && op.programControl === true
    && op.counter === cell.wieland?.eventCounter;
}

// End the idle interpreter only. No power, drive, safety, door or I/O commands.
// The HMI never queues a ProgramStop on receipt of a cycle-stop request.
function normalRun(cell, now, n9) {
  const {m31:m, wieland:w, commissioning:c} = cell ?? {};
  return c?.identityConfigured === true
    && (n9 ? n9ProgramSession(cell) : c.cabinet === true && c.power === true)
    && !cell.busy && !cell.resetFault && !cell.powerUncertain
    && [m,w].every(d => d?.connected === true && Number.isFinite(d.checkedAt)
      && now >= d.checkedAt && now-d.checkedAt < maxAge)
    && Array.isArray(m.doReadback) && m.doReadback.length === 16 && Array.from(m.doReadback).every(v=>typeof v === "boolean")
    && m.doReadback[C.DO_ROBOT_POWER] && !m.doReadback[C.DO_ACCESS_REQUEST]
    && !m.doReadback[C.DO_NEW_START] && !m.doReadback[C.DO_MONITORED_RESET]
    // At this point only the product cycle has been asked to finish.
    // SI/ACT must still be held. Neither a PLC stop nor access is expected.
    && (n9 ? cell.simulated !== true && !cell.n9Startup?.trial
      && w.simulated !== true && n9StopStatus(w).phase === "idle" : w.crc === n7DiagnosticCrc)
    && w.outputByte === 0x15
    && [w.s0Ok,w.activeLocked,w.passiveClosed,w.ei,w.si,w.act,w.resetReleased,w.startLowSeen].every(v=>v === true)
    && [w.fault,w.access,w.unlockCommand,w.resetInput,w.resetRequired].every(v=>v === false)
    && Number.isInteger(w.inputWord) && w.inputWord >= 0 && w.inputWord <= 0xffff
    && (w.inputWord & 0x7fff) === 0x103f
    && Number.isInteger(w.eventCounter) && w.eventCounter >= 0 && w.eventCounter <= 65535;
}

function idleR2(sample, cell) {
  return sample.requested === true && sample.softwareStop === false && sample.otherRequest === false
    && sample.fault === false && sample.comms === true && sample.running === false
    && Number.isInteger(sample.heartbeat) && sample.heartbeat >= 0 && sample.heartbeat <= 65535
    && [30,850].includes(sample.state) && sample.glue === false
    && cell.m31.doReadback.every((on,i) => !on || i === C.DO_ROBOT_POWER || lamps.has(i));
}

export class ProgramEnd {
  #session;
  #offer;
  #clock;
  #n9 = false;
  #expected;
  // Select once in the authorised caller. A received CRC cannot switch profiles.
  static n9(clock, program = r2Program) {
    requireCondition([r2Program,r36Program,r37AllProgram,automaticProgram].includes(program), "Onbekend N9-programmaprofiel");
    const end = new ProgramEnd(clock);
    end.#n9 = true;
    end.#expected = program;
    return end;
  }
  constructor(clock = () => performance.now()) { this.#clock = clock; }
  invalidate() { this.#session = this.#offer = undefined; }
  begin(cell, program, before) {
    this.invalidate();
    const now = this.#clock();
    if (this.#n9 && !matchesLoadedProgram(program,this.#expected)) return;
    const auto=this.#expected===automaticProgram;
    const strict=this.#expected===r37AllProgram || auto;
    const job = strict || this.#expected===r36Program ? r36Job(before,auto) : null;
    if ((strict || this.#expected===r36Program) && !job) return;
    if (strict && !r37Words(before,auto)) return;
    if (normalRun(cell,now,this.#n9) && program) {
      this.#session = {program, job, event:cell.wieland.eventCounter, at:now};
      if (strict)
        this.#session.pulses=["hmi","heartbeat"].map(key=>({key,value:before[key],at:now,changed:false}));
      if (this.#n9) this.#session.scan = {
        now, m:cell.m31.checkedAt, w:cell.wieland.checkedAt, alive:cell.wieland.alive, edge:cell.wieland.checkedAt,
      };
    }
  }
  observeCell(cell) {
    const s = this.#session;
    if (!s) return;
    const now = this.#clock();
    if (!pulseWindow(s,now) || !normalRun(cell,now,this.#n9) || cell.wieland.eventCounter !== s.event
        || (s.idle && !idleR2(s.idle.sample,cell))) return this.invalidate();
    if (this.#n9) {
      // Re-reading a cached status cannot refresh a missing sample or clock edge.
      const last = s.scan, m = cell.m31.checkedAt, w = cell.wieland.checkedAt, alive = cell.wieland.alive;
      if (now < last.now || now-last.now >= maxAge || m < last.m || w < last.w
          || m-last.m >= maxAge || w-last.w >= maxAge || now-s.at >= robotSampleLifetime
          || (alive !== last.alive && w === last.w) || w-last.edge >= maxAge) return this.invalidate();
      const edge = alive === last.alive ? last.edge : w;
      if (now-edge >= maxAge) return this.invalidate();
      s.scan = {now,m,w,alive,edge};
    }
  }
  observeRobot(cell, sample, program, started) {
    this.observeCell(cell);
    const s = this.#session;
    if (!s) return;
    if (!this.#n9 && started <= s.at) return;
    if (started - s.at >= robotSampleLifetime || !sample || s.program !== program
        || sample.programState !== 2) return this.invalidate();
    if (this.#n9) {
      if (!Number.isFinite(started) || started > s.scan.now || s.scan.now-started >= robotSampleLifetime
          || sample.softwareStop !== false || sample.otherRequest !== false || sample.fault !== false
          || sample.comms !== true || sample.matches !== true
          || typeof sample.running !== "boolean" || typeof sample.glue !== "boolean"
          || typeof sample.requested !== "boolean" || !Number.isInteger(sample.heartbeat)
          || sample.heartbeat < 0 || sample.heartbeat > 65535) return this.invalidate();
      // One in-flight read can predate the stop-bit readback. It cannot
      // establish idle, nor is its old low bit a withdrawal of this request.
      if (started <= s.at) {
        if (s.received) return this.invalidate();
        s.received = true;
        return;
      }
      s.received = true;
    } else if (sample.softwareStop || sample.otherRequest || sample.fault || !sample.comms || !sample.matches)
      return this.invalidate();
    if (!sample.requested || (s.job && !sameJob(s.job,sample,s.idle?.sample))) return this.invalidate();
    if (s.pulses) {
      if (!r37Words(sample,s.job?.auto) || !pulseWindow(s,started)) return this.invalidate();
      for (const p of s.pulses) {
        if (sample[p.key]!==p.value) {
          p.value=sample[p.key];
          p.at=started;
          p.changed=true;
        }
      }
    }
    s.at = started;
    if (!idleR2(sample,cell)) {
      if (s.idle || (this.#n9 && !sample.running)) this.invalidate();
      return;
    }
    if (!s.idle) s.idle = {sample:{...sample}, at:started};
    else if (s.idle.sample.state !== sample.state || started - s.idle.at >= robotSampleLifetime)
      return this.invalidate();
    else if (s.idle.sample.heartbeat !== sample.heartbeat) {
      s.idle = {sample:{...sample}, at:started};
      s.observed = true;
    }
  }
  offer(cell) {
    this.observeCell(cell);
    const s = this.#session, now = this.#clock();
    if (!s?.observed || s.claimed || s.pulses?.some(p=>!p.changed)) return;
    if (now - s.idle.at >= robotSampleLifetime) return this.invalidate();
    if (!this.#offer || now >= this.#offer.until) this.#offer = {ticket:randomUUID(),until:now+10000};
    return {ticket:this.#offer.ticket, program:s.program};
  }
  claim(cell, ticket, program) {
    const offer = this.offer(cell);
    requireCondition(offer && ticket === offer.ticket && program === offer.program, expired);
    const s = this.#session, until = this.#offer.until;
    this.#offer = undefined;
    s.claimed = true;
    // 'name' comes from the final independent GetLoadedProgram, never the
    // confirmation body. The caller also checks RPC state, errors and queue.
    return (current, sample, name) => {
      requireCondition(this.#session === s, expired);
      this.observeCell(current);
      const now = this.#clock();
      const valid = this.#session === s && now < until && now - s.idle.at < robotSampleLifetime
        && (!this.#n9 || (name === s.program && (sample?.matches === undefined || sample.matches === true)
          && (sample?.programState === undefined || sample.programState === 2)))
        && (!s.pulses || r37Words(sample,s.job?.auto))
        && (!s.job || sameJob(s.job,sample,s.idle.sample))
        && sample?.state === s.idle.sample.state && idleR2(sample,current);
      // Even a failed final N9 check consumes the confirmation.
      if (this.#session === s && (valid || this.#n9)) this.invalidate();
      requireCondition(valid, expired);
    };
  }
}
