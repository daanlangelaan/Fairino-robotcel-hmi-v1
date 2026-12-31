// A value from a previous Lua job or a previous connection cannot establish
// that the current job is alive. Use monotonic times from the bridge.
export const robotSampleLifetime = 2200;
export function observeLuaHeartbeat(previous, { time, program, state, counter, strict=false }) {
  if (!Number.isFinite(time) || !program || state !== 2
      || !Number.isInteger(counter) || counter < 0 || counter > 65535) return null;
  const continuous = previous?.program === program && time >= previous.time
    && time - previous.time < robotSampleLifetime &&
    (!strict || (time>previous.time && time-(previous.change || previous.since)<robotSampleLifetime));
  const change = continuous ? (counter === previous.counter ? previous.change : time) : 0;
  return strict ? {time,program,counter,change,since:continuous ? previous.since : time}
    : {time,program,counter,change};
}

function timeoutSetting(value, fallback, { min = 1000, max = 120000 } = {}) {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(max, Math.max(min, Math.round(parsed)));
}

export function heartbeatTimeoutConfigFromEnv(env = process.env) {
  const idleMs = timeoutSetting(env.HMI_LUA_HEARTBEAT_IDLE_TIMEOUT_MS, 5000);
  const configuredMotionMs = timeoutSetting(env.HMI_LUA_HEARTBEAT_MOTION_TIMEOUT_MS, 30000);
  return {
    idleMs,
    motionMs: Math.max(idleMs, configuredMotionMs),
  };
}

export function luaHeartbeatStatus({
  lastChangeAt,
  now = Date.now(),
  running = false,
  idleTimeoutMs = 5000,
  motionTimeoutMs = 30000,
}) {
  const timeoutMs = running
    ? Math.max(idleTimeoutMs, motionTimeoutMs)
    : idleTimeoutMs;
  const validLastChange = Number.isFinite(Number(lastChangeAt)) && Number(lastChangeAt) > 0
    && Number.isFinite(now) && now >= Number(lastChangeAt);
  const ageMs = validLastChange
    ? Math.max(0, Number(now) - Number(lastChangeAt))
    : null;
  return {
    ageMs,
    timeoutMs,
    fresh: ageMs !== null && ageMs < timeoutMs,
  };
}

// Reuse the original idle/motion evaluator separately for each direction.
// Strict transport expiry is an upper bound even when CELL_RUNNING is set.
// A local HR101 change is evidence of the word only, not a Lua receipt.
export function r37CounterStatus(lastChangeAt,now,limit=robotSampleLifetime) {
  const ms=Number.isFinite(limit) && limit>0 ? Math.min(limit,robotSampleLifetime) : 0;
  return luaHeartbeatStatus({lastChangeAt,now,idleTimeoutMs:ms,motionTimeoutMs:ms});
}

export function r37CounterView(observation,now,limit) {
  const valid=observation && Number.isFinite(observation.time) && now>=observation.time &&
    now-observation.time<robotSampleLifetime && Number.isInteger(observation.counter) &&
    observation.counter>=0 && observation.counter<=65535;
  const status=r37CounterStatus(valid ? observation.change : null,now,limit);
  return {value:valid ? observation.counter : null,...status};
}

// Diagnostic only. The FR5 fault word may still be zero when the Lua task
// stops publishing. Retain the last high indication until a fresh M31 low.
export function glueIndication(lastHigh,snapshot,channel) {
  const m=snapshot?.cell?.m31;
  const age=snapshot?.capturedAt-m?.measuredAt;
  const bits=m?.doReadback;
  const known=m?.connected===true && Number.isFinite(age) && age>=0 && age<1500 &&
    Array.isArray(bits) && bits.length===16 && typeof bits[channel]==="boolean";
  const high=known ? bits[channel] : lastHigh===true;
  const c=snapshot?.controller;
  const coherent=c?.rpcConnected===true && snapshot?.connected===true && c.programState===2 &&
    c.programMatches===true && c.counters?.ir105?.fresh===true && c.counters?.hr101?.fresh===true &&
    c.error?.mainCode===0 && c.error?.subCode===0 && c.luaHeartbeatFresh===true &&
    snapshot.discreteInputs?.some(b=>b.name==="CELL_COMMS_OK" && b.value===true) &&
    snapshot.discreteInputs?.some(b=>b.name==="CELL_GLUE_ACTIVE" && b.value===true);
  const warning=!high ? "" : !known ? "Lijm DO8 was hoog. Huidige stand onbekend."
    : coherent ? "" : "M31 meldt lijm DO8 hoog. Lua-terugmelding onbevestigd.";
  return {high,warning};
}
