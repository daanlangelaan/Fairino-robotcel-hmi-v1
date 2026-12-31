import { createConnection } from "node:net";
import { requireCondition } from "./m31-reader.mjs";

// FR5 V3.9.5 fixed status frame, as in tools/r2_observation.py. The stream
// is receive-only. A different layout must never be treated as standstill.
const frameSize = 1236;

export function fr5StopMessage(mainCode, subCode, fallback) {
  return mainCode === 5 && subCode === 1
    ? "FR5 5/1 · Onjuist aantal actieve EtherCAT-slaves."
    : fallback;
}

export function stoppedFrame(frame, stopActive) {
  return checkFrame(frame, stopActive, false);
}

function checkFrame(frame, stopActive, idleProgram) {
  requireCondition(frame.length === frameSize && frame.readUInt16LE(0) === 0x5a5a
    && frame.readUInt16LE(3) + 7 === frameSize, "Onbekend FR5-statusformaat");
  const checksum = frame.subarray(0, -2).reduce((sum, value) => sum + value, 0) & 0xffff;
  requireCondition(checksum === frame.readUInt16LE(frameSize - 2), "FR5-controlesom fout");
  const mainCode = frame.readInt32LE(7), subCode = frame.readInt32LE(11);
  const idle = idleProgram
    ? frame[5] === 2 && [0,1].includes(frame[15]) && [0,1].includes(frame.readInt32LE(771))
    : frame[5] === 1 && frame[15] === 1 && frame.readInt32LE(771) === 0;
  requireCondition(idle && frame[6] === 1
    && mainCode === 0 && subCode === 0
    && frame[549] === 0 && frame[550] === 1 && frame.readInt32LE(555) === 0
    && frame[559] === 0,
    idleProgram ? "FR5 vereist een wachtend programma, stilstand en een lege wachtrij"
      : fr5StopMessage(mainCode, subCode,
        "FR5 vereist handbediening, stilstand, uitgeschakelde aandrijvingen en een lege wachtrij"));
  requireCondition(frame[564] === Number(stopActive) && frame[565] === Number(stopActive),
    "FR5 · SI0 en SI1 komen niet overeen met de verwachte stopstand");
  return frame[2];
}

export async function checkStandstill(host, stopActive) {
  return readPair(host, stopActive, false);
}

// For terminating idle Lua only. This weaker observation can never be used
// for a drive, reset, access, OS shutdown or K1 decision.
export async function checkIdleProgram(host) {
  return readPair(host, false, true);
}

async function readPair(host, stopActive, idleProgram) {
  const socket = createConnection({ host, port: 20004 });
  const timeout = setTimeout(() => socket.destroy(new Error("FR5-status ontbreekt")), 900);
  let bytes = Buffer.alloc(0);
  let previous;
  try {
    for await (const chunk of socket) {
      bytes = Buffer.concat([bytes, chunk]);
      while (bytes.length >= frameSize) {
        const counter = checkFrame(bytes.subarray(0, frameSize), stopActive, idleProgram);
        if (previous !== undefined) {
          const advance = (counter - previous + 256) % 256;
          if (advance === 1) return;
          // The FR5 periodically advances by two between 10 ms reports.
          // Start a new pair and keep the original deadline and all frame checks.
          requireCondition(advance === 2, "FR5-status niet aaneengesloten");
        }
        previous = counter;
        bytes = bytes.subarray(frameSize);
      }
    }
    throw new Error("Onvolledige FR5-status");
  } finally {
    clearTimeout(timeout);
    socket.destroy();
  }
}
