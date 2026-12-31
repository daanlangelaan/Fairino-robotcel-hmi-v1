// A selection has no Start semantics. The server owns the socket and the
// samples. An exchange may only be supplied by an existing, exclusive owner.
// The default N9 viewer, including a relay session, has no exchange.
import { randomUUID } from "node:crypto";
import { r36Program, r37Program, r37AllProgram, automaticProgram, validTarget, isR37, allowedSelection } from "./r36-product.mjs";
import { robotSampleLifetime } from "./heartbeat-status.mjs";
import { requireCondition as check } from "./m31-reader.mjs";

export function draftR36(program=r36Program) {
  return {profile:isR37(program)?"R3.7":"R3.6", source:"modbus", program, automatic:false,
    preparing:true, selectable:false, phase:"unknown", requested:null, reported:null,
    targetEcho:null, confirmed:null, hmiFresh:false, luaFresh:false};
}

export class R36Selection {
  #program; #channel; #now; #current; #offer; #exchange; #at; #last; #socket;
  #waitingAfter; #uncertain=false; #hmiChanged; #luaChanged;
  constructor(channel,current,clock=()=>performance.now(),program=r36Program) {
    if (![r36Program,r37Program,r37AllProgram,automaticProgram].includes(program)) throw Error("Onbekend productprogramma");
    this.#program=program;
    this.#channel=channel; this.#current=current; this.#now=clock;
  }
  invalidateOffer() {
    this.#offer=undefined;
    if(this.#exchange)this.#uncertain=true;
  }
  #context() {
    const x=this.#last, now=this.#now();
    if (!this.#channel || this.#uncertain || !x || !Number.isFinite(now) || !Number.isFinite(this.#at) ||
        !Number.isFinite(this.#hmiChanged) || !Number.isFinite(this.#luaChanged) ||
        now-this.#hmiChanged>=robotSampleLifetime || now-this.#luaChanged>=robotSampleLifetime || now<this.#at ||
        now-this.#at>=robotSampleLifetime || x.program!==this.#program ||
        x.programState!==2 || x.running!==false || x.glue!==false ||
        x.fault!==false || x.comms!==true || x.requested!==false || x.otherRequest!==false ||
        ![20,30,850].includes(x.state) || this.#current()!==true ||
        !this.#channel.valid(this.#socket)) return;
    return {sampleAt:this.#at, idle:true, current:true, program:this.#program,
      programState:2, fault:false, pending:false};
  }
  observe(at,data,socket) {
    if (this.#at!==undefined && (at<=this.#at || at-this.#at>=robotSampleLifetime ||
        socket!==this.#socket || data?.recipe!==this.#last?.recipe || data?.target!==this.#last?.target)) {
      this.#offer=undefined;
      if (this.#exchange && (at<=this.#at || at-this.#at>=robotSampleLifetime || socket!==this.#socket))
        this.#uncertain=true;
    }
    const valid=d=>d?.program===this.#program && d.programState===2 && d.comms===true &&
      d.fault===false && [d.hmi,d.lua].every(v=>Number.isInteger(v) && v>=0 && v<=65535);
    if (!valid(data) || !valid(this.#last) || !Number.isFinite(at) || !(at>this.#at) ||
        at-this.#at>=robotSampleLifetime || socket!==this.#socket) {
      this.#hmiChanged=this.#luaChanged=undefined;
    } else {
      if (data.hmi!==this.#last.hmi) this.#hmiChanged=at;
      if (data.lua!==this.#last.lua) this.#luaChanged=at;
    }
    this.#last=data; this.#at=at; this.#socket=socket;
    if (!this.#context()) {
      this.#offer=undefined;
      if (this.#exchange) this.#uncertain=true;
      return;
    }
    if (this.#exchange?.state!=="waiting" || at<=this.#waitingAfter) return;
    try {
      if (this.#exchange.observe(at,data)==="confirmed") this.#exchange=undefined;
    } catch { this.#uncertain=true; }
  }
  view() {
    if (!this.#context() || this.#exchange) {
      this.#offer=undefined;
      return {selectable:false, ...(this.#uncertain?{orderState:"uncertain"}:
        this.#exchange?{orderState:"waiting"}:{})};
    }
    const now=this.#now();
    if (!this.#offer || now-this.#offer.at>=20000 || now<this.#offer.at)
      this.#offer={ticket:randomUUID(),at:now};
    return {selectable:true,orderTicket:this.#offer.ticket};
  }
  async submit(body) {
    const old=this.#offer;
    const auto=this.#program===automaticProgram;
    check(body && Object.keys(body).sort().join(",")===(auto?"name,orderTicket,value":"name,orderTicket,product,value") &&
      body.name==="HMI_BATCH_TARGET" && (auto?validTarget(body.value):allowedSelection(this.#program,body.product,body.value)) &&
      old && old.ticket===body.orderTicket && this.view().orderTicket===old.ticket,
      "Productkeuze of bevestiging verlopen");
    this.#offer=undefined;
    const exchange=this.#channel.create(()=>this.#context());
    this.#exchange=exchange;
    this.#waitingAfter=Infinity;
    try {
      const state=await exchange.submit({...(auto?{}:{product:body.product}),target:body.value,confirmed:true});
      check(!this.#uncertain && state==="waiting" && this.#context(),
        "Geen geldige ontvangst van de productkeuze");
      this.#waitingAfter=this.#now();
    } catch(error) {
      if (exchange.state==="rejected" && !this.#uncertain) this.#exchange=undefined;
      else this.#uncertain=true;
      check(false,this.#uncertain ? "Verzending onzeker. Geen nieuwe opdracht of herhaling." :
        "Productkeuze geweigerd. "+error.message);
    }
  }
}
