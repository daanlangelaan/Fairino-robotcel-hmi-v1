import { isEiSite } from "./n9-ei-test.mjs";
import { setTimeout as delay } from "node:timers/promises";
import { ModbusTcpClient, readBits, readRegisters, writeSingle } from "./modbus-client.mjs";
import { cabinet as C, inputs as I, outputs as O } from "./m31-map.generated.mjs";
import { remoteIoConfigFromEnv } from "./remote-io-status.mjs";
import { AccessRequests, accessProfile } from "./access-request.mjs";
import { FirstPower } from "./first-power.mjs";
import { readResetSettings, checkResetSettings, readModuleSettings, checkModuleIdle, observeModelPulse } from "./n9-reset.mjs";
import { n9BootImage, n9BootStatus, n9RigOnly, N9FirstPower, N9RelayEnd } from "./n9-startup.mjs";
import { powerText } from "./power-indication.mjs";
import { K1Restart, PowerRequest } from "./power-request.mjs";
import { requireLevelMode, WielandStartTrial } from "./wieland-start.mjs";
import { n7DiagnosticCrc, n8DiagnosticCrc, n9DiagnosticCrc, stopDiagnosticProfile } from "./wieland-profile.mjs";

import { DeviceMonitor, readM31, requireCondition, maxAge } from "./m31-reader.mjs";
export { DeviceMonitor, readM31, requireCondition, maxAge } from "./m31-reader.mjs";

const commandNames = new Set(["DO_ROBOT_POWER", "DO_ACCESS_REQUEST"]);
// Native project identification. The live wire CRC must also match its
// separately configured pin. Never learn a new identity from a response.
export { n7DiagnosticCrc, n8DiagnosticCrc };
export const pulseMs = 500;
import {coldSurvey} from "./n9-service.mjs";
import { readWieland } from "./wieland-reader.mjs";
import {valveService} from "./n9-valves.mjs";
export { readWieland } from "./wieland-reader.mjs";
import { N9FieldCommands } from "./n9-field-commands.mjs";

export function doorsClosed(w) {
  return w?.connected === true && w.activeLocked === true && w.passiveClosed === true
    && w.access === false && w.unlockCommand === false && w.fault === false;
}

export function processReady(m, w) {
  const coils = m?.doReadback;
  return Boolean((w?.crc === undefined || [n7DiagnosticCrc,"1157967c"].includes(w.crc))
    && m?.connected && coils && doorsClosed(w) && w.ei && w.si && w.act && w.resetRequired === false
    && m.di?.[I.DI_AIR_PRESSURE_OK] && coils[C.DO_ROBOT_POWER] && coils[C.DO_ACCESS_REQUEST] === false
    && coils[C.DO_MONITORED_RESET] === false && coils[C.DO_NEW_START] === false);
}

export function createFieldBus(env = process.env, checkController, motionBlocked = false, restart = new K1Restart(), modelPulse, eiSlot, n9Supervisor, surveyRequested=false, observeOutputs) {
  requireCondition(!eiSlot || (!modelPulse && isEiSite(env,motionBlocked)), "Afwijkend lokaal N9-profiel");
  const { host, port, timeoutMs } = remoteIoConfigFromEnv(env);
  let n9Operator,operatorIO,survey,regularPoll,valves;
  const pair=()=>({m31:remote.status(),wieland:wieland.status()});
  const onDisconnect = () => {
    survey?.cancel();
    n9Operator?.interrupt();
    eiSlot?.current?.cancel("Verbinding met de M31 of de Wieland onderbroken");
    restart.reset();
    access.invalidate();
    firstPower?.interrupt();
    resetFirst?.interrupt();
    relay?.interrupt();
    invalidateK1();
    startTrial?.invalidate();
  };
  // The socket can close after a successful poll and reconnect before the next
  // one. Invalidate the open order while its previous sample is still fresh.
  const m31Disconnected = () => {
    try { onDisconnect(); }
    finally { observeOutputs?.({connected:false}); }
  };
  const m31 = new ModbusTcpClient({ host, port, timeout: timeoutMs, onDisconnect: m31Disconnected });
  const configured = env.WIELAND_HOST && /^[a-f0-9]{8}$/i.test(env.WIELAND_CRC_WIRE || "")
    && env.WIELAND_CRC_WIRE !== "00000000";
  const accessMapped = env.WIELAND_ACCESS_PROFILE === accessProfile;
  const diagnosticOnly = accessMapped && env.M31_CABINET_COMMISSIONED === "0";
  const n9Trial = n9RigOnly(env, motionBlocked) && typeof checkController === "function"
    ? new N9FirstPower() : null;
  // Only test code can supply this in-memory event. No browser, register
  // value, grant or connection error can change the selected source.
  const localModel = modelPulse !== undefined;
  requireCondition(!localModel || (n9Trial && typeof modelPulse === "function"),
    "Modelpuls alleen beschikbaar in de geïsoleerde N9-proef");
  const relay = n9Trial ? new N9RelayEnd() : null;
  const readCabinet = async request => {
    const m=await readM31(request,env.M31_EXPECTED_MAC);
    if (eiSlot?.current?.active) Object.assign(m,await readModuleSettings(request));
    if (n9Trial) {
      try {
        if (localModel) {
          Object.assign(m,await readModuleSettings(request));
          checkModuleIdle(m);
        } else {
          m.resetSettings=await readResetSettings(request);
          checkResetSettings(m.resetSettings,false);
        }
      } catch (error) {
        n9Trial.interrupt();
        relay.interrupt();
        throw error;
      }
    }
    return m;
  };
  const remote = new DeviceMonitor(m31,readCabinet,
    {onSample:sample=>{
      eiSlot?.current?.sample("m",sample);
      observeOutputs?.(sample);
    }});
  const gateway = env.WIELAND_HOST && (configured || diagnosticOnly) ? new ModbusTcpClient({
    host: env.WIELAND_HOST, port: Number(env.WIELAND_PORT || 502), timeout: 900, onDisconnect,
  }) : null;
  const resetMapped = env.M31_RESET_COMMISSIONED === "1";
  const normal=async request=>{
    const w=await readWieland(request,env.WIELAND_CRC_WIRE || "",resetMapped,accessMapped,diagnosticOnly);
    if(n9Supervisor?.localWieland || n9Supervisor?.valves) {
      // Read back through the same unit-1 owner. Never copy a measurement into the policy.
      const image=await readRegisters(request,3,2099,5);
      w.stopIdle=n9Supervisor.stopImage.every((v,i)=>image[i]===v);
    }
    return w;
  };
  if(surveyRequested) {
    const blocked=()=>diagnosticOnly && motionBlocked===true && !n9Trial && !eiSlot && !modelPulse && !n9Supervisor;
    requireCondition(blocked(),"Nulmeting uitsluitend bij geblokkeerde bediening");
    survey=coldSurvey({gateway,config:env,m31:()=>remote.status(),blocked,normal});
  }
  const wieland = gateway && new DeviceMonitor(gateway,survey?.read??normal,
    { heartbeat:true, onSample:sample => {
      n9Trial?.observePulse(sample);
      eiSlot?.current?.sample("w",sample);
    }});
  const commissioning = Object.freeze({
    cabinet: env.M31_CABINET_COMMISSIONED === "1",
    power: env.M31_POWER_COMMISSIONED === "1",
    identityConfigured: /^([a-f0-9]{2}:){5}[a-f0-9]{2}$/i.test(env.M31_EXPECTED_MAC || ""),
  });
  // Do not inherit a previous cabinet grant when changing the CRC. In particular
  // the generic reset branch used to accept any non-N7 diagnostics as legacy.
  const diagnosticCrc = env.WIELAND_CRC_WIRE?.toLowerCase();
  const commissioned = commissioning.cabinet && commissioning.identityConfigured
    && [n7DiagnosticCrc,"1157967c"].includes(diagnosticCrc);
  // Only for supervised local commissioning with motion blocked. Keep all
  // persistent commissioning records separate from one-session grants.
  const localN7 = motionBlocked === true && env.HMI_BIND_HOST === "127.0.0.1"
    && commissioning.identityConfigured && env.M31_EXPECTED_MAC !== "00:00:00:00:00:00"
    && accessMapped && wieland && env.WIELAND_CRC_WIRE?.toLowerCase() === n7DiagnosticCrc;
  const noDoorGrants = [env.M31_ACCESS_COMMISSIONED, env.M31_LOCK_REQUEST_COMMISSIONED]
    .every(value => value === undefined || value === "0");
  // A falling-edge permission must never create an on ticket, even after
  // the restart delay. It does not commission access or a safety function.
  const offOnlyRequested = env.M31_POWER_COMMISSIONED === "off-only";
  const offOnly = offOnlyRequested && commissioned && Boolean(localN7)
    && typeof checkController === "function"
    && [env.M31_RESET_COMMISSIONED, env.M31_WIELAND_START_COMMISSIONED]
      .every(value => value === undefined || value === "0");
  const access = new AccessRequests({ requirePowerOff: offOnly });
  const supervised = localN7 && noDoorGrants;
  const firstPower = supervised && env.M31_CABINET_COMMISSIONED === "first-power"
    && env.M31_POWER_COMMISSIONED === "first-power"
    && (env.M31_RESET_COMMISSIONED === undefined || env.M31_RESET_COMMISSIONED === "0")
    ? new FirstPower() : null;
  const resetFirst = n9Trial || (supervised && [env.M31_CABINET_COMMISSIONED, env.M31_POWER_COMMISSIONED,
    env.M31_RESET_COMMISSIONED].every(v => v === "reset-first")
    ? new FirstPower(undefined, eiStartupIssue) : null);
  // The earlier access-only commissioning must not opt in to a new local
  // locking procedure. Both directions must be available before requesting access.
  const accessEnabled = commissioned && (!offOnlyRequested || offOnly) && env.M31_ACCESS_COMMISSIONED === "1"
    && env.M31_LOCK_REQUEST_COMMISSIONED === "1" && accessMapped && Boolean(wieland)
    && env.WIELAND_CRC_WIRE?.toLowerCase() === n7DiagnosticCrc;
  // Keep the isolated trial exclusive. A commissioned cabinet can include
  // the same local one-shot test only on a separate, explicit grant.
  const isolatedStart = supervised && env.M31_CABINET_COMMISSIONED === "wieland-start"
    && [env.M31_POWER_COMMISSIONED, env.M31_RESET_COMMISSIONED].every(v => v === undefined || v === "0");
  const maintenanceStart = !offOnlyRequested && localN7 && commissioned && env.M31_WIELAND_START_COMMISSIONED === "1"
    && (noDoorGrants || accessEnabled);
  const startTrial = (isolatedStart || maintenanceStart) && typeof checkController === "function"
    ? new WielandStartTrial({ m31, gateway: wieland, expectedMac: env.M31_EXPECTED_MAC,
      checkController, checkEI: eiStartupIssue, pulseMs }) : null;
  const permitted = {
    power: (commissioned && commissioning.power) || Boolean(firstPower || resetFirst),
    ...(offOnly ? { powerOff:true } : {}),
    reset: (!offOnlyRequested && commissioned && resetMapped && Boolean(wieland)) || Boolean(resetFirst),
    access: accessEnabled,
    lock: accessEnabled,
  };
  if (startTrial) permitted.newStart = true;
  Object.freeze(permitted);
  const enabled = permitted.power || offOnly || permitted.access || permitted.reset || Boolean(startTrial);
  const off = (permitted.power || offOnly) && !firstPower && accessMapped && wieland && env.HMI_BIND_HOST === "127.0.0.1"
    && env.WIELAND_CRC_WIRE?.toLowerCase() === n7DiagnosticCrc && env.M31_EXPECTED_MAC !== "00:00:00:00:00:00"
    ? new PowerRequest() : null;
  const on = permitted.power && off && !resetFirst ? new PowerRequest(undefined, (m,w) =>
    m?.connected && powerConditions(m.doReadback,w) ? null : "Controleer de voorwaarden voor K1 aan") : null;
  function invalidateK1() { off?.invalidate(); on?.invalidate(); }
  let n9PowerUncertain = false;
  let resetFault = false;
  let resetMessage = "";
  // There can be only one owner at a time. At the installed site start
  // with the EI console. Only an independently supplied owner can take
  // over, and only after the actual measured reset in this process.
  if (n9Supervisor !== undefined) {
    const receiver=typeof n9Supervisor?.receiveEi==="function";
    const relayOwner=n9Supervisor?.n9Relay===true;
    // Keep the installed console and its one-use EI measurement mandatory.
    // The independently owned session and the isolated relay test are exclusive.
    const consoleOwner=!!eiSlot && n9Supervisor?.fixture===false && (receiver!==relayOwner);
    requireCondition(motionBlocked===true && env.HMI_BIND_HOST==="127.0.0.1"
      && env.HMI_BRIDGE_MODE==="modbus" && (env.HMI_OUTPUT_TESTS_ENABLED==="0" ||
          ((consoleOwner || n9Supervisor?.powerOnly===true || n9Supervisor?.localWieland===true) && env.HMI_OUTPUT_TESTS_ENABLED==="false"))
      && diagnosticCrc===n9DiagnosticCrc && diagnosticOnly && configured && accessMapped
      && commissioning.identityConfigured && !/^(00:){5}00$|^(ff:){5}ff$/i.test(env.M31_EXPECTED_MAC)
      && env.M31_REMOTE_IO_HOST && !n9Trial && !modelPulse && !enabled
      && (eiSlot ? consoleOwner : !relayOwner && !receiver)
      && Object.entries(env).every(([k,v])=>!/^M31_.*_COMMISSIONED$/.test(k) || v==="0"),
      "N9-bediening vereist een eigen sessie zonder andere kastbediening");
    const fresh=async (monitor,after=performance.now(),reacquire=false)=>{
      await monitor.refresh();
      let sample=monitor.status();
      // A regular poll may have been in flight at the handover.
      if(sample.connected && sample.checkedAt<after) {
        await monitor.refresh();
        sample=monitor.status();
      }
      // Only a completed, continuously observed stop uses a different
      // monitor on the gateway socket. Re-prime the display independently.
      if(reacquire && monitor===wieland && !sample.connected
        && sample.error==="Wacht op wijziging Wieland-heartbeat") {
        const deadline=after+maxAge;
        while(!sample.connected && sample.error==="Wacht op wijziging Wieland-heartbeat"
          && performance.now()<deadline) {
          await delay(50);
          await monitor.refresh();
          sample=monitor.status();
        }
        requireCondition(performance.now()<deadline,"Klokflank na stop ontbreekt");
      }
      requireCondition(sample.connected && sample.checkedAt>=after,sample.error || "Nieuwe meting ontbreekt");
      return sample;
    };
    operatorIO={
      client:m31,gateway,restart,expectedMac:env.M31_EXPECTED_MAC,observeOutputs,
      readM31:after=>fresh(remote,after),readWieland:(reacquire=false)=>fresh(wieland,performance.now(),reacquire),
      status:pair,joinPoll:()=>regularPoll,
    };
    if(!eiSlot) {
      n9Operator=new N9FieldCommands(operatorIO,n9Supervisor);
      valves=valveService(n9Operator,n9Supervisor);
    }
  }
  const refresh = async () => {
    // The operator owns both queues until its final independent readings.
    if(n9Operator?.busy) return;
    // A cabinet click can arrive while a periodic FC03 is awaiting a reply.
    // Share that poll, so the operator can take over both idle queues once.
    regularPoll??=Promise.all([remote.refresh(), wieland?.refresh()]).finally(()=>{regularPoll=undefined;});
    await regularPoll;
    if(n9Operator?.busy) return;
    n9Operator?.observe(remote.status(),wieland?.status());
    valves?.observe(remote.status(),wieland?.status());
    restart.observe(remote.status());
    firstPower?.observe(remote.status(), wieland.status());
    resetFirst?.observe(remote.status(), wieland.status());
    relay?.observe(remote.status(), wieland.status());
    off?.observe(remote.status(), wieland.status());
    if (restart.remaining() === 0) on?.observe(remote.status(), wieland.status());
    else on?.invalidate();
    if (accessEnabled) access.observe(remote.status(), wieland.status());
    startTrial?.observe(remote.status(), wieland.status());
  };
  const status = () => {
    const active=n9Operator?.currentPair();
    const m = { ...(active?.m ?? remote.status()), host, port };
    const w = wieland ? (active?.w ?? wieland.status()) : { connected: false, error: env.WIELAND_HOST
      ? "Wieland · deurstatus, SI en ACT niet bevestigd" : "Wieland-routing niet ingesteld" };
    // A disconnected sample or a time gap invalidates the chain even
    // when the next valid image happens to look exactly the same.
    if(eiSlot && !n9Operator?.commandOwner) n9Operator?.observe(m,w);
    const endOffer = relay?.offer(m,w,commands.busy);
    const powerUncertain = n9PowerUncertain || Boolean(relay?.uncertain || off?.uncertain || on?.uncertain);
    const inhibitStart = resetFault || powerUncertain;
    if (inhibitStart) startTrial?.invalidate();
    const wielandStart = startTrial?.status(m, w, commands.busy || inhibitStart);
    const uncertainStart = wielandStart?.phase === "uncertain";
    const accessControl = accessEnabled ? access.status(m, w, commands.busy || uncertainStart)
      : env.M31_ACCESS_COMMISSIONED === "1"
        ? { message: "Toegangsbediening en lokale vergrendelvraag nog niet samen in bedrijf gesteld." }
        : undefined;
    // A missed K1 reply remains uncertain. A new door request instead uses
    // independent fresh low samples and its own local operator confirmation.
    if (accessEnabled && offOnly) {
      accessControl.verifyLocalOff = true;
      if (powerUncertain && accessControl.ticket)
        accessControl.message = "K1-antwoord gemist. DO16 nu laag. Controleer de voeding ter plaatse.";
    }
    const restartSeconds = restart.remaining();
    return { m31: m, wieland: w, ...(survey?{n9Survey:survey.view()}:{}), enabled, permitted, commissioning, resetFault, resetMessage, accessControl,
      restartSeconds, powerOn: restartSeconds === 0 ? on?.offer(m, w, commands.busy) : undefined,
      powerOff: endOffer ?? off?.offer(m, w, commands.busy),
      powerUncertain, wielandStart,
      firstPower: restartSeconds === 0 ? firstPower?.observe(m, w) : firstPower ? {} : undefined,
      ...(stopDiagnosticProfile(diagnosticCrc) === "N9" ? {
        n9Startup: {
          ...(eiSlot && n9Operator && !n9Operator.commandOwner ? {afterReset:n9Operator.status()} : {}),
          ...(relay ? {relayPhase:relay.phase,
          resetSource:localModel ? "module-model" : "hmi-level"} : {}),
          message:relay?.message || (n9PowerUncertain ? "DO16-opdracht onbevestigd · K1-contactstand onbekend"
          : n9BootStatus(m,w)), trial:Boolean(n9Trial) },
      } : {}),
      resetFirst: resetFirst?.observe(m, w) };
  };
  const commands = new CabinetController({
    enabled, refresh, status, pulseMs, n9Trial:Boolean(n9Trial),
    access,
    invalidateK1,
    startTrial,
    finishTrial: relay ? async (ticket, stillConnected) => {
      // Only a closed loopback rig can have a relay object. The field
      // power-off implementation below keeps its independent checks.
      requireCondition(n9RigOnly(env,motionBlocked) && !resetFault && !n9PowerUncertain,
        "Geen lokale N9-testopstelling");
      const consume=relay.claim(ticket,stillConnected);
      try {
        await checkController("n9RelayEnd");
        await m31.runExclusive(async request=>{
          await wieland.refresh();
          const start=performance.now();
          const current=await readCabinet(request);
          consume({...current,connected:true,checkedAt:start},wieland.status());
          restart.reset();
          await writeSingle(request,5,C.DO_ROBOT_POWER,0);
          const [level]=await readBits(request,1,C.DO_ROBOT_POWER,1);
          requireCondition(level===false,"DO16 laag niet teruggemeld in de simulatie");
          requireCondition(stillConnected(),"Onderbroken bevestiging van de simulatie");
          relay.readBack();
        });
      } catch(error) {
        relay.interrupt();
        throw error;
      }
    } : undefined,
    powerOff: async (ticket, stillConnected) => {
      requireCondition(off && !on?.uncertain && !resetFault && checkController, "Robotvoeding uit niet beschikbaar");
      on?.invalidate();
      const consume = off.claim(ticket, stillConnected);
      await checkController("powerOff");
      await m31.runExclusive(async request => {
        await wieland.refresh();
        const start = performance.now();
        const current = await readCabinet(request);
        const w = wieland.status();
        requireCondition(w.crc === n7DiagnosticCrc, "N7 niet bevestigd");
        consume({ ...current, connected: true, checkedAt: start }, w);
        // Dedicated falling edge only. No generic coil writer or retry.
        restart.reset();
        await writeSingle(request, 5, C.DO_ROBOT_POWER, 0);
        const [level] = await readBits(request, 1, C.DO_ROBOT_POWER, 1);
        requireCondition(level === false, "DO16 laag niet bevestigd");
        off.confirmed();
      });
    },
    beforePower: async (ticket, stillConnected) => {
      requireCondition(restart.remaining() === 0, "Wachttijd voor opnieuw inschakelen van K1 loopt nog");
      const request = firstPower || resetFirst || on;
      requireCondition(permitted.power && request && !resetFault && !off?.uncertain && checkController, "Controle robotverbinding ontbreekt");
      off?.invalidate();
      const consume = request.claim(ticket, stillConnected);
      await checkController("power");
      return consume;
    },
    beforeLock: async powered => {
      requireCondition(permitted.lock && !resetFault && checkController, "Vergrendelvraag niet beschikbaar");
      if (!offOnly) await checkController("lock", powered);
    },
    resetPulse: async (powered, ticket, stillConnected) => {
      requireCondition(permitted.reset && !resetFault && checkController, "Wieland-reset geblokkeerd");
      requireCondition(!resetFirst || powered === false, "K1 moet uit zijn voor deze reset");
      const consume = resetFirst?.claim(ticket, stillConnected, "reset");
      await checkController("reset", powered);
      await wieland.refresh();
      await m31.runExclusive(async request => {
        const start = performance.now();
        const current = await readCabinet(request);
        // The isolated N9 rig already checked the complete selected profile
        // in readCabinet above. Legacy resets must prove level mode here.
        if (!n9Trial) await requireLevelMode(request, C.DO_MONITORED_RESET);
        const coils = current.doReadback;
        requireCondition(stillConnected() && performance.now() - start < maxAge && coils[C.DO_ROBOT_POWER] === powered
          && resetConditions(coils, wieland.status(), Boolean(n9Trial)), "Resetvoorwaarden gewijzigd");
        consume?.({ ...current, connected:true, checkedAt:start }, wieland.status());
        resetMessage = "Resetpuls · DO14 en I7 controleren";
        try {
          if (localModel) {
            // No Modbus output command here, including on timeout or error.
            // Observe the simulated module with new, paired samples only.
            await observeModelPulse({
              trigger:modelPulse, current:stillConnected,
              sample:async()=>{
                const checkedAt=performance.now();
                // Only this loopback event can observe a transient enable.
                // All regular readings still require both channels idle.
                const data=await readM31(request,env.M31_EXPECTED_MAC);
                Object.assign(data,await readModuleSettings(request));
                await wieland.refresh();
                return {m:{...data,connected:true,checkedAt},w:wieland.status()};
              },
            });
          } else {
            await monitoredReset(request, wieland);
          }
          if (n9Trial) requireCondition(stillConnected(),"Onderbroken bevestiging van de N9-reset");
          resetFirst?.resetObserved();
          resetMessage = "DO14 en I7 terug laag · controleer de Wieland-status";
        } catch (error) {
          n9Trial?.interrupt();
          resetFault = true;
          resetMessage = n9Trial ? "Simulatie · reset onbevestigd. K1 geblokkeerd."
            : "Resetverloop onbevestigd · controleer DO14, K3 en I7 ter plaatse";
          throw error;
        }
      });
    },
    write: async (name, value, verifyRequest) => {
      if (offOnly && name === "DO_ACCESS_REQUEST") {
        requireCondition(!resetFault, "Controleer de resetstatus");
        await checkController("door");
      }
      return m31.runExclusive(async request => {
        // Recheck identity and feedback on the same connection as the single write.
        // The level writer cannot issue a reset or start pulse.
        const start = performance.now();
        if (name === "DO_ACCESS_REQUEST" || name === "DO_ROBOT_POWER") await wieland.refresh();
        const current = await readCabinet(request);
        requireCondition(performance.now() - start < maxAge, "M31-teruglezing te traag");
        const w = status().wieland;
        const command = name === "DO_ROBOT_POWER" ? "power" :
          name === "DO_ACCESS_REQUEST" ? (value ? "access" : "lock") : null;
        requireCondition(command && permitted[command], "Deze kastfunctie is niet vrijgegeven");
        const coils = current.doReadback;
        requireCondition(!coils[C.DO_MONITORED_RESET] && !coils[C.DO_NEW_START] && coils[C[name]] !== value,
          "Teruglezing gewijzigd. Controleer de actuele spoelstanden.");
        if (command === "power") {
          requireCondition(restart.remaining() === 0, "DO16 niet lang genoeg laag gemeld");
          requireCondition(!resetFault && powerConditions(coils, w, Boolean(firstPower), Boolean(n9Trial)),
            "Voedingsvoorwaarden gewijzigd. Controleer resetvrijgave, EI, deuren en uitgangen.");
          requireCondition(verifyRequest, "Lokale K1-bevestiging ontbreekt");
          verifyRequest({ ...current, connected: true, checkedAt: start }, w);
        } else {
          requireCondition(verifyRequest, "Toegangsbevestiging ontbreekt");
          verifyRequest({ ...current, connected: true, checkedAt: start }, w);
        }
        if (command === "power") restart.reset();
        // A missing reply to the single DO16 request is never an off
        // indication. Keep the warning, even after the connection recovers.
        if (command === "power" && relay) {
          relay.begin(w);
          n9PowerUncertain = true;
        }
        try {
          await writeCabinet(request, name, value);
          if (command === "power") relay?.readBack();
        } catch(error) {
          relay?.interrupt();
          throw error;
        }
        if (command === "power") {
          n9PowerUncertain = false;
          on?.confirmed();
        }
      });
    },
  });
  // Exclusive maintenance operation. No reset or power permission is
  // added to the ordinary command bus, including while the console is open.
  const issueEi = eiSlot && (async (session,body,attached)=>{
    requireCondition(session===eiSlot.current && session?.ready && !commands.busy && !enabled &&
      !n9Trial && diagnosticOnly && !Object.values(permitted).some(Boolean) &&
      isEiSite(env,motionBlocked),"Geen actuele lokale EI-proef");
    await session.run(body,{m31,wieland,refresh,
      attached:()=>attached() && !commands.busy && eiSlot.current===session});
    // Without a supervisor the observer has no clients and cannot issue
    // commands. The HTTP API never receives the in-process measurement.
    n9Operator=N9FieldCommands.afterEi(operatorIO ?? {restart,status:pair},session,n9Supervisor);
  });
  return { refresh, status, commands, issueEi,
    interruptEi:session=>{if(eiSlot && eiSlot.current===session) n9Operator?.interrupt();},
    get valves(){return valves;},
    get n9Operator(){return n9Operator?.commandOwner ? n9Operator : undefined;},
    invalidateTrial: () => { n9Trial?.interrupt(); relay?.interrupt(); },
    invalidatePower: () => { firstPower?.invalidate(); resetFirst?.interrupt(); invalidateK1(); },
    invalidateStart: () => startTrial?.invalidate(),
    invalidateAccess: () => { if (offOnly) access.invalidate(); },
    close() { m31Disconnected(); m31.close(); gateway?.close(); } };
}

function idleConditions(coils, w) {
  return Boolean(Array.isArray(coils) && coils.length === 16 && Array.from(coils).every(x => typeof x === "boolean")
    && doorsClosed(w) && w.act === false && w.si === false
    && coils[C.DO_ACCESS_REQUEST] === false
    && coils[C.DO_NEW_START] === false && coils[C.DO_MONITORED_RESET] === false
    && coils.slice(0, 8).every(level => level === false));
}

// Inhibit an ordinary K1 request until the separate Wieland reset has taken
// effect. I10 is the series NC return of K6/K7. It cannot verify both EI
// contacts at the arm. These observations never initiate a reset or power-up.
export function eiStartupIssue(w) {
  if (!w?.connected || w.crc !== n7DiagnosticCrc) return "Actuele N7-diagnose ontbreekt";
  if (w.s0Ok !== true) return "Noodstop S0 niet vrij gemeld";
  if (w.resetRequired !== false || w.resetReleased !== true)
    return "K1 wacht op afzonderlijke resetvrijgave van de Wieland";
  if (w.ei !== true) return "K1 wacht op de EI-opdracht van de Wieland";
  if (w.resetInput !== false || !Number.isInteger(w.eventCounter) || w.eventCounter < 0 || w.eventCounter > 65535)
    return "Controleer I7 en de Wieland-gebeurtenisteller";
  // S0/S1/S2 healthy, I7–9 low, I10 low, I11–15 high, I16 spare.
  const raw = w.inputWord;
  if (!Number.isInteger(raw) || raw < 0 || raw > 65535 || (raw & 0x7fff) !== 0x7c3f)
    return "Controleer I7–I9 en relaisretouren I10–I15. Bij EI actief hoort I10 laag te zijn.";
  // BA000970 §3.3.2 p.27: Q1/Q2 form one output. Bit 0 carries the
  // command and bit 1 is unused (low). Neither bit measures a contact.
  if (w.outputByte !== 0x01)
    return "Wieland-uitgangen komen niet overeen met alleen EI";
  return null;
}

export function powerConditions(coils, w, firstPower = false, n9Trial = false) {
  if (n9Trial) return !firstPower && n9BootImage(w) === "ei" && idleConditions(coils, w)
    && coils.every(v=>v === false);
  if (w?.crc !== undefined && ![n7DiagnosticCrc,"1157967c"].includes(w.crc)) return false;
  if (!idleConditions(coils, w) || coils[C.DO_ROBOT_POWER] !== false || w.resetInput !== false) return false;
  // The explicitly scoped relay test has its own one-shot, all-outputs-low
  // verification. A normal power request cannot select this mode.
  return firstPower ? w.ei === false && w.outputByte === 0 : !eiStartupIssue(w);
}

export function resetConditions(coils, w, n9Trial = false) {
  if (n9Trial) return n9BootImage(w) === "cold" && idleConditions(coils, w) && coils.every(v=>v === false);
  if (!idleConditions(coils, w) || w.resetInput !== false || w.resetRequired !== true) return false;
  if (w.crc !== n7DiagnosticCrc) return w.crc === "1157967c";
  // Both door pairs and S0 healthy, I7/I8/I9 low, KU relay return restored.
  return w.resetReleased === false && w.startLowSeen === false && Number.isInteger(w.inputWord)
    && (w.inputWord & 0x11ff) === 0x103f;
}

// Single socket, no retries. Never postpone the falling edge to wait for I7.
// Loss of the socket can leave DO14 high. Do not clear it automatically on
// reconnect: a delayed falling edge could itself be interpreted as a reset.
async function monitoredReset(request, wieland) {
  const address = C.DO_MONITORED_RESET;
  const verify = async value => {
    const [coil] = await readBits(request, 1, address, 1);
    requireCondition(coil === value, "DO14 niet bevestigd");
  };
  let high;
  try {
    await writeSingle(request, 5, address, 0xff00);
    const started = performance.now();
    await verify(true);
    await delay(Math.max(0, pulseMs - (performance.now() - started)));
    high = wieland.status();
    requireCondition(high.connected && high.checkedAt >= started && high.resetInput === true,
      "I7 hoog niet bevestigd");
  } finally {
    await writeSingle(request, 5, address, 0);
    await verify(false);
  }
  const off = performance.now();
  for (let attempt = 0; attempt < 5; attempt++) {
    await delay(50);
    await wieland.refresh();
    const w = wieland.status();
    if (w.connected && w.checkedAt >= off && w.resetInput === false) return;
  }
  throw Object.assign(new Error("I7 terug laag niet bevestigd"), { statusCode: 409 });
}

// DO16 is a request, never proof that K1 closed or the controller is stopped.
// Observations alone advance this indication. It never writes, retries or resets.
export function powerStatus(m, { modbus, rpc, programState, previouslyOnline } = {}) {
  const active = m?.connected === true ? m.doReadback?.[C.DO_ROBOT_POWER] : undefined;
  let code = "unknown";
  if (typeof active === "boolean" && typeof modbus === "boolean" && typeof rpc === "boolean"
      && (programState == null || (rpc && [1,2,3].includes(programState)))) {
    if (!active) code = modbus || rpc ? "mismatch" : "off";
    else if (!modbus && !rpc) code = previouslyOnline ? "lost" : "waiting";
    else if (programState === 2 || programState === 3) code = "program";
    else code = modbus && rpc && programState === 1 ? "stopped" : "partial";
  }
  return { code, text: powerText[code] };
}

export async function writeCabinet(request, name, value) {
  requireCondition(commandNames.has(name) && typeof value === "boolean", "Geen kastkanaal");
  requireCondition(name !== "DO_ROBOT_POWER" || value, "Geen automatische voedingsonderbreking");
  const address = C[name];
  await writeSingle(request, 5, address, value ? 0xff00 : 0);
  const [feedback] = await readBits(request, 1, address, 1);
  requireCondition(feedback === value, "Spoel niet bevestigd: " + name);
}

// The MiniPC stays available when FAIRINO is off. No automatic replay, power
// cycle, reset or rising edge after reconnect. A stranded pulse requires clear.
export class CabinetController {
  constructor({ enabled, pulseMs, refresh, status, write, n9Trial = false, sleep = delay, beforePower, beforeLock, resetPulse, access, powerOff, finishTrial, invalidateK1, startTrial }) {
    Object.assign(this, { enabled, pulseMs, refresh, status, write, n9Trial, sleep, beforePower, beforeLock, resetPulse, access, powerOff, finishTrial, invalidateK1, startTrial });
    this.busy = false;
    this.resetSeen = false;
  }

  async issue(command, ticket, stillConnected = () => true, expectedProgram) {
    requireCondition(this.enabled, "Kastbediening nog niet in bedrijf gesteld");
    requireCondition(!this.n9Trial || command === "power" || command === "reset"
      || (command === "powerOff" && this.finishTrial), "Geen N9-opstartopdracht");
    requireCondition(!this.busy, "Andere kastopdracht actief");
    this.busy = true;
    try {
      if (this.startTrial && command !== "newStart") {
        const status = this.status();
        requireCondition(status.permitted?.[command] === true || (command === "powerOff" && status.permitted?.power === true),
          "Deze kastfunctie is niet vrijgegeven");
        requireCondition(status.wielandStart?.phase !== "uncertain", "Wieland Start onbevestigd");
        this.startTrial.invalidate();
      }
      const isAccess = command === "access" || command === "lock";
      if (!isAccess) this.access?.invalidate();
      if (command === "powerOff") {
        this.resetSeen = false;
        if (this.n9Trial) return await this.finishTrial(ticket, stillConnected);
        requireCondition(this.powerOff, "Geen afzonderlijke K1-uitbediening");
        return await this.powerOff(ticket, stillConnected);
      }
      if (command !== "power") this.invalidateK1?.();
      const verifyAccess = isAccess && this.access?.claim(command, ticket, stillConnected);
      const verifyPower = command === "power" && await this.beforePower?.(ticket, stillConnected);
      await this.refresh();
      const { m31: m, wieland: w, permitted } = this.status();
      requireCondition(!permitted || permitted[command] === true, "Deze kastfunctie is niet vrijgegeven");
      requireCondition(m.connected, m.error);
      const coils = m.doReadback;
      requireCondition(coils?.length === 16 && Array.from(coils).every(value => typeof value === "boolean"),
        "M31-teruglezing onvolledig");
      if (command === "clearPulses") {
        this.resetSeen = false;
        for (const name of ["DO_NEW_START", "DO_MONITORED_RESET"]) {
          if (coils[C[name]]) await this.write(name, false);
        }
        return;
      }
      requireCondition(!coils[C.DO_NEW_START] && !coils[C.DO_MONITORED_RESET],
        "Controleer en wis de achtergebleven aanvraag");
      if (isAccess) {
        this.resetSeen = false;
        verifyAccess?.(m, w);
        requireCondition(coils[C.DO_ACCESS_REQUEST] !== (command === "access"), "Aanvraag staat al in deze stand");
        if (command === "lock") await this.beforeLock?.(coils[C.DO_ROBOT_POWER]);
        return await this.write("DO_ACCESS_REQUEST", command === "access", verifyAccess);
      }
      requireCondition(doorsClosed(w) && coils[C.DO_ACCESS_REQUEST] === false,
        "Deurvoorwaarden of diagnose niet bevestigd");
      if (command === "power") {
        this.resetSeen = false;
        requireCondition(coils[C.DO_ROBOT_POWER] === false, "Voedingsopdracht staat al aan");
        return await this.write("DO_ROBOT_POWER", true, verifyPower);
      }
      requireCondition(command === "reset" || command === "newStart", "Onbekende kastopdracht");
      requireCondition(this.pulseMs === pulseMs,
        "Geen gecontroleerde pulsduur geconfigureerd");
      requireCondition(Object.values(O).filter(n => n < 8).every(n => !coils[n]),
        "Controleer eerst de actieve procesaandrijvingen");
      if (command === "newStart") {
        requireCondition(coils[C.DO_ROBOT_POWER], "Schakel eerst de robotvoeding in");
        if (this.startTrial) {
          // N7 provides the live reset confirmation for this separate test.
          // The model's resetSeen is local to the simulated cabinet.
          return await this.startTrial.issue(ticket, stillConnected, expectedProgram);
        }
        requireCondition(this.resetSeen && w.resetRequired === false && w.ei, "Eerst resetten en bevestiging afwachten");
      }
      this.resetSeen = false;
      if (command === "reset" && this.resetPulse) {
        requireCondition(resetConditions(coils, w, this.n9Trial), "Controleer I7 en de resetvoorwaarden");
        return await this.resetPulse(coils[C.DO_ROBOT_POWER], ticket, stillConnected);
      }
      const name = command === "reset" ? "DO_MONITORED_RESET" : "DO_NEW_START";
      try {
        await this.write(name, true);
        await this.sleep(this.pulseMs);
      } finally {
        await this.write(name, false);
      }
      this.resetSeen = command === "reset";
      this.resetConfirmed = false;
    } catch (error) {
      this.resetSeen = false;
      throw error;
    } finally {
      this.access?.invalidate();
      try { await this.refresh(); } finally { this.busy = false; }
    }
  }
}
