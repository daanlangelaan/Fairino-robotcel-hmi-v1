// Only the existing single client may carry HR100/101 (legacy also HR102). This module cannot
// connect, load a program, pulse a coil, create a grant or authorize motion.
import {readBits,readRegisters,writeSingle} from "./modbus-client.mjs";
import {R36Receipt,orderRegisters,r36Program,r37Program,r37AllProgram,r37FirstProgram,automaticProgram,QuantityReceipt,validTarget} from "./r36-product.mjs";
import {robotSampleLifetime} from "./heartbeat-status.mjs";

const check = (v,reason)=>{if(!v) throw new Error(reason);};
const attempts = new WeakMap();
const reply = Buffer.from([16,0,100,0,3]);
function packet(target,hb,recipe) {
  const pdu=Buffer.alloc(12);
  reply.copy(pdu);
  pdu[5]=6;
  for (const [i,n] of [target,hb,recipe].entries()) pdu.writeUInt16BE(n,6+2*i);
  return pdu;
}

class Exchange {
  #session;
  #client; #socket; #check; #clock;
  #state="new"; #receipt; #program;
  #order; #prior; #sent; #finished; #latest;
  constructor({client,context,clock=()=>performance.now(),program=r36Program},session) {
    this.#session=session;
    this.#program=program;
    this.#receipt=program===automaticProgram?new QuantityReceipt():new R36Receipt(program);
    this.#client=client;
    this.#socket=client.socket;
    this.#check=context;
    this.#clock=clock;
  }
  get state(){return this.#state;}
  #fail(error) {
    this.#state=this.#sent===undefined ? "rejected" : "uncertain";
    if(this.#state==="uncertain")this.#session?.cancel();
    throw error;
  }
  #guard() {
    const s=this.#socket, client=this.#client;
    if(this.#session)this.#session.check(s);
    else check(client.host==="127.0.0.1" && s?.remoteAddress==="127.0.0.1" && s.localAddress==="127.0.0.1"
      && s===client.socket && !s.destroyed && s.writable, "Geen ononderbroken loopbacksessie");
    const c=this.#check();
    const age=this.#clock()-c?.sampleAt;
    check((this.#session || (c?.fixture===true && c.singleWriter===true)) && c?.idle===true && c.current===true &&
      c.program===this.#program && c.programState===2 && c.fault===false && c.pending===false &&
      Number.isFinite(c.sampleAt) && age>=0 && age<robotSampleLifetime,
      "Geen actuele, exclusieve en vrije ordercontext");
  }
  async submit({product,target,confirmed}) {
    check(this.#state==="new","Poging al verbruikt");
    this.#state="checking";
    const began=this.#clock();
    const valid=()=>{
      this.#guard();
      const elapsed=this.#clock()-began;
      check(elapsed>=0 && elapsed<robotSampleLifetime,"Verlopen aanvraag");
    };
    try {
      const auto=this.#program===automaticProgram;
      const order=auto?(this.#session && product===undefined && validTarget(target)
        ?{HMI_BATCH_TARGET:target}:null):orderRegisters(product,target);
      check(order && confirmed===true && (this.#program!==r37Program || (product==="F1V1" && target===1)),"Ongeldige of onbevestigde order");
      valid();
      check(!attempts.has(this.#client),"Andere of onzekere poging");
      attempts.set(this.#client,this);
      this.#order=order;
      await this.#client.runExclusive(async request=>{
        valid();
        const controls=await readBits(request,1,100,6);
        valid();
        const di=await readBits(request,2,100,9);
        valid();
        const ir=await readRegisters(request,4,100,auto?6:7);
        valid();
        check(!controls.some(Boolean) && di[8] && !di[1] && !di[2] && !di[4] &&
          [20,30,850].includes(ir[0]) && ir[1]===0 && ir[2]===ir[4] &&
          (di[7] ? ir[0]===850 && ir[4]>0 : ir[4]===0 && ir[0]!==850),"Geen rustbeeld");
        // No other operation, including the periodic HR101 update, may
        // interleave this read, the single FC16 and its FC03 readback.
        const [prevTarget,hb,prevRecipe]=await readRegisters(request,3,100,auto?2:3);
        valid();
        check(prevTarget!==target || prevRecipe!==order.HMI_RECIPE,"Ongewijzigde order");
        check(auto?(ir[3]===0 || ir[3]===prevTarget):
          ir[6]===0 || (ir[6]===prevRecipe && ir[3]===prevTarget),"Onverwachte bestaande echo");
        this.#session?.checkBeat(hb,prevTarget,prevRecipe);
        this.#prior={hmi:hb,lua:ir[5]};
        this.#state="sending";
        this.#sent=this.#clock();
        if(auto)await writeSingle(request,6,100,target);
        else check((await request(packet(target,hb,order.HMI_RECIPE))).equals(reply),"Onjuiste FC16-bevestiging");
        valid();
        const values=await readRegisters(request,3,100,auto?2:3);
        valid();
        check(values[0]===target && values[1]===hb && values[2]===order.HMI_RECIPE,"Afwijkende HR-teruglezing");
        this.#session?.committed(target,order.HMI_RECIPE);
        this.#latest=this.#finished=this.#clock();
      });
      valid();
      this.#state="waiting";
      return this.#state;
    } catch (e) {
      if (this.#sent===undefined && attempts.get(this.#client)===this) attempts.delete(this.#client);
      this.#fail(e);
    }
  }
  // Existing HMI polls only. A timeout is terminal. Transport receipt and
  // HR readback are never an acceptance or a production/Start permission.
  observe(at,data) {
    check(this.#state==="waiting","Geen lopend verzoek");
    try {
      this.#guard();
      const now=this.#clock();
      check(now>=at && at>this.#latest && now-at<robotSampleLifetime &&
        at-this.#latest<robotSampleLifetime && now-this.#finished<5000,"Ontbrekende of late ontvangst");
      this.#latest=at;
      check(data?.program===this.#program && data.programState===2 && data.comms===true &&
        data.fault===false && data.running===false && data.requested===false && data.otherRequest===false &&
        data.glue===false && data.recipe===this.#order.HMI_RECIPE && data.target===this.#order.HMI_BATCH_TARGET &&
        data.done===0 && (this.#program===automaticProgram ?
          data.active===undefined && (data.echo===0 || data.echo===data.target) :
          (data.active===0 && data.echo===0) ||
          (data.active===data.recipe && data.echo===data.target)), "Onverwachte ontvangst");
      this.#receipt.observe(at,data);
      const ack=this.#program===r37AllProgram || this.#program===r37Program || this.#program===automaticProgram
        ? this.#receipt.status(now,robotSampleLifetime,robotSampleLifetime)
        : this.#receipt.status(now,5000,30000);
      check(["waiting","confirmed"].includes(ack.phase),"Ongeldige hartslag of meting");
      if (ack.confirmed && data.hmi!==this.#prior.hmi && data.lua!==this.#prior.lua) {
        this.#state="confirmed";
        attempts.delete(this.#client);
      }
      return this.#state;
    } catch (e) { this.#fail(e); }
  }
}

// Preserve the legacy isolated adapter without lifting its socket checks.
export class R36OrderTrial extends Exchange {
  constructor(options){super(options);}
}
import {claimResource} from "./r37-continuation.mjs";
const writers=new WeakMap();
// lease.read must originate at a trusted, current local owner, not a browser,
// a request flag or a Modbus bit. The installed diagnostic service has none.
export function r37Writer(client,lease,clock=()=>performance.now()){
  const {signal,session,program,revision}=lease??{};
  const first=program===r37FirstProgram;
  const auto=program===automaticProgram;
  const readImage=async request=>{
    if(!first)return readRegisters(request,3,100,auto?2:3);
    const [beat]=await readRegisters(request,3,101,1);
    return [undefined,beat,undefined];
  };
  check(client?.unitId===1 && typeof client.runExclusive==="function" &&
    signal instanceof AbortSignal && !signal.aborted && typeof lease.read==="function" &&
    (program===r37AllProgram || first || auto) && typeof session==="string" && session.trim() &&
    Number.isSafeInteger(revision) && revision>=0,"Onafhankelijke R37-schrijfsessie ontbreekt");
  check(claimResource(writers,client,signal),"Onafhankelijke R37-schrijfsessie ontbreekt");
  let socket,lastAt,lastBeat,proofAt,quantity,recipe,stopped=false,pending=false;
  function cancel(){stopped=true;}
  signal.addEventListener("abort",cancel,{once:true});
  function assertCurrent(s){
    try {
      check(!stopped && !signal.aborted && s && s===socket && client.socket===socket &&
        socket.writable && !socket.destroyed && client.unitId===1,"Schrijfsessie verbroken");
      const p=lease.read(),now=clock();
      check(!signal.aborted && p?.session===session && p.revision===revision &&
        p.singleWriter===true && p.registerOwner===true && p.program===program &&
        p.programState===2 && p.fault===false && p.socket===socket &&
        Number.isFinite(p.at) && p.at>=0 && now>=p.at && now-p.at<robotSampleLifetime &&
        (proofAt===undefined || p.at>=proofAt && p.at-proofAt<robotSampleLifetime) &&
        (lastAt===undefined || now>=lastAt && now-lastAt<robotSampleLifetime),
        "R37-schrijfbewijs verlopen of ingetrokken");
      proofAt=p.at;
    } catch(e){cancel();throw e;}
  }
  function committed(q,r){quantity=q;recipe=r;}
  function checkBeat(h,q,r){
    if(q!==quantity || r!==recipe){cancel();throw Error(auto?"HR100 buiten de order gewijzigd":"HR100 of HR102 buiten de order gewijzigd");}
    if(lastBeat===undefined || h!==lastBeat){cancel();throw Error("HR101 door andere schrijver gewijzigd");}
  }
  return Object.freeze({
    cancel,get closed(){return stopped;},
    valid(s) {
      if(!socket || lastBeat===undefined || stopped)return false;
      try{assertCurrent(s);return true;}catch{return false;}
    },
    create(context){
      check(!first,"Losse proef heeft alleen HR101");
      assertCurrent(socket);
      return new Exchange({client,context,clock,program},{check:assertCurrent,checkBeat,cancel,committed});
    },
    async tick(){
      if(stopped || pending || (!socket && !client.socket))return false;
      socket??=client.socket;
      pending=true;
      const began=clock();
      const guard=()=>{
        assertCurrent(socket);
        const t=clock();
        check(Number.isFinite(t) && t>=began && t-began<robotSampleLifetime,"HR101 te laat");
      };
      try {
        guard();
        await client.runExclusive(async request=>{
          guard();
          const before=await readImage(request);
          guard();
          if(lastBeat!==undefined)checkBeat(before[1],before[0],before[2]);
          const next=(before[1]+1)&65535;
          await writeSingle(request,6,101,next);
          guard();
          const after=await readImage(request);
          guard();
          check(after[1]===next && before[0]===after[0] && before[2]===after[2],
            "HR101 of order niet bevestigd");
          committed(before[0],before[2]);
          lastBeat=next;
          lastAt=began;
        });
        return true;
      } catch(e){cancel();throw e;}
      finally{pending=false;}
    }
  });
}

// The normal service and the isolated integration test consume the same
// combined FC04/RPC snapshot. Only an independent owner can supply a lease.
// Neither the presence of seven words nor a program name creates one.
export function r37RegisterPath(client,lease,clock=()=>performance.now(),program=r37AllProgram){
  const first=program===r37FirstProgram;
  const auto=program===automaticProgram;
  check((first || program===r37AllProgram || auto) && (!lease || lease.program===program),"Verkeerd R3.7-registerprofiel");
  let current,previous,changed,edge=false;
  function fresh(){
    const t=clock();
    return edge && !!current && current.socket===client.socket && !client.socket.destroyed &&
      client.socket.writable && t>=current.at && t-current.at<robotSampleLifetime &&
      t>=changed && t-changed<robotSampleLifetime;
  }
  const link=lease && r37Writer(client,{...lease,read(){
    const p=lease.read();
    if(!fresh() || !p || p.socket!==current.socket || p.program!==program ||
       (Object.hasOwn(p,"programState") && p.programState!==current.state) ||
       (Object.hasOwn(p,"fault") && p.fault!==current.fault) ||
       !Number.isFinite(p.at) || p.at>clock() || clock()-p.at>=robotSampleLifetime)return;
    return {...p,at:Math.min(p.at,current.at),programState:current.state,fault:current.fault};
  }},clock);
  return Object.freeze({
    channel:link && Object.freeze({
      valid:link.valid,create:link.create,cancel:link.cancel,
      async tick(){
        // A first IR105 value can have survived an earlier program. No HR101
        // until a different counter is seen on this uninterrupted socket.
        if (link.closed || previous===undefined) return false;
        if (!edge) {
          const t=clock();
          if (!current || t<current.at || !(t-changed<robotSampleLifetime) ||
              current.socket!==client.socket || !current.socket.writable || current.socket.destroyed)
            link.cancel();
          return false;
        }
        if (!fresh()) { link.cancel(); return false; }
        return link.tick();
      }
    }),
    observe(at,sample,socket){
      const t=clock(),v=sample?.observedInputs;
      const ok=Number.isFinite(t) && Number.isFinite(at) && t>=at && t-at<robotSampleLifetime &&
        socket && socket===client.socket && socket.writable && !socket.destroyed &&
        sample?.program===program && sample.programState===2 &&
        sample.fault===false && sample.softwareStop===false && Array.isArray(v) && v.length===(first||auto?6:7) &&
        Array.from(v).every(n=>Number.isInteger(n) && n>=0 && n<=65535) &&
        v[0]===sample.state && v[1]===0 && v[5]===sample.lua &&
        (first ? [20,30,40].includes(v[0]) : v[2]===sample.count && v[3]===sample.echo &&
          v[4]===sample.done && v[6]===sample.active && (!auto || sample.recipe===undefined));
      if(!ok || (current && (at<=current.at || at-current.at>=robotSampleLifetime ||
          socket!==current.socket || at-changed>=robotSampleLifetime))){
        link?.cancel();
        current=undefined;
        edge=false;
        previous=at;
        return;
      }
      if (!current) { edge=false; changed=at; }
      else if (current.beat!==sample.lua) { edge=true; changed=at; }
      current={at,socket,state:sample.programState,beat:sample.lua,fault:sample.fault};
      previous=at;
    },
    view(){
      return {interpreterCurrent:fresh(),owner:!!link && !link.closed,
        active:!!link && link.valid(client.socket),canStart:false};
    }
  });
}
