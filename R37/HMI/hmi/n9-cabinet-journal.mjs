// Optional synchronous journal for the independent local owner. No lease,
// input values, EI observation or output command can be issued by this file.
// Use one protected, persistent StateDirectory for all service instances.
import {openSync,closeSync,writeSync,fsyncSync,fstatSync,lstatSync,linkSync,unlinkSync,constants} from "node:fs";
import {join,isAbsolute} from "node:path";
import {createHash} from "node:crypto";
import {automaticProgram} from "./r36-product.mjs";

const same=(a,b)=>a.dev===b.dev && a.ino===b.ino;
const word=n=>Number.isInteger(n) && n>=0 && n<=65535;
const ok=x=>{if(!x)throw Error("Onvolledige N9-kastregistratie");};
const text=x=>typeof x==="string" && x.trim().length>0;
const unix=process.platform!=="win32";
function syncDirectory(dir) {
  // The target service uses Linux. A Windows file-unit test cannot assert
  // Linux directory durability and never opens an installed service.
  if(!unix)return;
  const d=openSync(dir,constants.O_RDONLY|constants.O_DIRECTORY|constants.O_NOFOLLOW);
  try {fsyncSync(d);} finally {closeSync(d);}
}
export function cabinetJournal(directory,signal,purpose="cabinet") {
  const valve=purpose==="valve", door=purpose==="door";
  const wieland=purpose==="wieland" || valve || door;
  ok(purpose==="cabinet" || purpose==="power" || wieland);
  const power=purpose==="power";
  ok(isAbsolute(directory) && signal instanceof AbortSignal && !signal.aborted);
  const root=lstatSync(directory,{bigint:true});
  ok(root.isDirectory() && (!unix || (root.uid===BigInt(process.getuid()) && !(root.mode&0o022n))));
  const live=join(directory,valve?"n9-74600eeb-valve.pending":"n9-74600eeb-cabinet.pending");
  let fd,identity,archive,claimed,ended=false,failed=false,ei=false,pending,at;
  const seen=new Set();
  function verify() {
    ok(!failed && !ended && fd!==undefined && same(root,lstatSync(directory,{bigint:true})));
    const file=lstatSync(live,{bigint:true});
    ok(file.isFile() && file.nlink===1n && same(file,identity) &&
       (!unix || (file.uid===root.uid && !(file.mode&0o077n))));
  }
  function persist(row) {
    verify();
    const data=Buffer.from(JSON.stringify(row)+"\n");
    ok(writeSync(fd,data)===data.length);
    fsyncSync(fd);
    verify();
  }
  function closeFile() {
    const n=fd;
    fd=undefined;
    if(n!==undefined)closeSync(n);
  }
  function fail() {
    failed=true;
    try {closeFile();} catch {}
    return false;
  }
  function close() {
    if(ended || !claimed || failed || pending)return fail();
    try {
      persist({type:"closed",session:claimed.session});
      closeFile();
      // Never replace an earlier session. An interrupted close keeps the
      // exclusive pending name until the archive has reached stable storage.
      linkSync(live,archive);
      syncDirectory(directory);
      ok(same(identity,lstatSync(archive,{bigint:true})) && same(identity,lstatSync(live,{bigint:true})));
      unlinkSync(live);
      syncDirectory(directory);
      ended=true;
    } catch {fail();}
  }
  return Object.freeze({
    claim(row) {
      if(claimed || failed || ended || signal.aborted)return false;
      try {
        ok(text(row.session) && row.program===automaticProgram &&
          /^[0-9a-f]{32}$/.test(row.invocation) && !/^0+$/.test(row.invocation) &&
          Number.isSafeInteger(row.revision) && row.revision>=0 && word(row.counter) &&
          (power ? row.purpose==="power" && !Object.hasOwn(row,"stopImage") :
            Array.isArray(row.stopImage) && row.stopImage.length===5 &&
            Array.from(row.stopImage).every(word) && !(row.stopImage[0]&1)) &&
          Number.isFinite(row.checkedAt) && row.checkedAt>=0);
        if(power || wieland)ok(text(row.commandId));
        if(wieland)ok(row.purpose===purpose && text(row.review));
        const id=createHash("sha256").update(power || wieland?row.session+"/"+row.commandId:row.session).digest("hex");
        archive=join(directory,(valve?"n9-74600eeb-valve-":"n9-74600eeb-cabinet-")+id+".jsonl");
        ok(same(root,lstatSync(directory,{bigint:true})) && !lstatSync(archive,{throwIfNoEntry:false}));
        fd=openSync(live,"wx",0o600);
        identity=fstatSync(fd,{bigint:true});
        ok(!lstatSync(archive,{throwIfNoEntry:false}));
        claimed={session:row.session,program:row.program,counter:row.counter,revision:row.revision};
        at=row.checkedAt;
        persist({...row,type:"claim"});
        syncDirectory(directory);
        ok(!signal.aborted);
        signal.addEventListener("abort",close,{once:true});
        return true;
      } catch {return fail();}
    },
    append(row) {
      try {
        ok(claimed && !failed && !ended && !signal.aborted && Object.keys(claimed).every(k=>row[k]===claimed[k])
          && Number.isFinite(row.checkedAt) && row.checkedAt>=at);
        at=row.checkedAt;
        if(row.type==="ei") {
          ok(!power && !wieland && !ei && !pending && Number.isFinite(row.m) && Number.isFinite(row.w));
          persist(row);
          ei=true;
        } else if(row.type==="reserve") {
          ok((valve ? row.phase==="released" && ["gripper","clamp","press","gate1","gate2"].includes(row.action) &&
            typeof row.value==="boolean" : door ?
            row.action==="access" && ["cold","offAfterStop"].includes(row.phase) ||
            row.action==="lock" && ["openCold","openMaintenance"].includes(row.phase) : power ? ["reset","power","powerOff"].includes(row.action) : wieland ?
            row.action==="newStart" && row.phase==="powered" || row.action==="releaseStop" && row.phase==="released" ||
            ["reset","access"].includes(row.action) && row.phase==="held" ||
            row.action==="lock" && row.phase==="openAttended" : ei)
            && !pending && text(row.action) && text(row.phase) && text(row.ticket) && !seen.has(row.ticket));
          pending={ticket:row.ticket,action:row.action,...(valve?{value:row.value}:{})};
          seen.add(row.ticket);
          persist(row);
        } else {
          ok(row.type==="settle" && pending && pending.action===row.action && pending.ticket===row.ticket
            && (!valve || row.phase==="released" && pending.value===row.value)
            && ["blocked","observed","uncertain"].includes(row.result));
          persist(row);
          if(row.result==="uncertain")return fail();
          pending=undefined;
        }
        return !signal.aborted;
      } catch {return fail();}
    },
  });
}
