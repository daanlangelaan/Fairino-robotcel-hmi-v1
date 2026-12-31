// Single pneumatic action over the HMI's existing bus. No generic address,
// auto-retry, reset or release capability. Never infer grip or cylinder pressure.
// A command needs the same live operator and an available stop transaction.
import {localAirProof} from "./n9-air-owner.mjs";
import {localAirOwner} from "./n9-wieland-owner.mjs";
import {maintenanceEvidence} from "./n9-pressure.mjs";
import {randomUUID} from "node:crypto";
import {readM31,requireCondition as check,maxAge} from "./m31-reader.mjs";
import {readRegisters,writeSingle} from "./modbus-client.mjs";
import {stoppedFrame} from "./fr5-standstill.mjs";
import {inputs as I,outputs as O} from "./m31-map.generated.mjs";
import {n9Cabinet,stopProcessImage} from "./n9-cabinet.mjs";

const ports=Object.freeze({
  clamp:[O.DO_CLAMP_CLOSE,I.DI_FILTER_CLAMP_OPEN,I.DI_FILTER_CLAMP_CLOSED],
  press:[O.DO_CHECK_VALVE_PRESS,I.DI_PRESS_HOME,I.DI_PRESS_INSERTED],
  gate1:[O.DO_CHECK_VALVE_FEED,I.DI_CHECK_VALVE_GATE_CLOSED,I.DI_CHECK_VALVE_GATE_OPEN],
  gate2:[O.DO_CHECK_VALVE_2_FEED,I.DI_CHECK_VALVE_2_GATE_CLOSED,I.DI_CHECK_VALVE_2_GATE_OPEN],
  gripper:[O.DO_GRIPPER_CLOSE]
});
const mask=Object.values(ports).reduce((n,[p])=>n|(1<<p),0);
const present=(m,id)=>{
  const [,low,high]=ports[id];
  if(low===undefined)return null;
  const a=m.di[low],b=m.di[high];
  return a===b ? (a?"conflict":"between") : b;
};
const recent=(at,now=performance.now())=>Number.isFinite(at)&&at<=now&&now-at<maxAge;
const same=(a,b)=>a.length===b.length && a.every((v,i)=>v===b[i]);
const stamp=(m,w)=>[w.eventCounter,...m.di,...m.doReadback];
function reason(id,m){
  const high=k=>m.doReadback[ports[k][0]];
  for(const name of ["clamp","press",id]) {
    const pos=present(m,name);
    if(pos!==null && pos!==high(name)){
      const [out,a,b]=ports[name],on=high(name);
      const label={clamp:"Filterklem",press:"Aandrukker",gate1:"Schuif 1",gate2:"Schuif 2"}[name];
      const input="DI"+(a+1)+(m.di[a]?" hoog":" laag")+", DI"+(b+1)+(m.di[b]?" hoog":" laag");
      const expected="DI"+((on?b:a)+1)+" hoog en DI"+((on?a:b)+1)+" laag";
      return label+" · DO"+(out+1)+(on?" hoog":" laag")+", "+input+". Verwacht "+expected+".";
    }
  }
  if(id==="gripper" && (high("clamp") || high("press")))return "Klem en pers moeten in rust zijn.";
  if(id!=="gripper" && high("gripper"))return "Grijperopdracht actief.";
  if(id!=="press" && high("press"))return "Aandrukker is niet terug.";
  if(id==="press" && !high("clamp"))return "Klem eerst sluiten en de eindstand afwachten.";
  if((id==="gate1" || id==="gate2") && high("clamp"))return "Klem eerst openen.";
  if(Object.keys(ports).some(k=>k!==id && (k==="gate1" || k==="gate2") && high(k)))
    return "Een andere schuif is aangestuurd.";
  return "";
}

export function valveService(op,owner) {
  const io=op?.valveIO;
  const scope=owner?.valves;
  if(!io || !scope || typeof scope.read!=="function" || typeof scope.claim!=="function" ||
      typeof scope.finish!=="function")return;
  const {client,gateway,expectedMac}=io;
  const session=owner.session,site=localAirOwner(owner);
  let cycle=0;
  let initial,epoch=0,offers=[],writing=false,expected=0,waitFor,failed="",last="",source;
  const clear=()=>{offers=[];epoch++;};
  function fail(text){
    clear();
    failed ||= text;
    waitFor=undefined;
  }
  // The domain of the site permit is independent of the dry cabinet declaration.
  // Never take these observations from a web request or from output echoes.
  function valid(m,w){
    const s=op.status(),proof=scope.read();
    return op.valveIO===io && !owner.signal.aborted && owner.session===session &&
      s.phase==="released" && !s.busy && !s.supplyLost && s.counter===w?.eventCounter &&
      owner.programControl?.(s)===false &&
      (site ? s.guardedAir===true && s.valveSession===true && localAirProof(proof,session,s.counter)
        : maintenanceEvidence(proof,session,s.counter)) &&
      m?.connected && recent(m.checkedAt) && m.mac===expectedMac.toLowerCase() &&
      w?.connected && recent(w.checkedAt) && w.diagnosticWord===65535 && w.stopIdle===true &&
      n9Cabinet({simulated:false,m31:m,wieland:w}).phase==="siAct" &&
      m.di[I.DI_AIR_PRESSURE_OK]===true && stopProcessImage(m.doReadback)!==null &&
      !m.doReadback[O.DO_GLUE_TRIGGER] && !w.stopLatched && !w.stopEcho;
  }
  function observe(m,w) {
    // A fresh confirmed Start gets fresh socket references and fresh
    // tickets. Never resume a cancelled session or adopt a pending output.
    if(site && owner.airStarted && owner.airCycle!==cycle && !writing && !waitFor){
      clear();
      cycle=owner.airCycle;
      initial=source=undefined;
      expected=0;
      failed=last="";
    }
    if(failed)return;
    if(!valid(m,w)){
      clear();
      if(initial)fail("Bewaking of toevoer onderbroken. Geen automatische hervatting.");
      return;
    }
    const image=stopProcessImage(m.doReadback);
    if(!initial){
      if(image!==0)return fail("Al een procesuitgang actief bij aanvang. Geen overname.");
      initial={m:client.socket,w:gateway.socket,counter:w.eventCounter};
    }
    if(!initial.m || !initial.w || initial.m!==client.socket || initial.w!==gateway.socket ||
        initial.counter!==w.eventCounter || initial.m.destroyed || initial.w.destroyed)
      return fail("Verbinding of sessie gewijzigd.");
    if(waitFor && present(m,waitFor.id)==="conflict")return fail("Beide eindstanden actief.");
    const now=stamp(m,w);
    if(!writing && source && !same(now,source))clear();
    source=now;
    if(writing)return;
    if(image!==expected || (image&~mask))return fail("Onverwachte uitgangsstand. Controleer de M31.");
    if(!waitFor)return;
    const {id,value,start}=waitFor;
    const pos=present(m,id);
    if(!recent(start))return fail("Eindstand niet tijdig bevestigd.");
    if(m.checkedAt<=start || m.checkedAt===waitFor.sample)return;
    waitFor.sample=m.checkedAt;
    waitFor.count=pos===value ? waitFor.count+1 : 0;
    if(waitFor.count>=2){
      last=waitFor.label+" · eindstand tweemaal teruggemeld.";
      waitFor=undefined;
    }
  }
  function view(air,cell){
    const {m31:m,wieland:w}=io.status(),s=cell.n9Operation;
    if(site && s?.guardedAir!==true){
      const why=s?.productionBound ? "Ventielen in beheer van productie." :
        s?.phase==="released" ? "SI en ACT actief zonder lokale onderhoudsstart. Alleen een afzonderlijke Stop is mogelijk bij geldig toezicht." :
        s?.phase==="held" ? s.processIssue || s.station || "Wieland Stop bevestigd. Een nieuwe Start is vereist." :
        s?.observation || s?.station || "Wacht op de lokale onderhoudsstart vanaf het bedienpaneel.";
      if(air.fresh){
        air.reason=why;
        for(const item of air.items){
          item.reason=why;
          for(const a of item.actions)a.reason=why;
        }
      }
      return air;
    }
    observe(m,w);
    const stopped=s?.phase==="held" && !s.busy && air.fresh && s.counter===w?.eventCounter &&
      n9Cabinet({simulated:false,m31:m,wieland:w}).phase==="stopLatched" && !writing;
    const global=stopped ? ["Wieland Stop bevestigd. Cilinderdruk onbekend.",s.processIssue,
      "Geen automatische hervatting."].filter(Boolean).join(" ") : failed || (writing?"Opdracht wordt gecontroleerd.":
      waitFor?waitFor.label+" · wacht op de eindstand.":
      site && s?.valveSession!==true ? s?.station || (s?.phase==="released"
        ? "Vrijgave gemeten zonder bevestigde onderhoudsstart. Geen overname van ventielen."
        : "Wacht op een bevestigde Wieland Start voor Onderhoud.") :
      !initial || !air.fresh || !valid(m,w) || !s || s.programControl || !cell.enabled || cell.busy ||
      !cell.permitted?.releaseStop || !s.offers?.releaseStop || cell.motionReleased!==false ||
      cell.diagnosticOnly!==false ? "Geen actuele onderhoudstoestemming." : "");
    if(global && !writing)clear();
    const now=performance.now();
    offers=offers.filter(o=>o.expires>now);
    for(const item of air.items){
      const id=item.id;
      const why=global || reason(id,m);
      item.reason=why;
      for(const a of item.actions){
        a.reason=why || (a.value===item.value?"Opdracht al gegeven.":"");
        if(a.reason)continue;
        let offer=offers.find(o=>o.id===id && o.value===a.value);
        if(!offer){
          offer={id,value:a.value,epoch,expires:now+maxAge,ticket:randomUUID(),source:stamp(m,w),
            label:item.label+" · "+a.label};
          offers.push(offer);
        }
        a.ticket=offer.ticket;
      }
    }
    Object.assign(air,{modbusService:true,reason:global || last,active:writing || !!waitFor,
      uncertain:!!failed});
    return air;
  }
  async function issue(body,attached){
    const offer=offers.find(o=>o.ticket===body?.ticket && o.id===body.id && o.value===body.value);
    check(body && Object.keys(body).length===3 && offer && !writing && !failed && !waitFor &&
      offer.epoch===epoch && performance.now()<offer.expires && attached(),"Ventielkeuze vervallen.");
    const {id,value,label}=offer,[port]=ports[id];
    clear();
    const revision=epoch;
    writing=true;
    let sent=false,claimed=false,ok=false,expiredBeforeSend=false;
    const record=Object.freeze({id,value,ticket:offer.ticket,session,counter:initial.counter});
    function checkChoice(m,w){
      const now=stamp(m,w);
      // A stale gesture still fails. Only an expiry or a filter-stock
      // change before FC05 may leave the attended session intact.
      if(same(offer.source,now) && performance.now()<offer.expires)return;
      expiredBeforeSend=site && !sent && now.length===offer.source.length &&
        now.every((v,k)=>v===offer.source[k] || (k>=1+I.DI_FILTER_DISPENSER_1_PRESENT &&
          k<=1+I.DI_FILTER_DISPENSER_6_PRESENT && typeof v==="boolean"));
      check(false,expiredBeforeSend?"Keuze verlopen vóór verzending. Geen uitgang gewijzigd. Kies opnieuw.":
        "Toezicht, sessie of ingang gewijzigd.");
    }
    const guard=()=>{
      const {m31,wieland}=io.status();
      check(!failed && epoch===revision && attached() && valid(m31,wieland) &&
        client.socket===initial.m && gateway.socket===initial.w &&
        !initial.m.destroyed && !initial.w.destroyed, "Toezicht, sessie of ingang gewijzigd.");
      checkChoice(m31,wieland);
    };
    try{
      guard();
      claimed=scope.claim(record)===true;
      check(claimed,"Geen exclusieve bediening.");
      const at=performance.now();
      const [m,w,f]=await Promise.all([io.readM31(at),io.readWieland(),owner.readStopped({signal:owner.signal})]);
      guard();
      check(valid(m,w) && m.checkedAt>=at && w.checkedAt>=at && f.connected && f.checkedAt>=at &&
        recent(f.checkedAt) && f.mainCode===0 && f.subCode===0 && f.programState===1 &&
        f.frames?.length===2 && (stoppedFrame(f.frames[0],false)+1)%256===stoppedFrame(f.frames[1],false),
        "Stilstaande FR5 en actueel N9-beeld vereist.");
      await client.runExclusive(async request=>{
        guard();
        const [mode]=await readRegisters(request,3,13000+port,1);
        check(mode===0,"Niveaumodus van het ventiel niet bevestigd.");
        const actual=await readM31(request,expectedMac);
        guard();
        check(recent(f.checkedAt) && recent(at) &&
          !reason(id,actual) && actual.doReadback[port]!==value,
          "Ventielstand gewijzigd.");
        checkChoice(actual,w);
        sent=true;
        await writeSingle(request,5,port,value?0xff00:0);
        const result=await readM31(request,expectedMac);
        const bank=actual.doReadback.slice();
        bank[port]=value;
        check(same(bank,result.doReadback) && result.di[I.DI_AIR_PRESSURE_OK]===true &&
          valid(io.status().m31,io.status().wieland) && attached() && client.socket===initial.m &&
          gateway.socket===initial.w && revision===epoch && recent(at),"Teruglezing niet bevestigd.");
        check(present(result,id)!=="conflict","Beide eindstanden actief.");
        expected=stopProcessImage(bank);
      });
      const start=performance.now();
      if(id==="gripper")last=label+" · alleen DO1 teruggemeld. Stand en grip onbekend.";
      else waitFor={id,value,label,start,count:0};
      // Until an independently refreshed pair replaces the pre-write cache,
      // an intervening status GET may still see the previous coil image.
      const [m2,w2]=await Promise.all([io.readM31(start),io.readWieland()]);
      op.observe(m2,w2);
      check(!failed && epoch===revision && attached() && valid(m2,w2) && recent(start) &&
        m2.checkedAt>=start && w2.checkedAt>=start && !initial.m.destroyed && !initial.w.destroyed &&
        client.socket===initial.m && gateway.socket===initial.w && stopProcessImage(m2.doReadback)===expected,
        "Actuele uitgangsstand onbevestigd.");
      writing=false;
      observe(m2,w2);
      check(!failed,failed);
      ok=true;
    } catch(e) {
      if(expiredBeforeSend && !sent && !failed){clear();last=e.message;}
      else fail(sent?"Uitgang mogelijk gewijzigd. Geen herhaling. Controleer de werkelijke stand.":e.message);
      throw e;
    } finally {
      writing=false;
      if(claimed && scope.finish(record,ok?"readback":sent?"uncertain":expiredBeforeSend?"expiredBeforeSend":"refused")!==true){
        fail("Registratie van de opdracht mislukt.");check(false,failed);
      }
    }
  }
  return Object.freeze({view,issue,observe,get busy(){return writing;},abort:()=>fail("Bediening beëindigd. Geen automatische terugkeer.")});
}

