import { readFileSync, lstatSync } from "node:fs";
import { createConnection } from "node:net";

const args = process.argv.slice(2);

function readArg(name, fallback) {
  const prefixed = `--${name}=`;
  const inline = args.find((arg) => arg.startsWith(prefixed));
  if (inline) {
    return inline.slice(prefixed.length);
  }

  const index = args.indexOf(`--${name}`);
  if (index !== -1 && args[index + 1] && !args[index + 1].startsWith("--")) {
    return args[index + 1];
  }

  return fallback;
}

function setEnv(name, value) {
  if (value !== undefined && value !== null && value !== "") {
    process.env[name] = String(value);
  }
}

const mode = readArg("mode", process.env.HMI_BRIDGE_MODE);
if(mode!=="modbus")throw Error("Deze HMI bevat uitsluitend de Modbus-aansluiting van de cel.");
const modbusMode = mode === "modbus";
// Installed only by the explicit diagnostic transition. The systemd unit
// accepts a missing EnvironmentFile, so never fall back to defaults here.
let guard, pending=false;
try {
  guard = readFileSync(new URL("../.n9-diagnostics-only", import.meta.url), "utf8");
} catch (error) {
  if (error.code !== "ENOENT") throw error;
}
// The transferable N9 source has no site configuration. A missing marker
// must never let this package fall back to another profile on an installation.
if (modbusMode && guard === undefined) throw new Error("N9-diagnosemarkering ontbreekt");
if (guard !== undefined && (guard !== "74600eeb\n" || !modbusMode
    || process.env.WIELAND_CRC_WIRE !== "74600eeb" || process.env.WIELAND_ACCESS_PROFILE !== "s0-event-v1"
    || process.env.M31_CABINET_COMMISSIONED !== "0"
    || Object.entries(process.env).some(([k,v])=>/^M31_.*_COMMISSIONED$/.test(k) && v !== "0")
    || !["false","0"].includes(process.env.HMI_OUTPUT_TESTS_ENABLED))) {
  throw new Error("N9-diagnose geblokkeerd wegens ontbrekende of afwijkende configuratie");
}
if (guard !== undefined) {
  pending = true;
  try { lstatSync("/opt/fairino-hmi-backups/n9-pending"); }
  catch (error) {
    if (error.code !== "ENOENT") throw error;
    pending = false;
  }
  if (pending) {
    // Only the updater's one-use local socket exists during the observed
    // start. A service retry, interrupted update or reboot cannot resume it.
    const trial = createConnection("/run/fairino-hmi-n9-first-start.sock");
    trial.setTimeout(1000, () => trial.destroy(new Error("N9-overgang onderbroken")));
    let response = "";
    for await (const chunk of trial) response += chunk.toString();
    if (response !== guard) throw new Error("N9-overgang nog niet voltooid");
  }
}
const fairinoHost = readArg("host", readArg("fairino-host", process.env.FAIRINO_HOST || (modbusMode ? "192.168.58.2" : undefined)));
const fairinoPort = readArg("fairino-port", process.env.FAIRINO_PORT || (modbusMode ? "502" : undefined));
const unitId = readArg("unit-id", process.env.FAIRINO_UNIT_ID);
const port = readArg("port", process.env.PORT);
const bindHost = readArg("bind-host", process.env.HMI_BIND_HOST);

setEnv("HMI_BRIDGE_MODE", mode);
setEnv("FAIRINO_HOST", fairinoHost);
setEnv("FAIRINO_PORT", fairinoPort);
setEnv("FAIRINO_UNIT_ID", unitId);
setEnv("PORT", port);
setEnv("HMI_BIND_HOST", bindHost);

console.log("Fairino HMI starter");
console.log(`Mode:        ${process.env.HMI_BRIDGE_MODE}`);
console.log(`HMI bind:    ${process.env.HMI_BIND_HOST || "127.0.0.1"}`);
console.log(`HMI port:    ${process.env.PORT || "8787"}`);
console.log(`Fairino:     ${process.env.FAIRINO_HOST || "192.168.58.2"}:${process.env.FAIRINO_PORT || "502"}`);

// This switch requests an observation only. A CLI argument can never
// supply a cabinet owner, an accepted stop image or a movement permission.
const survey=args.includes("--n9-observe-once");
if(guard!==undefined){
  const {launchN9}=await import("../hmi/n9-site-source.mjs");
  const {stationForSite}=await import("../hmi/n9-station-io.mjs");
  await launchN9(guard,survey,pending,()=>import("../hmi/server.mjs"),stationForSite);
} else {
  if(survey)throw new Error("N9-diagnosemarkering ontbreekt");
  await import("../hmi/server.mjs");
}
