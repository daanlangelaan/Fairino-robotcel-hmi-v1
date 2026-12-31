// Configuration and local files only. No imports of server.mjs, no I/O clients.
import {readFileSync} from "node:fs";
import {createHash} from "node:crypto";
import {networkInterfaces} from "node:os";
import {cabinetPolicy} from "../hmi/n9-local-source.mjs";
import {validMac,matchesEiProfile} from "../hmi/n9-ei-test.mjs";
import {loadMotion} from "../hmi/r2-motion.mjs";
import {automaticProgram} from "../hmi/r36-product.mjs";
import {pathToFileURL} from "node:url";

export function checkConfig(env,policy,pin){
  if(!validMac(env.M31_EXPECTED_MAC))throw Error("M31_EXPECTED_MAC ontbreekt of is een voorbeeldadres.");
  if(!validMac(pin)||env.M31_EXPECTED_MAC.toLowerCase()!==pin.toLowerCase())
    throw Error("M31-identiteit wijkt af van de lokale installatie.");
  if(!matchesEiProfile({...env,STATE_DIRECTORY:"/var/lib/fairino-hmi",INVOCATION_ID:"1".repeat(32)},true,pin) ||
     env.HMI_OUTPUT_TESTS_ENABLED!=="false" || env.FAIRINO_PROGRAM_NAME!==automaticProgram ||
     env.LONGUS_R37_LAPTOP==="1")
    throw Error("Profiel wijkt af. Vergelijk /etc/fairino-hmi.env met deploy/systemd/r37.env.example.");
  return cabinetPolicy(policy);
}

export async function checkFiles(){
  await loadMotion();
  const data=s=>readFileSync(new URL("../hmi/r37-host/"+s,import.meta.url));
  const manifest=JSON.parse(data("dist/manifest.json"));
  for(const [name,sha] of [["dist/"+automaticProgram,manifest.bundleSha],[manifest.tableName,manifest.tableSha]]){
    if(createHash("sha256").update(data(name)).digest("hex")!==sha)throw Error("Afwijkende bundel of tabel · "+name);
  }
  await import("../hmi/r37-host-bridge.mjs");
  await import("../hmi/n9-station-io.mjs");
}
if(process.argv[1] && pathToFileURL(process.argv[1]).href===import.meta.url){
  try{
    await checkFiles();
    if(process.argv[2]!=="--files"){
      const {env,policy,pin}=JSON.parse(readFileSync(0,"utf8"));
      const cfg=checkConfig(env,policy,pin);
      console.log("Configuratie klopt voor "+cfg.program+" · N9 "+cfg.crc+" · revisie "+cfg.revision);
      if(!Object.values(networkInterfaces()).flat().some(n=>n.address==="192.168.58.20"))
        console.log("Let op · lokaal adres 192.168.58.20 voor de FR5-programmasessie ontbreekt.");
    }
  }catch(e){console.error("Controle mislukt · "+e.message);process.exitCode=1;}
}
