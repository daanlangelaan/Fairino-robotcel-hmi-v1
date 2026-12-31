// Optional cold survey, only at the existing FC03 preflight boundary.
// Use the same Unit 1 gateway and its disconnect/abort signal throughout.
// const read = n9StopSample(gatewayClient, signal);
// const w = await gatewayClient.runExclusive(read);  // each scheduled zero scan
// Keep checkOutputs, checkN9 and the caller's guard. Archive w.dataset1 once
// present. Never install it as stopImage or infer sole ownership from it.
// Wieland BA000970 §6.3, tables 29–30. No connection or command created here.
import { readRegisters } from "./modbus-client.mjs";
import { readWieland } from "./wieland-reader.mjs";
import { n9DiagnosticCrc } from "./wieland-profile.mjs";
import { maxAge, requireCondition as check } from "./m31-reader.mjs";
import { checkN9 } from "./n9-cold-guards.mjs";

export function n9StopSample(client, signal, now=()=>performance.now()) {
  let socket, first, last, closed=false, busy=false;
  return async request => {
    const at=now(), previous=last;
    if (busy) closed=true;
    const valid=()=>{
      const t=now();
      check(!closed && signal instanceof AbortSignal && !signal.aborted &&
        socket && socket===client.socket && socket.readyState==="open" && !socket.destroyed &&
        client.unitId===1 && Number.isFinite(at) && at>=0 && t>=at &&
        (previous===undefined || at>previous) && (!first || t-first.at<maxAge) && t-at<maxAge,
        "N9-nulmeting onderbroken of verlopen");
    };
    busy=true;
    try {
      socket ??= client.socket;
      valid();
      // Guard the exact read list even if the HMI decoder changes.
      const reads=["0304af0002","03044b0004","0305130001","0308330005","0304af0002"];
      const fc03=async pdu=>{
        valid();
        check(pdu.toString("hex")===reads.shift(),"Onverwachte N9-leesopdracht");
        const response=await request(pdu);
        valid();
        return response;
      };
      const w=await readWieland(fc03,n9DiagnosticCrc,true,true,true);
      checkN9(w,first?.sample);
      check(w.diagnosticWord===0xffff,"Afwijkend N9-diagnosewoord");
      const words=await readRegisters(fc03,3,2099,5);
      const end=await readRegisters(fc03,3,1199,2);
      check(!reads.length && end.map(n=>n.toString(16).padStart(4,"0")).join("")===w.crc,
        "N9-project gewijzigd tijdens nulmeting");
      check(!(words[0]&1) && (!first || words.every((n,i)=>n===first.words[i])),
        "Stopaanvraag hoog of dataset gewijzigd");
      first ??= {at,sample:Object.freeze({...w,rawWords:[...w.rawWords]}),words:Object.freeze(words)};
      last=at;
      if (first.sample.alive===w.alive) return w;
      valid();
      closed=true;
      const dataset1=Object.freeze({
        kind:"observation",crc:w.crc,counter:w.eventCounter,
        firstAt:first.at,lastAt:at,initial1100:first.sample.rawWords[0],final1100:w.rawWords[0],
        channel:"FC03",base1:2100,words:first.words
      });
      return {...w,dataset1};
    } catch (error) {
      closed=true;
      throw error;
    } finally { busy=false; }
  };
}
