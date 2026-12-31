import { createConnection } from "node:net";
import { FairinoRpcClient } from "./fairino-rpc.mjs";
import { fr5StopMessage, stoppedFrame } from "./fr5-standstill.mjs";
import { requireCondition as check } from "./m31-reader.mjs";

// Same fixed FR5 3.9.5 stream and deadline as checkStandstill. Its normal
// return value discards the raw frames needed by the N9 exchange.
const bytesPerFrame = 1236;
const limit = 900;

class StatusClient extends FairinoRpcClient {
  call(name, parameters = []) {
    check(["GetProgramState", "GetRobotErrorCode"].includes(name) && !parameters.length,
      "Alleen FR5-status toegestaan");
    return super.call(name);
  }
}

async function readPair(stream, signal) {
  let first, previous, siActive;
  let frame = Buffer.alloc(bytesPerFrame), filled = 0;
  for await (const chunk of stream) {
    signal.throwIfAborted();
    check(Buffer.isBuffer(chunk), "Onbekende FR5-statusbytes");
    for (let cursor = 0; cursor < chunk.length;) {
      const count = chunk.copy(frame, filled, cursor);
      cursor += count;
      filled += count;
      if (filled < bytesPerFrame) break;
      // Check the two SI channels within and across frames. The caller
      // compares this observation with the independent Wieland phase.
      siActive ??= frame[564] === 1;
      const counter = stoppedFrame(frame, siActive);
      if (first) {
        const step = (counter - previous + 256) % 256;
        if (step === 1) return [first, frame];
        // As in the existing reader, +2 can only begin a new pair.
        check(step === 2, "FR5-status niet aaneengesloten");
      }
      first = frame;
      previous = counter;
      frame = Buffer.alloc(bytesPerFrame);
      filled = 0;
    }
  }
  throw new Error("Onvolledige FR5-status");
}

// Source injection is confined to construction. The production reader below
// accepts no caller-supplied statuses, RPC methods or status port.
export function createN9StoppedReader({rpcFor, openStatus}) {
  return async function readN9Stopped({host, rpcPort = 20003, signal} = {}) {
    check(signal instanceof AbortSignal, "Afbreeksignaal ontbreekt");
    signal.throwIfAborted();
    check(typeof host === "string" && host.trim() && Number.isInteger(rpcPort)
      && rpcPort > 0 && rpcPort <= 65535, "FR5-adres of RPC-poort ontbreekt");
    const checkedAt = performance.now();
    const deadline = new AbortController();
    const local = AbortSignal.any([signal, deadline.signal]);
    const timeout = setTimeout(() => deadline.abort(new Error("FR5-meting verlopen")), limit);
    let stream, abort;
    try {
      const rpc = rpcFor({host, port:rpcPort, timeout:limit});
      stream = openStatus({host, port:20004});
      local.throwIfAborted();
      const interrupted = new Promise((_,reject) => {
        abort = () => reject(local.reason);
        local.addEventListener("abort", abort, {once:true});
      });
      // Existing RPC getters have their own socket timeout. Abort the wait
      // even if a pending getter resolves late. No result or pair is cached.
      const [frames, programState, error] = await Promise.race([
        Promise.all([readPair(stream, local), rpc.getProgramState(), rpc.getRobotErrorCode()]),
        interrupted,
      ]);
      local.throwIfAborted();
      check(performance.now()-checkedAt < limit, "FR5-meting verlopen");
      const {mainCode,subCode} = error ?? {};
      check(mainCode === 0 && subCode === 0, fr5StopMessage(mainCode,subCode,"FR5-foutstatus niet bevestigd"));
      check(programState === 1, "FR5-programma niet gestopt");
      return {connected:true, checkedAt, programState, mainCode, subCode, frames};
    } finally {
      clearTimeout(timeout);
      if (abort) local.removeEventListener("abort", abort);
      stream?.destroy();
    }
  };
}

// An active local observer already owns 20004. Request two *future*
// frames from that same stream. Never fall back to another connection.
export function readMonitoredStop(observer,options) {
  return createN9StoppedReader({
    rpcFor: config => new StatusClient(config),
    openStatus: () => observer.subscribe(),
  })(options);
}

export const readN9Stopped = createN9StoppedReader({
  rpcFor: options => new StatusClient(options),
  openStatus: options => createConnection(options),
});
