// Protected foreground terminal. No cabinet command or commissioning code.
import { execFile, spawn } from "node:child_process";
import { once } from "node:events";
import { lstatSync, readFileSync, readlinkSync, watch } from "node:fs";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";

const root = "/opt/fairino-robotcel-hmi";
const file = root + "/hmi/n9-ei-consent.mjs";
const marker = root + "/.n9-diagnostics-only";
const pending = "/opt/fairino-hmi-backups/n9-pending";
const lock = "/run/fairino-hmi-update.lock";
const lifetime = 180000;
const installed = pathToFileURL(file).href === import.meta.url;
const read = p => readFileSync(p,"utf8");
class Refused extends Error {}
const check = (v,reason) => { if (!v) throw new Refused(reason); };
function diagnostic(e) {
  return e.HMI_BRIDGE_MODE==="modbus" && e.HMI_BIND_HOST==="127.0.0.1" && e.PORT==="8787"
    && e.WIELAND_CRC_WIRE==="74600eeb" && e.WIELAND_ACCESS_PROFILE==="s0-event-v1"
    && ["0","false"].includes(e.HMI_OUTPUT_TESTS_ENABLED)
    && e.M31_CABINET_COMMISSIONED==="0"
    && /^[a-f0-9]{2}(:[a-f0-9]{2}){5}$/i.test(e.M31_EXPECTED_MAC)
    && !/^(00:){5}00$|^(ff:){5}ff$/i.test(e.M31_EXPECTED_MAC)
    && Object.entries(e).every(([k,v])=>!/^M31_.*_COMMISSIONED$/.test(k) || v==="0")
    && /^[a-f0-9]{32}$/.test(e.INVOCATION_ID) && !/^0+$/.test(e.INVOCATION_ID);
}

function protectedPath(p,dir=false) {
  const st=lstatSync(p);
  return st.uid===0 && !(st.mode&0o022) &&
    (dir ? st.isDirectory() : st.isFile() && st.nlink===1);
}
function profile() {
  return installed && ["/opt",root,root+"/hmi","/run"].every(p=>protectedPath(p,true))
    && protectedPath(file) && protectedPath(marker) && read(marker)==="74600eeb\n"
    && !lstatSync(pending,{throwIfNoEntry:false});
}

const env={PATH:"/usr/bin:/bin",LC_ALL:"C",SYSTEMD_PAGER:""};
async function command(path,args) {
  const {stdout}=await promisify(execFile)(path,args,{timeout:1000,env,maxBuffer:16384});
  return stdout.trim();
}
function properties(text,separator="\n") {
  const entries=text.split(separator).filter(Boolean).map(line=>{
    const i=line.indexOf("=");
    check(i>0,"Ongeldige procesgegevens");
    return [line.slice(0,i),line.slice(i+1)];
  });
  const result=Object.fromEntries(entries);
  check(Object.keys(result).length===entries.length,"Dubbele procesgegevens");
  return result;
}
function sessionOK(s,e) {
  const display=x=>/^:\d+(?:\.0)?$/.test(x) ? x.split(".")[0] : null;
  return s.Name==="operator" && s.Seat==="seat0" && s.Type==="x11" && s.Remote==="no"
    && s.LockedHint==="no" && s.Active==="yes" && s.State==="active" && s.Class==="user"
    && /^[a-zA-Z0-9_-]+$/.test(s.Id) && /^[1-9]\d*$/.test(s.User)
    && s.User===e.SUDO_UID && e.SUDO_USER===s.Name && !!display(s.Display) && display(s.Display)===display(e.DISPLAY)
    && !["SSH_CONNECTION","SSH_TTY","SSH_CLIENT"].some(k=>Object.hasOwn(e,k));
}
function validService(u,e) {
  return u.ActiveState==="active" && u.SubState==="running" && u.User==="fairino"
    && u.Group==="fairino" && u.WorkingDirectory===root && /^[1-9]\d*$/.test(u.MainPID)
    && u.InvocationID===e.INVOCATION_ID && diagnostic(e);
}

// Node's net module does not expose SO_PEERCRED. Ask Linux for the process
// on this exact accepted file descriptor. No payload, code or shell involved.
async function peer(socket,pid,uid,gid,hold=false) {
  const script="import socket,struct,sys\n"+
    "cred=socket.socket(fileno=3).getsockopt(socket.SOL_SOCKET,socket.SO_PEERCRED,12)\n"+
    "sys.exit(struct.unpack('3i',cred)!=tuple(map(int,sys.argv[1:])))";
  const proc=spawn("/usr/bin/python3",["-I","-S","-c",script,pid,String(uid),String(gid)],
    {stdio:["ignore","ignore","ignore",socket],env,timeout:1000});
  const [code]=await once(proc,"exit");
  // spawn pauses the parent stream while sharing the descriptor.
  if(!hold && !socket.destroyed) socket.resume();
  check(code===0,"Verkeerd dienstproces");
}

// Use the same identity checks as the local console. The observer never
// obtains an EI grant. Keep observe buffered until a receiver is attached.
export async function monitorIdentity(socket,program) {
  check(installed && process.platform==="linux" && process.getuid()===0 &&
    !socket.destroyed && socket.isPaused(),"Geen plaatselijke N9-waarnemer");
  const [unit,uid,gid]=await Promise.all([
    command("/usr/bin/systemctl",["show","fairino-hmi.service","--no-pager",
      ...("User,Group,ActiveState,SubState,MainPID,InvocationID,WorkingDirectory".split(",").flatMap(k=>["-p",k]))]),
    ...["-u","-g"].map(async flag=>Number(await command("/usr/bin/id",[flag,"fairino"])))]);
  const u=properties(unit);
  check(/^[1-9]\d*$/.test(u.MainPID) && uid>0 && gid>0,"Onbekende HMI-dienst");
  const proc="/proc/"+u.MainPID;
  await peer(socket,u.MainPID,uid,gid,true);
  const e=properties(read(proc+"/environ"),"\0");
  check(!socket.destroyed && validService(u,e) && e.FAIRINO_PROGRAM_NAME===program &&
    readlinkSync(proc+"/exe")==="/usr/bin/node" && readlinkSync(proc+"/cwd")===root &&
    read(proc+"/cmdline")==="/usr/bin/node\0tools/start-hmi.mjs\0--mode\0modbus\0",
    "HMI-proces of opstartprofiel gewijzigd");
  return Object.freeze({pid:Number(u.MainPID),invocation:u.InvocationID,uid,gid});
}

function localTerminal() {
  check(installed && process.argv.length===2 && process.getuid()===0 && process.execPath==="/usr/bin/node"
    && process.stdin.isTTY && process.stdout.isTTY && process.stderr.isTTY,
    "Lokale terminal vereist");
  // sudo can allocate an inner PTY. Compare the inner descriptors to one
  // another, not to the graphical session's VT or the parent terminal.
  const tty=readlinkSync("/proc/self/fd/0");
  check(/^\/dev\/pts\/\d+$/.test(tty) && [1,2].every(n=>readlinkSync("/proc/self/fd/"+n)===tty),
    "Een lokale terminal zonder omleiding is vereist");
  check(readlinkSync("/proc/self/fd/9")===lock && protectedPath(lock)
    && /^lock:\s+\d+:\s+FLOCK\s+ADVISORY\s+WRITE\s+/m.test(read("/proc/self/fdinfo/9")),
    "Exclusief bijwerkslot ontbreekt");
  check(profile(),"Geen afgeronde N9-diagnoseversie");
  return tty;
}

async function context(tty,expected) {
  check(localTerminal()===tty,"Andere terminal");
  const fields=names=>names.split(",").flatMap(k=>["-p",k]);
  const [session,unit]=await Promise.all([
    command("/usr/bin/loginctl",["show-session","self","--no-pager",
      ...fields("Id,Name,User,Seat,Type,Remote,LockedHint,Active,State,Class,Display")]),
    command("/usr/bin/systemctl",["show","fairino-hmi.service","--no-pager",
      ...fields("User,Group,ActiveState,SubState,MainPID,InvocationID,WorkingDirectory")]),
  ]);
  const s=properties(session),u=properties(unit);
  check(sessionOK(s,process.env),"Ontgrendelde X11-sessie van operator op seat0 vereist");
  const x=lstatSync("/tmp/.X11-unix/X"+s.Display.slice(1).split(".")[0]);
  check(x.isSocket() && (x.uid===0 || x.uid===Number(s.User)),"Lokaal X11 ontbreekt");
  check(/^[1-9]\d*$/.test(u.MainPID),"Dienst niet actief");
  const proc="/proc/"+u.MainPID;
  check(validService(u,properties(read(proc+"/environ"),"\0"))
    && readlinkSync(proc+"/exe")==="/usr/bin/node" && readlinkSync(proc+"/cwd")===root
    && read(proc+"/cmdline")==="/usr/bin/node\0tools/start-hmi.mjs\0--mode\0modbus\0",
    "Geen actieve N9-diagnosedienst");
  const token=u.InvocationID+" "+u.MainPID;
  const seat=s.Id+" "+s.User+" "+s.Display;
  check(!expected || (token===expected.instance && seat===expected.seat),"Dienst of sessie gewijzigd");
  return {instance:token,seat,pid:u.MainPID};
}

async function terminal() {
  const tty=localTerminal();
  const {localPolicy}=await import("./n9-site-source.mjs");
  const {closedPolicy}=await import("./n9-closed-air.mjs");
  const policy=localPolicy();
  check(closedPolicy(policy),"Geen geldige lokale configuratie voor deze cel");
  const {previousEiTest}=await import("./n9-ei-test.mjs");
  const previous=previousEiTest();
  check((!previous || previous.phase==="done") &&
    !lstatSync("/var/lib/fairino-hmi/n9-74600eeb-cabinet.pending",{throwIfNoEntry:false}),
    "Onbevestigde eerdere bediening");
  const expected=await context(tty);
  const [uid,gid]=await Promise.all(["-u","-g"].map(async flag=>
    Number(await command("/usr/bin/id",[flag,"fairino"]))));
  check(uid>0 && gid>0,"Dienstaccount ontbreekt");
  const print=text=>process.stdout.write(text);
  const page=text=>print("\x1b[2J\x1b[H"+text+"\n");
  let done,finished=false;
  const closed=new Promise(resolve=>{done=resolve;});
  function finish() { finished=true;done(); }
  async function validate(socket) {
    if (socket) await peer(socket,expected.pid,uid,gid);
    await context(tty,expected);
    check(!finished,"Venster gesloten");
  }
  const signals=["SIGINT","SIGTERM","SIGHUP","SIGQUIT","SIGTSTP"];
  for(const name of signals) process.on(name,finish);
  process.stdin.on("error",finish).on("end",finish).on("close",finish);
  process.stdout.on("error",finish);
  try {
    print("\x1b[?1049h");
    const {attendedTerminal}=await import("./n9-site-terminal.mjs");
    if(!finished)await attendedTerminal({expected,gid,validate,page,finish,closed,policy});
    await closed;
  } finally {
    finish();
    process.stdin.pause();
    for(const name of signals) process.off(name,finish);
    print("\x1b[2J\x1b[H\x1b[?1049lN9-venster gesloten. Raadpleeg de HMI voor de status.\n");
  }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href===import.meta.url) {
  terminal().catch(error=>{
    process.exitCode=1;
    const reason=error instanceof Refused ? error.message : "Controleer de lokale sessie, het bijwerkslot en de N9-dienst";
    if(process.stderr.isTTY) process.stderr.write("Geen lokaal toezicht. "+reason+".\n");
  });
}
