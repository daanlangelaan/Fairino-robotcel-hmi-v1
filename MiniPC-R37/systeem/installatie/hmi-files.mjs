// HMI package I/O only. No command-line entry point, service, network or device interface.
import {execFileSync} from "node:child_process";
import {fileURLToPath} from "node:url";
import {createHash} from "node:crypto";
import {lstat,readFile,readdir} from "node:fs/promises";
import {lstatSync as stat,mkdirSync,copyFileSync,chmodSync,readdirSync} from "node:fs";
import {join} from "node:path";
import {ok as check} from "node:assert/strict";

const source=fileURLToPath(new URL("../",import.meta.url));
const run=(bin,args)=>execFileSync(bin,args,{cwd:source,timeout:20000});

export const runtimePaths = Object.freeze([
  "hmi", "tests", "deploy/systemd", "package.json", "package-lock.json",
  "tools/start-hmi.mjs", "tools/start_hmi_modbus.sh", "tools/start_hmi_modbus.ps1",
]);

// Identify the exact files that are copied.
export async function runtimeId(root) {
  const hash = createHash("sha256");
  async function visit(name) {
    const path = join(root, name);
    const st = await lstat(path);
    check(st.isDirectory() || st.isFile(), "Onverwacht bestand in HMI-pakket");
    if (st.isDirectory()) {
      hash.update("d\0"+name+"\0");
      for (const child of (await readdir(path)).sort()) await visit(name+"/"+child);
    } else {
      const data = await readFile(path);
      hash.update("f\0"+name+"\0"+data.length+"\0").update(data);
    }
  }
  for (const name of runtimePaths) await visit(name);
  return hash.digest("hex");
}

export function verify(path,isDir=false) {
  const s=stat(path);
  check(s.uid===0 && !(s.mode&0o022) && (isDir?s.isDirectory():s.isFile() && s.nlink===1),
    "Geen beschermde locatie "+path);
}
export function stage(path,marker,mark) {
  mkdirSync(path);
  run("rsync",["-rR","-p","--chmod=Du=rwx,Dgo=rx,Fu=rw,Fgo=r",...runtimePaths,path+"/"]);
  copyFileSync(marker,path+mark);
  chmodSync(path,0o755);
  chmodSync(path+"/tools/start_hmi_modbus.sh",0o755);
  chmodSync(path+mark,0o644);
  function visit(p) {
    const s=stat(p),dir=s.isDirectory();
    verify(p,dir);
    check(s.gid===0 && (s.mode&0o7777)===(dir||p===path+"/tools/start_hmi_modbus.sh"?0o755:0o644),
      "Rechten kandidaat wijken af · "+p);
    if(dir)for(const child of readdirSync(p))visit(p+"/"+child);
  }
  visit(path);
}
export function exchange(a,b) {
  // Both trees are on the same local filesystem. Never use a partial copy.
  run("/usr/bin/python3",["-I","-c",`import ctypes,sys,os
fn=ctypes.CDLL(None,use_errno=True).renameat2
if fn(-100,os.fsencode(sys.argv[1]),-100,os.fsencode(sys.argv[2]),2):
 n=ctypes.get_errno()
 raise OSError(n,os.strerror(n))`,a,b]);
}
