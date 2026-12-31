// Socket-free stand-in for the controller. Only the test can substitute
// a file receiver. Exercise the installed transfer and order code.
import {EventEmitter} from "node:events";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {ModbusTcpClient} from "../HMI/hmi/modbus-client.mjs";
import {localProduction} from "../HMI/hmi/r37-local-production.mjs";
import {station} from "../HMI/hmi/r37-host/host/listen.mjs";
const bytes=file=>readFileSync(new URL("../HMI/hmi/r37-host/"+file,import.meta.url));
export function model(){
  const s={local:true,allow:true,programState:1,target:1,writes:[],calls:[],owner:{target:1},sends:0};
  const socket=Object.assign(new EventEmitter(),{remoteAddress:station.controller,remotePort:502,localAddress:station.host,
    readable:true,writable:true,destroyed:false});
  const client=new ModbusTcpClient({host:station.controller});
  const rpc={host:station.controller,port:20003,async getProgramState(){return s.programState;},
    async getRobotErrorCode(){return {mainCode:0,subCode:0};},
    async getLoadedProgram(){return "/fruser/R37_AUTO.lua";},
    async call(method,args){
      s.calls.push([method,args]);
      if(method==="ProgramRun")return 0;
      if(method==="GetSoftwareVersion")return [0,"FR5","V3.9.5","panel"];
      if(method==="PointTableDownload")assert.deepEqual(args,["point_table_R37_ALL_VM.db"]);
      else {assert.equal(method,"FileDownload");assert.deepEqual(args,[0,"R37_AUTO.lua"]);}
      return 0;
    }};
  const download=async(width,size)=>{
    const data=bytes(width===8?"point_table_R37_ALL_VM.db":"dist/R37_AUTO.lua");
    assert.equal(data.length,size);
    if(s.badFile)data[3]^=1;
    return data;
  };
  client.socket=socket;
  client.ensureConnected=async()=>client.socket;
  client.requestOnSocket=async(sock,pdu)=>{
    assert.equal(sock,socket);
    const code=pdu[0],value=pdu.readUInt16BE(3);
    const address=pdu.readUInt16BE(1);
    if(address===103){
      if(code===6){s.clock=value;if(s.high)s.ticksDuringStart++;return pdu;}
      assert.equal(code,3);
      return Buffer.from([3,2,s.clock>>8,s.clock&255]);
    }
    if(address===101 && code===6){s.heartbeat=value;return pdu;}
    if(address===100 && code===6){s.target=value;return pdu;}
    assert.equal(address,100);
    const words=xs=>Buffer.from([code,xs.length*2,...xs.flatMap(v=>[v>>8,v&255])]);
    if(code===1)return Buffer.from([1,1,+!!s.high]);
    if(code===3)return words([s.target,s.heartbeat??22]);
    if(code===2)return Buffer.from([2,2,s.complete?128:s.running?2:0,1]);
    if(code===4)return words([s.complete?850:s.running?40:30,0,s.complete?s.target:0,s.target,s.complete?s.target:0,s.lua??37]);
    assert.equal(code,5);
    assert.ok([0,65280].includes(value));
    s.writes.push(value);
    s.high=value!==0;
    if(s.high){
      s.sends++;
      s.onStart?.({orderId:s.owner.orderId,target:s.target});
      if(s.dropAck)throw Error("Geen antwoord");
    }
    return pdu;
  };
  const host=()=>({current:true,phase:"serving",lastFrame:{at:performance.now(),maxAgeMs:200,
    stopped:true,queue:0,fault:false,accepted:true,si0:0,si1:0,mode:s.mode??0,drives:1,
    tool:0,work:0,joints:[0,-90,105,0,15,-15]}});
  const mb=()=>({target:s.target,echo:s.target,comms:true,count:0,done:0,running:false,fault:false,
    softwareStop:false,otherRequest:false,requested:false,glue:false,complete:false,state:30,...(s.complete?{complete:true,state:850,count:s.target,done:s.target}:{}),...s.override});
  return Object.assign(s,{clock:0,ticksDuringStart:0,socket,client,rpc,download,
    send:(step,target=1)=>s.panel.submit({step,target,ticket:s.panel.view().ticket,confirmed:true},()=>true),
    runtime:()=>({client,rpc,host:s.bridge?s.bridge.view():host()}),
    transport:()=>({socket,programState:s.programState,at:performance.now(),mb:mb(),fault:false}),
    station(key,signal,transport,site){
      s.console=site.supervision;
      const source=localProduction(key,signal,transport,{...site,external:()=>s.conflict},download,async()=>performance.now());
      s.panel=source.orderPanel;
      return source;
    }});
}
