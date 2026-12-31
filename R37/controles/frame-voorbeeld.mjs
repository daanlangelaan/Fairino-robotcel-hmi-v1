// Synthetic FR5 status pairs for the isolated N9 ordinary-stop fixture only.
let counter=253;

function frame(id,active) {
  const b=Buffer.alloc(1236);
  b.writeUInt16LE(0x5a5a); b[2]=id;
  b.writeUInt16LE(1229,3);
  b[5]=b[6]=b[15]=b[550]=1;
  b[564]=b[565]=Number(active);
  b.writeUInt16LE(b.reduce((a,v)=>a+v,0)&65535,1234);
  return b;
}

export function stopFrames(siActive) {
  if (typeof siActive!=="boolean") throw new TypeError("Expected boolean SI stop state");
  const pair=[frame(counter,siActive),frame((counter+1)&255,siActive)];
  counter=(counter+2)&255;
  return pair;
}
