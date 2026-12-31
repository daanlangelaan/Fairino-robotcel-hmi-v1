// One supervised scope, one in-process handoff per verified order. No HTTP or command path.
// The program owner supplies the same live read/revoke lease used by the
// existing R37 bridge. The bridge validates the transport, hashes and proof.
import {automaticProgram} from "./r36-product.mjs";

const usedScopes=new WeakSet(), usedLeases=new WeakSet();
function check(ok,reason){ if(!ok) throw Error(reason); }

export function createR37ProgramSession({scope,operation,attach}) {
  const {signal,session,programControl,bindProgramRequest:register}=scope??{};
  const eligible=()=>scope?.fixture===false && !scope.simulated && !scope.powerOnly &&
    !scope.localWieland && !scope.n9Relay && scope.program===automaticProgram &&
    signal instanceof AbortSignal && !signal.aborted && scope.signal===signal &&
    typeof session==="string" && session.length>0 && scope.session===session &&
    typeof programControl==="function" && scope.programControl===programControl &&
    scope.bindProgramRequest===register;
  let phase="idle",reason,unbind,lease,bridge,validate;
  const active=()=>phase==="opening" || phase==="attached";
  function end(next,why) {
    if(!active() && phase!=="settling" && phase!=="idle" && phase!=="binding" && phase!=="bound") return;
    phase=next; reason=why;
    signal?.removeEventListener("abort",cancel);
    lease?.signal.removeEventListener("abort",cancel);
    // Retire the callback, claims and listener even if one owner fails.
    for(const release of [unbind,lease?.withdraw,bridge?.cancel]){
      try{release?.();} catch{phase="refused";reason="Intrekking van de R37-sessie mislukt.";}
    }
    lease=bridge=unbind=validate=undefined;
  }
  function cancel(){ end("cancelled","R37-sessie ingetrokken."); }
  function observe() {
    if(!active())return false;
    try{validate();return true;}
    catch{end("refused","R37-eigenaar, vrijgave of N9-teller gewijzigd.");return false;}
  }
  async function request(owner) {
    // Direct entry is retained only for an existing local owner without a
    // registrar. A registered owner must finish binding before invoking us.
    check(eligible() && (phase==="bound" || (phase==="idle" && register===undefined && !usedScopes.has(signal))),
      "Geen vrije lokale R37-programmasessie.");
    const {signal:claim,revision,read,revoke}=owner??{};
    check(owner?.session===session && claim instanceof AbortSignal && !claim.aborted &&
      !usedLeases.has(claim) && !owner.fixture && !owner.simulated &&
      typeof read==="function" && typeof revoke==="function" && Number.isSafeInteger(revision) && revision>=0,
      "Geen afzonderlijke R37-programmahouder.");
    usedScopes.add(signal);
    usedLeases.add(claim);
    phase="opening";
    lease={signal:claim,withdraw:()=>revoke.call(owner,reason??"R37-sessie gesloten.")};
    signal.addEventListener("abort",cancel,{once:true});
    claim.addEventListener("abort",cancel,{once:true});
    let counter;
    validate=()=>{
      const op=operation();
      check(active() && eligible() && !claim.aborted && owner.signal===claim &&
        owner.session===session && owner.revision===revision && owner.read===read && owner.revoke===revoke &&
        !owner.fixture && !owner.simulated && op?.phase==="released" && op.busy===false &&
        op.programControl===true && Number.isInteger(op.counter) && op.counter>=0 && op.counter<=65535 &&
        (counter===undefined || op.counter===counter),"Geen actuele N9-programmabediening.");
      counter=op.counter;
    };
    try{
      validate();
      // Keep the original one-use signal. Never refresh a timestamp or
      // promote a capability, order or observation from the N9 snapshot.
      const linked=await attach(Object.freeze({
        session,revision,signal:claim,
        read() {
          check(observe(),"N9-overdracht verlopen.");
          const p=read.call(owner);
          check(observe(),"N9-overdracht onderbroken.");
          return p;
        },
        // The bridge calls revoke synchronously before settling finished.
        // A proven completion can retain supervision, never the active start.
        revoke(_,proof){
          if(bridge && phase==="attached" && proof && typeof owner.completeOrder==="function"){
            // Bridge has already shut down. Keep only the cabinet supervision
            // until the HMI verifies the completion in the same promise turn.
            phase="settling";return;
          }
          end(bridge ? "ending" : "refused","R37-verbinding beëindigd.");
        }
      }));
      if(!active()){linked.cancel();throw Error("R37-overdracht ingetrokken.");}
      bridge=linked;
      validate();
      const finished=result=>{
        if(phase==="settling" && result?.phase==="closed" && !result.reason && result.completion &&
            eligible() && !claim.aborted){
          try{
            if(owner.completeOrder(result.completion)===true && eligible() && !claim.aborted){
              claim.removeEventListener("abort",cancel);
              lease=bridge=validate=undefined;
              phase="bound";reason=undefined;
              return;
            }
          }catch{ /* no continuation on a lost owner */ }
        }
        const next=result?.phase==="closed" ? "closed" : "refused";
        const message=next==="closed" ? undefined : "Afsluiting van de R37-sessie onbevestigd.";
        if(phase==="ending"){phase=next;reason=message;}
        else end(next,message);
      };
      bridge.finished.then(finished,()=>finished());
      phase="attached"; // listener only, never a program start or an order
      return linked;
    } catch(error) {
      end("refused","R37-koppeling niet tot stand gekomen.");
      throw error;
    }
  }
  function bind() {
    if(!eligible() || phase!=="idle" || typeof register!=="function" || usedScopes.has(signal))return false;
    usedScopes.add(signal);
    phase="binding";
    try{
      unbind=register.call(scope,owner=>{
        check(phase==="bound","Geen aanvraag tijdens of na registratie.");
        return request(owner);
      });
      if(phase!=="binding"){unbind?.();unbind=undefined;return false;}
      check(eligible() && typeof unbind==="function","Intrekbare registratie ontbreekt.");
      phase="bound";
      signal.addEventListener("abort",cancel,{once:true});
      return true;
    }catch{end("refused","Lokale R37-registratie geweigerd.");return false;}
  }
  return Object.freeze({bind,request,observe,cancel,status:()=>({phase,reason})});
}
