import {readFile,writeFile} from "node:fs/promises";
import {createModel} from "../dist/similarity.mjs";
import {predict} from "../dist/combine.mjs";
import original from "../dist/weights.mjs";
const read = async path => JSON.parse(await readFile(new URL(path,import.meta.url),"utf8"));
const model = createModel(id=>read("../dist/data/"+id+".json"),id=>read("../dist/data/context/"+id+".json"));
const rows = await Promise.all((await read("./calibration.json")).map(async ([a,b,target])=>{
  const result = await model.compareMeaning(a,b);
  if(result.status !== "ok") throw Error(a+" "+b);
  return {...result,target};
}));
const test = rows.slice(0,150);
const train = rows.slice(150);
const weights = Object.fromEntries(Object.keys(original).map(key=>[key,key==="base"?100:0]));
function error(rows,original=false){
  let total=0;
  for(const row of rows){
    const estimate=original || row.source==="glove" ? row.baseScore : predict(Object.fromEntries(Object.keys(weights).map(key=>[key,row.signals[key]])),weights);
    total+=Math.abs(Math.max(row.sharedMeaning?92:0,estimate)-row.target);
  }
  return total/rows.length;
}
// Coordinate descent accepts improvements on training data only.
for(const step of [16,8,4,2,1,0.5,0.25]){
  let improved=true;
  while(improved){
    improved=false;
    for(const key of Object.keys(weights)){
      let best=weights[key], loss=error(train);
      const start=best;
      for(const direction of [-1,1]){
        weights[key]=start+direction*step;
        const candidate=error(train);
        if(candidate<loss-1e-8){
          best=weights[key];
          loss=candidate;
          improved=true;
        }
      }
      weights[key]=best;
    }
  }
}
console.log({training:train.length,heldOut:test.length,previous:error(test,true),updated:error(test),weights});
await writeFile(new URL("../dist/weights.mjs",import.meta.url),"export default "+JSON.stringify(weights,null,2)+";\n");
