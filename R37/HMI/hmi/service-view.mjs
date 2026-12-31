import {armReading,switchText,observedOrigin,displayAxes} from "./service-observations.mjs";
import {recoveryDisplay} from "./operator-view.mjs";

const el=id=>document.getElementById(id);
function tag(name,text,cls) {
  const item=document.createElement(name);
  if(cls) item.className=cls;
  if(text!=null) item.textContent=text;
  return item;
}
const reading=v=>v===true?"hoog":v===false?"laag":"—";
const angle=q=>q.toLocaleString("nl-NL",{minimumFractionDigits:2,maximumFractionDigits:3})+"°";

function showAxes(snapshot) {
  const arm=snapshot?.cell?.r37Origin;
  const status=snapshot?.mode==="modbus" ? recoveryDisplay(snapshot) : null;
  el("axisNotice").textContent=status?.text??"Geen actuele FR5-asmeting. De baan en de puntentabel zijn lokale referenties.";
  const grid=el("axisReadings");
  const area=el("axisSurroundings"),air=snapshot?.serviceAir;
  const pair=air?.source==="field" && air.fresh ? air.items.filter(i=>i.id==="clamp" || i.id==="press") : [];
  area.textContent=pair.length===2 ? pair.map(i=>i.label+" · "+i.feedback).join("   /   ")+
    "   /   Toevoer DI12 "+reading(air.pressure)+" · grip en last onbekend." : "";
  area.dataset.attention=String(pair.some(i=>i.state!=="known"));
  const raw=displayAxes(snapshot);
  if(raw) {
    el("axisNotice").textContent=raw.text;
    delete grid.dataset.stamp;
    grid.replaceChildren(...raw.joints.map((v,i)=>{
      const row=tag("div");
      row.append(tag("small","J"+(i+1)),tag("strong",angle(v)));
      return row;
    }));
    return;
  }
  if(snapshot?.mode==="modbus" && arm?.measuredAt!==undefined && status?.state!=="unknown") {
    const full=observedOrigin(snapshot);
    el("axisNotice").textContent=full ? status.text+" Tool "+full.tool+" · werkstuk "+full.workpiece+"." :
      "Geen actuele stilstandsmeting.";
    if(!full) {grid.replaceChildren();return;}
  }
  const valid=status && status.state!=="unknown" && [arm?.joints,arm?.target].every(a=>
    Array.isArray(a) && a.length===6 && a.every(Number.isFinite));
  if(!valid) {grid.replaceChildren();return;}
  const stamp=JSON.stringify(arm.joints);
  if(grid.childElementCount===6 && grid.dataset.stamp===stamp)return;
  grid.dataset.stamp=stamp;
  grid.replaceChildren(...arm.joints.map((v,i)=>{
    const row=tag("div");
    row.append(tag("small","J"+(i+1)),tag("strong",angle(v)),tag("small","Δ "+angle(v-arm.target[i])));
    return row;
  }));
}

function bindAir(post,deadline) {
  const container=el("airCards");
  const cards=new Map();
  let active=false, instance,expiry;
  function makeCard(item) {
    const card=tag("article"), head=tag("header"), outcome=tag("p"), inputs=tag("div",null,"sensor-list"),
      command=tag("strong"), actions=tag("div",null,"air-actions"), notice=tag("small");
    card.dataset.id=item.id;
    head.append(tag("h3",item.label),command);
    inputs.append(...item.inputs.map(()=>tag("span")));
    const buttons=item.actions.map(action=>{
      const btn=tag("button",action.label);
      btn.type="button";btn.disabled=true;
      let pressed;
      const arm=e=>{
        if(e.isTrusted && !e.repeat && !btn.disabled && btn.local)
          pressed=btn.offer?.ticket;
      };
      btn.addEventListener("pointerdown",arm);
      btn.addEventListener("keydown",e=>{if(["Enter"," "].includes(e.key))arm(e);});
      for(const event of ["pointercancel","blur"])btn.addEventListener(event,()=>{pressed=undefined;});
      btn.addEventListener("click",async e=>{
        const ticket=pressed;
        pressed=undefined;
        if(btn.local && (!e.isTrusted || document.hidden || !ticket || ticket!==btn.offer?.ticket))return;
        const offer=btn.offer;
        if(!offer || !btn.modbus || !btn.local || active || btn.disabled)return;
        active=true;
        el("airError").textContent="";
        for (const other of container.querySelectorAll("button")) {other.disabled=true;other.offer=null;}
        const path="/api/maintenance/pneumatics";
        try {await post(path,offer);}
        catch(error){el("airError").textContent=error.message;}
        finally {active=false;} // Only a new poll may offer a further command.
      });
      return btn;
    });
    actions.append(...buttons);
    card.append(head,outcome,inputs,actions,notice);
    container.append(card);
    return {card,outcome,command,inputs,buttons,notice};
  }
  function display(snapshot,changes) {
    clearTimeout(expiry);
    const air=snapshot?.serviceAir;
    const mock=false;
    const live=air?.source==="field" && snapshot?.mode==="modbus" && snapshot?.cell?.simulated===false;
    const panel=el("airObservation");
    panel.hidden=!(live && air.fresh);
    if(!panel.hidden) {
      const arm=armReading(snapshot);
      el("airArm").textContent=arm.text;
      el("airArm").dataset.attention=String(arm.attention);
      el("valveInputs").textContent="1 · DI2 "+reading(air.valveInputs?.[0])+" / 2 · DI16 "+reading(air.valveInputs?.[1]);
      const logs=changes && switchText(changes);
      el("airSwitch").textContent=logs?.pressure??"Wacht op de meetreeks.";
      el("airEdges").textContent=logs?.pairs??"";
    } else {
      for(const field of ["airArm","airSwitch","airEdges","valveInputs"]) el(field).textContent="";
    }
    if(!live && !mock) {
      cards.clear();container.replaceChildren();instance=undefined;
      el("airSource").textContent="Geen actuele gegevens";
      el("airWarning").textContent=el("pressure").textContent=el("airContext").textContent=el("airNotice").textContent="";
      return;
    }
    const controlled=live && air.modbusService===true && snapshot.cell?.n9Operation?.valveSession===true &&
      snapshot.cell.permitted?.releaseStop===true && snapshot.cell.motionReleased===false &&
      snapshot.cell.n9Operation.programControl===false && !snapshot.cell.busy;
    if(instance!==air.source){cards.clear();container.replaceChildren();instance=air.source;}
    const fixture=snapshot.cell?.n9Operation?.fixture===true || snapshot.cell?.n9Startup?.trial===true;
    el("airSource").textContent=mock || fixture?"Simulatie · geen hardware":controlled?"M31 · onderhoud":"M31 · alleen uitlezen";
    el("pressure").textContent=air.pressure===true ? "Drukschakelaar vóór V1 · DI12 hoog"
      : air.pressure===false ? "Toevoerdruk niet bevestigd · DI12 laag" : "Toevoerdruk onbekend · DI12";
    el("airContext").textContent=snapshot.serviceStatus?.air || "";
    el("airWarning").textContent=snapshot.serviceStatus?.warning || "";
    el("airNotice").textContent=snapshot.interruption || air.reason ||
      (air.active?"Handbediening actief · start en order geblokkeerd.":"Eén opdracht per druk.");
    for(const item of air.items) {
      if(!cards.has(item.id))cards.set(item.id,makeCard(item));
      const {card,command,outcome,inputs,buttons,notice}=cards.get(item.id);
      card.dataset.state=item.state;
      card.dataset.mismatch=String(item.mismatch===true);
      command.textContent=item.channel+" "+reading(item.value);
      outcome.textContent=item.feedback;
      item.inputs.forEach(({channel,label,value},i)=>{
        const chip=inputs.children[i];
        chip.textContent=channel+" "+label+" "+(value===null?"—":Number(value));
        chip.dataset.high=String(value===true);
      });
      notice.textContent=item.reason===air.reason?"":item.reason;
      item.actions.forEach(({ticket,value,reason},i)=>{
        const btn=buttons[i];
        btn.local=controlled && !fixture;
        btn.modbus=controlled;
        btn.offer=btn.local && air.fresh && !active && !reason && ticket?{id:item.id,value,ticket}:null;
        btn.disabled=!btn.offer;
        btn.title=reason||"";
      });
    }
    expiry=setTimeout(()=>display(null),Math.max(0,deadline()-performance.now()));
  }
  return display;
}

async function setupPath() {
  const {reviewRoutes,reviewPath}=await import("./r37-path-review.mjs");
  const feed=el("pathFeed"),step=el("pathStep"),back=el("pathBack"),next=el("pathNext");
  feed.replaceChildren(...reviewRoutes.map(id=>new Option("Aanvoer "+id,id)));
  let route;
  function select(index) {
    const s=route.steps[index];
    step.selectedIndex=index;back.disabled=index===0;next.disabled=index===route.steps.length-1;
    const body=el("pathBody");body.replaceChildren();
    function list(title,lines,cls) {
      if(!lines.length)return;
      const group=tag("section",null,cls);
      group.append(tag("strong",title),...lines.map(line=>tag("div",line)));
      body.append(group);
    }
    if(index===0) {
      const checks=tag("details");
      checks.append(tag("summary","Beginvoorwaarden ("+route.initial.length+")"),...route.initial.map(x=>tag("div",x)));
      body.append(checks);
    }
    list("Vóór de stap",s.before);
    list("Baan vanaf "+s.from,s.moves.length?s.moves.map(m=>m.kind+" · "+m.point):["Geen verplaatsing"],"path-moves");
    if(s.holdMs)list("Wachttijd",[s.holdMs+" ms"]);
    list("Na de stap",s.after);
    list("Aandachtspunten",s.notes,"path-attention");
  }
  function switchFeed() {
    route=reviewPath(feed.value);
    step.replaceChildren(...route.steps.map(s=>new Option(s.number+" · "+s.label,s.number)));
    el("pathSummary").textContent=route.summary+" · "+route.counts.process+" procesopdrachten";
    el("pathNotice").textContent=route.source+" · "+route.sha.slice(0,8)+" · "+route.warnings[0]+" De Lua kiest zelf de aanvoer.";
    select(0);
  }
  feed.onchange=switchFeed;
  step.onchange=()=>select(step.selectedIndex);
  back.onclick=()=>select(step.selectedIndex-1);next.onclick=()=>select(step.selectedIndex+1);
  switchFeed();
  return (id,number)=>{
    if(feed.value!==id){feed.value=id;switchFeed();}
    select(number-1);
    step.focus();
  };
}
function bindComparison(pathReady) {
  const file=el("pointsFile"),title=el("pointsResult"),body=el("pointsChanges");
  let generation=0;
  file.addEventListener("change",async()=>{
    const chosen=file.files[0],current=++generation;
    body.replaceChildren();title.textContent=chosen?"Vergelijken…":"Geen export gekozen";
    if(!chosen)return;
    try {
      if(chosen.size>16*1024*1024)throw Error("Bestand groter dan 16 MB.");
      const {comparePoints}=await import("./teach-points.mjs");
      const data=await chosen.text();
      if(current!==generation)return;
      const r=comparePoints(data);
      title.textContent=chosen.name.slice(0,100)+" · "+r.matched+"/"+r.required+" gelijk · "+r.routeMatches+"/"+r.routePoints+" baandoelen gelijk";
      for(const [label,items] of [["Betrokken aanvoerposities",r.affectedRoutes],["Ontbrekend",r.missing],["Extra",r.extra]]) {
        if(!items.length)continue;
        body.append(tag("strong",label+" ("+items.length+")"),tag("p",items.slice(0,110).map(x=>x.slice(0,96)).join(", ")+(items.length>110?" …":"")));
      }
      for(const change of r.changes) {
        const d=tag("details");
        d.append(tag("summary",change.point+" · "+change.fields.length+" afwijkend"));
        if(!change.routes.length)d.append(tag("p","Buiten de productiebanen"));
        for(const f of change.fields) {
          const show=v=>String(v??"—").slice(0,80);
          const unit=/^[xyz]$/.test(f.field)?" mm":/^(?:j[1-6]|r[xyz])$/.test(f.field)?"°":"";
          const delta=Number(f.after)-Number(f.before);
          const suffix=unit && f.before!==null && f.after!==null && Number.isFinite(delta)
            ? " · Δ "+delta.toLocaleString("nl-NL",{maximumSignificantDigits:6})+unit : "";
          d.append(tag("div",show(f.field)+" · "+show(f.before)+" → "+show(f.after)+suffix));
        }
        // The text of an export never becomes HTML, an action or an executable path.
        if(change.routes.length)d.addEventListener("toggle",async()=>{
          if(!d.open)return;
          const {pointUses}=await import("./r37-path-review.mjs");
          const show=await pathReady();
          if(!show || !d.isConnected)return;
          const uses=tag("section",null,"point-uses");
          for(const use of pointUses(change.point)) {
            const btn=tag("button",use.id+" · stap "+use.step+" · "+(use.previous??"begin")+" → "+change.point+" → "+(use.next??"einde"));
            btn.type="button";btn.onclick=()=>show(use.id,use.step);
            uses.append(btn);
          }
          d.append(uses);
        },{once:true});
        body.append(d);
      }
    } catch(e) {if(current===generation)title.textContent="Vergelijking mislukt. "+e.message;}
  });
}

export function bindServiceView(post) {
  const air=bindAir(post,()=>validUntil);
  let tab,loading,last,validUntil=0,clearAxes,changes;
  bindComparison(()=>loading);
  function paint() {
    const recent=performance.now()<validUntil?last:null;
    if(tab==="air") air(recent,changes);
    if(tab==="path") {
      showAxes(recent);
      clearTimeout(clearAxes);
      if(recent)clearAxes=setTimeout(()=>showAxes(null),Math.max(0,validUntil-performance.now()));
    }
  }
  return {
    record(next) {changes=next;},
    render(snapshot) {
      last=snapshot;
      let ttl=1400;
      if(snapshot?.mode==="modbus") {
        const c=snapshot.cell;
        for(const m of [c?.m31,c?.wieland]) {
          if(m?.connected!==true)continue;
          const age=snapshot.capturedAt-m.measuredAt;
          ttl=Math.min(ttl,Number.isFinite(age) && age>=0 ? 1500-age : 0);
        }
      }
      validUntil=performance.now()+ttl;paint();
    },
    show(id) {
      tab=id;paint();
      if(id==="path" && !loading) {
        loading=setupPath().catch(e=>{el("pathNotice").textContent="Baan niet beschikbaar. "+e.message;});
      }
    }
  };
}
