import test from "node:test";
import assert from "node:assert/strict";
import {randomUUID,createHash} from "node:crypto";
import {model} from "./lokale-bron.mjs";
import {inspectFR5,unpackFR5} from "../HMI/hmi/r37-fr5-files.mjs";
import {sendOrderEdge} from "../HMI/hmi/r37-start-edge.mjs";
import {Receipts} from "../HMI/hmi/r37-host/host/evidence.mjs";
import {decodeAutoRegisters} from "../HMI/hmi/r37-modbus.mjs";

test("FR5-bestanden · beide formaten, beschadiging, verkeerde inhoud en lopend programma",async()=>{
  for(const width of [8,10]){
    const data=Buffer.from("abc");
    const md5=createHash("md5").update(data).digest("hex");
    const file=Buffer.from("/f/b"+String(width+43).padStart(width,width===8?" ":"0")+md5+"abc/b/f");
    assert.deepEqual(unpackFR5(file,width),data);
    assert.throws(()=>unpackFR5(file.subarray(0,-1),width));
    file[file.length-5]^=1;
    assert.throws(()=>unpackFR5(file,width));
  }
  const s=model(),read=()=>inspectFR5(s.rpc,new AbortController().signal,s.download);
  assert.equal((await read()).points.size,110);
  assert.deepEqual(s.calls.map(a=>a[0]),["GetSoftwareVersion","PointTableDownload","FileDownload"]);
  s.badFile=true;
  await assert.rejects(read(),/wijkt af/);
  s.programState=2;
  await assert.rejects(read(),/gestopt/);
});
test("CO100 · andere order, al hoog, andere verbinding, verdwenen toezicht, verloren schrijfantwoord",async()=>{
  for(const fail of ["target","high","socket","permit","dropAck"]){
    const s=model(),q={signal:new AbortController().signal,current:()=>true,ticket:randomUUID(),
      orderId:randomUUID(),target:1};
    let committed=0;
    if(fail==="target")s.target=2;
    if(fail==="high")s.high=true;
    if(fail==="socket")s.client.socket={...s.socket};
    if(fail==="dropAck")s.dropAck=true;
    const run=()=>sendOrderEdge(s.client,s.socket,q,()=>fail!=="permit",()=>committed++);
    await assert.rejects(run());
    await assert.rejects(run());
    assert.deepEqual(s.writes,s.dropAck?[65280,0]:[]);
    assert.equal(committed,s.dropAck?1:0);
  }
});
test("Vorig bevestigd HR100 mag de nieuwe order niet bezetten",()=>{
  const r=new Receipts();
  for(let n=1;n<14;n++){
    const target=n<6?8:1;
    const raw={holding:[target,n],coilBits:Array(6).fill(false),discreteBits:[...Array(8).fill(false),true],
      input:[30,0,0,target,0,n]};
    r.poll(n*100,n*100+10,raw,{...decodeAutoRegisters(raw),matches:true,programState:2},1);
    if(target===8)assert.equal(r.target,undefined);
  }
  assert.equal(r.target,1);
});
