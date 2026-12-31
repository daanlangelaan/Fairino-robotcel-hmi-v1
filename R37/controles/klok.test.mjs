import test from "node:test";
import assert from "node:assert/strict";
import {performance} from "node:perf_hooks";
import {setTimeout as delay} from "node:timers/promises";
import {readFileSync} from "node:fs";
import {clockSource} from "../HMI/hmi/r37-host/host/clock.mjs";
import {localDeclaration} from "../HMI/hmi/n9-site-terminal.mjs";
import {readyPair} from "../HMI/hmi/r37-run.mjs";
import {stopFrames} from "./frame-voorbeeld.mjs";
const manifest=JSON.parse(readFileSync(new URL("../HMI/hmi/r37-host/dist/manifest.json",import.meta.url)));
test("HR103 · teruglezing, 120 s, 180 s, twee overgangen en verlies van contact",async()=>{
  let now=0,word=0;
  const desc=Object.getOwnPropertyDescriptor(performance,"now");
  Object.defineProperty(performance,"now",{configurable:true,value:()=>now});
  try{
    const socket={writable:true},peer={writable:true,readable:true};
    const client={socket,unitId:1,runExclusive:fn=>fn(async b=>{
      assert.equal(b.readUInt16BE(1),103);
      if(b[0]===6){word=b.readUInt16BE(3);return b;}
      assert.equal(b[0],3);return Buffer.from([3,2,word>>8,word&255]);
    })};
    const lease={socket,peer,signal:new AbortController().signal,session:"test",revision:1};
    lease.read=()=>({...lease,at:now,clockOwner:true,singleWriter:true,registerOwner:true,
      clockAlias:"AI3",clockAddress:103,slaveVerified:true,program:manifest.program,
      loadedSha:manifest.bundleSha,programState:2,fault:false});
    const c=clockSource(client,lease,"AI3",0,()=>true);
    for(let full=125;full<=60125;full+=125){
      now=full*4;
      assert.equal(await c.tick(),true);
      assert.equal(word,full%30000);
      assert.equal(await c.accepts(full),true);
      if(full>=30000)assert.equal(await c.accepts(word),false);
    }
    now+=2200;
    await assert.rejects(c.tick());
    assert.equal(c.proof(),undefined);
  }finally{if(desc)Object.defineProperty(performance,"now",desc);else delete performance.now;}
});
test("Toezicht · uitsluitend expliciete lokale productiekeuze",async()=>{
  for(const [text,air,expected] of [["CEL VRIJ",true,0],["CEL PRODUCTIE",true,1],
      ["CEL PRODUCTIE",false,0],["CEL PRODUCTIE",undefined,0],["LUCHT AF",false,0]]){
    let n=0;
    await localDeclaration(()=>{},async()=>text+"\n",air,()=>n++);
    assert.equal(n,expected);
  }
});
test("ProgramRun · twee afzonderlijke FR5-metingen en afwijkingen op P001, SI en AUTO",async()=>{
  async function* frames(fault){
    for(const b of stopFrames(fault==="SI")){
      b[15]=Number(fault==="manual");
      b.writeInt32LE(Number(fault!=="drives"),771);
      [fault==="joint"?0.3:0,-90,105,0,15,-15].forEach((q,i)=>b.writeDoubleLE(q,16+8*i));
      b.writeUInt16LE(b.subarray(0,1234).reduce((a,v)=>a+v,0)&65535,1234);
      if(fault==="sum")b[1234]^=1;
      yield b.subarray(0,300);yield b.subarray(300);
      await delay(2);
    }
  }
  assert.ok(await readyPair(frames())>=0);
  for(const fault of ["SI","manual","joint","drives","sum"])await assert.rejects(readyPair(frames(fault)));
});
