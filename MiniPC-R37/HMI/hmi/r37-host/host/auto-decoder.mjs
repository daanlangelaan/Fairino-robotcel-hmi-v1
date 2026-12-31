export function decodeAutoRegisters({coilBits:c,holding:h,discreteBits:d,input:i}) {
  const bank=(v,n,ok)=>Array.isArray(v)&&v.length===n&&Array.from(v).every(ok);
  const bit=x=>typeof x==="boolean";
  const word=x=>Number.isInteger(x)&&x>=0&&x<=65535;
  if(!bank(c,6,bit)||!bank(h,2,word)||!bank(d,9,bit)||!bank(i,6,word))
    throw Error("Onvolledige R37_AUTO-meting");
  return {heartbeat:i[5],observedInputs:[...i],hmi:h[1],lua:i[5],target:h[0],
    echo:i[3],done:i[4],count:i[2],complete:d[7],requested:c[2],softwareStop:c[5],
    otherRequest:c.some((v,n)=>n!==2&&v),glue:d[4],running:d[1],comms:d[8],state:i[0],
    fault:d[2]||i[1]!==0};
}
