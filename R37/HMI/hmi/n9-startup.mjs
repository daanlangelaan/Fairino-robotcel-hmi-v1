// The N9 cold-start sequence is separate from the N7 grants and the relay
// test. Normal service and installer always use the read-only N9 profile.
// A local test rig exercises the real UI, HTTP and Modbus path. No hardware
// approval is implemented by this rig or by an environment variable.
import { randomUUID } from "node:crypto";
import { FirstPower } from "./first-power.mjs";
import { n9DiagnosticCrc } from "./wieland-profile.mjs";
import { inputs as I, cabinet as C } from "./m31-map.generated.mjs";
import { maxAge, requireCondition } from "./m31-reader.mjs";

export function n9RigOnly(env, blocked) {
  return blocked === true && env.HMI_BRIDGE_MODE === "modbus"
    && env.WIELAND_CRC_WIRE?.toLowerCase() === n9DiagnosticCrc
    && env.WIELAND_ACCESS_PROFILE === "s0-event-v1"
    && env.HMI_BIND_HOST === "127.0.0.1" && env.PORT === "0"
    && ["M31_REMOTE_IO_HOST","WIELAND_HOST","FAIRINO_HOST"].every(k => env[k] === "127.0.0.1")
    && ["M31_REMOTE_IO_PORT","WIELAND_PORT","FAIRINO_PORT","FAIRINO_RPC_PORT"]
      .every(k => Number.isInteger(+env[k]) && +env[k] > 1023 && +env[k] <= 65535)
    && env.HMI_OUTPUT_TESTS_ENABLED === "0"
    && ["CABINET","RESET","POWER"].every(k => env["M31_" + k + "_COMMISSIONED"] === "n9-rig")
    && Object.entries(env).every(([k,v])=>!/^M31_.*_COMMISSIONED$/.test(k)
      || /^M31_(CABINET|RESET|POWER)_COMMISSIONED$/.test(k) || v === "0")
    && /^[a-f0-9]{2}(:[a-f0-9]{2}){5}$/i.test(env.M31_EXPECTED_MAC)
    && !/^(00:){5}00$|^(ff:){5}ff$/i.test(env.M31_EXPECTED_MAC);
}

// Match the raw FC03 reply and the decoder together. The stable EI picture
// is derived from the project, not a physical measurement of two contacts.
// This is exclusively a cold start. A latched maintenance stop requires a
// separate recovery path. It must not be mistaken for an initial reset.
const flags = ["fault","alive","resetInput","s0Ok","resetReleased","startLowSeen",
  "stopLatched","stopEcho","activeLocked","passiveClosed","access","unlockCommand",
  "ei","si","act","resetRequired"];
const word = n => Number.isInteger(n) && n >= 0 && n <= 65535;
export function n9BootImage(w) {
  if (w?.connected !== true || w.crc !== n9DiagnosticCrc || !Array.isArray(w.rawWords)
      || w.rawWords.length !== 4 || !Array.from(w.rawWords).every(word)
      || w.diagnosticWord !== 0xffff) return "unknown";
  const [bits, counter, raw, outputs] = w.rawWords;
  if (w.inputWord !== raw || w.outputByte !== outputs || w.eventCounter !== counter
      || flags.some((name,i)=>w[name] !== Boolean(bits & (1<<i)))
      || w.resetInput !== Boolean(raw & 0x40)) return "mismatch";
  const status = bits & ~2;
  if (w.stopEcho || w.stopLatched) return "stop";
  if (status === 0x8308 && raw === 0x7e3f && outputs === 0) return "cold";
  if ((status === 0x830c || status === 0x030c) && raw === 0x7e7f && outputs === 0) return "pulse";
  if ((status === 0x1318 || status === 0x1338) && outputs === 1) {
    if (raw === 0x7c3f && status === 0x1338) return "ei";
    if (raw === 0x7e3f || raw === 0x7c3f) return "settling";
  }
  return "conflict";
}

export function n9BootStatus(m, w) {
  const phase = n9BootImage(w);
  if (!m?.connected || phase === "unknown" || !Array.isArray(m.doReadback)
      || m.doReadback.length !== 16 || Array.from(m.doReadback).some(v=>typeof v!=="boolean"))
    return "N9 · wacht op actuele M31- en Wieland-gegevens";
  if (m.doReadback[15]) return "DO16 hoog · K1 aangevraagd · contactstand onbekend";
  if (m.doReadback.some(Boolean) || m.di?.[I.DI_AIR_PRESSURE_OK] !== false)
    return "Controleer M31-uitgangen en drukmelding DI12";
  return ({
    cold:"DO16 laag · Wieland wacht op reset · EI uit",
    pulse:"Resetaanvraag I7 hoog · K1 blijft geblokkeerd",
    settling:"EI gemeld · wacht op I10 en Start laag gezien",
    ei:"Resetvrijgave, EI en I10 passend · DO16 laag · K1-contactstand onbekend",
    stop:"Stopaanvraag of stopgeheugen aanwezig · geen koude start",
    mismatch:"Wieland-woorden en terugmeldingen verschillen",
    conflict:"Terugmeldingen passen niet bij een koude start",
  })[phase];
}

const eiIssue = w => n9BootImage(w) === "ei" ? null : "Wacht op de N9-resetvrijgave, EI, Start laag en I10";

// Reuse the two one-use FirstPower confirmations and the existing separate
// K1Restart timer. No trigger, automatic request or retry in this observer.
export class N9FirstPower extends FirstPower {
  #clock;
  #counter;
  #began;
  #highAt;
  #returned = false;
  #progress = 0;
  #after;
  #stableSince;
  #phase = "cold";
  #last;
  #lastW;
  #lastWords;
  #until;
  constructor(clock = () => performance.now()) {
    super(clock, eiIssue);
    this.#clock = clock;
  }
  interrupt() {
    this.#phase = "expired";
    super.interrupt();
  }
  observePulse(sample) {
    // Keep the DeviceMonitor verdict, including failed polls. Receipt time is
    // not the start of the read and cannot establish the order of the edges.
    if (["pulse","settling","ei"].includes(this.#phase)) this.checkWieland(sample);
  }
  #advanceRelease(image, w) {
    if (image === "cold") return this.#progress === 0;
    if (image !== "settling" && image !== "ei") return false;
    // EI + [4] first. I9 low seen and I10 NC low may arrive in either
    // order, but neither indication can disappear once observed.
    const progress = 1 | (w.startLowSeen ? 2 : 0) | ((w.inputWord & 0x200) === 0 ? 4 : 0);
    if ((progress & this.#progress) !== this.#progress) return false;
    this.#progress = progress;
    return true;
  }
  checkWieland(w) {
    if (this.#phase === "expired") return false;
    const image = n9BootImage(w);
    const now = this.#clock();
    const at = w?.checkedAt;
    let ok = image !== "unknown" && Number.isFinite(at) && now >= at && now - at < maxAge
      && (this.#lastW === undefined || (at >= this.#lastW && at - this.#lastW < maxAge))
      && (at !== this.#lastW || this.#lastWords === w.rawWords.join(","))
      && (this.#counter === undefined || this.#counter === w?.eventCounter);
    if (this.#phase === "cold") ok &&= image === "cold";
    if (this.#phase === "pulse") {
      if (image === "pulse") {
        ok &&= !this.#returned && at > this.#began;
        if (ok) this.#highAt = at;
      } else if (this.#highAt === undefined) {
        ok &&= image === "cold";
      } else {
        ok &&= at > this.#highAt && this.#advanceRelease(image, w);
        if (ok) this.#returned = true;
      }
    }
    if (this.#phase === "settling") {
      ok &&= now < this.#until && this.#advanceRelease(image, w);
      if (ok && at > this.#after && image === "ei") this.#phase = "ei";
    }
    if (this.#phase === "ei") ok &&= image === "ei";
    if (!ok) {
      if (this.#counter !== undefined) this.interrupt();
      else { this.invalidate(); this.#lastW = undefined; }
      return false;
    }
    this.#lastW = at;
    this.#lastWords = w.rawWords.join(",");
    return true;
  }
  observe(m,w) {
    const at = m?.checkedAt;
    const now = this.#clock();
    // During the exclusive pulse the regular M31 poll may still predate
    // the direct check. A cached sample is never evidence of a new edge.
    const pulsing = this.#phase === "pulse";
    const cached = this.#after !== undefined && at <= this.#after && this.#last <= this.#after;
    const valid = this.checkWieland(w) && m?.connected === true
      && Number.isFinite(at) && at <= now && now - at < maxAge
      && (this.#last === undefined || (at - this.#last < maxAge &&
        (at >= this.#last || cached || (pulsing && at <= this.#began))))
      && m.di?.[I.DI_AIR_PRESSURE_OK] === false && m.doReadback?.length === 16
      && Array.from(m.doReadback).every((v,i)=>v === false ||
        ((pulsing || cached) && i === C.DO_MONITORED_RESET && v === true));
    if (!valid) {
      if (this.#counter !== undefined || m?.doReadback?.[15] === true) this.interrupt();
      else this.#last = undefined;
      this.invalidate();
      return {message:this.#phase === "expired" ? "N9-poging verbruikt of afgebroken" : n9BootStatus(m,w)};
    }
    if (!cached && (!pulsing || at > this.#began)) this.#last = at;
    if (pulsing) return {message:"Controle van de resetpuls via DO14 en I7"};
    if (this.#after !== undefined) {
      if (cached || w.checkedAt <= this.#after || this.#phase !== "ei")
        return {message:"Wacht op nieuwe terugmeldingen van de M31, EI en I10"};
      this.#stableSince ??= Math.max(at, w.checkedAt);
    }
    const offer = super.observe(m,w);
    // FirstPower uses the earlier timestamp. For N9 both measurements
    // must span the full interval starting with the later first sample.
    if (offer.action === "power" && Math.min(at, w.checkedAt) - this.#stableSince < 250)
      return {message:"Wacht op stabiele terugmeldingen van de M31 en Wieland"};
    if (offer.ticket) this.#counter = w.eventCounter;
    return offer;
  }
  claim(ticket, connected, command = "power") {
    const consume = super.claim(ticket, connected, command);
    return (m,w) => {
      consume(m,w);
      this.#phase = command === "reset" ? "pulse" : "expired";
      if (command === "reset") this.#began = this.#clock();
    };
  }
  resetObserved() {
    const now = this.#clock();
    const complete = this.#phase === "pulse" && this.#returned
      && now >= this.#lastW && now - this.#lastW < maxAge;
    if (!complete) this.interrupt();
    requireCondition(complete, "Onvolledige N9-resetflanken");
    super.resetObserved();
    // Require a new timestamp after both falling edges. The response
    // read in the exclusive pulse transaction does not count towards 250 ms.
    this.#after = now;
    this.#phase = "settling";
    this.#until = now + maxAge;
  }
}

// Observation and one-use consent for the isolated loopback fixture only.
// This never accesses the bus. A low coil does not prove a contact opened.
export class N9RelayEnd {
  #phase="idle";
  #target;
  #counter;
  #clock;
  #deadline;
  #after;
  #lastM;
  #lastW;
  #first;
  #offer;
  constructor(now=()=>performance.now()) {
    this.#clock=now;
    this.#deadline=now()+15*60*1000;
  }
  get phase() { return this.#phase; }
  get uncertain() { return this.#phase==="uncertain"; }
  get message() {
    return {
      pending:"Simulatie · wacht op nieuwe, stabiele terugmeldingen van DO16 en EI",
      on:"Simulatie · DO16 hoog en EI hoog. Robotvoeding uit vraagt een eigen bevestiging.",
      ended:"Simulatie · DO16 laag teruggemeld. EI blijft hoog. Geen nieuwe start beschikbaar.",
      uncertain:"Simulatie · eindstand onbevestigd. Geen automatische herhaling of nieuwe opdracht.",
    }[this.#phase];
  }
  interrupt() {
    if (this.#phase!=="idle") this.#phase="uncertain";
    this.#offer=undefined;
  }
  begin(w) {
    requireCondition(this.#phase==="idle" && this.#clock()<this.#deadline && n9BootImage(w)==="ei",
      "Geen begin van een N9-relaisproef");
    this.#counter=w.eventCounter;
    this.#pending("on");
  }
  #pending(target) {
    this.#phase="pending";
    this.#target=target;
    this.#first=this.#after=this.#offer=undefined;
    this.#lastM=this.#lastW=this.#clock();
  }
  readBack() {
    requireCondition(this.#phase==="pending" && this.#after===undefined,
      "Onverwachte teruglezing van de proef");
    this.#after=this.#clock();
  }
  observe(m,w) {
    if (this.#phase==="idle" || this.uncertain) return;
    const now=this.#clock(), mt=m?.checkedAt, wt=w?.checkedAt;
    const fresh=t=>Number.isFinite(t) && now>=t && now-t<maxAge;
    if (!fresh(mt) || !fresh(wt) || !fresh(this.#lastM) || !fresh(this.#lastW)
      || m.connected!==true || w.connected!==true || w.eventCounter!==this.#counter
      || n9BootImage(w)!=="ei" || m.di?.[I.DI_AIR_PRESSURE_OK]!==false
      || m.doReadback?.length!==16 || Array.from(m.doReadback).some((b,i)=>
        i===C.DO_ROBOT_POWER ? typeof b!=="boolean" : b!==false)
      || (this.#phase!=="ended" && now>=this.#deadline)) {
      this.interrupt();
      return;
    }
    // A new contradiction on either bus cancels the observation immediately.
    // Only the expected DO16 transition may straddle the command response.
    if (this.#after===undefined) return;
    const newM=mt>this.#after, newW=wt>this.#after;
    if ((newM && m.doReadback[C.DO_ROBOT_POWER] !== (this.#target==="on"))
      || (this.#lastM>this.#after && mt<this.#lastM)
      || (this.#lastW>this.#after && wt<this.#lastW)) {
      this.interrupt();
      return;
    }
    if (newM) this.#lastM=mt;
    if (newW) this.#lastW=wt;
    if (!newM || !newW) return;
    this.#first ??= Math.max(mt,wt);
    if (Math.min(mt,wt)-this.#first>=250) this.#phase=this.#target;
  }
  offer(m,w,busy) {
    this.observe(m,w);
    if (this.#phase!=="on" || busy) return {message:this.message || "Nog geen bevestigde simulatieopdracht"};
    const now=this.#clock();
    if (!this.#offer || now>=this.#offer.until)
      this.#offer={ticket:randomUUID(),until:Math.min(now+20000,this.#deadline)};
    return {ticket:this.#offer.ticket};
  }
  claim(ticket,isCurrent) {
    const offer=this.#offer;
    requireCondition(this.#phase==="on" && offer && ticket===offer.ticket && this.#clock()<offer.until,
      "Bevestiging voor de N9-relaisproef ontbreekt of is verlopen");
    this.#offer=undefined;
    let used=false;
    return (m,w)=>{
      this.observe(m,w);
      requireCondition(!used && this.#phase==="on" && this.#clock()<offer.until && isCurrent(),
        "N9-proef onderbroken of bevestiging verlopen");
      used=true;
      this.#pending("ended");
    };
  }
}
