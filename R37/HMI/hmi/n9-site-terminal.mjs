// Called only inside the existing local operator terminal, with its validated
// seat, update lock, service PID and POSIX peer check. Owns no field client.
import {createServer} from "node:net";
import {lstatSync} from "node:fs";
import {unlink,chown,chmod} from "node:fs/promises";
import {once} from "node:events";
import {isCellConfig} from "./n9-local-source.mjs";
import {consolePath,localPolicy,readFrames,sendFrame} from "./n9-site-source.mjs";

// DI12 only determines which factual statement to show. It cannot
// establish either physical isolation or operator presence.
export async function localDeclaration(page,read,supplied) {
  if(typeof supplied!=="boolean")return;
  const word=supplied?"CEL VRIJ":"LUCHT AF";
  page("Longus R37 · lokaal toezicht\n"+
    "Drukschakelaar vóór V1 · DI12 "+(supplied?"hoog":"laag")+". Dit is geen meting van de cilinderdruk.\n\n"+
    "Bij aanvang is de cel leeg en vergrendeld. Ik houd van buitenaf toezicht.\n"+
    "Ik bedien exclusief. Alleen de HMI schrijft naar de kast en Wieland 2100–2104.\n"+
    "Ik kan lokaal ingrijpen bij uitval. Het venster sluiten stopt de machine niet.\n"+
    (supplied
      ? "De luchttoevoer is aangesloten. Andere bediening en externe start zijn uitgesloten.\n"+
        "De HMI controleert handmodus, gestopt programma en uitgeschakelde aandrijvingen.\n"+
        "SI en ACT komen samen op. Cilinders kunnen al bij druktoelating bewegen.\n"+
        "Toegang na Stop laat de robotvoeding en toevoer vóór V1 aan. Controleer beide deuren vóór vergrendelen.\n"
      : "Ik heb ter plaatse gecontroleerd dat de perslucht fysiek is afgesloten.\n"+
        "Beweging en externe start zijn onafhankelijk\n"+
        "verhinderd, ook als SI en ACT actief zijn.\n")+
    "\nBevestig alleen als dit klopt. Typ "+word+" en druk Enter. Anders Ctrl+C.\n"+
    "Deze bevestiging schakelt niets. Elke opdracht blijft een aparte handeling in de HMI.");
  const confirm=await read();
  if(confirm!==word+"\n" && confirm!==word+"\r\n")return;
  return Object.freeze(supplied
    ? {supervising:true,exclusive:true,areaClear:true,otherControlsExcluded:true}
    : {exclusive:true,airIsolated:true,motionBlocked:true,externalStartBlocked:true});
}

async function listen(path,gid,accept,stop) {
  const prior=lstatSync(path,{throwIfNoEntry:false});
  if(prior) {
    if(!prior.isSocket() || prior.uid!==0 || prior.gid!==gid || prior.nlink!==1 || (prior.mode&0o7777)!==0o660)
      throw Error("Afwijkend lokaal N9-kanaal");
    await unlink(path);
  }
  process.umask(0o077);
  let used=false;
  const server=createServer(s=>{
    if(used)return s.destroy();
    used=true;
    try{accept(s);}catch{s.destroy();stop();}
  });
  server.on("error",stop);
  try {
    server.listen(path);
    await once(server,"listening");
    await chown(path,0,gid);
    await chmod(path,0o660);
    return server;
  } catch(e){if(server.listening)server.close();throw e;}
}
export async function attendedTerminal({expected,gid,validate,page,finish,closed,policy}) {
  if(!isCellConfig(policy))
    throw Error("Geen passende lokale configuratie");
  let declaration,enclosed,promptId;
  let gate,custody,ready=false,binding,busy=false,seq=0,ended=false;
  let timer,expire=setTimeout(finish,10000);
  const stop=()=>{ended=true;finish();};
  const text="Ctrl+C trekt de sessie in. Dit schakelt geen uitgang uit.";
  function verify(){if(ended || JSON.stringify(localPolicy())!==JSON.stringify(policy))throw Error("Sessie vervallen");}
  async function presence(first){
    if(busy || ended)return;
    busy=true;
    try {
      await validate(first?custody:undefined);
      verify();
      sendFrame(custody,{type:first?(enclosed?"closedPresence":"wieland"):"present",...binding,sequence:++seq,
        ...declaration,stopImage:policy.stopImage,
        at:Number(process.hrtime.bigint())/1e6});
      if(first)timer=setInterval(()=>void presence(false),500);
    } catch {stop();}
    finally {busy=false;}
  }
  let pending=false;
  const help="Voor een lokale order bevestig je met PRODUCTIE n AO DO M de actieve R37-punttabel,\n"+
    "Modbus_0 (M31), slave-indeling incl. AI3, socket 0, exclusief schrijverschap en de drie gecontroleerde retourtypen.\n"+
    "n = aantal. AO en DO = one, true of void. M = true of void. Geen waarde gokken.\n"+
    "Vanaf de Q4-koppeling geldt de grens van 180 s voor voorbereiding en order samen.\n"+
    "VRIJ n geeft die order vrij voor beweging. Start productie blijft een aparte knop in de HMI.\n";
  async function productionInput(data){
    try{
      if(!ready || !enclosed || pending)return stop();
      const line=String(data).trimEnd();
      if(!/^(?:PRODUCTIE [1-9]\d{0,2} (?:one|true|void) (?:one|true|void) (?:true|void)|VRIJ [1-9]\d{0,2})$/.test(line) ||
         ![line+"\n",line+"\r\n"].includes(String(data))){
        page("Geen geldige opdracht.\n"+help+text);return;
      }
      pending=true;
      await validate();
      verify();
      sendFrame(custody,{type:"order",session:binding.session,at:Number(process.hrtime.bigint())/1e6,line});
    }catch{stop();}
  }
  async function ask(s,di12){
    try{
      await validate(s);
      verify();
      clearTimeout(expire);
      expire=setTimeout(stop,180000);
      const read=async()=>{
        const result=await Promise.race([once(process.stdin,"data"),closed]);
        return ended?"":String(result?.[0]??"");
      };
      declaration=await localDeclaration(page,read,di12);
      if(!declaration || ended)return stop();
      process.stdin.on("data",productionInput);
      await validate();
      verify();
      enclosed=declaration.supervising===true;
      clearTimeout(expire);
      expire=setTimeout(stop,10000);
      sendFrame(s,{type:"acknowledged",session:promptId,di12});
    }catch{stop();}
  }
  function accept(s){
    custody=s;
    readFrames(s,f=>{
      if(!binding) {
        if(JSON.stringify(f.stopImage)!==JSON.stringify(policy.stopImage))return stop();
        if(f.invocation+" "+f.pid!==expected.instance ||
          f.crc!==policy.crc || f.program!==policy.program || f.revision!==policy.revision ||
          f.review!==policy.review || typeof f.session!=="string" || !/^[a-f0-9-]{36}$/.test(f.session))
          return stop();
        if(!promptId){
          if(f.type!=="supply" || typeof f.di12!=="boolean")return stop();
          promptId=f.session;
          void ask(s,f.di12);
          return;
        }
        if(!declaration || f.session!==promptId || f.type!=="hello")return stop();
        binding={session:f.session,invocation:f.invocation,program:policy.program,
          crc:policy.crc,revision:policy.revision,review:policy.review};
        void presence(true);
      } else {
        if(ready && pending && f.type==="orderStatus" && f.session===binding.session &&
           typeof f.message==="string" && Object.keys(f).length===3){
          pending=false;
          page(f.message+"\n\n"+help+text);return;
        }
        if(!seq || ready || f.type!=="ready" || !Object.keys(binding).every(k=>binding[k]===f[k]))return stop();
        clearTimeout(expire);
        ready=true;
        page("HMI · lokaal toezicht actief. Er is niets geschakeld.\n"+
          (enclosed ? "Luchttoevoer aangesloten. Controleer de metingen onder Onderhoud → Pneumatiek.\n"+help
            : "Perslucht ter plaatse als afgesloten bevestigd.\n")+
          "Houd de cel vrij en in zicht. Start en Stop zijn afzonderlijke opdrachten.\n"+text);
      }
    },stop);
  }
  try {
    page("Longus R37 · lokale HMI controleren.\n"+text);
    await validate();verify();
    gate=await listen(consolePath,gid,accept,stop);
    await closed;
  } finally {
    ended=true;
    process.stdin.off("data",productionInput);
    clearTimeout(expire);clearInterval(timer);
    custody?.destroy();
    if(gate?.listening)gate.close();
  }
}
