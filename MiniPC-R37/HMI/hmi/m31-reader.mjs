import { readBits, readRegisters, createSingleFlight } from "./modbus-client.mjs";

export const maxAge = 1500;
export function requireCondition(ok, reason) {
  if (!ok) throw Object.assign(new Error(reason), { statusCode: 409 });
}

export async function readM31(request, expectedMac) {
  let mac;
  if (expectedMac) {
    const words = await readRegisters(request, 3, 0x7534, 3);
    mac = words.map(word => word.toString(16).padStart(4, "0")).join("").match(/../g).join(":");
    requireCondition(mac === expectedMac.toLowerCase(), "Afwijkende identiteit M31");
  }
  const health = await readRegisters(request, 3, 0x7586, 4);
  requireCondition(health[0] === 1 && health.slice(1).every(n => n === 0),
    "M31-modulecontrole mislukt (" + health.join(", ") + ")");
  const di = await readBits(request, 2, 0, 32);
  const doReadback = await readBits(request, 1, 0, 16);
  return { di, doReadback, health, mac };
}

export class DeviceMonitor {
  constructor(client, read, { now = () => performance.now(), heartbeat = false, onSample } = {}) {
    this.client = client;
    this.now = now;
    this.error = "Nog geen geldige meting";
    this.refresh = createSingleFlight(async () => {
      const started = now();
      try {
        const sample = await client.runExclusive(read);
        requireCondition(now() - started < maxAge, "Te trage Modbus-meting");
        if (heartbeat) {
          if (started - this.lastRead >= maxAge) this.edge = this.lastBit = undefined;
          this.lastRead = started;
          if (this.lastBit !== undefined && sample.alive !== this.lastBit) this.edge = started;
          this.lastBit = sample.alive;
          if (this.edge === undefined || started - this.edge >= maxAge) {
            this.error = "Wacht op wijziging Wieland-heartbeat";
            this.current = null;
            return;
          }
        }
        this.validUntil = (heartbeat ? this.edge : started) + maxAge;
        this.current = { ...sample, checkedAt: started, measuredAt: Date.now() };
        this.error = null;
      } catch (error) {
        this.error = error.message;
        this.current = null;
        this.edge = this.lastBit = undefined;
      } finally {
        // Deliver validated samples, including invalid intervals, before
        // another refresh can replace them.
        onSample?.(this.status());
      }
    });
  }

  status() {
    if (!this.current || this.now() >= this.validUntil) {
      return { connected: false, error: this.error || "Meting verlopen" };
    }
    return { connected: true, ...this.current };
  }
}
