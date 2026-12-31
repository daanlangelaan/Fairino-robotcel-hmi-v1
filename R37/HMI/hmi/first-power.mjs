import { randomUUID } from "node:crypto";
import { cabinet, inputs } from "./m31-map.generated.mjs";
import { maxAge, requireCondition } from "./m31-reader.mjs";

// Supervised first energization. These observations can inhibit a local
// command. They cannot establish electrical isolation or prevent motion.
function inhibit(m, w, checkEI) {
  if (!m?.connected || !w?.connected) return "Wacht op actuele M31- en Wieland-metingen";
  if (m.doReadback?.length !== 16 || !Array.from(m.doReadback).every(v => v === false))
    return "Controleer de M31-uitgangen. Voor de eerste inschakeling moeten alle 16 laag zijn.";
  if (m.di?.[inputs.DI_AIR_PRESSURE_OK] !== false) return "Controleer de drukmelding DI12";
  if (w.s0Ok !== true || w.activeLocked !== true || w.passiveClosed !== true || w.fault !== false)
    return "Controleer S0, S1, S2 en Wieland-storingen";
  if (checkEI) {
    if (w.si !== false || w.act !== false || w.access !== false || w.unlockCommand !== false)
      return "Controleer SI, ACT, toegang en KU";
    return checkEI(w);
  }
  if (w.ei !== false || w.si !== false || w.act !== false || w.unlockCommand !== false || w.outputByte !== 0)
    return "Wacht op lage EI-, SI-, ACT- en KU-opdrachten";
  if (w.resetRequired !== true || w.resetReleased !== false || w.startLowSeen !== false
      || w.access !== false || w.resetInput !== false) return "Controleer de ruststand vóór reset en start";
  // 1102: healthy S0/S1/S2 pairs, I7–9 low, I10–15 returns high. I16 spare.
  if (!Number.isInteger(w.inputWord) || w.inputWord < 0 || w.inputWord > 65535
      || (w.inputWord & 0x7fff) !== 0x7e3f) return "Controleer de ingangsgroepen en relaisretouren I10–I15";
  if (!Number.isInteger(w.eventCounter) || w.eventCounter < 0 || w.eventCounter > 65535)
    return "Wieland-gebeurtenisteller ontbreekt";
}

// No persistent command or retries. Bind the local dialog to a continuous
// observation interval. Changing the event counter also catches short stops.
export class FirstPower {
  #until;
  #state;
  #phase;
  #checkEI;
  #counter;
  #clock;
  constructor(clock = () => performance.now(), checkEI = null) {
    this.#clock = clock;
    this.#until = clock() + 15 * 60_000;
    this.#checkEI = checkEI;
    this.#phase = checkEI ? "reset" : "relay";
  }

  invalidate() { this.#state = undefined; }

  // Only after verified DO14 and I7 high and low. No output is written
  // here. The next local confirmation needs a new, stable N7 sample.
  resetObserved() {
    requireCondition(this.#phase === "pulse", "Geen geldige resetaanvraag");
    this.#phase = "power";
    this.invalidate();
  }

  interrupt() {
    if (this.#phase === "pulse" || this.#phase === "power") this.#phase = "spent";
    this.invalidate();
  }

  observe(m, w) {
    if (m?.connected && m.doReadback?.[cabinet.DO_ROBOT_POWER]) this.#phase = "spent";
    if (this.#phase === "pulse" || this.#phase === "power") {
      if (!m?.connected || !w?.connected || w.eventCounter !== this.#counter || w.s0Ok !== true
        || w.fault !== false || w.activeLocked !== true || w.passiveClosed !== true
        || w.si !== false || w.act !== false || w.access !== false || w.unlockCommand !== false)
        this.interrupt();
    }
    const now = this.#clock();
    const reason = this.#phase === "spent" ? "Aanvraag verbruikt of vervallen. Controleer DO16 en FAIRINO."
      : this.#phase === "pulse" ? "Controle van de resetpuls via DO14 en I7"
      : now >= this.#until ? "Tijd voor de eerste inschakeling verstreken"
      : inhibit(m, w, this.#phase === "power" ? this.#checkEI : null);
    if (reason) {
      this.invalidate();
      return { message: reason };
    }
    const at = Math.min(m.checkedAt, w.checkedAt);
    if (!Number.isFinite(at) || now - at >= maxAge || at > now) {
      this.invalidate();
      return { message: "Metingen verlopen" };
    }
    if (!this.#state || this.#state.counter !== w.eventCounter || at - this.#state.last >= maxAge) {
      this.#state = { counter: w.eventCounter, first: at, tickets: new Map() };
    }
    const state = this.#state;
    state.last = at;
    if (at - state.first < 250) return { message: "Wacht op stabiele terugmeldingen" };
    for (const [id, until] of state.tickets) if (now >= until) state.tickets.delete(id);
    let [ticket, until] = [...state.tickets].at(-1) || [];
    if (!ticket || until - now < 15000) {
      ticket = randomUUID();
      state.tickets.set(ticket, now + 20000);
    }
    if (this.#phase === "reset") return { ticket, action: "reset",
      message: "Reset Wieland beschikbaar · K1 blijft uit · controleer de cel en bevestig lokaal" };
    if (this.#phase === "power") return { ticket, action: "power",
      message: "Resetvrijgave en EI ontvangen · Robotvoeding aan beschikbaar · robotstart geblokkeerd" };
    return { ticket, message: "Eerste inschakeling · alleen K1 · reset en robotstart geblokkeerd" };
  }

  claim(ticket, stillConnected, command = "power") {
    requireCondition(command === (this.#phase === "reset" ? "reset" : "power"),
      "Opdracht hoort niet bij deze bevestiging");
    const state = this.#state;
    const until = state?.tickets.get(ticket);
    requireCondition(until > this.#clock(), "Bevestiging voor K1 ontbreekt of is verlopen. Bevestig opnieuw.");
    state.tickets.clear();
    return (m, w) => {
      this.observe(m, w);
      requireCondition(state === this.#state && until > this.#clock() && stillConnected(),
        "Voedingsaanvraag vervallen. Controleer de cel en bevestig opnieuw.");
      // Spend before FC05. Even an ambiguous reply must never allow a retry.
      this.#counter = state.counter;
      this.#phase = command === "reset" ? "pulse" : "spent";
      this.invalidate();
    };
  }
}
