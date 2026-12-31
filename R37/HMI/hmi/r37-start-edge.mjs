// CO100 belongs to the same unit-1 connection and queue as HR100/101/103.
// No connect/reconnect, no automatic reset of a level we did not request.
import {readAutoRegisters,decodeAutoRegisters} from "./r37-modbus.mjs";
import {writeSingle,readBits} from "./modbus-client.mjs";
import {setTimeout as delay} from "node:timers/promises";
import {station} from "./r37-host/host/listen.mjs";
const spent=new WeakSet();
const check=(v,why)=>{if(!v)throw Error(why);};
export async function sendOrderEdge(client,socket,q,authorize,commit){
  const at=performance.now();
  function same(){
    return client.unitId===1 && client.socket===socket && client.host===station.controller &&
      client.port===502 && socket?.remoteAddress===station.controller && socket.remotePort===502 &&
      socket.localAddress===station.host && !socket.destroyed && socket.readable && socket.writable;
  }
  function guard(){
    check(same() && !q.signal.aborted && performance.now()-at<1300 &&
      q.current()===true && authorize()===true,"Bevestiging, aansluiting of order vervallen");
  }
  guard();
  check(!spent.has(q.signal),"Deze order is al gebruikt");
  spent.add(q.signal);
  let raised=false;
  try{
    await client.runExclusive(async raw=>{
      guard();
      const ask=async pdu=>{guard();const reply=await raw(pdu);guard();return reply;};
      const image=decodeAutoRegisters(await readAutoRegisters(ask));
      check(image.target===q.target && image.echo===q.target && image.comms && !image.fault &&
        image.state===30 && image.done===0 && image.count===0 && !image.glue && !image.running &&
        !image.otherRequest && !image.requested && !image.complete,"FR5 nog niet gereed voor de gekozen order");
      guard();
      await writeSingle(pdu=>{
        guard();
        commit();
        raised=true;
        return raw(pdu);
      },5,100,0xff00);
      check(same() && (await readBits(raw,1,100,1))[0]===true,"CO100 hoog onbevestigd");
    },socket);
    // Lua paces its 50 ms scanner on HR103. Release the queue during
    // the pulse so the same connection can advance that clock.
    await delay(120,undefined,{signal:q.signal});
  }finally{
    if(raised){
      await client.runExclusive(async raw=>{
        check(same(),"CO100 onzeker na verbindingsverlies");
        await writeSingle(raw,5,100,0);
        check(same() && (await readBits(raw,1,100,1))[0]===false,"CO100 laag onbevestigd");
      },socket);
    }
  }
  check(!q.signal.aborted && same() && performance.now()-at<1450,
    "Startuitwisseling onbevestigd. Geen automatische herhaling.");
  return {sent:true,ticket:q.ticket,orderId:q.orderId};
}
