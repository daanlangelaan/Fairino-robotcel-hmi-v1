// The existing local service can accept independently monitored capabilities at
// construction. No HTTP, environment, disk value or old console grants one.
import {automaticProgram} from "./r36-product.mjs";
import {maxAge,requireCondition as check} from "./m31-reader.mjs";
import {cabinetJournal} from "./n9-cabinet-journal.mjs";

export const doorAction=a=>a==="access" || a==="lock";
import {follows} from "./r37-continuation.mjs";
const opened=new WeakSet();
const bitCounter=n=>Number.isSafeInteger(n)&&n>=0&&n<=65535;
const rev=n=>Number.isSafeInteger(n)&&n>=0;
const routes={cold:"access",openCold:"lock",offAfterStop:"access",openMaintenance:"lock"};

export function stationLink(options,power,occupied){
  const {cfg,invocation,station,directory}=options;
  if(station===undefined)return;
  check(typeof station==="function" && cfg.program===automaticProgram &&
    cfg.maintenance==="closedCell","Geen vaste lokale R37-koppeling");
  const {session,signal,cancel}=power;
  const key=Object.freeze({invocation,session,program:cfg.program,crc:cfg.crc,revision:cfg.revision,review:cfg.review});
  const source=station(key,signal,options.transport,options.site);
  const {read,signal:loss}=source??{};
  check(source?.fixture===false && !source.simulated && typeof read==="function" &&
    loss instanceof AbortSignal && !loss.aborted && !opened.has(source) &&
    Object.keys(key).every(k=>source[k]===key[k]),"Ongeldige lokale meetbron");
  opened.add(source);
  loss.addEventListener("abort",cancel,{once:true,signal});
  let previous,revision,counter,lease,access,command,binding;
  function sample(){
    if(signal.aborted||loss.aborted)return;
    try{
      const p=read.call(source);
      if(!p && previous===undefined)return;
      const t=performance.now();
      check(Array.isArray(p?.stopImage) && p.stopImage.length===5 && Array.from(p.stopImage).every((v,i)=>bitCounter(v) && v===cfg.stopImage[i]),"Afwijkend stopbeeld");
      check(source.signal===loss && source.read===read && !signal.aborted && !loss.aborted &&
        source.fixture===false && !source.simulated && p?.fixture===false && !p.simulated &&
        Object.keys(key).every(k=>p[k]===key[k] && source[k]===key[k]) &&
        Number.isFinite(p.checkedAt) && p.checkedAt>=0 && t>=p.checkedAt && t-p.checkedAt<maxAge &&
        (previous===undefined || (p.checkedAt>=previous && p.checkedAt-previous<maxAge)) &&
        rev(p.sourceRevision) && (revision===undefined || p.sourceRevision===revision) &&
        bitCounter(p.counter) && (counter===undefined || p.counter===counter),
        "Bron, teller of meetreeks onderbroken");
      previous=p.checkedAt;revision=p.sourceRevision;counter=p.counter;
      return Object.freeze({...p});
    }catch{cancel();return;}
  }
  function status(s){
    const p=sample();
    if(!p)return {connected:false,...(source.local?{local:true}:{}),issue:source.message?.()??"Stationsdienst levert geen actuele meting."};
    const target=routes[s.phase];
    const reasons=[];
    if(p.counter!==s.counter)reasons.push("andere N9-teller");
    if(target){
      for(const [field,label] of [["doorControl","deurtoestemming"],["exclusive","exclusieve bediening"],
        ["externalStartBlocked","externe start geblokkeerd"],["motionBlocked","beweging geblokkeerd"],
        ["airIsolated","lucht geïsoleerd"],["fr5Isolated","FR5 geïsoleerd"],["s0Ok","S0"]])
        if(p[field]!==true)reasons.push(label);
      if(p.cycleRunning!==false)reasons.push("cyclus niet bevestigd uit");
      if(p.programControl!==false)reasons.push("programma niet vrijgegeven door productie");
      if(p.fr5Stopped===true)reasons.push("FR5 meldt stilstand in plaats van isolatie");
      if(["offAfterStop","openMaintenance"].includes(s.phase) && p.powerOffConfirmed!==true)reasons.push("voeding uit");
      if(target==="lock" && !access)reasons.push("bijbehorende aanvraag");
      if(target==="lock" && p.lockAreaClear!==true)reasons.push("slotzone vrij");
    }
    return {connected:true,...(source.local?{local:true}:{}),issue:reasons.length?"Te bevestigen · "+reasons.join(" · "):(source.message?.()??"")};
  }
  function door(action,state){
    if(occupied() || lease || !doorAction(action) || routes[state.phase]!==action)return;
    const p=sample();
    if(!p || p.counter!==state.counter || state.busy===true || p.exclusive!==true || p.s0Ok!==true ||
        p.airIsolated!==true || p.fr5Isolated!==true || p.fr5Stopped===true ||
        p.motionBlocked!==true || p.externalStartBlocked!==true || p.cycleRunning!==false ||
        p.programControl!==false || p.doorControl!==true ||
        (["offAfterStop","openMaintenance"].includes(state.phase) && p.powerOffConfirmed!==true) ||
        (action==="access" ? access : !access || access.counter!==state.counter ||
          access.phase!==(state.phase==="openCold"?"cold":"offAfterStop") || p.lockAreaClear!==true))return;
    return p;
  }
  function hasProduction(s){
    if(!lease || lease.signal.aborted || occupied() || command || access || s.phase!=="released" || s.busy!==false)return false;
    const p=sample();
    return !!p && p.programControl===true && p.doorControl===false &&
      p.fr5Isolated===false && p.externalStartBlocked===true && p.s0Ok===true &&
      p.exclusive===true && p.counter===s.counter && p.motionBlocked===false &&
      p.airIsolated===false && p.productionApproved===true;
  }
  // The program owner is never the Wieland operator or maintenance session.
  // The R37 bridge revalidates the separate lease and actual FR5 stream.
  const register=source.bindProgramRequest;
  const program=typeof register==="function"?Object.freeze({
    fixture:false,session,signal,program:automaticProgram,programControl:hasProduction,
    bindProgramRequest(handler){
      check(!binding && register===source.bindProgramRequest && !signal.aborted,"Geen registratie beschikbaar");
      const off=register.call(source,async owner=>{
        const again=source.local===true && follows(owner?.signal,lease?.signal);
        check(!signal.aborted && !loss.aborted && (!lease || again) && !access && !command &&
          owner?.session===session && owner.fixture===false && !owner.simulated &&
          owner.signal instanceof AbortSignal && !owner.signal.aborted && typeof owner.requestStart==="function",
          "Geen exclusieve productiesessie");
        const {read:poll,requestStart:send,revoke,signal:claim,revision:r}=owner;
        check(typeof poll==="function" && typeof revoke==="function","Intrekbare programma-eigenaar ontbreekt");
        const valid=()=>!signal.aborted && !loss.aborted && !claim.aborted && owner.signal===claim &&
          owner.read===poll && owner.revoke===revoke && owner.requestStart===send && owner.revision===r &&
          owner.session===session && owner.fixture===false && !owner.simulated;
        // The transfer is one-way. No interrupted cabinet/valve command
        // or standing request can be adopted by a production owner.
        if(options.takeProduction){
          const p=sample(),proof=poll.call(owner);
          check(valid() && p?.programControl===true && p.productionApproved===true &&
            p.doorControl===false && p.externalStartBlocked===true && p.s0Ok===true &&
            p.exclusive===true && p.fr5Isolated===false && p.motionBlocked===false &&
            p.airIsolated===false && p.fr5Stopped===true && p.cycleRunning===false &&
            p.sourceRevision===r && proof?.programState===1 && proof.motionPermit===false &&
            (again ? !lease.signal.aborted && lease.revision===r && proof.startCommitted===false :
              options.takeProduction(p,proof)),"Geen afzonderlijke overdracht uit onderhoud");
        }
        check(valid() && !occupied(),"Andere bediening is actief");
        lease=Object.freeze({session,signal:claim,revision:r,fixture:false,
          read(){check(valid(),"Productiehouder gewijzigd");return poll.call(owner);},
          requestStart(req){check(valid() && !occupied() && req.current(),"Startaanvraag niet meer geldig");return send.call(owner,req);}
        });
        try{return await handler(owner);}
        catch(error){cancel();throw error;}
      });
      check(typeof off==="function","Intrekking van registratie ontbreekt");
      binding=true;
      return off;
    }
  }):undefined;
  const seen=new Set();
  function handBack(expected,consume=false){
    if(source.local!==true || signal.aborted || loss.aborted || occupied() || access || command ||
        !lease || lease.signal.aborted || typeof source.handBack!=="function" ||
        source.handBack(lease.signal,expected,consume)!==true)return false;
    if(consume){
      // A new production lease will require the normal transfer after
      // Reset and a new supervised Start. Keep only the registration.
      lease=previous=revision=counter=undefined;
    }
    return true;
  }
  return Object.freeze({program,sample,status,hasProduction,handBack,orderPanel:source.local?source.orderPanel:undefined,
    get doorBound(){return !lease && sample()?.doorControl===true;},
    get programBound(){return !!program && !!lease && !lease.signal.aborted && sample()?.programControl===true;},
    get lease(){return lease;},
    get reserved(){return !!command || !!access || !!lease;},
    permits(action,state){return !command && !state.busy && !!door(action,state);},
    claim(r) {
      check(!command && r.session===session && Object.isFrozen(r) && !seen.has(r.ticket) &&
        door(r.action,r),"Geen actuele onafhankelijke deurbevestiging");
      seen.add(r.ticket);
      const record=new AbortController(), log=cabinetJournal(directory,record.signal,"door");
      const {ticket,action,phase,counter}=r;
      const ref={session,program:cfg.program,revision:cfg.revision,counter};
      const append=(type,more={})=>log.append({...ref,type,action,phase,ticket,checkedAt:performance.now(),...more});
      if(!log.claim({...ref,purpose:"door",stopImage:cfg.stopImage,review:cfg.review,commandId:ticket,
        invocation,checkedAt:performance.now()}) || !append("reserve")){
        record.abort();cancel();throw Error("Geen exclusieve deurregistratie");
      }
      command={r,record,append};
      return Object.freeze({request:r,signal,current(){
        const p=command?.r===r && door(action,r);
        if(!p)cancel();
        return p;
      }});
    },
    finish(r,result){
      if(command?.r!==r){cancel();return false;}
      const {record,append}=command;
      command=undefined;
      const ok=append("settle",{result});
      record.abort();
      if(!ok||result==="uncertain")cancel();
      if(ok && result==="observed")access=r.action==="access"?r:undefined;
      return ok;
    }
  });
}
