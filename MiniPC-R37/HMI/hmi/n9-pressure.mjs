// The present cabinet authority only supervises an isolated air supply.
// A pressure transition can be exercised on the existing loopback doubles.
// It cannot be selected by an HTTP request, a word from the PLC or an env key.
import {maxAge} from "./m31-reader.mjs";
import {ModbusTcpClient} from "./modbus-client.mjs";

const clients=new WeakMap();
const loopback=c=>c instanceof ModbusTcpClient && c.host==="127.0.0.1" &&
  Number.isInteger(+c.port) && +c.port>1023 && +c.port<65536;

export function fixturePressure(io,owner) {
  if(owner?.fixture!==true || owner.virtualPressure!==true || owner.n9Relay ||
      owner.localWieland || owner.powerOnly || !loopback(io?.client) || !loopback(io?.gateway))return;
  const token=Object.freeze({});
  clients.set(token,{m:io.client,w:io.gateway,mp:io.client.port,wp:io.gateway.port,owner});
  return token;
}

export function acceptsFixturePressure(token,client) {
  const x=clients.get(token);
  return !!x && x.m===client && loopback(x.m) && loopback(x.w) && x.mp===x.m.port && x.wp===x.w.port &&
    !x.owner.localWieland && !x.owner.powerOnly && !x.owner.n9Relay &&
    x.owner.fixture===true && x.owner.virtualPressure===true && x.owner.signal?.aborted===false;
}

export function acceptsStopPressure(token,gateway) {
  const x=clients.get(token);
  return !!x && x.w===gateway && acceptsFixturePressure(token,x.m);
}

// DI12 is a digital switch upstream of the dump valve. The electrical
// stop is independent of its state. This predicate grants no capability.
export function supplyChoice(phase,action,di12) {
  if(typeof di12!=="boolean") return false;
  if(phase==="held") return false; // no proof of isolation or venting
  if(phase==="released") return action==="releaseStop";
  if(phase==="powered") return action==="newStart" && di12;
  return !di12;
}

// The loopback maintenance case must not borrow a dry-cabinet attestation.
// This checks data only. Transport binding remains mandatory at each exchange.
export function maintenanceEvidence(p,session,counter,now=performance.now()) {
  return typeof session==="string" && !!session && p?.session===session &&
    p.fixture===true && p.airIsolated===false && p.airService===true &&
    p.areaClear===true && p.exclusive===true && p.motionBlocked===true &&
    p.externalStartBlocked===true && p.cycleRunning===false && p.programControl===false &&
    p.fr5Stopped===true && p.fr5Isolated===false && p.s0Ok===true &&
    Number.isInteger(counter) && counter>=0 && counter<=65535 && p.counter===counter &&
    Number.isFinite(p.checkedAt) && p.checkedAt>=0 && p.checkedAt<=now && now-p.checkedAt<maxAge;
}

export function pairedStopEvidence(token,client,proof,counter) {
  const x=clients.get(token);
  return !!x?.owner.valves && acceptsStopPressure(token,client) &&
    maintenanceEvidence(proof,x.owner.session,counter);
}
