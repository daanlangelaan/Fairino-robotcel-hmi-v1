// Cabinet signals for a supervised commissioning session only. No UI grants,
// connection creation or request on startup. The independent PLC decides EI,
// SI and ACT. Missing acknowledgement ends the attempt without a second edge.
import {setTimeout as waitDefault} from "node:timers/promises";
import {cabinet as C, inputs as I} from "./m31-map.generated.mjs";
import {readM31,requireCondition as check} from "./m31-reader.mjs";
import {readModuleSettings,checkModuleIdle} from "./n9-reset.mjs";
import {n9BootImage} from "./n9-startup.mjs";
import {n9StopStatus,n9DiagnosticCrc} from "./wieland-profile.mjs";
import {localAirPermit} from "./n9-wieland-owner.mjs";
import {acceptsFixturePressure} from "./n9-pressure.mjs";
import {writeSingle} from "./modbus-client.mjs";

const pulseBits = {reset:C.DO_MONITORED_RESET,newStart:C.DO_NEW_START};
function stableMac(mac) {
  return typeof mac==="string" && /^[a-f\d]{2}(:[a-f\d]{2}){5}$/i.test(mac)
    && !/^(?:00:){5}00$|^(?:ff:){5}ff$/i.test(mac);
}

export async function runN9ModuleExchange({client, expectedMac,readWieland,authorized,signal,
  action,counter,powered,restart,checkStart,expectedPhase,display,pressure,guarded,now=()=>performance.now(),wait=waitDefault}) {
  const reset=action==="reset";
  let sent=false;
  const guard=()=>check(signal instanceof AbortSignal && !signal.aborted &&
    typeof authorized==="function" && authorized()===true,"Bediening onderbroken");
  try {
    check((reset || action==="newStart") && typeof powered==="boolean" && (reset || powered)
      && Number.isInteger(counter) && counter>=0 && counter<=65535 && stableMac(expectedMac)
      && C.DO_NEW_START===11 && C.DO_MONITORED_RESET===13 && C.DO_ROBOT_POWER===15,
      "Onbekende N9-opdracht, kanaal of module");
    if(!reset || powered) check(typeof checkStart==="function","Directe controle van FR5 ontbreekt");
    guard();
    return await client.runExclusive(async raw=>{
      const request=async pdu=>{
        guard();
        const reply=await raw(pdu);
        guard();
        return reply;
      };
      const traces=[{},{},{}];
      const site=guarded!==undefined;
      const upstream=pressure!==undefined || site;
      check(!site || (pressure===undefined && (!reset || powered && expectedPhase==="held") &&
        guarded.request?.counter===counter && localAirPermit(guarded,action)),"Geen afzonderlijke lokale pulsbevestiging");
      const started=now();
      let previous=started,first,clock,edge=false,at,stable,initial,advanced=0,seenLast;
      const trace=(t,value,time)=>{
        check(typeof value==="boolean" && time>=at && time-at<2200,"Ongeldige pulstijd");
        if(value) {
          check(t.low===undefined,"Tweede puls gezien");
          t.high??=time;
          t.last=time;
        } else if(t.high!==undefined && t.low===undefined) {
          check(t.last-t.high>=350 && time-at>=900 && time-at<1350,
            "Waarneming past niet bij één M31-puls");
          t.low=time;
        }
        check((time-at<300 || t.high!==undefined) && (time-at<1350 || t.low!==undefined),
          "Niet alle pulssignalen gezien");
      };
      for(;;) {
        guard();
        const mt=now();
        check(mt>=previous && mt-previous<225 && mt-started<4000,"Meetreeks onderbroken");
        previous=mt;
        const m={...await readM31(request,expectedMac),checkedAt:mt,measuredAt:Date.now(),connected:true};
        const settings=await readModuleSettings(request);
        const source=reset ? settings.resetSettings : settings.startSettings;
        const enabled=source.enabled;
        check(enabled===0 || sent && enabled===1,"M31-puls al actief");
        // Verify the exact settings of both channels. During this request
        // only the selected source's enable bit may temporarily be high.
        const idle={...settings,[reset?"resetSettings":"startSettings"]:{...source,enabled:0}};
        checkModuleIdle(idle);
        const selected=pulseBits[action];
        // Only the same monitored session can request reset with supply
        // after its own confirmed Stop. Cold reset remains a dry action.
        const air=m.di[I.DI_AIR_PRESSURE_OK];
        check(air===upstream && (!upstream || (site ?
          localAirPermit(guarded,action) : !reset && acceptsFixturePressure(pressure,client)))
          && m.doReadback.length===16
          && Array.from(m.doReadback).every((v,i)=>i===selected ? typeof v==="boolean"
            : v===(powered && i===C.DO_ROBOT_POWER)),"Afwijkende M31-uitgang of DI12");
        restart?.observe(m);
        const from=now();
        const w=await readWieland();
        const end=now();
        guard();
        const image=n9BootImage(w), word=w?.inputWord;
        const high=Boolean(word & (reset ? 0x40 : 0x100));
        check((!site || w?.stopIdle===true) && w?.connected===true && w.crc===n9DiagnosticCrc && w.eventCounter===counter
          && w.checkedAt>=from && w.checkedAt<=end && end-mt<200 && end>=mt
          && !["unknown","mismatch"].includes(image) && !w.stopEcho && !w.fault && w.s0Ok
          && w.activeLocked && w.passiveClosed && !w.access && !w.unlockCommand
          && !(word & (reset ? 0x100 : 0x40)) && (word & 0x3f)===0x3f
          && (word & 0x1000)!==0,"N9-verloop of deurmelding gewijzigd");
        display?.(m,w);
        const state=w.rawWords[0]&~2;
        check((word & 0x8000)===0 && (w.i9===undefined || w.i9===Boolean(word&0x100)),
          "Onverwachte N9-ingang");
        if(!sent) {
          const phase=image==="ei"?"ei":image==="cold"?"cold":n9StopStatus(w).phase;
          check(w.stopIdle!==false,"De vijf stopwoorden wijken af. Geen puls verzonden.");
          check(phase===expectedPhase && (reset ? (phase==="cold" && !powered || phase==="held") : phase==="ei") &&
            !m.doReadback[selected] && !high && (!initial || initial===phase),"Ongeldige uitgangspositie");
          initial=phase;
          first??=end;
          clock??=w.alive;
          edge ||= w.alive!==clock;
          if(edge && mt-first>=250) {
            if(!reset || powered) {
              await checkStart(reset?"heldReset":"newStart");
              check(now()-mt<200,"FR5-controle te laat voor dit startbeeld");
            }
            guard();
            at=now();
            sent=true;
            await writeSingle(request,6,13500+selected,1);
            check(now()-at<200,"Pulsantwoord te laat");
          }
        } else {
          trace(traces[0],Boolean(enabled),mt);
          trace(traces[1],m.doReadback[selected],mt);
          trace(traces[2],high,w.checkedAt);
          const ended=traces.every(t=>t.low!==undefined);
          let complete=false;
          if(reset) {
            const held=initial==="held";
            const before=held ? [0x9348,0x934c,0x134c,0x1348].includes(state)
              && (word & ~0x40)===0x7c3f && w.outputByte===1 : image==="cold" || image==="pulse";
            const progress=image==="ei" || image==="settling";
            check((before || progress) && !w.si && !w.act && (!held || w.ei)
              && (!progress || traces[2].low!==undefined),"Resetverloop wijkt af");
            const stage=progress ? 1 | (w.startLowSeen?2:0) | ((word&512)===0?4:0) : 0;
            check((stage&advanced)===advanced,"EI of resetvrijgave viel terug");
            advanced=stage;
            complete=image==="ei";
          } else {
            check(w.ei && w.startLowSeen && w.resetReleased && !w.resetRequired && !w.stopLatched
              && !w.resetInput && !(word&512) && w.outputByte===(1 | (+w.si<<2) | (+w.act<<4))
              && (!(w.si||w.act) || traces[2].low!==undefined),"Start of vrijgave wijkt af");
            const returned=(~word)&0x6c00;
            check((!(returned & 0x400) || w.si) && (!(returned & 0x6800) || w.act)
              && (returned & advanced)===advanced,
              "Uitgangsretour vóór Start of teruggevallen");
            advanced=returned;
            const outputs=w.outputByte;
            check(!seenLast || (outputs & seenLast)===seenLast,"SI of ACT viel terug");
            seenLast=outputs;
            complete=n9StopStatus(w).phase==="idle";
          }
          if (ended && complete) {
            stable??=end;
            if(mt-stable>=250) {
              guard();
              return {phase:reset?"ei":"siAct",action,counter,sent:true,powered,
                observed:traces.map(t=>[t.high-at,t.low-at]),m31:{...m,checkedAt:mt,connected:true},wieland:w};
            }
          } else check(stable===undefined,"Eindbeeld niet stabiel");
        }
        await wait(42,undefined,{signal});
      }
    });
  } catch(e) {
    throw Object.assign(new Error(e.message,{cause:e}),{statusCode:409,sent,phase:sent?"uncertain":"blocked"});
  }
}
