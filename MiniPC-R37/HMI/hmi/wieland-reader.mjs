import { readRegisters } from "./modbus-client.mjs";
import { requireCondition } from "./m31-reader.mjs";
import { n7DiagnosticCrc, rejectedTimerCrc, stopDiagnosticProfile } from "./wieland-profile.mjs";

async function readWireCrc(request) {
  const words = await readRegisters(request, 3, 1199, 2);
  return words.map(word => word.toString(16).padStart(4, "0")).join("");
}

// Application profile R2. The gateway must route named logic results to these
// wire bytes. Never infer them from the two channels of a safety input.
export async function readWieland(request, expectedCrc, i7Mapped = false, accessMapped = false, diagnosticOnly = false) {
  // With an unbound N6 in read-only commissioning, identify it but never
  // interpret a process word, learn a CRC automatically or publish valid bits.
  if (diagnosticOnly && accessMapped && !expectedCrc) {
    const observed = await readWireCrc(request);
    throw new Error("Wieland · CRC ontvangen " + observed.toUpperCase() + " · identiteit nog niet bevestigd");
  }
  requireCondition(/^[a-f0-9]{8}$/i.test(expectedCrc) && !/^0+$/.test(expectedCrc),
    "Geen geverifieerde Wieland-projectidentiteit");
  const crc = await readWireCrc(request);
  requireCondition(crc !== rejectedTimerCrc, "Afgekeurde Wieland-projectidentiteit");
  requireCondition(crc === expectedCrc.toLowerCase(), "Afwijkende Wieland-projectidentiteit");
  const stopProfile = stopDiagnosticProfile(crc);
  requireCondition(stopProfile !== "N9" || accessMapped, "N9 vereist de volledige diagnosemeting");
  // A fixed identity selects diagnostics only. Never infer it from status bits.
  const [process, eventCounter, inputs, outputs] = await readRegisters(request, 3, 1099, accessMapped ? 4 : 1);
  const [diagnosticWord] = await readRegisters(request, 3, 1299, 1);
  const bit = index => Boolean(process & (1 << index));
  return {
    activeLocked: bit(8), passiveClosed: bit(9), access: bit(10), unlockCommand: bit(11),
    ei: bit(12), si: bit(13), act: bit(14), resetRequired: bit(15),
    fault: bit(0), alive: bit(1), diagnosticWord, crc,
    ...(i7Mapped || accessMapped ? { resetInput: bit(2) } : {}),
    ...(accessMapped ? { s0Ok: bit(3), eventCounter, inputWord: inputs, outputByte: outputs & 0xff } : {}),
    ...(accessMapped && (crc === n7DiagnosticCrc || stopProfile)
      ? { resetReleased: bit(4), startLowSeen: bit(5) } : {}),
    ...(accessMapped && stopProfile ? { stopEcho:bit(7), stopLatched:bit(6),
      rawWords:[process,eventCounter,inputs,outputs] } : {}),
  };
}
