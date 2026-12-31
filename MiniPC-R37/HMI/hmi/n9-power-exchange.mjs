// One DO16 request in an existing, exclusively reserved M31 session.
// The caller owns isolation, a one-use confirmation for this exact direction,
// the independent N9 heartbeat monitor and cancellation on any interruption.
// This module starts no service, selects no device and grants no permissions.
import { setTimeout as sleep } from "node:timers/promises";
import { readBits, readRegisters, writeSingle } from "./modbus-client.mjs";
import { readM31, maxAge, requireCondition as check } from "./m31-reader.mjs";
import { cabinet as C, inputs as I } from "./m31-map.generated.mjs";
import { readModuleSettings, checkModuleIdle } from "./n9-reset.mjs";
import { n9BootImage } from "./n9-startup.mjs";
import { n9StopStatus } from "./wieland-profile.mjs";
import { K1Restart } from "./power-request.mjs";

const coil = C.DO_ROBOT_POWER;
const stableFor = 250;
const occupied = new WeakSet();

// A scheduled wakeup can be slightly earlier than a monotonic interval.
// Wait for the deadline before acquiring the next independent pair. Never
// change either timestamp, reuse a sample, or retry a command.
async function waitInterval(ms, value, options) {
  const end=performance.now()+ms;
  let left=ms;
  do {
    await sleep(Math.ceil(left),value,options);
    left=end-performance.now();
  } while (left>0);
}

export async function runN9PowerExchange({
  client, expectedMac, readWieland, authorized, signal, level, restart, counter, route = "ei",
  display, beforeOff, beforeOn, now = () => performance.now(), wait = waitInterval,
} = {}) {
  let sent = false, reserved = false, entered = false, last, since;
  // No competing queue or automatic retry. An already transmitted request
  // cannot be withdrawn. A cancellation never sends an inverse command.
  function guard() {
    check(!signal.aborted && authorized() === true && !signal.aborted,
      "Bevestiging voor DO16 ingetrokken.");
    const at = now();
    check(Number.isFinite(at) && at >= 0 && (last === undefined || at >= last)
      && (since === undefined || at - since < maxAge), "DO16-meting onderbroken of verlopen.");
    last = at;
    return at;
  }

  try {
    check(typeof client?.runExclusive === "function" && typeof readWieland === "function"
      && typeof authorized === "function" && signal instanceof AbortSignal && typeof level === "boolean"
      && Number.isInteger(counter) && counter >= 0 && counter <= 65535
      && typeof now === "function" && typeof wait === "function" && restart instanceof K1Restart,
      "Bevestigde DO16-opdracht of bewaking ontbreekt.");
    // Held is a separate, explicitly authorized removal of a high request.
    // The caller must have witnessed the stop sequence AND established
    // independent FR5 isolation. A stop latch alone never selects this path.
    check(route === "ei" || (route === "held" && level === false),
      "Geen geldige DO16-richting voor deze stoproute.");
    check(coil === 15 && typeof expectedMac === "string" && /^[a-f0-9]{2}(:[a-f0-9]{2}){5}$/i.test(expectedMac)
      && !/^(00:){5}00$|^(ff:){5}ff$/i.test(expectedMac), "M31-identiteit of DO16 ontbreekt.");
    check(!occupied.has(client), "Er loopt al een DO16-opdracht.");
    occupied.add(client);
    reserved = true;
    since = guard();
    const receipt = await client.runExclusive(async send => {
      guard();
      check(!entered, "Tweede DO16-poging geweigerd.");
      entered = true;
      const request = async pdu => {
        guard();
        if (pdu[0] === 5) {
          check(!sent && pdu.length === 5 && pdu.readUInt16BE(1) === coil
            && pdu.readUInt16BE(3) === (level ? 0xff00 : 0), "Afwijkende DO16-opdracht.");
          // Spend the previous low history before the first possible send.
          restart.reset();
          guard();
          if(level)beforeOn?.();
          sent = true;
        } else check([1,2,3].includes(pdu[0]), "Onverwachte M31-opdracht.");
        const reply = await send(pdu);
        guard();
        return reply;
      };

      async function sample(expected) {
        const checkedAt = guard();
        const settings = await readModuleSettings(request);
        checkModuleIdle(settings);
        const [mode] = await readRegisters(request,3,13000 + coil,1);
        check(mode === 0, "DO16 staat niet in niveaumodus.");
        const m = {...await readM31(request,expectedMac), ...settings, connected:true, checkedAt, measuredAt:Date.now()};
        check(m.di[I.DI_AIR_PRESSURE_OK] === false, "DI12 niet laag.");
        check(m.doReadback.every((on,i) => on === (i === coil && expected)),
          "DO16 of overige M31-uitgangen wijken af.");
        const begin = guard();
        const w = await readWieland();
        const at = guard();
        // DeviceMonitor's checkedAt is the poll start, not the reply time.
        // Never re-date or count a cached reply as an independent sample.
        check(Number.isFinite(w?.checkedAt) && w.checkedAt >= begin && w.checkedAt <= at
          && (route === "held" ? n9StopStatus(w).phase === "held" : n9BootImage(w) === "ei")
          && w.eventCounter === counter
          && (w.i9 === undefined || w.i9 === false), route === "held"
          ? "Vastgehouden N9-stop, EI, retouren of teller wijken af."
          : "Actuele N9-resetvrijgave, EI, I10 of teller wijkt af.");
        display?.(m,w);
        return {m31:m, wieland:w};
      }

      let before = await sample(!level);
      if(beforeOff!==undefined) {
        check(!level && route==="ei" && typeof beforeOff==="function","Afwijkende uitschakelrichting");
        await beforeOff(signal);
        guard();
        // The controller status socket has closed. Re-read the cabinet
        // immediately before FC05, with the original absolute time limit.
        before=await sample(true);
      }
      if (route === "held") {
        const firstAt = Math.max(before.m31.checkedAt,before.wieland.checkedAt);
        await wait(stableFor,undefined,{signal});
        before = await sample(true);
        check(Math.min(before.m31.checkedAt,before.wieland.checkedAt) - firstAt >= stableFor,
          "Stopgeheugen, EI en DO16 nog niet samen 250 ms stabiel waargenomen.");
      }
      restart.observe(before.m31);
      if (level) check(restart.remaining() === 0, "DO16 nog niet 61 seconden aaneengesloten laag gezien.");
      guard();
      await writeSingle(request,5,coil,level ? 0xff00 : 0);
      const [returned] = await readBits(request,1,coil,1);
      const readBackAt = guard();
      check(returned === level, "DO16 niet in de aangevraagde stand teruggemeld.");

      // The write echo and immediate FC01 are not stability samples.
      // Both independent sources must begin after FC01. The shorter
      // overlap is what counts, even when one read is slower.
      await wait(1,undefined,{signal});
      const first = await sample(level);
      check(first.m31.checkedAt > readBackAt && first.wieland.checkedAt > readBackAt,
        "Geen nieuwe metingen na de DO16-teruglezing.");
      since = Math.min(first.m31.checkedAt, first.wieland.checkedAt);
      guard();
      await wait(stableFor,undefined,{signal});
      const {m31,wieland} = await sample(level);
      const stableMs = Math.min(m31.checkedAt,wieland.checkedAt)
        - Math.max(first.m31.checkedAt,first.wieland.checkedAt);
      check(stableMs >= stableFor, "DO16 en EI nog niet samen 250 ms stabiel waargenomen.");
      guard();
      return {phase:"observed",sent:true,level,do16:level,k1Contact:null,counter,readBackAt,stableMs,m31,wieland};
    });
    guard();
    check(sent && receipt?.phase === "observed", "DO16-opdracht niet afgehandeld.");
    return receipt;
  } catch (cause) {
    // When the level or measurement is unknown no low history may survive.
    if (entered) restart.reset();
    throw Object.assign(new Error(cause?.message || "DO16-opdracht afgebroken.",{cause}),
      {statusCode:409,sent,phase:sent ? "uncertain" : "blocked",k1Contact:null});
  } finally {
    if (reserved) occupied.delete(client);
  }
}
