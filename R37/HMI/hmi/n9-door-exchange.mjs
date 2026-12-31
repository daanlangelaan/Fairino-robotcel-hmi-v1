// One local DO11 request. No credentials, hardware connection, scheduled
// writes, fallback or recovery. A sampled state never grants permission.
import { setTimeout as sleep } from "node:timers/promises";
import { AccessRequests } from "./access-request.mjs";
import { cabinet as C, inputs as I } from "./m31-map.generated.mjs";
import { readM31, maxAge, requireCondition as check } from "./m31-reader.mjs";
import { readBits, readRegisters, writeSingle } from "./modbus-client.mjs";
import { n9DiagnosticCrc } from "./wieland-profile.mjs";

const channel = C.DO_ACCESS_REQUEST;
const running = new WeakSet();
const stableMs = 250, pollMs = 100, kuDelayMs = 5000;
const flags = ["fault","alive","resetInput","s0Ok","resetReleased","startLowSeen",
  "stopLatched","stopEcho","activeLocked","passiveClosed","access","unlockCommand",
  "ei","si","act","resetRequired"];
const word = n => Number.isInteger(n) && n >= 0 && n <= 0xffff;

// Check both the raw N9 words and their decoded signals. No I7/I9, SI,
// ACT, stopecho, pair fault, S0 loss, other release or spare bit. The
// passive leaf may move only after a prior complete unlocked observation.
// During relocking S1 can still be low after I8 and KU have fallen.
function doorImage(w, counter, maintenance, unlocked) {
  check(w?.connected === true && !w.simulated && w.crc === n9DiagnosticCrc &&
    w.diagnosticWord === 0xffff && Array.isArray(w.rawWords) && w.rawWords.length === 4 &&
    Array.from(w.rawWords).every(word), "Volledige actuele N9-diagnose ontbreekt");
  const [bits, event, inputs, outputs] = w.rawWords;
  check(event === counter && w.eventCounter === event && w.inputWord === inputs &&
    w.outputByte === outputs && flags.every((key,i) => w[key] === Boolean(bits & (1 << i))) &&
    (w.i9 === undefined || w.i9 === false), "N9-teller of terugmeldingen gewijzigd");
  const {activeLocked:s1, access:i8, unlockCommand:ku, resetRequired:reset} = w;
  const i13 = Boolean(inputs & 0x1000);
  // S2 must be closed before either write, during the delay, and for
  // every relock measurement. Never infer either door position from KU.
  check(w.passiveClosed || (unlocked && i8 && ku && !s1 && !i13 && !reset),
    "S2 ontbreekt vóór ontgrendelbevestiging of tijdens vergrendelen");
  const process = 0x0008 | (+w.passiveClosed << 9) | (maintenance ? 0x1040 : 0) | (+s1 << 8) | (+i8 << 10) | (+ku << 11) | (+reset << 15);
  const contacts = (maintenance ? 0x6c2b : 0x6e2b) | (+w.passiveClosed << 4) | (+i13 << 12) | (+s1 << 2) | (+i8 << 7);
  check((bits & ~2) === process && inputs === contacts && outputs === (+maintenance | (+ku << 6)),
    "N9-deurbeeld, stoproute of retouren wijken af");
  return {s1, i8, ku, i13, reset};
}

// The caller owns an individually confirmed, single-use action and exclusive
// local operation. For lock this includes a matching previous access request
// and separate local mechanical confirmation. maintenanceEnd also requires
// the same completed session and independent K1-off confirmation. Revoke
// permanently via signal on any interruption, even between two samples.
export async function runN9DoorExchange({
  client, expectedMac, readWieland, authorized, signal, action, counter, route, display,
  now = () => performance.now(), wait = sleep,
}) {
  const opening = action === "access", attended = route === "attendedStop";
  const maintenance = route === "maintenanceEnd" || attended;
  const output=(i,high)=>i===channel ? high : attended && i===C.DO_ROBOT_POWER;
  let sent = false, reserved = false, lastTime, began, sentAt;
  function guard() {
    check(!signal.aborted && authorized() === true && !signal.aborted,
      "Lokale deurtoestemming of exclusieve bediening vervallen");
    const at = now();
    check(Number.isFinite(at) && at >= (lastTime ?? 0), "Tijdvolgorde van de deurmeting gewijzigd");
    lastTime = at;
    began ??= at;
    check(sent ? at - sentAt < (opening ? kuDelayMs + 3500 : 5000) : at - began < 5000,
      "Deurmeting niet tijdig bevestigd");
    return at;
  }
  try {
    check((opening || action === "lock") && (maintenance || route === "cold") && word(counter)
      && channel === 10 && I.DI_AIR_PRESSURE_OK === 11 && signal instanceof AbortSignal &&
      typeof authorized === "function" && typeof readWieland === "function" &&
      typeof client?.runExclusive === "function" && typeof expectedMac === "string" &&
      /^[a-f0-9]{2}(:[a-f0-9]{2}){5}$/i.test(expectedMac) && !/^(00:){5}00$|^(ff:){5}ff$/i.test(expectedMac),
      "Afzonderlijke lokale deurkeuze of identiteit ontbreekt");
    check(!running.has(client), "Er loopt al een deurverzoek");
    running.add(client);
    reserved = true;
    guard();
    const receipt = await client.runExclusive(async request => {
      // AccessRequests supplies its existing stability/eligibility checks.
      // Its N7-only trialReturns profile cannot be reused for N9. Apply
      // the exact N9 words, DO16 and upstream DI12 for the selected route.
      const eligibility = new AccessRequests();
      let previousM, previousW, alive, edge, baseline, finish, progress = 0;
      const ask = async pdu => {
        guard();
        const reply = await request(pdu);
        guard();
        return reply;
      };
      // Bound the external monitor too. A late read can never resume this
      // exchange, including when a disconnected reader does not settle.
      async function readCurrent() {
        let timer, cancel;
        const stopped = new Promise((_,reject) => {
          cancel = () => reject(new Error("Lokale deursessie afgebroken"));
          signal.addEventListener("abort",cancel,{once:true});
          timer = setTimeout(() => reject(new Error("Wieland-meting ontbreekt")),maxAge);
        });
        try {
          guard();
          return await Promise.race([readWieland(),stopped]);
        } finally {
          clearTimeout(timer);
          signal.removeEventListener("abort",cancel);
        }
      }
      async function sample() {
        const at = guard();
        const [mode] = await readRegisters(ask, 3, 13000 + channel, 1);
        const [enabled] = await readRegisters(ask, 3, 13500 + channel, 1);
        check(mode === 0 && enabled === 0, "DO11 vereist niveaumodus zonder puls");
        const m = { ...await readM31(ask, expectedMac), checkedAt:at, measuredAt:Date.now(), connected:true };
        check(m.di[I.DI_AIR_PRESSURE_OK] === attended && m.doReadback.every((on,i) =>
          on === output(i,sent ? opening : !opening)),
          "M31-uitgang, DO11 of drukmelding wijkt af");
        const wBegan=guard();
        const w = await readCurrent();
        const end = guard();
        if(attended)check(w.stopIdle===true,"Stopaanvraag tijdens toegang of afwijkende stopwoorden");
        const image = doorImage(w, counter, maintenance, sent && opening && progress===31);
        const tw = w.checkedAt;
        check(Number.isFinite(tw) && tw >= wBegan && tw <= end &&
          end - at < maxAge && end - tw < maxAge &&
          (previousM === undefined || (at > previousM && at - previousM < maxAge &&
            tw > previousW && tw - previousW < maxAge)), "Verlopen of onderbroken deurmeting");
        previousM = at;
        previousW = tw;
        check(end - (edge ?? began) < maxAge, "Wieland-heartbeat vervallen");
        if (alive !== undefined && alive !== w.alive) edge = tw;
        alive = w.alive;
        display?.(m,w);
        return {m,w,image,first:Math.max(at,tw),last:Math.min(at,tw),tw,end};
      }
      while (true) {
        const {m,w,image,first,last} = await sample();
        const {s1,i8,ku,i13,reset} = image;
        check(s1 === opening && reset === opening && i13 === opening && i8 !== opening && ku !== opening,
          "Deurtoestand of opdracht gewijzigd vóór de bevestiging");
        baseline ??= first;
        const offer = eligibility.status(m,w,false);
        if (edge !== undefined && last - baseline >= stableMs) {
          check(offer.action === action, "Toegangsvoorwaarden niet stabiel");
          break;
        }
        await wait(pollMs,undefined,{signal});
      }
      // The only write site. No suspension between local consent and FC05.
      await writeSingle(pdu => {
        sentAt = guard();
        check(sentAt - Math.min(edge, previousM, previousW) < maxAge,
          "Deurmeting vóór opdracht verlopen");
        sent = true;
        return request(pdu);
      }, 5, channel, opening ? 0xff00 : 0);
      const levels = await readBits(ask, 1, 0, 16);
      check(levels.every((on,i) => on === output(i,opening)), "DO11 of overige uitgangen niet bevestigd");
      while (true) {
        await wait(pollMs,undefined,{signal});
        const {image,first,last,tw,end} = await sample();
        const {s1,i8,ku,i13,reset} = image;
        const elapsed = end - sentAt;
        check(i8 === opening || elapsed < maxAge, "I8 volgt DO11 niet");
        if (opening) {
          check(!i8 ? !ku && i13 && s1 && reset :
            !reset && (ku ? tw-sentAt >= kuDelayMs : s1 && i13),
            "Ontgrendelvolgorde van I8, KU, I13 of S1 wijkt af");
        } else {
          check(i8 ? ku && !i13 && !s1 && !reset : !ku && (!reset || (s1 && i13)),
            "Terugname van I8, KU of slotterugmelding wijkt af");
        }
        // Each bit records one of the five observations reaching the
        // target. A return to its prior level invalidates the whole action.
        const next = [i8,ku,!i13,!s1,!reset].reduce((mask,value,i) =>
          mask | (value === opening ? 1 << i : 0),0);
        check((next & progress) === progress, "Terugmelding verviel tijdens de deurbediening");
        progress = next;
        if (progress === 31) {
          finish ??= first;
          if (last - finish >= stableMs && edge >= finish)
            return {phase:opening ? "unlockObserved" : "relocked",action,route,counter,sent:true};
        }
      }
    });
    guard();
    return receipt;
  } catch (cause) {
    throw Object.assign(new Error(cause?.message || "Deurverzoek onderbroken",{cause}),
      {statusCode:409,sent,phase:sent ? "uncertain" : "blocked"});
  } finally {
    if (reserved) running.delete(client);
  }
}
