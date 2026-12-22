import type {Model,Protocol} from "../src/data.ts"
import type {Evidence,Scenario,Suite} from "../src/verification.ts"

// Synthetic answer labels stand in for a frozen, versioned task bank. No external requests.
export function makeEvidence(model:Model,protocol:Protocol,scenario:Scenario,seed:number,suite?:Suite):Evidence{
  const labels=["A","B","C","D"]
  const variant=Array.from(model.alias).reduce((n,c)=>n+c.charCodeAt(0),0)
  const reference=suite?.comparison.length?suite.comparison.map(row=>row.target):Array.from({length:10},(_,i)=>labels[(variant*7+i*3+Math.floor(i/2))%4])
  const control=suite?.comparison.length?suite.comparison.map(row=>row.control):reference.map((x,i)=>labels[(labels.indexOf(x)+1+i%3)%4])
  const mixed=scenario==="mixed"
  const bad=scenario==="mismatch"
  const sparse=scenario==="sparse"
  const misses=Math.round(reference.length*3*(bad?.8:mixed?.37:(seed%4)/30))
  const trials=Array.from({length:sparse?1:3},(_,round)=>reference.map((right,i)=>{
    const index=(i*3+round+seed)%(3*reference.length)
    return index<misses?control[i]:right
  }))
  return {requested:model.alias,returned:bad?"other-model-preview":model.alias,protocol,
    baseline:sparse?"":suite?.baseline||"demo-"+model.id+"-v"+(suite?.number??1),reference,control,trials,
    formatOK:Array.from({length:(suite?.tasks.length??6)+trials.length*reference.length},(_,i)=>!bad||i%4!==0),
    streamOK:Array.from({length:(suite?.tasks.length??6)+trials.length*reference.length},(_,i)=>!mixed||i%5!==0),
    usageOK:Array.from({length:(suite?.tasks.length??6)+trials.length*reference.length},(_,i)=>!bad||i%3!==1),
    taskOK:Array.from({length:suite?.tasks.length??6},(_,i)=>[true,true,true,!bad,!mixed,seed%7!==5][i]??(i+seed)%6!==0)}
}
