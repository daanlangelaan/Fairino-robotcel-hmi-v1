import { randomUUID } from "node:crypto";
import { cabinet as C, inputs as I } from "./m31-map.generated.mjs";
import { maxAge, requireCondition } from "./m31-reader.mjs";

// FAIRINO 3.9.5, Quick start §4.1 recommends more than one minute
// between off and on. Measure only a continuous, observed low request.
// No timer callback can operate K1. A service restart loses the history.
export const k1MinimumOffMs = 61_000;
export class K1Restart {
  #lowSince;
  #last;
  constructor(clock = () => performance.now()) { this.clock = clock; }
  elapsedMs(now, since) { return now - since; }
  reset() { this.#lowSince = this.#last = undefined; }
  observe(m) {
    const now = this.clock();
    const at = m?.checkedAt;
    if (m?.connected !== true || m.doReadback?.[C.DO_ROBOT_POWER] !== false
        || !Number.isFinite(at) || !Number.isFinite(now) || at > now || now - at >= maxAge) {
      this.reset();
      return;
    }
    if (this.#last === undefined || at < this.#last || at - this.#last >= maxAge) this.#lowSince = now;
    this.#last = at;
  }
  remaining() {
    const now = this.clock();
    if (!Number.isFinite(now) || this.#last === undefined || now < this.#last || now - this.#last >= maxAge
        || now < this.#lowSince) return null;
    return Math.max(0, Math.ceil((k1MinimumOffMs - this.elapsedMs(now, this.#lowSince)) / 1000));
  }
}

// A deliberate end to a K1 session, never a stop command. An offline socket
// cannot establish the state of the switch on the controller.
export function offIssue(m, w) {
  if (!m?.connected || !w?.connected) return "Wacht op M31 en Wieland";
  if (m.doReadback?.[C.DO_ROBOT_POWER] === false) return "DO16 is laag";
  if (m.doReadback?.length !== 16 || !Array.from(m.doReadback).every((v,i) => v === (i === C.DO_ROBOT_POWER)))
    return "Alleen DO16 mag hoog zijn";
  if (w.si !== false || w.act !== false || w.unlockCommand !== false || w.access !== false)
    return "Controleer SI, ACT, KU en toegang";
  if (w.s0Ok !== true || w.activeLocked !== true || w.passiveClosed !== true || w.fault !== false
    || w.resetInput !== false || !Number.isInteger(w.eventCounter) || w.eventCounter < 0 || w.eventCounter > 65535)
    return "Controleer S0, S1, S2, I7 en de N7-diagnose";
  if (m.di?.[I.DI_AIR_PRESSURE_OK] !== false) return "Controleer de drukmelding DI12";
  if (w.ei === true && w.resetReleased === false && w.resetRequired === true)
    return "EI blijft actief terwijl de resetvrijgave ontbreekt. N7 bevestigt geen afzonderlijke normale stop voor K1.";
  if (typeof w.ei !== "boolean" || w.resetReleased !== w.ei || w.resetRequired === w.ei
    || typeof w.resetRequired !== "boolean" || w.startLowSeen !== w.ei || w.outputByte !== Number(w.ei)
    || !Number.isInteger(w.inputWord) || w.inputWord < 0 || w.inputWord > 65535
    || (w.inputWord & 0x7fff) !== (w.ei ? 0x7c3f : 0x7e3f))
    return "Controleer I7–I15, EI en de resetstatus";
  return null;
}

// A confirmation belongs to one request, one power state and one observed
// N7 interval. A previous on request is invalid after K1 goes off again.
export class PowerRequest {
  #state;
  #tickets = new Map();
  #uncertain = false;
  constructor(now = () => performance.now(), check = offIssue, label = "K1", uncertainMessage) {
    this.now = now;
    this.check = check;
    this.label = label;
    this.uncertainMessage = uncertainMessage ?? (label === "K1"
      ? "K1-opdracht onbevestigd. Controleer DO16 en de voeding ter plaatse."
      : "Wieland Start onbevestigd. Controleer DO12 en I9 ter plaatse.");
  }
  invalidate() { this.#state = undefined; this.#tickets.clear(); }
  observe(m, w) {
    const issue = this.check(m, w);
    const at = Math.min(m?.checkedAt, w?.checkedAt);
    const age = this.now() - at;
    if (issue || !Number.isFinite(age) || age < 0 || age >= maxAge) {
      this.invalidate();
      return issue || "Meting verlopen";
    }
    const prev = this.#state;
    if (!prev || prev.counter !== w.eventCounter || prev.ei !== w.ei || at - prev.last >= maxAge) {
      this.invalidate();
      this.#state = { counter: w.eventCounter, ei: w.ei, first: at, last: at };
    } else prev.last = Math.max(prev.last, at);
  }
  offer(m, w, busy) {
    const issue = this.observe(m, w);
    if (this.#uncertain) return { message: this.uncertainMessage };
    if (issue || busy) return { message: issue || "Wacht op de lopende kastopdracht" };
    if (this.#state.last - this.#state.first < 250) return { message: "Wacht op stabiele metingen" };
    const now = this.now();
    for (const [id, until] of this.#tickets) if (now >= until) this.#tickets.delete(id);
    let [ticket, until] = [...this.#tickets].at(-1) || [];
    if (!ticket || until - now < 15000) {
      ticket = randomUUID();
      this.#tickets.set(ticket, now + 20000);
    }
    return { ticket };
  }
  claim(ticket, connected) {
    const until = this.#tickets.get(ticket);
    const state = this.#state;
    requireCondition(state && !this.#uncertain && until > this.now(), "Bevestiging voor " + this.label + " ontbreekt of is verlopen");
    this.#tickets.clear();
    return (m, w) => {
      this.observe(m, w);
      requireCondition(state === this.#state && until > this.now() && connected(), "Verzoek voor " + this.label + " vervallen");
      this.invalidate();
      this.#uncertain = true;
    };
  }
  confirmed() { this.#uncertain = false; }
  get uncertain() { return this.#uncertain; }
}
