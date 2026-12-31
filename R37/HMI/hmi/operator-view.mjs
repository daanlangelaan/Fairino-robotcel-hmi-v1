import {automaticProgram,matchesLoadedProgram} from "./r36-product.mjs";
// Layout only. The existing controls own their permissions, tickets and handlers.
// Keep each control in one place. Never reuse a control for a different command.
export function nextStep({ running, locking, fault, resetRequired, powered, available }) {
  if (running || locking) return "start";
  if (available.softwareReset) return "softwareReset";
  if (fault && available.controllerReset) return "controllerReset";
  if (resetRequired && available.reset) return "reset";
  if (!powered && available.power) return "power";
  if (fault) return "start";
  if (available.newStart) return "newStart";
  if (available.enable && !available.start) return "enable";
  return "start";
}

// Read-only guidance. No dependency on an active operator ticket. The FR5 monitor
// supplies the paired standstill measurements. No retained permission, process
// sensor inference, point selection, controller reset or action is returned.
function measuredWhileIdle(snapshot) {
  const {mode,cell:c,capturedAt:t}=snapshot;
  const {wieland:w,m31:m,n9Operation:op,r37Origin:r}=c;
  const pair=op?.measuredPower;
  const fresh=(at,ms)=>Number.isSafeInteger(t) && Number.isSafeInteger(at) && at>0 && t>=at && t-at<ms;
  const axes=x=>Array.isArray(x) && x.length===6 && Array.from(x).every(Number.isFinite);
  return mode==="modbus" && c.simulated===false && c.motionReleased===false &&
    op?.phase==="observing" && op.localWieland===true && op.fixture===false &&
    op.closedCellConfigured===true && op.busy===false && op.programControl===false &&
    w.crc==="74600eeb" && w.stopIdle===true && pair && m?.connected===true &&
    m.doReadback?.[15]===true && w.si===false && w.act===false &&
    pair.counter===w.eventCounter && pair.m===m.measuredAt && pair.w===w.measuredAt &&
    typeof pair.di12==="boolean" && pair.di12===m.di?.[11] &&
    fresh(pair.m,1500) && fresh(pair.w,1500) && fresh(r?.measuredAt,250) &&
    r.stop===true && r.tool===0 && r.workpiece===0 && axes(r.joints) && axes(r.target);
}

export function recoveryDisplay(snapshot) {
  const c=snapshot?.cell, w=c?.wieland, op=c?.n9Operation;
  const r=c?.r37Origin, fr=snapshot?.controller;
  const unknown=text=>({state:"unknown",text});
  if(!w?.connected)return unknown("Kastmelding ontbreekt. Positie en stopstatus onbekend.");
  if(w.s0Ok===false)return unknown("Noodstopketen S0 onderbroken. Laat de oorzaak ter plaatse beoordelen. Geen automatische terugkeer.");
  if(snapshot.operations?.closed && w.fault===false && w.s0Ok===true)
    return unknown("Ordersessie beëindigd. De actuele armstand is apart te controleren.");
  if(w.fault!==false || w.s0Ok!==true || op?.phase==="uncertain")
    return unknown("Onderbreking · controleer de installatie ter plaatse. Geen opdracht herhalen.");
  if(op?.busy)return unknown("Wacht op de nieuwe kastmelding en de gemeten armstand.");
  if(w.ei!==true || (!["powered","released","held"].includes(op?.phase) && !measuredWhileIdle(snapshot)))
    return unknown("Startpositie onbekend. Reset Wieland verplaatst de arm niet.");
  if(snapshot.connected!==true || fr?.rpcConnected!==true || fr.loadedProgramKnown!==true ||
    fr.programMatches!==true || fr.configurationMatches!==true ||
    !matchesLoadedProgram(fr.loadedProgram,automaticProgram))
    return unknown("Wacht op de FR5 en de bevestiging van R37_AUTO. Geen automatische start.");
  if(fr.error?.mainCode!==0 || fr.error?.subCode!==0 || fr.fault)
    return unknown("FR5-melding · controleer de oorzaak op de controller. Reset Wieland herstelt de armstand niet.");
  if(fr.programState!==1 || r?.point!=="R37P001" || typeof r.stop!=="boolean" ||
    w.si!==!r.stop || w.act!==w.si || (op.phase==="released")!==w.si ||
    w.activeLocked!==true || w.passiveClosed!==true || w.access!==false || w.unlockCommand!==false ||
    !Number.isFinite(r.deviation) || r.deviation<0 || !Number.isInteger(r.largestAxis) ||
    r.largestAxis<1 || r.largestAxis>6 || !["atOrigin","recovery"].includes(r.state))
    return unknown("Startpositie onbekend · wacht op actuele kastgegevens en twee geldige stilstandsmetingen.");
  const held=op.phase==="held";
  if(w.resetRequired!==held || w.stopEcho!==false || w.stopLatched!==held)
    return unknown("Stop of reset nog niet bevestigd. Controleer de terugmeldingen.");
  const note=held ? (c.permitted?.reset===true ?
    "Gewone stop bevestigd. Reset Wieland verplaatst de arm niet. " :
    "Gewone stop bevestigd. Reset is nog niet beschikbaar. ") : "";
  if(r.state==="recovery") {
    const deviation=r.deviation.toLocaleString("nl-NL",{maximumFractionDigits:3});
    return {state:"recovery",text:note+"Herstel nodig · buiten R37P001 (J"+r.largestAxis+" wijkt "+deviation+
      "° af). Handmatig herstel via FAIRINO. Controleer de vrije ruimte bij de aandrukker. De HMI stuurt de arm niet terug."};
  }
  if(r.deviation>0.02)
    return unknown("Controleer de actuele armstand en de stopmelding.");
  return {state:"atOrigin",text:note+"Startpositie R37P001 gemeten. Alleen kastbediening. Geen automatische hervatting of productiestart."};
}

export function bindOperatorView(doc) {
  const el = id => doc.getElementById(id);
  const cabinet = name => doc.querySelector('[data-cabinet="' + name + '"]');
  const controls = {
    power:cabinet("power"), access:cabinet("access"), lock:cabinet("lock"),
    reset:cabinet("reset"), newStart:cabinet("newStart"), enable:el("enableCellBtn"),
    start:el("startBtn"), controllerReset:el("resetBtn"), softwareReset:el("resetSoftwareStopBtn"),
    warning:el("startupNotice"),
  };
  // Use the ordinary HMI controls, including their existing press handlers,
  // enablement, expiry and cancellation. The layout never creates a command.
  const panel=el("n9Panel"),airStop=el("airStop");
  const places=panel && {reset:el("panelReset"),power:el("panelPower"),
    newStart:el("panelStart"),releaseStop:el("panelStop"),
    access:el("panelDoor"),lock:el("panelDoor"),powerOff:el("panelPowerOff"),endProgram:el("panelEnd")};
  if(panel && places.power && cabinet("powerOff") && cabinet("releaseStop")){
    controls.powerOff=cabinet("powerOff");
    controls.releaseStop=cabinet("releaseStop");
    if(el("endIdleR2"))controls.endProgram=el("endIdleR2");
  }
  const homes = new Map();
  for (const [key,control] of Object.entries(controls)) {
    const marker = doc.createComment(key);
    control.before(marker);
    homes.set(control,marker);
  }
  // Avoid a held key or a second tap acting on a different step after a poll.
  // Never suppress a distinct stop request after an earlier command.
  const slots = [el("operatorAction"), el("operatorDoor")];
  for (const slot of [...slots,panel,airStop].filter(s=>s?.addEventListener)) {
    let lastPress = -Infinity;
    slot.addEventListener("keydown", event => {
      if (event.repeat && ["Enter"," "].includes(event.key)) event.preventDefault();
    });
    slot.addEventListener("click", event => {
      if (slot===airStop || (slot===panel && event.target?.closest?.('[data-cabinet="releaseStop"],#endIdleR2'))) return;
      if (event.timeStamp - lastPress < 600) {
        event.preventDefault();
        event.stopImmediatePropagation();
      } else lastPress = event.timeStamp;
    }, true);
  }

  let previousDetail;
  function showCommission(snapshot,show) {
    const links=el("n9Links"),area=el("n9Commission"),checks=el("n9Checks");
    if(!links || !area || !checks)return;
    const c=snapshot?.cell,s=c?.n9Operation;
    if(!show || !s || s.fixture || s.phase==="uncertain" || snapshot.interruption ||
        !c.m31?.connected || !c.wieland?.connected){
      links.hidden=area.hidden=true;
      previousDetail=undefined;
      return;
    }
    const b=snapshot.expectedProgram,h=snapshot.controller?.r37Host;
    const matched=b && h?.current===true && b.sha===h.bundleSha && b.tableSha===h.tableSha;
    const signals=[
      ...(b?.sha?[["Lua "+b.sha.slice(0,8),matched?"sessie bevestigd":"HMI-referentie"]]:[]),
      ["Toezicht",({isolated:"lucht af",attended:"aanwezig"})[s.localConsole]||"ontbreekt"],
      ["Ventielen",s.valveSession?"sessie":"uit"],
      ["Station",s.stationInput?.connected?"gekoppeld":s.stationInput?.local?"lokaal":"ontbreekt"],
      ["Productie",s.programControl?"gekoppeld":"uit"]
    ];
    const issues=[];
    if(s.phase==="ei" && c.restartSeconds>0)issues.push("Robotvoeding · wachttijd "+c.restartSeconds+" s.");
    if(s.stationInput?.issue && (!s.stationInput.local || s.valveSession || s.productionBound))issues.push((s.guardedAir ? "Productie · " : "")+s.stationInput.issue);
    if(s.processIssue)issues.push(s.processIssue);
    if(s.supplyIssue)issues.push(s.supplyIssue);
    if(s.station)issues.push(s.station);
    if(!s.programControl && ["observing","powered","released","held"].includes(s.phase)){
      if(s.localConsole==="absent" || (s.localConsole==="isolated" && c.m31.di?.[11]===true))
        issues.push("Lokaal toezicht · open op de mini-pc de snelkoppeling Wieland.");
      if(s.phase==="released" && !s.valveSession)issues.push("De vrijgave is gemeten zonder bevestigde onderhoudsstart. Geen ventielovername.");
      if(snapshot.serviceAir?.reason && !s.valveSession)issues.push(snapshot.serviceAir.reason);
    }
    if(!s.stationInput?.local && !s.programControl && !s.busy && !s.productionBound && s.valveSession)issues.push("Productie wacht op overdracht vanuit onderhoud.");
    for(const input of snapshot.operations?.inputs??[])issues.push("Beginstand · "+input);
    const current=JSON.stringify([signals,issues]);
    if(previousDetail===current)return;
    previousDetail=current;
    links.hidden=false;
    links.replaceChildren(...signals.map(([label,value])=>{
      const tag=doc.createElement("span");
      tag.textContent=label+" · "+value;
      tag.dataset.absent=String(value==="ontbreekt");
      return tag;
    }));
    checks.replaceChildren(...[...new Set(issues)].map(text=>{
      const row=doc.createElement("li");row.textContent=text;return row;
    }));
    area.hidden=!issues.length;
  }
  return (snapshot, tab, { running = false, fault = false } = {}) => {
    const cell = snapshot?.cell;
    const w = cell?.wieland;
    const mock = snapshot?.mode === "mock" && cell?.simulated === true;
    const physical = snapshot?.mode === "modbus" && cell?.simulated === false;
    const allowed = cell?.permitted || {};
    const localTrial = physical && !cell.motionReleased && allowed.newStart;
    const serviceOnly = localTrial && !allowed.reset && !allowed.power && !allowed.access && !allowed.lock;
    el("serviceMode").textContent = !cell ? "Geen actuele gegevens"
      : mock ? "Simulatie · geen hardware"
      : cell.n9Operation?.closedCellConfigured ? (cell.n9Operation.guardedAir===true
        ? "Onderhoud · lokaal toezicht actief" : "Onderhoud · gesloten cel")
      : cell.n9Operation?.localWieland ? "Onderhoud · Wieland"
      : serviceOnly ? "Onderhoud · Wieland Start"
      : cell.motionReleased ? "Onderhoud" : "Onderhoud · productie geblokkeerd";
    const door = w?.connected && typeof w.activeLocked === "boolean" && typeof w.passiveClosed === "boolean"
      ? (w.activeLocked ? "S1 vergrendeld" : "S1 open of ontgrendeld")
        + (w.passiveClosed ? " · S2 dicht" : " · S2 open")
      : "Geen actuele deurmelding";
    const status=snapshot?.serviceStatus;
    const doorText=status?.door || door;
    el("serviceDoorStatus").textContent = [doorText,status?.detail,snapshot?.operations?.door,
      physical && !allowed.access && !allowed.lock && !cell.n9Operation?.localWieland
      ? "Deurbediening niet vrijgegeven." : ""].filter(Boolean).join(" · ");
    el("serviceRobotStatus").textContent = !cell ? "Geen actuele robotstatus."
      : mock ? "Alleen de proefcyclus wordt uitgevoerd."
      : snapshot?.operations?.message ? snapshot.operations.message
      : cell.motionReleased ? el("operatorMessage").textContent
      : "Productiestart en controllerreset geblokkeerd. " + (snapshot.connected
        ? el("operatorMessage").textContent : "FAIRINO niet bereikbaar.");
    if (physical && cell.wielandStart?.phase === "confirmed" && el("wielandStartStatus").dataset.fault === "false") {
      const {started,ended} = cell.wielandStart;
      const duration = Number.isFinite(ended - started) && ended > started
        ? " (" + Math.round(ended - started) + " ms)" : "";
      el("wielandStartStatus").textContent = "Laatste Wieland Start" + duration + " bevestigd · DO12 en I9 kwamen terug laag.";
    }
    const operator = tab === "user" && (physical || mock);
    const locking = !controls.lock.hidden;
    const available = {};
    for (const [name,button] of Object.entries(controls)) {
      available[name] = !button.hidden && !button.disabled && !button.classList.contains("hidden");
    }
    // Local commissioning trials stay in Maintenance, even when tickets are valid.
    if (localTrial) available.newStart = false;
    if (cell?.firstPower || cell?.resetFirst) available.power = available.reset = false;
    const main = nextStep({ running, locking, fault, available,
      powered:controls.power.hidden, resetRequired:w?.resetRequired === true });
    const doorAction = locking ? "lock" : "access";
    const target = new Map();
    const session=cell?.n9Operation;
    const observing=session?.powerObservation===true && cell.diagnosticOnly===true && cell.enabled===false
      && session.fixture===false && session.phase==="powered";
    const attended=physical && typeof session?.fixture==="boolean" && !session.n9Relay && !session.relayState
      && (cell.diagnosticOnly===false || observing) && cell.motionReleased===false && cell.startAllowed===false;
    const inPanel=operator && !!controls.powerOff && attended;
    const beforeEi=operator && physical && !!controls.powerOff && !session && cell.n9BeforeEi===true
      && cell.eiTest && cell.motionReleased===false && cell.startAllowed===false && !cell.n9Startup?.trial;
    if(panel)panel.hidden=!(inPanel || beforeEi);
    showCommission(snapshot,inPanel);
    if(panel?.dataset) {
      panel.dataset.powerOnly=String(inPanel && session.powerOnly===true);
      panel.dataset.wieland=String(inPanel && session.localWieland===true);
      panel.dataset.phase=inPanel?session.phase:"";
    }
    // Keep the actual production action distinct from releasing SI/ACT.
    // In a local cabinet session it is visible but has no start authority.
    const production=el("panelProduction"),run=el("panelRun");
    if (production && run) {
      const shown=inPanel && session.localWieland===true && session.fixture===false &&
        !session.powerOnly;
      const info=el("panelProductionInfo");
      if(info)info.textContent=snapshot?.operations?.message || "Geen actuele productiebediening.";
      production.hidden=!shown;
      if(shown) target.set(controls.start,run);
    }
    const doorPanel=el("panelDoorInfo");
    if (doorPanel) {
      doorPanel.hidden=!inPanel || session.powerOnly || !status;
      doorPanel.textContent=doorPanel.hidden ? "" : [doorText,snapshot?.operations?.door,status.warning].filter(Boolean).join(" · ");
      doorPanel.dataset.warning=String(!!status?.warning);
    }
    const r=cell?.r37Origin, origin=el("r37Origin");
    if(origin) {
      const guidance=inPanel && (session.localWieland===true || (session.powerOnly===true && r))
        ? recoveryDisplay(snapshot) : null;
      origin.hidden=!guidance;
      origin.dataset.state=guidance?.state || "unknown";
      origin.textContent=guidance?.text || "";
    }
    if(inPanel) {
      for(const [name,slot] of Object.entries(places))if(controls[name])target.set(controls[name],slot);
      const phase=({ei:"Na reset",powered:"Voeding aangevraagd",released:"Vrijgave",held:"Gestopt",
        offAfterStop:"Na uitschakelen",openMaintenance:"Toegang",openAttended:"Toegang na Stop",relocked:"Vergrendeld",
        uncertain:"Onbevestigd",observing:"Alleen meting",cold:"Voor reset",openCold:"Toegang"})[session.phase];
      const closed=snapshot.operations?.closed===true;
      el("n9Phase").textContent=closed?"Ordersessie afgesloten":(session.fixture?"Model · ":"")+(phase||"N9");
      el("n9PanelHint").textContent=closed?snapshot.interruption:session.localWieland ? (session.busy?"Wacht op de terugmelding.":
        session.phase==="uncertain"?[session.observation,"Bediening onbevestigd. Controleer de installatie ter plaatse."].filter(Boolean).join(" "):
        session.phase==="observing"?session.observation || "Wacht op de actuele kaststand.":
        session.phase==="ei" && cell.restartSeconds>0?"Robotvoeding beschikbaar over "+cell.restartSeconds+" s.":
        session.phase==="released" && session.valveSession && !session.programControl && allowed.releaseStop?
          "Onderhoud actief · open Pneumatiek voor de ventielbediening. Wieland Stop laat de robotvoeding aan.":
        session.station || session.processIssue || (session.upstreamStop && session.pressureIssue ? session.pressureIssue :
        allowed.releaseStop?"SI en ACT aan · Wieland Stop laat de robotvoeding aan.":
        allowed.newStart?"Wieland Start vraagt SI en ACT aan. Het programma blijft gestopt.":
        allowed.reset && session.phase==="held"?"SI en ACT uit. Reset Wieland laat de voeding aan. Start blijft apart.":
        allowed.reset?"Kies Reset Wieland. De voeding blijft uit.":
        allowed.power?"EI aan. Kies Robotvoeding aan.":"Wacht op de actuele terugmeldingen."))
        : session.powerOnly ? (session.busy?"Wacht op de terugmelding."
        : session.phase==="uncertain"?"Resultaat onbekend. Controleer de installatie."
        : allowed.reset?"Kies Reset Wieland. De robotvoeding blijft uit."
        : allowed.power?"EI teruggemeld. Kies Robotvoeding aan."
        : session.phase==="ei" && cell.restartSeconds>0?"Opnieuw inschakelen over "+cell.restartSeconds+" s."
        : session.phase==="powered" && session.supplyIssue ? "Vorige poging · "+session.supplyIssue
        : allowed.powerOff?"Uitschakelen kan na de controle op stilstand."
        : session.phase==="powered"?"Wacht op stilstand van de FR5 en het programma."
        : "Wacht op actuele kast- en controllergegevens.")
        : observing ? "Alleen uitlezen · geen start of uitschakelopdracht beschikbaar."
        : (cell.restartSeconds>0 && session.phase==="ei" ? "Wachttijd robotvoeding · nog "+cell.restartSeconds+" s"
        : "De knoppen volgen de actuele terugmeldingen.");
    } else if (beforeEi) {
      // Only show the original reset control. The original handler still
      // requires a current offer and performs the existing confirmation.
      target.set(controls.reset,places.reset);
      el("n9Phase").textContent="Voor de robotvoeding";
      el("n9PanelHint").textContent=el("cellHint").textContent || "Wacht op de lokale reset.";
    } else if (operator) {
      if (!locking) target.set(controls[main], slots[0]);
      target.set(controls[doorAction], slots[1]);
      if (main === "enable") target.set(controls.warning, el("operatorWarning"));
    }
    // The existing confirmed Wieland Stop remains the only control here.
    // Move the live feedback with it. The error banner stays global.
    if (airStop) {
      const simulatedAir=session?.fixture===true && session.virtualPressure===true && session.valveSession===true;
      airStop.hidden=!(tab==="air" && !!controls.releaseStop && (simulatedAir || (attended && session.fixture===false &&
        session.localWieland===true && !session.powerOnly &&
        ((session.upstreamStop===true && ["released","held"].includes(session.phase)) ||
          session.phase==="uncertain"))));
      if (!airStop.hidden) {
        target.set(controls.releaseStop,airStop);
        const notice=el("releaseStopStatus");
        if(notice) {
          if(!homes.has(notice)){
            const mark=doc.createComment(notice.id);
            notice.before(mark);
            homes.set(notice,mark);
          }
          target.set(notice,airStop);
        }
      }
    }
    for (const [control,marker] of homes) {
      const slot = target.get(control);
      if (slot && control.parentNode !== slot) slot.append(control);
      if (!slot && control.parentNode !== marker.parentNode) marker.after(control);
    }
    const label = (control,text) => { if (control.textContent !== text) control.textContent = text; };
    label(controls.newStart,!inPanel && operator && main === "newStart" ? "Cel vrijgeven" : "Wieland Start");
    label(controls.access,operator ? "Deur openen aanvragen" : "Toegang aanvragen");
    el("operatorAction").hidden = !!beforeEi || inPanel || locking;
    el("operatorDoor").hidden = !!beforeEi || inPanel;
    if(inPanel || beforeEi)return;
    el("operatorDoor").classList.toggle("locking",locking);
    if (!operator || running || fault) return;
    const guidance = locking ? el("accessStatus").textContent
      : main === "reset" ? "Reset de beveiliging. Vrijgave en productiestart zijn aparte stappen."
      : main === "newStart" ? "Vraag de vrijgave van robot en actuatoren aan. Start productie blijft een aparte stap."
      : main === "power" ? "Schakel de robotvoeding in om de controller op te starten."
      : main === "enable" ? "Controleer de cel voordat je de robot activeert."
      : main === "softwareReset" ? controls.softwareReset.title
      : physical && !snapshot.connected ? "Geen actuele Modbus-gegevens. Controleer de verbinding onder Onderhoud."
      : physical && !cell.motionReleased ? "Productie geblokkeerd. Bekijk de voorwaarden onder Onderhoud."
      : "";
    if (guidance) el("operatorMessage").textContent = guidance;
  };
}
