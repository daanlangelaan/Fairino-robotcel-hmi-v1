import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { readBits, readRegisters, writeSingle } from "./modbus-client.mjs";
import { maxAge, requireCondition, readM31 } from "./m31-reader.mjs";
import { cabinet as C, inputs as I } from "./m31-map.generated.mjs";
import { PowerRequest } from "./power-request.mjs";

const sessionMs = 15 * 60_000;
const address = C.DO_NEW_START;
const i9 = 1 << 8;
const i9ReadWindowMs = 80;
const i9ReadIntervalMs = 20;
const relayReturns = (1 << 10) | (1 << 11);

// M31-U §4.10.2. Use the pulse transaction's own socket, never a cached
// setting. Reject before entering the try/finally that owns the falling edge.
export async function requireLevelMode(request, channel) {
  requireCondition(C.DO_NEW_START === 11 && C.DO_MONITORED_RESET === 13
    && (channel === C.DO_NEW_START || channel === C.DO_MONITORED_RESET),
    "Onbekend kanaal voor de HMI-puls");
  const [mode] = await readRegisters(request, 3, 13000 + channel, 1);
  requireCondition(mode === 0, `DO${channel + 1} · niveaumodus niet bevestigd. Geen HMI-puls.`);
}

// Supervised cabinet test. The HMI only requests I9. The independent
// Wieland logic decides the release. A software indication is not isolation.
export function startIssue(m, w, checkEI) {
  if (!m?.connected || !w?.connected) return "Wacht op M31 en Wieland";
  if (m.doReadback?.length !== 16 || !Array.from(m.doReadback).every((v, i) => v === (i === C.DO_ROBOT_POWER)))
    return "Alleen DO16 mag hoog zijn";
  if (m.di?.[I.DI_AIR_PRESSURE_OK] !== false) return "Controleer DI12 en de pneumatiek";
  if (w.s0Ok !== true || w.activeLocked !== true || w.passiveClosed !== true || w.fault !== false)
    return "Controleer S0, S1, S2 en Wieland-diagnose";
  if (w.si !== false || w.act !== false || w.access !== false || w.unlockCommand !== false)
    return "Controleer SI, ACT, I8 en KU";
  if (w.startLowSeen !== true || (w.inputWord & i9) !== 0) return "Wacht op I9 laag na resetvrijgave";
  return checkEI(w);
}

// Verify the actual I9 input as well as the M31 coil. A previously observed
// low at the N7 reset block alone does not establish a new start edge.
async function pulse(request, gateway, before, pulseMs, connected) {
  const verify = async value => {
    const [coil] = await readBits(request, 1, address, 1);
    requireCondition(coil === value, "DO12 niet bevestigd");
  };
  const started = performance.now();
  let high;
  try {
    await writeSingle(request, 5, address, 0xff00);
    await verify(true);
    // The gateway can still report the preceding input image just after the
    // coil write. Read during this same pulse, never write a second rising edge.
    const deadline = started + i9ReadWindowMs;
    for (;;) {
      await gateway.refresh();
      high = gateway.status();
      requireCondition(high.connected && high.checkedAt >= started && Number.isInteger(high.inputWord)
        && high.eventCounter === before.eventCounter && high.s0Ok && high.activeLocked && high.passiveClosed
        && high.resetReleased && high.startLowSeen && high.ei && !high.fault && !high.access && !high.unlockCommand
        && !high.resetRequired && !high.resetInput && connected(), "Wieland-voorwaarden bij DO12 hoog niet bevestigd");
      if (high.inputWord & i9) break;
      const waitMs = deadline - performance.now();
      requireCondition(waitMs > 0, "I9 bleef laag bij DO12 hoog");
      await delay(Math.min(waitMs, i9ReadIntervalMs));
    }
    const remaining = pulseMs - (performance.now() - started);
    requireCondition(remaining > 0, "I9 niet tijdig bevestigd");
    await delay(remaining);
  } finally {
    // Deassert once on the same socket, even on a failed high readback.
    // Reconnecting and clearing a retained output could create a new edge.
    await writeSingle(request, 5, address, 0);
    await verify(false);
  }
  const ended = performance.now();
  for (let attempt = 0; attempt < 5; attempt++) {
    await delay(50);
    await gateway.refresh();
    const w = gateway.status();
    requireCondition(connected() && w.connected && w.eventCounter === before.eventCounter
      && w.s0Ok && w.activeLocked && w.passiveClosed && !w.fault && !w.access && !w.unlockCommand
      && !w.resetInput && w.resetReleased && !w.resetRequired && w.ei,
      "Wieland-diagnose gewijzigd tijdens de startaanvraag");
    if (w.checkedAt >= ended && Number.isInteger(w.inputWord) && (w.inputWord & (i9 | relayReturns)) === 0
      && w.si === true && w.act === true)
      return { started, ended, i9High: high.checkedAt, confirmedAt: w.checkedAt };
  }
  throw new Error("I9 laag, SI, ACT of relaisretouren I11/I12 niet bevestigd");
}

export class WielandStartTrial {
  constructor({ m31, gateway, expectedMac, checkController, checkEI, pulseMs }) {
    Object.assign(this, { m31, gateway, expectedMac, checkController, pulseMs });
    this.confirmation = new PowerRequest(undefined, (m, w) => startIssue(m, w, checkEI), "Wieland Start");
    this.session = randomUUID();
    this.until = performance.now() + sessionMs;
  }

  invalidate() { this.confirmation.invalidate(); }

  observe(m, w) {
    this.confirmation.observe(m, w);
  }

  status(m, w, busy) {
    if (this.pending) return { phase: "pending" };
    if (this.result) return { phase: "confirmed", ...this.result };
    if (this.confirmation.uncertain) return { phase: "uncertain" };
    if (performance.now() >= this.until) return { phase: "blocked", message: "Tijd voor de lokale proef verstreken" };
    const offer = this.confirmation.offer(m, w, busy);
    return { phase: offer.ticket ? "available" : "blocked", session: this.session, ...offer };
  }

  async issue(ticket, connected, expectedProgram) {
    requireCondition(!this.pending && !this.result && performance.now() < this.until,
      "Wieland Start is al gebruikt of de proef is verlopen");
    const consume = this.confirmation.claim(ticket, () => connected() && performance.now() < this.until);
    this.pending = true;
    try {
      await this.checkController("newStart", expectedProgram);
      const result = await this.m31.runExclusive(async request => {
        await this.gateway.refresh();
        const checkedAt = performance.now();
        const m = await readM31(request, this.expectedMac);
        await requireLevelMode(request, address);
        const w = this.gateway.status();
        requireCondition(performance.now() - checkedAt < maxAge, "M31-meting verlopen");
        consume({ ...m, connected: true, checkedAt }, w);
        const result = await pulse(request, this.gateway, w, this.pulseMs, connected);
        const after = await readM31(request, this.expectedMac);
        requireCondition(after.doReadback.every((v, i) => v === (i === C.DO_ROBOT_POWER)),
          "M31-uitgangen gewijzigd tijdens Wieland Start");
        return result;
      });
      await this.checkController("newStartFeedback", expectedProgram);
      requireCondition(connected(), "Lokale verbinding onderbroken");
      this.result = result;
    } catch (error) {
      if (this.confirmation.uncertain) {
        throw new Error("Wieland Start onbevestigd. Geen herhaling. Controleer DO12 en I9 ter plaatse. " + error.message);
      }
      throw error;
    } finally {
      this.pending = false;
    }
  }
}
