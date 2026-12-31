// Display only. Derive observations on the server clock, not the panel clock.
// Neither pressure nor these observations are used to issue commands.
import {inputs as I} from "./m31-map.generated.mjs";
import {n9Cabinet} from "./n9-cabinet.mjs";
import {n9DiagnosticCrc} from "./wieland-profile.mjs";

export function serviceStatus(cell,now=Date.now(),trace) {
  const local=cell?.n9Operation?.localWieland===true;
  if (!local && cell?.wieland?.crc!==n9DiagnosticCrc) return null;
  const {phase,message,signals:s}=n9Cabinet(cell,now);
  const op=cell?.n9Operation;
  const closed=local && op.closedCellConfigured===true && op.fixture===false;
  const changed=local && op.phase==="observing" && op.supplyChanged===true;
  const service=local && !changed && op.fixture===false && op.guardedAir===true && !op.powerOnly && !op.n9Relay;
  const localStop=local && op.fixture===false && op.upstreamStop===true &&
    !op.n9Relay && !op.powerOnly && ["released","held"].includes(op.phase);
  const scope=local && !closed && !op.doorBound ? "Deurbediening niet gekoppeld." : "";
  if (phase==="unknown") return {phase,door:"Deurmelding onbekend. "+scope,detail:message,
    air:"ACT en druk niet samen te beoordelen.",supplyHigh:null,cylinderPressure:null};
  const b=v=>v?"1":"0";
  const verified=s.activeLocked && s.passiveClosed && !s.do11 && !s.i8 && !s.unlockCommand && s.i13
    && !["conflict","feedbackPending"].includes(phase);
  const door=(verified?"S1 dicht en vergrendeld":s.activeLocked?"S1 hoog · slotcontrole open":"S1 open of ontgrendeld")
    +" · "+(s.passiveClosed?"S2 dicht":"S2 open");
  const detail="DO11 / I8 "+b(s.do11)+"/"+b(s.i8)+" · KU / I13 "+b(s.unlockCommand)+"/"+b(s.i13);
  const pending=["conflict","feedbackPending","unlockCommand","access","stopRequested"].includes(phase);
  // DI12 is IFM OUT1 at the supply, upstream of the dump valve.
  // ACT and the two return contacts never measure cylinder pressure.
  const air="ACT "+(s.act?"hoog":"laag")+" · I14 / I15 "+b(s.i14)+"/"+b(s.i15);
  const returns=phase==="stopLatched" && !s.si && !s.act && s.i11 && s.i12 && s.i14 && s.i15;
  const airState=phase==="conflict" || phase==="feedbackPending" ? "inconsistent"
    : s.di12 ? "supplyHigh" : "supplyLow";
  const stage=airState==="inconsistent" ? airState : trace?.match(cell) ?? airState;
  const transition={
    loss:s.di12 ? "DI12 is terug na uitval van de toevoermelding bij ACT hoog. Geen automatische hervatting."
      : "DI12 is weggevallen terwijl ACT hoog bleef.",
    supplyLow:s.act ? "ACT hoog. DI12 meldt geen toevoerdruk boven de schakeldrempel." : "",
  }[stage];
  const warning=[airState==="inconsistent"?message:"",transition,localStop ? op.processIssue : "",
    cell.n9Operation?.phase==="uncertain" && !s.di12 ? cell.n9Operation.pressureIssue : "",
    op?.phase==="uncertain" ? "Onderbroken bediening. SI "+(s.si?"hoog":"laag")+" · ACT "+(s.act?"hoog":"laag")+"."
      : localStop ? (op.pressureIssue || (s.di12?"DI12 hoog. De elektrische stop zegt niets over de cilinderdruk.":""))
      : changed ? "Toevoermelding gewijzigd. De eerdere keuze is vervallen."
      : service && s.si && s.act ? "SI en ACT hoog."
      : service ? "Onderhoud met toevoer. SI en ACT komen samen op bij een afzonderlijke Start."
      : closed && s.di12 && !s.act && !pending ? "DI12 hoog vóór V1. Lokaal toezicht met aangesloten toevoer ontbreekt."
      : local && s.di12 && !s.act && s.i14 && s.i15 && !pending
        ? "DI12 hoog vóór V1. Beide dumpretouren zijn hoog. De drukschakelaar blijft uitleesbaar. Geen Start of Stop beschikbaar."
      : closed && s.di12 ? "Onderhoudsbediening ontbreekt. Controleer de actuele SI- en ACT-meldingen."
      : local && s.di12 ? "DI12 hoog. Het drukloze profiel ondersteunt deze toestand niet. Een gewone Stop via de HMI is niet gegarandeerd." : ""
  ].filter(Boolean).join(" ");
  return {phase,airState,stage,warning,supplyHigh:s.di12,cylinderPressure:null,door:[door,scope].filter(Boolean).join(" · "),
    detail:[detail,pending?message:""].filter(Boolean).join(" · "),
    air:air+(returns?" · Elektrische retouren SI en ACT aanwezig":"")+" · Cilinderdruk onbekend"
      +(localStop ? " · DI12 telt niet als stopbevestiging" : changed ? " · Alleen meting" : service ? " · Lokaal onderhoud" : closed ? " · Gesloten cel · alleen uitlezen" : local ? " · Drukloos profiel · Kastbediening vereist DI12 laag" : "")};
}

// Observe the two existing data streams. A gap ends the comparison and a
// new sample can never attest to the time spent between two samples.
export function pressureHistory() {
  let prev;
  function observe(cell,now=Date.now()) {
    const {phase,signals:s}=n9Cabinet(cell,now);
    if(["unknown","conflict","feedbackPending"].includes(phase)) {prev=undefined;return;}
    const m=cell.m31.measuredAt,w=cell.wieland.measuredAt;
    if(!Number.isFinite(m) || !Number.isFinite(w)) {prev=undefined;return;}
    const same=prev && prev.counter===s.eventCounter && m>=prev.m && w>=prev.w &&
      m-prev.m<1500 && w-prev.w<1500 && (m!==prev.m || s.di12===prev.air) &&
      (w!==prev.w || s.act===prev.act);
    // Loss is only a change in supply while ACT stays high. The supply is
    // independent of ACT: neither edge proves filling or venting.
    const lost=!!(same && s.act && prev.act && (prev.lost || (prev.air && !s.di12)));
    const state=lost ? "loss" : s.di12 ? "supplyHigh" : "supplyLow";
    prev={state,m,w,counter:s.eventCounter,act:s.act,air:s.di12,lost};
    return state;
  }
  function match(cell) {
    return prev && prev.counter===cell?.wieland?.eventCounter && prev.w===cell.wieland.measuredAt &&
      prev.m===cell.m31?.measuredAt && prev.act===cell.wieland.act && prev.air===cell.m31.di[I.DI_AIR_PRESSURE_OK]
      ? prev.state : undefined;
  }
  return {observe,match};
}
