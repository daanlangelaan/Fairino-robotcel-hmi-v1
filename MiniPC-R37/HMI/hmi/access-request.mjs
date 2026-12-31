import { randomUUID } from "node:crypto";
import { cabinet as C, inputs as I } from "./m31-map.generated.mjs";
import { maxAge, requireCondition } from "./m31-reader.mjs";

// Wieland N6 diagnostic profile. Not present in N5.
// The 16-bit event value is compared for changes only, never as a safety signal.
export const accessProfile = "s0-event-v1";
const confirmationMs = 5000;
const stableMs = 250;

// For the separate door trial after K1 off, dropping DO16 says nothing
// about SI/ACT. Compare the N7 commands, groups and NC returns independently.
// EI may remain set. These are vetoes only, never a standstill indication.
function trialReturns(w, locking) {
  if (w.crc !== "9ef6a0e3" || w.si !== false || w.act !== false || typeof w.ei !== "boolean"
      || w.resetInput !== false || !Number.isInteger(w.inputWord) || w.inputWord < 0 || w.inputWord > 65535)
    return false;
  const expected = (locking ? 0x6ebb : 0x7e3f) & (w.ei ? ~0x200 : 0xffff);
  return w.outputByte === (Number(w.ei) | (locking ? 0x40 : 0)) && (w.inputWord & 0x7fff) === expected;
}

// Ordinary local request only. These checks can inhibit a request, never
// establish that S1 is closed while unlocked or release any safety function.
function lockFeedbackConsistent(coils, w) {
  const raw = w.inputWord;
  if (!Number.isInteger(raw) || raw < 0 || raw > 0xffff) return false;
  const input = n => Boolean(raw & (1 << (n - 1)));
  return w.passiveClosed === true && w.activeLocked === false && w.unlockCommand === true
    && w.si === false && w.act === false && w.resetInput === false
    && w.resetReleased === false && w.startLowSeen === false && w.resetRequired === false
    // Healthy pairs, S0 and S2 true, S1 not locked. I13 is only the KU relay return.
    && (raw & 0x3f) === 0x3b && !input(7) && input(8) && !input(9)
    && input(11) && input(12) && !input(13) && input(14) && input(15)
    && coils.length === 16 && coils.slice(0,8).every(level => level === false);
}

// Software requests are transient. No target state is restored, retried or
// written from polling. Dropping an existing request could re-lock the door.
export class AccessRequests {
  #state;
  #tickets = new Map();
  #requirePowerOff;

  constructor({ requirePowerOff = false } = {}) {
    this.#requirePowerOff = requirePowerOff;
  }

  invalidate() {
    this.#state = undefined;
    this.#tickets.clear();
  }

  observe(m, w) {
    const coils = m?.doReadback;
    const high = coils?.[C.DO_ACCESS_REQUEST];
    const valid = m?.connected && w?.connected && typeof high === "boolean"
      && Number.isFinite(m.checkedAt) && Number.isFinite(w.checkedAt)
      && Number.isInteger(w.eventCounter) && w.eventCounter >= 0 && w.eventCounter <= 0xffff
      && w.s0Ok === true && w.fault === false && w.access === high
      && coils[C.DO_NEW_START] === false && coils[C.DO_MONITORED_RESET] === false;
    const powerOff = !this.#requirePowerOff || (coils?.length === 16
      && Array.from(coils).every((v,i) => i === C.DO_ACCESS_REQUEST || v === false)
      && m.di?.[I.DI_AIR_PRESSURE_OK] === false);
    const eligible = valid && powerOff && (!this.#requirePowerOff || trialReturns(w,high))
      && (high ? lockFeedbackConsistent(coils, w)
      : w.unlockCommand === false && w.activeLocked === true && w.passiveClosed === true);
    if (!eligible) {
      this.invalidate();
      return;
    }
    const at = Math.min(m.checkedAt, w.checkedAt);
    const action = high ? "lock" : "access";
    const powered = coils[C.DO_ROBOT_POWER];
    const previous = this.#state;
    if (!previous || previous.action !== action || previous.counter !== w.eventCounter
        || previous.ku !== w.unlockCommand || previous.lock !== w.activeLocked
        || previous.closed !== w.passiveClosed || previous.powered !== powered || at - previous.last >= maxAge
        || (this.#requirePowerOff && (previous.ei !== w.ei || previous.released !== w.resetReleased
          || previous.required !== w.resetRequired || previous.startLowSeen !== w.startLowSeen))) {
      this.invalidate();
      this.#state = { action, ku: w.unlockCommand, counter: w.eventCounter,
        lock: w.activeLocked, closed: w.passiveClosed, powered, first: at, last: at,
        ei:w.ei, released:w.resetReleased, required:w.resetRequired, startLowSeen:w.startLowSeen };
    } else {
      previous.last = at;
    }
  }

  status(m, w, busy) {
    this.observe(m, w);
    const state = this.#state;
    const high = m.doReadback?.[C.DO_ACCESS_REQUEST] === true;
    const review = high || w.access === true || w.unlockCommand === true;
    const message = review
      ? "Toegang of slotopdracht actief. Controleer de cel en beide deuren ter plaatse."
      : !m.connected || !w.connected ? "Toegang wacht op actuele terugmeldingen."
      : w.s0Ok !== true ? "Toegang wacht op bevestiging van S0."
      : w.fault ? "Wieland meldt een diagnosefout."
      : this.#requirePowerOff && m.doReadback?.[C.DO_ROBOT_POWER] !== false
        ? "Deurproef wacht op DO16 laag. De eigen schakelaar schakelt K1 niet uit."
      : this.#requirePowerOff && !trialReturns(w,false)
        ? "Deurproef wacht op SI en ACT uit en overeenkomende Wieland-retouren."
      : !state ? "Controleer beide deuren en de reset- en startaanvragen."
      : "Toegang aanvragen vereist een nieuwe bevestiging.";
    if (!state || busy || state.last - state.first < stableMs) return { message };
    const now = performance.now();
    for (const [id, until] of this.#tickets) if (now >= until) this.#tickets.delete(id);
    // Keep an earlier screen's ticket valid while the operator reads the
    // confirmation. Every ticket for this state is consumed together.
    let [ticket, until] = [...this.#tickets].at(-1) || [];
    if (!ticket || until - now < confirmationMs - 1000) {
      ticket = randomUUID();
      this.#tickets.set(ticket, now + confirmationMs);
    }
    return { action: state.action, ticket, message };
  }

  claim(command, ticket, stillConnected) {
    const state = this.#state;
    const until = this.#tickets.get(ticket);
    requireCondition(state?.action === command && until > performance.now(),
      "Toegangsbevestiging ontbreekt of is verlopen. Controleer de cel en bevestig opnieuw.");
    this.#tickets.clear();
    return (m, w) => {
      this.observe(m, w);
      requireCondition(state === this.#state && performance.now() < until && stillConnected(),
        "Toegangsaanvraag vervallen. Controleer de cel en bevestig opnieuw.");
    };
  }
}
