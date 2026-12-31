// Element model for the actual cell and operator render functions. No browser
// event dispatch or write channel. The IDs and cabinet buttons come from HTML.
import {readFileSync} from "node:fs";
import assert from "node:assert/strict";
import {n9Operations,N9Changes} from "../HMI/hmi/n9-operations.mjs";
import {bindOperatorView} from "../HMI/hmi/operator-view.mjs";
const html=readFileSync(new URL("../HMI/hmi/index.html",import.meta.url),"utf8");
const element=()=>({dataset:{},children:[],classList:{contains(){return false;},add(){},remove(){},toggle(){}},
  append(...items){items.forEach(item=>{item.parentNode=this;this.children.push(item);});},
  prepend(item){this.children.unshift(item);},replaceChildren(...items){this.children=[];this.append(...items);},
  before(marker){marker.parentNode=this.parentNode;},after(node){node.parentNode=this.parentNode;},
  addEventListener(){},setAttribute(){},textContent:"",value:"",disabled:false,hidden:false});
const ids=new Map([...html.matchAll(/\bid="([^"]+)"/g)].map(([,id])=>[id,{...element(),id}]));
const buttons=new Map([...html.matchAll(/<button[^>]*data-cabinet="(\w+)"[^>]*>/g)]
  .map(([tag,cabinet])=>[cabinet,{...element(),dataset:{cabinet},disabled:tag.includes("disabled"),hidden:tag.includes("hidden")}]));
const doc={hidden:false,getElementById:id=>ids.get(id),createElement:element,createComment:element,
  querySelectorAll:sel=>sel==="[data-cabinet]"?[...buttons.values()]:[],
  querySelector:sel=>buttons.get(sel.match(/data-cabinet="(\w+)"/)?.[1])};
export async function paneel(t){
  const old=globalThis.document;
  globalThis.document=doc;
  let latest;
  t.after(()=>{
    // Leave the screen as on a final disabled poll, cancelling offer timers.
    try{
      if(latest)renderCell({...latest,cell:{...latest.cell,enabled:false,wieland:{...latest.cell.wieland,connected:false}}});
    }finally{if(old)globalThis.document=old;else delete globalThis.document;}
  });
  const {renderCell}=await import("../HMI/hmi/cell-view.mjs");
  const render=bindOperatorView(doc),changes=new N9Changes();
  return (cell,action,enabled)=>{
    const snapshot={cell,mode:"modbus",connected:false,capturedAt:Date.now(),machine:{running:false},
      controller:{configuredProgram:"R37_AUTO.lua"},coils:Array.from({length:6},()=>({value:false})),
      discreteInputs:[],operations:{}};
    snapshot.n9=n9Operations(snapshot,changes);
    latest=snapshot;
    renderCell(snapshot);
    render(snapshot,"user");
    const button=buttons.get(action);
    assert.ok(button,"Knop ontbreekt · "+action);
    assert.equal(button.hidden,false,action+" verborgen");
    assert.equal(button.disabled,!enabled,action+" · "+ids.get("cellHint").textContent);
    assert.equal(ids.get("n9Panel").hidden,false);
    assert.equal(button.parentNode.id,({access:"panelDoor",lock:"panelDoor",newStart:"panelStart",
      releaseStop:"panelStop",reset:"panelReset",power:"panelPower",powerOff:"panelPowerOff"})[action]);
  };
}
