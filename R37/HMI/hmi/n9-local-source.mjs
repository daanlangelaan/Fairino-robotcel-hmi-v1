// Process-local input to the existing cabinet owner. No device client, no HTTP
// grant and no fallback to cached readings. All clocks refer to this Linux boot.
import {automaticProgram as program} from "./r36-product.mjs";
import {n9DiagnosticCrc as crc} from "./wieland-profile.mjs";
import {requireCondition as check} from "./m31-reader.mjs";

const sameKeys=(x,keys)=>x && Object.getPrototypeOf(x)===Object.prototype &&
  Object.keys(x).sort().join(",")===[...keys].sort().join(",");
const word=x=>Number.isInteger(x) && x>=0 && x<=65535;
const image=x=>Array.isArray(x) && x.length===5 && Array.from(x).every(word) && !(x[0]&1);
const cfgKeys=["version","program","crc","revision","review","stopImage","maintenance"];
const strings=x=>typeof x==="string" && /^[A-Za-z0-9._/-]{1,120}$/.test(x);
// The field named profile remains only as a discriminator in the existing
// installation record. Never map a retired test record to real commands.
export function cabinetPolicy(p) {
  const legacy=p?.version===1 && sameKeys(p,[...cfgKeys,"profile"]) && p.profile==="wieland";
  check((legacy || (p?.version===2 && sameKeys(p,cfgKeys))) && p.program===program && p.crc===crc &&
    p.maintenance==="closedCell" && Number.isSafeInteger(p.revision) &&
    p.revision>0 && strings(p.review) && image(p.stopImage),"Ongeldige R37-celconfiguratie");
  const {profile,...cell}=p;
  const cfg=Object.freeze({...cell,version:2,stopImage:Object.freeze([...p.stopImage])});
  checked.add(cfg);
  return cfg;
}
const checked=new WeakSet();
export const isCellConfig=cfg=>checked.has(cfg);
