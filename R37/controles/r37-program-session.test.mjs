import test from "node:test";
import assert from "node:assert/strict";
import net from "node:net";
import {EventEmitter} from "node:events";
import {readFileSync} from "node:fs";
import {createR37ProgramSession} from "../HMI/hmi/r37-program-session.mjs";
import {startR37Host} from "../HMI/hmi/r37-host-bridge.mjs";

const manifest=JSON.parse(readFileSync(new URL("../HMI/hmi/r37-host/dist/manifest.json",import.meta.url)));
function rig(attach) {
  const custodian=new AbortController(),program=new AbortController();
  const stats={bind:0,unbind:0,revoke:0,attach:0,cancel:0,reads:0};
  const op={phase:"released",busy:false,counter:46,programControl:true};
  let callback,linked,resolve;
  const scope={fixture:false,session:"unit",signal:custodian.signal,program:manifest.program,
    programControl(){return op.programControl;},
    bindProgramRequest(fn){stats.bind++;callback=fn;return ()=>{stats.unbind++;};}};
  const owner={session:scope.session,signal:program.signal,revision:7,
    read(){stats.reads++;return proof;},
    revoke(){stats.revoke++;program.abort();}};
  const proof={session:scope.session,revision:owner.revision,at:0,program:manifest.program,
    programControl:true,loadedSha:manifest.bundleSha,tableName:manifest.tableName,tableSha:manifest.tableSha,
    masterVerified:true,slaveVerified:true,clockAddress:103,clockAlias:manifest.clockAlias,
    singleWriter:true,clockOwner:true,registerOwner:true,m31Current:true,socketId:0,timeoutMs:1800};
  const bridge={cancel(){stats.cancel++;},finished:new Promise(done=>{resolve=done;})};
  const params={scope,operation:()=>({...op,programControl:scope.programControl(op)}),
    attach(claim){linked=claim;stats.attach++;return attach ? attach(claim) : bridge;}};
  return {scope,proof,owner,op,custodian,program,stats,bridge,params,resolve,
    create:()=>createR37ProgramSession(params),call:()=>callback(owner),lease:()=>linked};
}

test("Koppeling is passief tot de proceslokale eigenaar één expliciete aanvraag doet",async()=>{
  const r=rig(),s=r.create();
  assert.equal(s.status().phase,"idle");
  assert.equal(s.bind(),true);
  assert.equal(s.bind(),false);
  assert.equal(r.create().bind(),false);
  assert.equal(s.status().phase,"bound");
  assert.equal(r.stats.attach,0);
  assert.equal(r.stats.reads,0);
  assert.equal(await r.call(),r.bridge);
  assert.equal(s.status().phase,"attached");
  assert.throws(r.call);
  await assert.rejects(s.request(r.owner));
  assert.equal(r.lease().read(),r.proof); // unmodified, no new permissions
  r.lease().revoke();
  r.resolve({phase:"closed"});
  await r.bridge.finished;
  assert.equal(s.status().phase,"closed");
  s.cancel();
  assert.throws(()=>r.lease().read());
  assert.deepEqual(r.stats,{bind:1,unbind:1,revoke:1,attach:1,cancel:1,reads:1});
});
test("Geen automatische registratie, vervanging, labprofiel of opwaardering van kastbediening",async()=>{
  for(const key of ["fixture","simulated","localWieland","powerOnly","n9Relay"]){
    const r=rig();
    r.scope[key]=true;
    const s=r.create();
    assert.equal(s.bind(),false);
    await assert.rejects(s.request(r.owner));
    assert.equal(r.stats.bind+r.stats.attach,0);
  }
  assert.equal(createR37ProgramSession({}).bind(),false);
  const a=rig();a.scope.bindProgramRequest=cb=>cb(a.owner);
  const during=a.create();
  assert.equal(during.bind(),false);
  assert.equal(a.stats.attach,0);
  const b=rig();b.scope.bindProgramRequest=()=>{};
  const noDetach=b.create();
  assert.equal(noDetach.bind(),false);
  await assert.rejects(noDetach.request(b.owner));
  const c=rig(),s=c.create();
  s.bind();
  c.custodian.abort();
  assert.equal(c.stats.unbind,1);
  assert.throws(c.call);
  assert.equal(c.stats.attach,0);
});
test("Onderbreking van eigenaar of N9 is definitief, ook als het signaal later terugkomt",async()=>{
  for(const change of [
    r=>r.custodian.abort(),r=>r.program.abort(),r=>r.op.counter++,r=>r.op.busy=true,
    r=>r.op.programControl=false,r=>r.op.phase="held",r=>r.scope.program="R2.lua",
    r=>r.owner.read=()=>r.proof,r=>r.owner.session="wissel",r=>r.owner.revision++,
    r=>r.scope.signal=new AbortController().signal,r=>r.scope.bindProgramRequest=()=>{}
  ]){
    const r=rig(),s=r.create();
    assert.equal(s.bind(),true);
    await r.call();
    change(r);
    assert.equal(s.observe(),false);
    Object.assign(r.op,{phase:"released",busy:false,counter:46,programControl:true});
    assert.equal(s.observe(),false);
    assert.throws(()=>r.lease().read());
    assert.equal(r.stats.revoke,1);
    assert.equal(r.stats.unbind,1);
    assert.equal(r.stats.cancel,1);
    await assert.rejects(s.request(r.owner));
  }
});
test("Intrekking tijdens opbouw en een dubbel verzoek openen geen tweede koppeling",async()=>{
  let complete;
  const r=rig(()=>new Promise(done=>{complete=done;}));
  delete r.scope.bindProgramRequest; // existing explicit export
  const s=r.create();
  assert.equal(s.bind(),false);
  const pending=s.request(r.owner);
  await assert.rejects(s.request(r.owner));
  r.custodian.abort();
  assert.equal(r.program.signal.aborted,true);
  complete(r.bridge);
  await assert.rejects(pending);
  assert.equal(r.stats.cancel,1);
  assert.equal(r.stats.attach,1);
  assert.equal(r.stats.revoke,1);
});
test("Geen overdracht bij ontbrekende N9-rechten, teller of eigen sessie",async()=>{
  for(const mutate of [r=>r.op.counter=null,r=>r.op.programControl=false,
    r=>r.owner.session="-",r=>r.owner.fixture=true,r=>r.owner.simulated=true]){
    const r=rig(),s=r.create();
    s.bind();
    mutate(r);
    await assert.rejects(r.call());
    assert.equal(r.stats.attach,0);
  }
});
test("Echte bridge met geheugenlistener weigert verkeerde identiteit en sluit bij Modbusverlies",async t=>{
  // The actual listener is replaced *before* any request. No Modbus calls,
  // connection, program load/start or command can occur in this test.
  let binds=0,closes=0,writes=0;
  t.mock.method(net,"createServer",()=>Object.assign(new EventEmitter(),{
    listen(options,done){binds++;this.listening=true;done();},
    close(){closes++;this.listening=false;}
  }));
  t.mock.method(net.Socket.prototype,"connect",()=>assert.fail("Geen TCP-verbinding toegestaan"));
  const c={host:"192.168.58.2",port:502,unitId:1,runExclusive(){writes++;throw Error("Geen opdrachten");},
    socket:Object.assign(new EventEmitter(),{localAddress:"192.168.58.20",remoteAddress:"192.168.58.2",
      remotePort:502,readable:true,writable:true,destroyed:false})};
  const link=owner=>startR37Host({client:c,owner,checkScope:()=>true});
  for(const patch of [{loadedSha:"incorrect"},{tableSha:"incorrect"},{program:"R2.lua"},
    {clockOwner:false},{masterVerified:false},{at:performance.now()-2200}]){
    const r=rig(link),s=r.create();
    Object.assign(r.proof,{socket:c.socket,at:performance.now()},patch);
    s.bind();
    await assert.rejects(r.call());
    assert.equal(s.status().phase,"refused");
    assert.equal(r.stats.revoke,1);
  }
  assert.equal(binds,0);
  const r=rig(link),s=r.create();
  Object.assign(r.proof,{socket:c.socket,at:performance.now()});
  s.bind();
  assert.equal(binds,0);
  const host=await r.call();
  assert.equal(binds,1);
  assert.equal(host.view().phase,"listening");
  assert.equal(host.view().current,false);
  c.socket.emit("end");
  const end=await host.finished;
  assert.equal(end.phase,"refused");
  assert.equal(s.status().phase,"refused");
  assert.equal(closes,1);
  assert.equal(writes,0);
  assert.equal(r.stats.revoke,1);
  assert.equal(r.stats.unbind,1);
  assert.throws(r.call);
});
