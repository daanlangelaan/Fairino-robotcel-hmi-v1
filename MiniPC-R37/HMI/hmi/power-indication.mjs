import { cabinet as C } from "./m31-map.generated.mjs";
import { robotSampleLifetime } from "./heartbeat-status.mjs";
import { n7DiagnosticCrc, n8DiagnosticCrc, n9DiagnosticCrc, n9Observation, stopFeedbackN8 } from "./wieland-profile.mjs";

// Indication only. Never infer the K1 contact, a safe stop or door eligibility.
export const shutdownBlocked = "K1 uit geblokkeerd · geen actuele bevestiging voor lokaal uitschakelen.";

// Display only. The retained stop bit alone is compatible with a separate
// maintenance access. It cannot establish that such a session exists.
export function n8StopAccessWarning(w) {
  if (w?.connected !== true || w.crc !== n8DiagnosticCrc || w.stopEcho !== true) return "";
  const signals = [w.access === true && "toegang (I8)", w.unlockCommand === true && "de ontgrendelopdracht (KU)"].filter(Boolean);
  return signals.length
    ? "Conflict · stopaanvraag (b7) valt samen met " + signals.join(" en ") + ". Stop onbevestigd. Controleer het slot."
    : "";
}

// Diagnostic only. In particular 1103 reports output groups, not contact
// positions. None of these texts or bits provides a command permission.
export function releaseStopIndication(w, now = Date.now()) {
  if (!w?.connected || ![n7DiagnosticCrc,n8DiagnosticCrc,n9DiagnosticCrc].includes(w.crc) || !Number.isSafeInteger(w.measuredAt)
      || w.measuredAt > now || now - w.measuredAt >= 1500
      || !Number.isInteger(w.inputWord) || w.inputWord < 0 || w.inputWord > 65535
      || !Number.isInteger(w.outputByte) || w.outputByte < 0 || w.outputByte > 255
      || ["fault","s0Ok","activeLocked","passiveClosed","ei","si","act","access","unlockCommand"]
        .some(name => typeof w[name] !== "boolean")) return "Geen actuele Wieland-terugmelding voor SI en ACT.";
  if (w.crc === n9DiagnosticCrc) return "N9 · alleen diagnose · " + n9Observation(w);
  if (w.crc === n8DiagnosticCrc) {
    const text = {
      unknown:"Onvolledige terugmelding.",
      conflict:(w.stopEcho ? "Stopaanvraag nog hoog. Stop onbevestigd. " : "") + "Controleer ingangen, deuren en uitgangen.",
      inactive:"Geen stopbevestiging.", idle:"SI en ACT aan.", echo:"Verzoek ontvangen. Wacht op stopbevestiging.",
      returnPending:"SI en ACT uit gemeld. Wacht op de relaisretouren.",
      latched:"Stop vastgehouden. De aanvraag is nog hoog.",
      resetPending:"Aanvraag laag. Wacht op de resetvoorwaarden.",
      held:"Stop vastgehouden. SI en ACT uit, I11–I15 hoog. Reset nodig.",
    };
    return "N8 · alleen diagnose · " + (n8StopAccessWarning(w) || text[stopFeedbackN8(w)]);
  }
  if (w.fault || !w.s0Ok) return "Controleer de Wieland-storing en S0.";
  const outputs = Number(w.ei) | Number(w.si) << 2 | Number(w.act) << 4 | Number(w.unlockCommand) << 6;
  if (w.outputByte !== outputs) return "Opdrachten en uitgangsgroepen van de Wieland verschillen.";
  if (w.access || w.unlockCommand || !w.activeLocked || !w.passiveClosed || (w.inputWord & 0x80))
    return "Toegang, slot of deuren controleren. Geen gewone stop bevestigd.";
  if (w.si || w.act) return "N7 heeft geen aparte stopaanvraag voor SI en ACT. Een programmastop trekt deze vrijgaven niet in. Toegang aanvragen kan de deur ontgrendelen.";
  if ((w.inputWord & 0x7fff) !== (w.ei ? 0x7c3f : 0x7e3f))
    return "SI en ACT uit gemeld · controleer I7–I15, inclusief de relais en dumpventielen.";
  return "SI en ACT uit gemeld · I11–I15 hoog · EI " + (w.ei ? "aan" : "uit") + ". Geen bewijs van stilstand of drukloosheid.";
}
export function offExplanation(cell) {
  const { permitted, wieland:w, powerOff } = cell ?? {};
  const reasons = [];
  if (permitted?.power !== true && permitted?.powerOff !== true) reasons.push(permitted?.newStart === true
    ? "de sessie voor Wieland Start heeft geen K1-bediening" : "K1-bediening is niet vrijgegeven");
  if (w?.connected && (w.si || w.act)) {
    reasons.push([w.si && "SI",w.act && "ACT"].filter(Boolean).join(" en ") + (w.si && w.act ? " zijn hoog" : " is hoog"));
  }
  return reasons.length ? "K1 uit geblokkeerd · " + reasons.join(" · ") + "." : powerOff?.message || shutdownBlocked;
}
export const powerText = Object.freeze({
  off: "DO16 laag · uitschakelopdracht actief · FAIRINO offline. Spanning onbekend.",
  waiting: "DO16 hoog · FAIRINO offline · eigen schakelaar kan uit staan, controller kan opstarten of er is een storing.",
  lost: "DO16 hoog · FAIRINO offline · verbinding verloren. Stand eigen schakelaar onbekend.",
  stopped: "DO16 hoog · robot beschikbaar via netwerk · programma gestopt. Geen bewegingsvrijgave.",
  program: "DO16 hoog · FAIRINO bereikbaar · programma actief of gepauzeerd. Geen bewegingsvrijgave.",
  partial: "DO16 hoog · onvolledige communicatie met FAIRINO · robotstatus onbekend.",
  mismatch: "Afwijking · DO16 laag, maar FAIRINO bereikbaar. Controleer de voeding ter plaatse.",
  unknown: "Robotvoeding onbekend · geen geldige, actuele terugmelding.",
});

export function powerIndication(snapshot, now = Date.now()) {
  const { m31: m, power, powerUncertain, simulated } = snapshot?.cell ?? {};
  const coils = m?.doReadback;
  const unknown = { code: "unknown", text: powerText.unknown };
  if (snapshot?.mode === "mock" && simulated === true && m?.connected === true
      && typeof coils?.[C.DO_ROBOT_POWER] === "boolean") {
    const high = coils[C.DO_ROBOT_POWER];
    return { high, code: "mock", text: "Simulatie · DO16 " + (high ? "hoog" : "laag") };
  }
  if (powerUncertain) return { ...unknown, text:"K1-opdracht onbevestigd. Controleer DO16 en de voeding ter plaatse." };
  if (!Number.isSafeInteger(now) || snapshot?.mode !== "modbus" || simulated !== false || m?.connected !== true
      || !Array.isArray(m.health) || m.health.length !== 4 || Array.from(m.health).some((n,i) => n !== (i === 0 ? 1 : 0))
      || !Array.isArray(coils) || coils.length !== 16 || Array.from(coils).some(b => typeof b !== "boolean")
      || !Number.isSafeInteger(m.measuredAt) || m.measuredAt > now || now - m.measuredAt >= 1500) return unknown;
  const high = coils[C.DO_ROBOT_POWER];
  // An up-to-date coil may still be displayed on its own. In that case
  // neither direction is actionable, regardless of a previous offer.
  const noCommunication = {
    code: "unknown", high, expires: m.measuredAt + 1500,
    text: (high ? "DO16 hoog" : "DO16 laag") + " · robotstatus onbekend · geen actuele verbindingsmeting.",
  };
  const { connected, controller } = snapshot;
  const rpc = controller?.rpcConnected;
  if (typeof connected !== "boolean" || typeof rpc !== "boolean" || !power) return noCommunication;
  const state = controller.programState;
  if (state != null && ![1,2,3].includes(state)) return noCommunication;
  const reachable = connected || rpc || controller.loadedProgramKnown === true || [1,2,3].includes(state);
  // Older servers only expose positive replies during the controller sample
  // lifetime. With no replies they cannot distinguish an expired poll from
  // an actual failed poll. Never report that case as a confirmed offline poll.
  const at = power.communicationAt;
  const legacy = at === undefined && reachable;
  if (at === undefined && !reachable) {
    return { ...noCommunication, text: high
      ? "DO16 hoog · geen antwoord van FAIRINO · opstart of storing mogelijk. Meettijd en robotstatus onbekend."
      : "DO16 laag · uitschakelopdracht actief · geen antwoord van FAIRINO. Meettijd en robotstatus onbekend." };
  }
  if (!legacy && (!Number.isSafeInteger(at) || at > now || now - at >= robotSampleLifetime)) return noCommunication;
  const code = !high ? (reachable ? "mismatch" : "off")
    : !reachable ? (power.code === "lost" ? "lost" : "waiting")
    : !connected || !rpc || ![1,2,3].includes(state) ? "partial"
    : state === 1 ? "stopped" : "program";
  if (power.code !== code) return noCommunication;
  return { high, code, text: powerText[code],
    expires: Math.min(m.measuredAt + 1500, legacy ? Infinity : at + robotSampleLifetime) };
}
