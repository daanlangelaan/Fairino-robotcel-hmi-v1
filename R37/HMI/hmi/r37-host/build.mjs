// No network. Build for one reviewed, already configured ASCII socket.
import {readFileSync as read, writeFileSync, mkdirSync} from "node:fs";
import {createHash} from "node:crypto";
import {pathToFileURL} from "node:url";
import {resolve} from "node:path";
const file=name=>new URL(name,import.meta.url);
const sha=data=>createHash("sha256").update(data).digest("hex");
function must(x,reason){if(!x)throw Error(reason);}
const base=read(file("bron/Q4.json"));
must(sha(base)==="3a25d55cfe8bedac040a4cf7f7d70ff96a398dfc92b8b1ec814a6c2394661814","Onbekend bronmanifest");
const m=JSON.parse(base);

export function assemble(p){
  must(p && Object.keys(p).sort().join(",")==="socketId,timeoutMs" &&
    Number.isSafeInteger(p.socketId) && p.socketId>=0 && p.socketId<=3 &&
    Number.isInteger(p.timeoutMs) && p.timeoutMs>0 && p.timeoutMs<2200,
    "Bevestigd socketId en timeoutMs (1..2199) vereist");
  let s=read(file("bron/Q4.lua.txt"),"utf8");
  must(sha(s)===m.bundleSha && sha(read(file(m.tableName)))===m.tableSha,"Andere Q4-bron of tabel");
  const moduleSource=i=>{
    const a="local function module"+i+"()\n", b="\nend\nlocal function module"+(i+1)+"()";
    const start=s.indexOf(a)+a.length;
    return s.slice(start,s.indexOf(b,start));
  };
  must(sha(moduleSource(0))===m.programSha && sha(moduleSource(1))===m.entrySha,"Bronbinding mislukt");
  function replace(a,b){
    must(s.split(a).length===2,"Niet-unieke bronpositie: "+a);
    s=s.replace(a,()=>b);
  }
  replace("local function run(socketId,timeout)","local function run(socketId,timeout,begin)");
  replace("local exchange=module4()(socketId,timeout)","local exchange=module4()(socketId,timeout,begin)");
  replace("local function wire(socketId,timeout)","local function wire(socketId,timeout,begin)");
  replace('if k=="O" then line=line.."|Q4" end',
    'if k=="O" then\n            if q.id~=1 or q.tick<begin.word then return nil end\n            line=line.."|Q4|"..begin.key\n        end');
  replace('if t[16]~="AI3"', 'if r.session~=begin.sid or r.revision~=begin.rev or t[16]~="AI3"');
  const main=read(file("bron/start.lua.txt"),"utf8").replace("@SOCKET@",String(p.socketId))
    .replace("@TIMEOUT@",String(p.timeoutMs));
  must(s.endsWith("return run\n"),"Ontbrekende eindgrens");
  s=s.slice(0,-11)+main;
  must(s.endsWith("return main()\n") && s.split("=run(id,timeout,begin)").length===2 &&
       sha(moduleSource(0))===m.programSha && sha(moduleSource(1))===m.entrySha,"Ongeldige ingang");
  return {code:s,manifest:{...m,baseBundleSha:m.bundleSha,bundleSha:sha(s),...p,protocol:"Q4-B2"}};
}
if(process.argv[1] && pathToFileURL(resolve(process.argv[1])).href===import.meta.url){
  must(process.argv.length===3,"node build.mjs <beoordeeld-profiel.json>");
  const {code,manifest}=assemble(JSON.parse(read(process.argv[2],"utf8").replace(/^\uFEFF/,"")));
  mkdirSync(file("dist/"));
  writeFileSync(file("dist/"+m.program),code,{flag:"wx"});
  writeFileSync(file("dist/manifest.json"),JSON.stringify(manifest,null,2)+"\n",{flag:"wx"});
  console.log(manifest.program,manifest.bundleSha,manifest.tableName,manifest.tableSha);
}
