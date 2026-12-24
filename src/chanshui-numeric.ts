// Derived from Chanshui internal/fingerprint/{attr,feature,local}.go (MIT).
// Browser and server use these same features, calibration and candidate ordering.
import type {NumericBank} from "../server/fingerprint/schema.ts"
import type {NumericCandidate} from "./fingerprint-types.ts"

function parseNumericRuns(text:string,splitColon:boolean){
  const separator=splitColon?/[\p{L}:：]/u:/\p{L}/u
  const runs:number[][]=[]
  let current:number[]=[],end=0
  for(const match of text.matchAll(/[0-9]+/g)){
    if(current.length&&separator.test(text.slice(end,match.index))){runs.push(current);current=[]}
    const value=Number(match[0])
    if(Number.isSafeInteger(value)&&value>=1&&value<=355)current.push(value)
    end=match.index+match[0].length
  }
  if(current.length)runs.push(current)
  return runs
}
export function parseNumbers(text:string):number[]{
  return parseNumericRuns(text,false).reduce<number[]>((best,run)=>run.length>best.length?run:best,[])
}
// Attribution uses the longest run. Cyclic replay needs the whole list, even
// when an introductory count or a spelled-out word separates its segments.
export function parseNumericReply(text:string){
  const numbers=parseNumbers(text)
  const bodyNumbers=parseNumericRuns(text,true).filter(run=>run.length>=4).flat()
  if(!bodyNumbers.length||bodyNumbers.length===numbers.length&&bodyNumbers.every((n,i)=>n===numbers[i]))return {numbers}
  return {numbers,bodyNumbers}
}
function dot(a:number[],b:number[]){return a.reduce((sum,value,i)=>sum+value*b[i],0)}
function unit(a:number[]){const norm=Math.max(Math.sqrt(dot(a,a)),1e-12);return a.map(value=>value/norm)}
function standardize(v:number[],mean:number[],scale:number[]){return v.map((value,i)=>(value-mean[i])/(scale[i]||1))}
function zscore(v:number[]){
  const mean=v.reduce((sum,value)=>sum+value,0)/v.length
  const std=Math.sqrt(v.reduce((sum,value)=>sum+(value-mean)**2,0)/v.length)||1
  return v.map(value=>(value-mean)/std)
}
function project(v:number[],basis:number[][]){
  const result=[...v]
  for(const row of basis){if(!dot(row,row))continue;const coefficient=dot(v,row);for(let i=0;i<result.length;i++)result[i]-=coefficient*row[i]}
  return result
}
export function numberCounts(numbers:number[]){
  const counts=Array<number>(355).fill(0)
  for(const value of numbers)if(Number.isInteger(value)&&value>=1&&value<=355)counts[value-1]++
  return counts
}
export function hellingerFeature(counts:number[]){
  const sum=counts.reduce((a,b)=>a+b,0)+.5*counts.length
  return counts.map(value=>Math.sqrt((value+.5)/sum))
}
export function orderedFeature(numbers:number[]){
  const result=Array<number>(74).fill(0)
  let position=0
  for(let block=0;block<4;block++){
    const size=Math.floor(numbers.length/4)+(block<numbers.length%4?1:0)
    for(const value of numbers.slice(position,position+size))result[block*16+Math.floor((value-1)*16/355)]++
    for(let i=0;i<16;i++)result[block*16+i]=Math.sqrt((result[block*16+i]+.5)/(size+8))
    position+=size
  }
  for(const value of numbers)result[64+value%10]++
  for(let i=64;i<74;i++)result[i]=Math.sqrt((result[i]+.5)/(numbers.length+5))
  return result
}
export function scoreNumbers(numbers:number[],bank:NumericBank){
  const {hellinger:h,ordered_blocks:o}=bank.robust
  const hp=unit(project(standardize(hellingerFeature(numberCounts(numbers)),h.feature_mean,h.feature_scale),h.nuisance_basis))
  const hell=zscore(h.centroids.map(center=>dot(hp,center)))
  const standardized=standardize(orderedFeature(numbers),o.feature_mean,o.feature_scale)
  const normal=unit(standardized),projected=unit(project(standardized,o.nuisance_basis))
  const template=zscore(bank.models.map((_,i)=>o.environment_centroids.length?Math.max(...o.environment_centroids.map(env=>dot(normal,env[i]))):0))
  const nuisance=zscore(o.centroids.map(center=>dot(projected,center)))
  const ordered=zscore(template.map((value,i)=>(value+nuisance[i])*.5))
  return hell.map((value,i)=>(1-o.weight)*value+o.weight*ordered[i])
}
export function softmax(scores:number[],beta:number){
  const max=Math.max(...scores),values=scores.map(value=>Math.exp(beta*(value-max))),sum=values.reduce((a,b)=>a+b,0)
  return values.map(value=>value/sum)
}
export function distributionSimilarity(a:number[],b:number[]){
  const sa=a.reduce((x,y)=>x+y,0),sb=b.reduce((x,y)=>x+y,0)
  if(!sa||!sb)return 0
  let divergence=0
  for(let i=0;i<a.length;i++){
    const pa=a[i]/sa,pb=(b[i]+.5)/(sb+.5*b.length),mean=(pa+pb)*.5
    if(pa>0)divergence+=.5*pa*Math.log2(pa/mean)
    if(pb>0)divergence+=.5*pb*Math.log2(pb/mean)
  }
  return Math.max(0,Math.min(1,1-Math.sqrt(Math.max(0,divergence))))
}

export function numericMinimum(requested:number,bankMinimum=80){
  return Math.max(bankMinimum,Math.ceil(requested*.55))
}

export function rankNumbers(rows:number[][],bank:NumericBank,claimed=new Set<string>()){
  const scores=rows.map(numbers=>scoreNumbers(numbers,bank))
  const counts=Array<number>(355).fill(0)
  for(const values of rows)for(const value of values)counts[value-1]++
  const individual=scores.map(score=>{
    const weights=softmax(score,bank.calibration["1"].beta)
    const winner=weights.indexOf(Math.max(...weights))
    return {topModel:bank.models[winner].id,topWeight:weights[winner]}
  })
  const averages=bank.models.map((_,i)=>scores.length?scores.reduce((sum,score)=>sum+score[i],0)/scores.length:0)
  const weights=scores.length?softmax(averages,bank.calibration[String(Math.min(3,scores.length)) as "1"|"2"|"3"].beta):bank.models.map(()=>0)
  const candidates:NumericCandidate[]=bank.models.map((model,i)=>({
    id:model.id,label:model.display_name,family:model.family,familyName:model.family_name,weight:weights[i],
    similarity:distributionSimilarity(counts,model.counts),score:averages[i],claimed:claimed.has(model.id)
  })).sort((a,b)=>b.weight-a.weight||(a.id<b.id?-1:a.id>b.id?1:0))
  const families=new Map<string,number>()
  for(const [i,model] of bank.models.entries())families.set(model.family,(families.get(model.family)??0)+weights[i])
  let family=candidates[0].family
  for(const [name,weight] of families)if(weight>families.get(family)!)family=name
  return {candidates,individual,family,familyWeight:families.get(family)!}
}

// Used at import time only. Chanshui merges its additional public samples
// into the generated centroids before it starts comparing any responses.
type ExtraReference=Pick<NumericBank["models"][number],"id"|"family"|"family_name"|"display_name">&{aliases?:string[]|null,samples:number[][]}
export function mergeReference(bank:NumericBank,ref:ExtraReference){
  if(!ref.id||ref.samples.length<30)throw Error("Insufficient reference replies")
  const {hellinger:h,ordered_blocks:o}=bank.robust
  const counts=Array<number>(355).fill(0),hc=counts.slice(),oc=Array<number>(74).fill(0),ec=oc.slice()
  const add=(acc:number[],values:number[])=>values.forEach((v,i)=>acc[i]+=v)
  for(const nums of ref.samples){
    if(nums.length<bank.minimum_valid_numbers||nums.some(n=>!Number.isInteger(n)||n<1||n>355))throw Error("Invalid reference reply")
    const row=numberCounts(nums)
    add(counts,row)
    add(hc,unit(project(standardize(hellingerFeature(row),h.feature_mean,h.feature_scale),h.nuisance_basis)))
    const ordered=standardize(orderedFeature(nums),o.feature_mean,o.feature_scale)
    add(oc,unit(project(ordered,o.nuisance_basis)))
    add(ec,unit(ordered))
  }
  const existing=bank.models.findIndex(m=>m.id===ref.id||ref.aliases?.includes(m.id))
  const index=existing<0?bank.models.length:existing
  bank.models[index]={id:ref.id,display_name:ref.display_name||ref.id,family:ref.family,family_name:ref.family_name,
    counts,aliases:ref.aliases??undefined,reference_samples:ref.samples.length}
  bank.robust.model_order[index]=ref.id
  h.centroids[index]=unit(hc)
  o.centroids[index]=unit(oc)
  for(const env of o.environment_centroids)env[index]=unit(ec)
}
