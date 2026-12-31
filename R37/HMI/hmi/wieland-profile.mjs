// Diagnostic identity pins. Neither field permissions nor a write address.
export const n7DiagnosticCrc = "9ef6a0e3";
export const n8DiagnosticCrc = "41221ebd";
export const n9DiagnosticCrc = "74600eeb";
// The first native build failed the last timer-cycle stop test. Never
// interpret that identity, even when a caller mistakenly supplies its pin.
export const rejectedTimerCrc = "2ed31b14";

export function stopDiagnosticProfile(crc) {
  if (crc === n9DiagnosticCrc) return "N9";
  if (crc === n8DiagnosticCrc) return "N8";
  return null;
}

// N9 is observation only. A single sample cannot tell if KU was already
// active, if a request expired, or if both inputs were low in a prior scan.
export function n9Observation(w) {
  if (w?.crc !== n9DiagnosticCrc || w.connected !== true
    || ["stopEcho","stopLatched","access","unlockCommand"].some(key=>typeof w[key] !== "boolean"))
    return "Onvolledige terugmelding.";
  return "Stopecho b7 " + (w.stopEcho ? "hoog" : "laag")
    + " · toegang I8 " + (w.access ? "hoog" : "laag")
    + " · KU-opdracht " + (w.unlockCommand ? "hoog" : "laag")
    + " · stopgeheugen b6 " + (w.stopLatched ? "hoog" : "laag")
    + ". Geen stopbevestiging of bedienvrijgave.";
}

export function stopFeedbackN8(w) {
  if (w?.crc !== n8DiagnosticCrc || w.connected !== true
    || !Number.isInteger(w.inputWord) || w.inputWord < 0 || w.inputWord > 65535
    || !Number.isInteger(w.eventCounter) || w.eventCounter < 0 || w.eventCounter > 65535
    || ["fault","s0Ok","activeLocked","passiveClosed","ei","si","act","access","unlockCommand",
        "resetInput","resetReleased","startLowSeen","resetRequired","stopEcho","stopLatched"]
      .some(k=>typeof w[k] !== "boolean")) return "unknown";
  const outputs = +w.ei | (+w.si << 2) | (+w.act << 4) | (+w.unlockCommand << 6);
  if (w.outputByte !== outputs || w.fault || !w.s0Ok || !w.activeLocked || !w.passiveClosed
    || w.access || w.unlockCommand || w.resetInput || (w.inputWord & 0x1ff) !== 0x3f) return "conflict";
  if (!w.stopEcho && !w.stopLatched) {
    return w.ei && w.si && w.act && w.resetReleased && w.startLowSeen && !w.resetRequired
      && (w.inputWord & 0x7fff) === 0x103f ? "idle" : "inactive";
  }
  if (!w.stopLatched) return "echo";
  if (w.resetReleased || w.startLowSeen || w.si || w.act) return "conflict";
  // With EI held, I10 remains low. I11..15 can lag the commands.
  if ((w.inputWord & 0x7fff) !== (w.ei ? 0x7c3f : 0x7e3f)) return "returnPending";
  if (w.stopEcho) return "latched";
  return w.resetRequired ? "held" : "resetPending";
}

// The source word, the decoded fields and the individual feedback lines must
// agree. This is classification of a single N9 sample, never a permission.
// A session (including freshness) is checked separately by the observer.
const n9Flags = ["fault","alive","resetInput","s0Ok","resetReleased","startLowSeen",
  "stopLatched","stopEcho","activeLocked","passiveClosed","access","unlockCommand",
  "ei","si","act","resetRequired"];
const word = n => Number.isInteger(n) && n >= 0 && n <= 0xffff;

export function n9StopStatus(w) {
  const unknown = message => ({phase:"unknown",message});
  const conflict = message => ({phase:"conflict",message});
  if (w?.crc !== n9DiagnosticCrc || w.connected !== true || w.diagnosticWord !== 0xffff
      || !Array.isArray(w.rawWords) || w.rawWords.length !== 4 || !Array.from(w.rawWords).every(word))
    return unknown("N9 · volledige actuele diagnose ontbreekt.");
  const [bits, counter, raw, outputs] = w.rawWords;
  if (w.inputWord !== raw || w.outputByte !== outputs || w.eventCounter !== counter
      || n9Flags.some((name,i)=>w[name] !== Boolean(bits & (1<<i))))
    return unknown("N9 · ontvangen woorden en uitlezing verschillen.");
  if (w.stopEcho && (w.access || w.unlockCommand)) {
    const raised = [w.access && "I8", w.unlockCommand && "KU"].filter(Boolean).join(" en ");
    return conflict("Stopecho b7 en "+raised+" tegelijk hoog. Stopverloop onbekend.");
  }
  if (w.fault || !w.s0Ok) return conflict("Storing of S0 onderbroken. Stopverloop onbekend.");
  const image = +w.ei | (+w.si << 2) | (+w.act << 4) | (+w.unlockCommand << 6);
  if (outputs !== image || Boolean(raw & 0x40) !== w.resetInput || Boolean(raw & 0x80) !== w.access
      || (w.i9 !== undefined && Boolean(raw & 0x100) !== w.i9))
    return conflict("N9 · in- of uitgangen wijken af.");
  if (w.access || w.unlockCommand)
    return {phase:"access",message:w.unlockCommand
      ? "KU-opdracht actief. De stand van het slot is onbekend."
      : "Toegangsaanvraag I8 actief. KU-opdracht laag."};
  if (!w.activeLocked || !w.passiveClosed || w.resetInput || (raw & 0x1ff) !== 0x3f)
    return conflict("Controleer S1, S2, I7 en I9. Geen eenduidig stopbeeld.");
  if (!w.stopEcho && !w.stopLatched) {
    if (w.ei && w.si && w.act && w.resetReleased && w.startLowSeen && !w.resetRequired
        && raw === 0x103f)
      return {phase:"idle",message:"SI en ACT hoog. Stopecho en stopgeheugen laag."};
    return {phase:"inactive",message:"Stopecho en stopgeheugen laag."};
  }
  // With EI retained I10 stays low and, without KU, I13 stays high.
  // Only SI, ACT and the dump returns may be in transit during this stop.
  if (!w.ei || (raw & 0x9200) !== 0x1000)
    return conflict("Controleer EI, I10 en I13. Stopverloop onbekend.");
  if (!w.stopLatched) {
    if (raw !== 0x103f || !w.si || !w.act || !w.resetReleased || !w.startLowSeen || w.resetRequired)
      return conflict("Stopecho zonder passend beginbeeld.");
    return {phase:"echo",message:"Stopecho b7 hoog. Stopgeheugen b6 nog laag."};
  }
  if (w.resetReleased || w.startLowSeen || w.si || w.act || (w.stopEcho && w.resetRequired))
    return conflict("Stopgeheugen en vrijgaven spreken elkaar tegen.");
  if (raw !== 0x7c3f)
    return {phase:"returnPending",message:"SI en ACT laag. Controleer retouren I11, I12, I14 en I15."};
  if (w.stopEcho)
    return {phase:"latched",message:"Stopecho b7 en stopgeheugen b6 hoog."};
  return w.resetRequired
    ? {phase:"held",message:"Stopecho laag, stopgeheugen hoog. EI hoog, SI en ACT laag. Reset nodig."}
    : {phase:"resetPending",message:"Stopecho laag, stopgeheugen hoog. Resetvraag nog laag."};
}

// Synthetic scan for the existing R2 simulator. Never relabel a field
// reading. Neither a real heartbeat nor a request receipt is generated.
export function n9ModelSample(w) {
  if (!w || w.simulated === false || w.rawWords !== undefined || (w.crc !== undefined && w.crc !== n9DiagnosticCrc))
    throw new TypeError("Uitsluitend een virtueel N9-bronbeeld");
  const sample = {alive:false,diagnosticWord:0xffff,...w,simulated:true,crc:n9DiagnosticCrc};
  const bits = n9Flags.reduce((value,name,i)=>value | (+sample[name] << i),0);
  sample.rawWords = [bits,sample.eventCounter,sample.inputWord,sample.outputByte];
  return sample;
}
