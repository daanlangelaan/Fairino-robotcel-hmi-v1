// Observation only. No transport, timers, output calls or command permissions.
// The installed N7 has neither stopEcho nor stopLatched. N8 has no field
// command adapter. Only the R2 test double can provide the full evidence.
import {localAirProof} from "./n9-air-owner.mjs";
import { pairedStopEvidence } from "./n9-pressure.mjs";
import { validProcessImage } from "./n9-cabinet.mjs";
import { maxAge } from "./m31-reader.mjs";
import { n7DiagnosticCrc, n8DiagnosticCrc, n9DiagnosticCrc, n9Observation, n9StopStatus, stopFeedbackN8 } from "./wieland-profile.mjs";
export { n9StopStatus, n9ModelSample } from "./wieland-profile.mjs";
export const shutdownSteps = Object.freeze([
  "cycleComplete", "programStopped", "osAccepted", "controlledShutdownConfirmed",
  "stopIdle", "stopRequestHigh", "stopLatchedRise", "stopRequestLow",
  "stopLatchedHeld", "returnsStable", "powerOffRequested", "powerOffConfirmed", "maintenanceEnd",
]);

export class ShutdownSequence {
  #last;
  #index = 0;
  #failed = false;
  #request;
  #issuedAt;
  #releaseOnly = false;
  #n9 = false;
  #upstream = false;
  #retained = 0;
  // Explicit opt-in. The N8 observer must never auto-select a new PLC
  // profile based on incoming traffic. These observers have no transport.
  static n9({ordinary=false,upstream=false,retained=0}={}) {
    if(!validProcessImage(retained) || (retained && (!ordinary || !upstream)))
      throw new TypeError("Procesuitgangen zijn uitsluitend bij de afzonderlijke elektrische stop meetbaar");
    if (typeof ordinary !== "boolean" || typeof upstream !== "boolean" || (upstream && !ordinary)) throw new TypeError("Ongeldige stopkeuze");
    const sequence = ordinary ? ShutdownSequence.ordinaryStop() : new ShutdownSequence();
    sequence.#n9 = true;
    // Electrical receipt only. Never apply this to a shutdown or K1.
    sequence.#upstream = upstream;
    sequence.#retained = retained;
    return sequence;
  }
  // An ordinary stop observes the same exchange, with the controller on.
  // It can never enter the power-off steps, even with synthetic evidence.
  static ordinaryStop() {
    const sequence = new ShutdownSequence();
    sequence.#releaseOnly = true;
    sequence.#index = shutdownSteps.indexOf("stopIdle");
    return sequence;
  }
  get phase() {
    return this.#failed ? "unknown" : this.#last ? shutdownSteps[this.#index - 1] : "idle";
  }
  invalidate() { this.#failed = true; }

  // Evidence from the requesting side, distinct from the PLC echo. A client
  // disconnect can also drop the echo. No exposure of this method over HTTP.
  confirmRequest(level, session, at) {
    const last = this.#last;
    if (!last || (this.#n9 && at < last.now) || !Number.isFinite(at) || at < last.time || at - last.time >= maxAge
        || session !== last.session || typeof level !== "boolean" || level === this.#request
        || this.phase !== (level ? "stopIdle" : "stopLatchedRise")) {
      this.invalidate();
      throw Object.assign(new Error("Stopaanvraag onbevestigd"), {statusCode:409});
    }
    this.#request = level;
    this.#issuedAt = at;
  }

  observe(step, s) {
    const last = this.#last;
    const rise = shutdownSteps.indexOf("stopLatchedRise");
    // Either one or two gateway samples can represent the rising edge.
    // An unchanged held level is another sample, never a second request.
    const combined = step === "stopLatchedRise" && this.#index === rise - 1;
    const held = step === "stopLatchedRise" && this.#index === rise + 1;
    const repeat = ["cycleComplete","returnsStable"].includes(step) && this.phase === step;
    const i = combined || held ? rise : repeat ? this.#index - 1 : this.#index;
    const from = phase => i >= shutdownSteps.indexOf(phase);
    const afterShutdown = !this.#releaseOnly && from("controlledShutdownConfirmed");
    const stopped = from("stopLatchedRise");
    const request = from("stopRequestHigh") && !from("stopRequestLow");
    const powerOff = from("powerOffConfirmed");
    // An electrical receipt must not certify a process pause, venting or
    // shutdown. Observe the same isolated bank throughout this exchange.
    const retained = this.#n9 && this.#releaseOnly && this.#upstream && this.#retained!==0;
    // Only the explicit electrical stop in an enclosed session can use
    // this observation. The direct FR5 frame pair and N9 guards remain
    // mandatory for every step. No claim of independent motion inhibition.
    const closed=retained && s?.guardedStop?.proof?.source==="closedCell" &&
      s.guardedStop.proof.rest && s.guardedStop.proof.otherControlsExcluded===true &&
      s.guardedStop.proof.areaClear===true && s.guardsClosed===true;
    const idle = s?.cycleRunning === false && (retained ?
      s.processOff===false && s.processImage===this.#retained &&
      (s.guardedStop!==undefined ? !s.pair && s.airIsolated===false &&
        localAirProof(s.guardedStop.proof,s.guardedStop.session,s.counter) :
        s.pair===undefined ? s.airIsolated===true :
        s.airIsolated===false && pairedStopEvidence(s.pair.token,s.pair.client,s.pair.proof,s.counter)) &&
      (closed || (s.motionBlocked===true && s.externalStartBlocked===true)) &&
      s.exclusive===true && s.fr5Stopped===true
      : s.processOff===true && (s.processImage===undefined || s.processImage===0));
    const w = s?.wieland;
    const feedback = this.#n9 ? n9StopStatus(w).phase : stopFeedbackN8(w);
    const inStop = from("stopIdle");
    const time = w?.checkedAt;
    const fresh = Number.isFinite(time) && Number.isFinite(s?.now)
      && s.now >= time && s.now - time < maxAge
      && (!last || (time > last.time && time - last.time < maxAge));
    const expected = !from("stopRequestHigh") ? feedback === "idle"
      : !stopped ? feedback === "echo"
      : request ? ["returnPending","latched"].includes(feedback)
      : from("returnsStable") ? feedback === "held"
      : ["returnPending","resetPending","held"].includes(feedback);
    // A held bit is insufficient. Verify progression of the independent
    // returns and require two ordered held images before accepting the
    // explicit stable indication. No hardware settling time is inferred.
    const n9Valid = !this.#n9 || (fresh && time >= 0
      && (!last || (s.now >= last.now && s.now-last.now < maxAge))
      && s.do12 === false && s.do14 === false && typeof s.pressure === "boolean"
      && (!last?.stopped || ((w.inputWord & last.restored) === last.restored
        && (!last.resetRequired || w.resetRequired)
        && (this.#upstream || last.pressure || !s.pressure)))
      && (!from("stopRequestHigh") || from("returnsStable") || time-this.#issuedAt < maxAge)
      && (!from("returnsStable") || (last?.feedback === "held" && (this.#upstream || last.pressure === false))));
    const valid = n9Valid && !this.#failed && i < shutdownSteps.length && shutdownSteps[i] === step
      && !(this.#releaseOnly && from("powerOffRequested"))
      && fresh && expected && w.eventCounter === s.counter
      && (!inStop || (s.stopRequest === w.stopEcho && s.stopLatched === w.stopLatched))
      && (!from("stopRequestHigh") || (this.#request === request && time > this.#issuedAt))
      && s.si === w.si && s.act === w.act && s.ei === w.ei
      && s.resetRequired === w.resetRequired && s.resetReleased === w.resetReleased
      && s.inputWord === w.inputWord && s.outputByte === w.outputByte
      && idle && s.fresh === true && s.identityValid === true && s.heartbeatValid === true
      && typeof s.session === "string" && s.session.length > 0
      && Number.isSafeInteger(s.sample) && s.sample >= 0
      && Number.isInteger(s.counter) && s.counter >= 0 && s.counter <= 65535
      && (!last || (last.session === s.session && last.counter === s.counter && s.sample > last.sample))
      && s.guardsClosed === true && s.s0Ok === true && s.fault === false
      && s.do11 === false && s.i8 === false && s.ku === false && s.i7 === false && s.i9 === false
      && s.ei === true && s.do16 === !from("powerOffRequested")
      && s.powerOffConfirmed === powerOff
      && s.programStopped === (!this.#releaseOnly && from("programStopped")) && (!s.programStopped || s.standstill === true)
      && s.controllerOnline === !afterShutdown
      && s.osAccepted === (!this.#releaseOnly && from("osAccepted")) && s.shutdownConfirmed === afterShutdown
      && s.stopRequest === request && s.stopLatched === stopped
      && typeof s.si === "boolean" && typeof s.act === "boolean"
      && (stopped || (s.si && s.act))
      && (!from("returnsStable") || (s.si === false && s.act === false
        && s.resetRequired === true && s.resetReleased === false && s.returnsStable === true
        && (this.#upstream || s.pressure === false) && s.outputByte === 1 && Number.isInteger(s.inputWord)
        && s.inputWord >= 0 && s.inputWord <= 65535 && (s.inputWord & 0x7fff) === 0x7c3f));
    if (!valid) {
      this.invalidate();
      throw Object.assign(new Error("Afsluiten onbevestigd bij " + step + ". Geen automatische herhaling."), {statusCode:409});
    }
    this.#last = {session:s.session, counter:s.counter, sample:s.sample, time,
      now:s.now, stopped, feedback, restored:w.inputWord & 0x6c00,
      pressure:s.pressure, resetRequired:w.resetRequired};
    this.#index = i+1;
    return this.phase;
  }
}

// Field diagnostic only. Local switch-off is a separate operator action.
// Do not reconstruct a shutdown session from the last values after a restart.
export function fieldShutdownStatus(power, w, cycleStop, programEnd) {
  const unavailable = {available:false, shutdownFeedback:false, separateStop:false, powerFeedback:false};
  const status = (phase, message) => ({...unavailable, phase, message});
  if (!w?.connected || ![n7DiagnosticCrc,n8DiagnosticCrc,n9DiagnosticCrc].includes(w.crc) || w.fault || !w.s0Ok)
    return status("unknown", "Controleer de Wieland-diagnose en S0.");
  if (w.crc === n9DiagnosticCrc)
    return status("diagnostic", "N9 · alleen diagnose · " + n9Observation(w));
  if (w.crc === n8DiagnosticCrc) return {...status("diagnostic", "N8 · alleen diagnose. Fysiek afsluiten is niet beschikbaar."),
    feedback:stopFeedbackN8(w)};
  if (cycleStop === "running") return status("finishing", "Het huidige product wordt afgemaakt.");
  if (["conflict","interrupted","unconfirmed","unverified","unknown"].includes(cycleStop))
    return status("unknown", "Normale programmastop onbevestigd.");
  if (programEnd?.ticket && cycleStop === "idle") return status("idle", "Cyclus in rust. Beëindig R2 afzonderlijk.");
  if (power?.code === "program") return status("program", "Wacht op bevestigde programmastop.");
  if (power?.code === "stopped") return status("stopped",
    "Programma gestopt. Een bevestiging dat de controller is afgesloten ontbreekt.");
  if (power?.code === "off") return status("commandOff", "DO16 laag. De werkelijke stand van K1 is onbekend.");
  if (["waiting","lost"].includes(power?.code)) return status("offline",
    "FAIRINO offline. Afsluiting van de controller is niet bevestigd.");
  return status("unknown", "Geen actuele bevestiging van de controllerstatus.");
}
