// Independent read-only telemetry. No command API. Only M31 is polled.
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { resolve } from "node:path";
import { createSingleFlight, ModbusTcpClient } from "./modbus-client.mjs";
import { DeviceMonitor, readM31 } from "./m31-reader.mjs";
import { FairinoRpcClient } from "./fairino-rpc.mjs";
import { probeTcpEndpoint } from "./remote-io-status.mjs";

const files = new Map([
  ["/", "io.html"], ["/io.html", "io.html"], ["/styles.css", "styles.css"],
  ["/io-view.mjs", "io-view.mjs"], ["/io-channels.mjs", "io-channels.mjs"],
  ["/m31-map.generated.mjs", "m31-map.generated.mjs"],
]);
const types = { html: "text/html", css: "text/css", mjs: "text/javascript" };
const reads = new Set(["0375340003","0375860004","0200000020","0100000010"]);

export function monitorRequest(send) {
  return pdu => {
    if (!reads.has(pdu.toString("hex"))) throw new Error("Alleen M31-diagnose toegestaan");
    return send(pdu);
  };
}

// A manual check has no arguments from the browser, including host and method.
class ReadOnlyController extends FairinoRpcClient {
  call(name, parameters = []) {
    if (!["GetProgramState", "GetLoadedProgram"].includes(name) || parameters.length) {
      throw new Error("Alleen programmadiagnose toegestaan");
    }
    return super.call(name);
  }
}

function createCheck({ robot, gateway }) {
  const rpc = new ReadOnlyController({ ...robot, timeout: 2000 });
  return createSingleFlight(async () => {
    const startedAt = Date.now();
    const [state, program, tcp] = await Promise.allSettled([
      rpc.getProgramState(), rpc.getLoadedProgram(), probeTcpEndpoint({ ...gateway, timeoutMs: 1200 }),
    ]);
    return {
      startedAt, measuredAt: Date.now(),
      robot: { host: robot.host, state: state.value ?? null, program: program.value ?? null },
      // TCP reachability never supplies safety status or indicates an open door.
      gateway: { host: gateway.host, port: gateway.port, tcp: tcp.status === "fulfilled" },
    };
  });
}

export function ioMonitor({ host, port = 502, mac, httpPort = 8790, robot, gateway }) {
  if (!mac || !host) throw new Error("Controleer M31-host en verwachte MAC");
  const check = robot?.host && gateway?.host && createCheck({ robot, gateway });
  const client = new ModbusTcpClient({ host, port, unitId: 1, timeout: 900 });
  const reader = new DeviceMonitor(client, request => readM31(monitorRequest(request), mac));
  const server = createServer(async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("Content-Security-Policy", "default-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'");
    res.setHeader("X-Content-Type-Options", "nosniff");
    const path = req.url.split("?")[0];
    if (req.method !== "GET") {
      res.writeHead(405, { Allow: "GET" });
      return res.end();
    }
    if (path === "/api/field") {
      res.writeHead(200, { "Content-Type": "application/json" });
      return res.end(JSON.stringify({
        m31: { ...reader.status(), host, port }, simulated: false,
        motionReleased: false, enabled: false, readOnly: true, canCheck: Boolean(check),
      }));
    }
    if (path === "/api/diagnosis" && check) {
      if (req.headers["x-io-diagnosis"] !== "read"
          || req.headers.host !== "127.0.0.1:" + server.address().port) {
        res.writeHead(403);
        return res.end();
      }
      const sample = await check();
      res.writeHead(200, { "Content-Type": "application/json" });
      return res.end(JSON.stringify(sample));
    }
    const filename = files.get(path);
    if (!filename) {
      res.writeHead(404);
      return res.end();
    }
    try {
      const content = await readFile(new URL(filename, import.meta.url));
      res.writeHead(200, { "Content-Type": types[filename.split(".").at(-1)] + "; charset=utf-8" });
      res.end(content);
    } catch {
      res.writeHead(500);
      res.end();
    }
  });
  const timer = setInterval(reader.refresh, 300);
  void reader.refresh();
  server.listen(httpPort, "127.0.0.1");
  return {
    server, close() { clearInterval(timer); client.close(); server.close(); server.closeIdleConnections?.(); },
  };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const instance = ioMonitor({
    host: process.env.M31_REMOTE_IO_HOST, mac: process.env.M31_EXPECTED_MAC,
    robot: { host: process.env.FAIRINO_HOST, port: 20003 },
    gateway: { host: process.env.WIELAND_HOST, port: 502 },
  });
  process.once("SIGTERM", instance.close);
  process.once("SIGINT", instance.close);
}
