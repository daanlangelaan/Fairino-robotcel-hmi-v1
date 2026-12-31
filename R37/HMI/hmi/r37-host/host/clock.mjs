// Optional HR103 source for an existing exclusive scheduler. No timer,
// connection, device choice, automatic activation, retry or second client.
import {performance} from "node:perf_hooks";
import {readFileSync} from "node:fs";
import {createHash} from "node:crypto";
const m=JSON.parse(readFileSync(new URL("../dist/manifest.json",import.meta.url)));
const local=createHash("sha256").update(readFileSync(new URL("../dist/R37_AUTO.lua",import.meta.url))).digest("hex");
import {tickAt,checkProof,expiry,registerWord} from "./q4.mjs";
import {claimResource} from "../../r37-continuation.mjs";
const users=new WeakMap();
const check=v=>{if(!v)throw Error("HR103 niet bevestigd");};
const read=async req=>{
  const r=await req(Buffer.from([3,0,103,0,1]));
  check(Buffer.isBuffer(r)&&r.length===4&&r[0]===3&&r[1]===2);
  return r.readUInt16BE(2);
};
export function clockSource(client,lease,alias,epoch,validate){
  check(typeof validate==="function");
  tickAt(epoch,performance.now());
  const {socket,session,revision,signal,read:owner}=lease;
  check(client&&client.socket===socket&&client.unitId===1&&socket&&
    typeof session==="string"&&session.length&&Number.isSafeInteger(revision)&&revision>=0&&
    local===m.bundleSha&&m.program==="R37_AUTO.lua"&&alias===m.clockAlias&&
    typeof client.runExclusive==="function"&&typeof owner==="function"&&
    signal instanceof AbortSignal&&!signal.aborted&&typeof alias==="string"&&/^[A-Za-z_][A-Za-z_0-9]*$/.test(alias));
  check(claimResource(users,socket,signal));
  const confirmed=new Map();
  let closed=false,busy=false,last,pending;
  function settle(){
    if(pending)pending.done();
    pending=undefined;
  }
  function cancel(){closed=true;last=undefined;confirmed.clear();settle();}
  signal.addEventListener("abort",cancel,{once:true});
  function guard(start){
    check(validate()===true);
    const p=owner(),now=performance.now();
    tickAt(epoch,now);
    check(!closed&&!signal.aborted&&signal===lease.signal&&lease.read===owner&&lease.session===session&&
      lease.revision===revision&&socket===lease.socket&&client.socket===socket&&client.unitId===1&&
      socket.writable&&!socket.destroyed&&p?.session===session&&p.revision===revision&&
      p.clockOwner===true&&p.singleWriter===true&&p.registerOwner===true&&p.socket===socket&&
      p.clockAlias===alias&&p.clockAddress===103&&p.slaveVerified===true&&
      [m.program,"/fruser/"+m.program,"/usr/local/etc/controller/lua/"+m.program].includes(p.program)&&
      p.loadedSha===local&&p.programState===2&&p.fault===false&&p.peer===lease.peer&&
      lease.peer?.writable===true&&lease.peer?.readable===true&&!lease.peer.destroyed&&
      Number.isFinite(p.at)&&p.at>=0&&now>=p.at&&now-p.at<2200&&now>=start&&now-start<2200&&
      (!last||now-last.at<2200));
  }
  return Object.freeze({
    cancel,
    proof(){try{guard(performance.now());return last;}catch{cancel();}},
    async accepts(word){
      if(pending?.value===word)await pending.wait;
      guard(performance.now());
      const proof=confirmed.get(word);
      if(!proof)return false;
      checkProof(proof,performance.now());
      return true;
    },
    async tick(){
      if(busy||closed)return false;
      busy=true;
      try{
        const start=performance.now();guard(start);
        return await client.runExclusive(async req=>{
          guard(start);
          const old=await read(req);guard(start);
          check(!last||registerWord(last.value)===old);
          const at=performance.now(),value=tickAt(epoch,at);
          check(!last||value>=last.value);
          const word=registerWord(value);
          if(old===word)return false;
          // A controller can report the new value just before FC03 confirms it.
          // Wait for that same write only. Never accept an unconfirmed word.
          let done;
          const wait=new Promise(resolve=>{done=resolve;});
          pending={value,done,wait};
          const pdu=Buffer.from([6,0,103,word>>8,word&255]);
          const result=await req(Buffer.from(pdu));guard(start);
          check(Buffer.isBuffer(result)&&result.equals(pdu));
          const after=await read(req);guard(start);check(after===word);
          last=Object.freeze({timebase:"Q4",epoch,at,value,socket,session,revision,alias});
          for(const [w,p] of confirmed)if(at-p.at>=expiry)confirmed.delete(w);
          confirmed.set(value,last);
          settle();
          return true;
        });
      }catch(e){cancel();throw e;}finally{settle();busy=false;}
    }
  });
}
