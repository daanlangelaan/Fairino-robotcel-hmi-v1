import { readBits, writeSingle } from "./modbus-client.mjs";
import { robotSampleLifetime } from "./heartbeat-status.mjs";

// Only the existing FR5 stop request. Read it back on the same connection.
// Neither the write echo nor a high bit is an acknowledgement from Lua.
export async function writeCycleStop(request, address) {
  await writeSingle(request, 5, address, 0xff00);
  const [bit] = await readBits(request, 1, address, 1);
  if (bit !== true) throw new Error("Stopverzoek niet hoog teruggelezen");
}

// Diagnostics only. Consume one complete controller poll at a time, never
// advance on browser refreshes. No returned phase authorises another action.
export class CycleStop {
  #since = null;
  #first;
  #lastPoll;
  #pending = false;
  #unconfirmed = false;
  #active = false;
  #status;

  async request(write) {
    if (this.#pending) return;
    this.#pending = true;
    this.#first = this.#status = undefined;
    try {
      await write();
      this.#unconfirmed = false;
      this.#active = true;
    } catch (error) {
      this.#unconfirmed = true;
      throw error;
    } finally {
      this.#since = performance.now();
      this.#pending = false;
    }
  }

  observe(started, sample) {
    if (this.#pending || (this.#since !== null && started <= this.#since)) return;
    if (this.#lastPoll !== undefined && started <= this.#lastPoll) return;
    if (started - this.#lastPoll >= robotSampleLifetime) this.#first = undefined;
    this.#lastPoll = started;
    if (!sample) {
      this.#status = this.#first = undefined;
      return;
    }
    if (!sample.requested) {
      // If the bit vanishes before an end state, do not report success.
      if (this.#active && !["idle","stopped"].includes(this.#status)) this.#unconfirmed = true;
      this.#active = false;
      this.#status = this.#first = undefined;
      return;
    }
    this.#active = true;
    this.#unconfirmed = false;
    const { programState, matches, running, heartbeat, state, fault, softwareStop, comms } = sample;
    const previous = this.#first;
    this.#first = undefined;
    if (softwareStop || fault) this.#status = "interrupted";
    else if (programState === 1) this.#status = running ? "conflict" : "stopped";
    else if (programState === 3) this.#status = "paused";
    else if (programState !== 2 || !matches || !comms) this.#status = "unverified";
    else {
      const phase = running ? "running" : [30,850].includes(state) ? "idle" : null;
      if (phase === null || !Number.isInteger(heartbeat) || heartbeat < 0 || heartbeat > 65535) {
        this.#status = "unverified";
        return;
      }
      // A falling running bit and the published state can come from two
      // different Modbus reads. Require a heartbeat change in the same phase.
      this.#first = previous?.phase === phase ? previous : {phase, heartbeat};
      this.#status = this.#first.heartbeat === heartbeat ? "waiting" : phase;
    }
  }

  status(fresh, luaFresh) {
    if (this.#pending) return "sending";
    if (this.#unconfirmed) return "unconfirmed";
    if (!this.#active) return null;
    if (!fresh) return "unknown";
    if (["running","idle"].includes(this.#status) && !luaFresh) return "unverified";
    return this.#status ?? "waiting";
  }
}
