import {chanshuiRules,modelFamily} from "./chanshui-family.ts"
import type {Assessment} from "./verification.ts"
import type {NumericEvidence} from "./fingerprint-types.ts"
// Chanshui 339216d6, internal/api/run.go and internal/integrity/{family,total}.go.
// Attribution thresholds are separate from the points awarded for a measured target.
export function fingerprintDecision(used:number,topWeight:number,claimed:boolean,knownFamily=true){
  const eligible=used>=3&&knownFamily
  const match=eligible&&claimed&&topWeight>=.6
  const conflict=eligible&&!claimed&&topWeight>=.999
  const suspicious=eligible&&!claimed&&topWeight>=.6&&!conflict
  return {match,conflict,suspicious,points:eligible&&!conflict?10:0}
}

export const sectionWeights={
  fingerprint:36,iq:24,vision:15,injection:0,tools:10,web:8,thinking:7,cache:5,
  strictness:8,deep:10,forcecache:5,deepseek_official:10,kimi_kvv:10,gpt_official:10
} as const
export type SectionKey=keyof typeof sectionWeights
export type ScorePart={key:SectionKey,name:string,points:number,maxPoints:number,known:boolean,applicable?:boolean,weight?:number,note?:string}

export type TargetWeightEvidence=Pick<NumericEvidence,"claimedReferences"|"targetWeight"|"usedSamples"|"minimumSamples"|"replay">

// A relative weight is evidence about the selected model, not the best competing model.
export function fingerprintPercent(weight:number|null){
  return weight!==null&&Number.isFinite(weight)&&weight>=0&&weight<=1?Math.round(weight*100):null
}

// Shared by new assessments and read-only projections of reproducible legacy reports.
// Never turn a replay, substitution, or a missing target reference into earned points.
export function applyTargetWeight(parts:ScorePart[],numeric?:TargetWeightEvidence){
  if(!Array.isArray(numeric?.claimedReferences)||!numeric.claimedReferences.length||numeric.replay?.length)return false
  const minimum=numeric.minimumSamples??3
  if(!Number.isInteger(minimum)||minimum<1||!Number.isInteger(numeric.usedSamples)||numeric.usedSamples<Math.max(3,minimum))return false
  const points=fingerprintPercent(numeric.targetWeight)
  if(points===null)return false
  const fingerprint=parts.find(part=>part.key==="fingerprint"&&part.known&&part.applicable!==false)
  if(!fingerprint||fingerprint.points<=0||fingerprint.points!==fingerprint.maxPoints)return false
  fingerprint.points=points
  fingerprint.maxPoints=100
  return true
}

// Largest remainders first, ties by descending raw weight then original order.
// Per-part contributions are truncated just like Go integer division.
export function composeScore(parts:ScorePart[],rules:"current"|"legacy"="current"){
  const order=Object.keys(sectionWeights)
  // Extra inputs are observations. Reproduce the old allocation only to verify saved scores.
  const active=parts.filter(p=>p.applicable!==false&&(rules==="legacy"||p.key!=="injection")).sort((a,b)=>order.indexOf(a.key)-order.indexOf(b.key))
  const weights=active.map(p=>p.weight&&p.weight>0?p.weight:p.key==="injection"?13:sectionWeights[p.key])
  const sum=weights.reduce<number>((a,b)=>a+b,0)
  const exact=weights.map(w=>w*100/sum)
  const coefficients=exact.map(x=>Math.floor(x+1e-9))
  const rest=exact.map((v,i)=>({i,fraction:v-coefficients[i],weight:weights[i]}))
    .sort((a,b)=>b.fraction-a.fraction||b.weight-a.weight||a.i-b.i)
  const missing=100-coefficients.reduce((a,b)=>a+b,0)
  for(const row of rest.slice(0,missing))coefficients[row.i]++
  const items=active.map((part,i)=>{
    const max=coefficients[i],denominator=Math.max(1,part.maxPoints)
    const points=part.known?Math.floor(max*Math.min(denominator,Math.max(0,part.points))/denominator):0
    return {key:part.key,name:part.name,max,points,note:part.note??"",known:part.known,rawPoints:part.points,rawMax:denominator,weight:weights[i]}
  })
  return {score:items.reduce((sum,row)=>sum+row.points,0),items}
}

// Older reports stored the initial points and final allocation but no raw
// weights. Only explain a pinned rule when it reproduces every saved value.
// Never mutate the signed report or substitute today's score.
export function channelCalculation(details:Assessment){
  if(details.method!=="chanshui"||details.abilityOnly||!details.items.length)return
  if(!details.version.split(" / ")[0].endsWith("Chanshui "+chanshuiRules.slice(0,8)))return
  const parts:ScorePart[]=[]
  for(const item of details.items){
    if(!item.key||!Object.hasOwn(sectionWeights,item.key)||typeof item.known!=="boolean"||
      item.rawPoints===undefined||item.rawMax===undefined||item.rawMax<=0)return
    parts.push({key:item.key as SectionKey,name:item.name,points:item.rawPoints,maxPoints:item.rawMax,note:item.note,
      known:item.known,weight:item.weight??(item.key==="vision"&&item.rawMax===1?8:undefined)})
  }
  const {score,items}=composeScore(parts,"legacy")
  if(score!==details.score||items.some((row,i)=>{
    const original=details.items[i]
    return row.key!==original.key||row.max!==original.max||row.points!==original.points
  }))return
  return {items,totalWeight:items.reduce((sum,row)=>sum+row.weight,0),parts}
}

// Keep the coverage denominator independent of the allocation actually used.
// A missing response is not a negative observation. Recorded failures still count.
export function scoreChannelParts(parts:ScorePart[]){
  const scored=parts.filter(part=>part.key!=="injection"&&part.applicable!==false)
  const skippedSections=scored.filter(part=>!part.known).map(part=>part.name)
  const {score,items}=composeScore(scored.filter(part=>part.known))
  const evidenceCoverage=skippedSections.length?composeScore(scored).items.reduce((sum,p)=>sum+(p.known?p.max:0),0):items.length?100:0
  return {score:items.length?score:null,items,skippedSections,evidenceCoverage}
}

export type InjectionMeasurement={
  hi?:import("./chanshui-claude.ts").ClaudeHiCheck,
  issue?:"timeout"|"request"|"usage",
  state:"measured"|"unstable"|"failed",method:"linear"|"cache"|"visible",
  tokens?:number,threshold?:number,nominal?:number,requests:number
}
export type ChannelPlan={vision:boolean,web:boolean,cache:boolean,native:boolean,injection:boolean,tools:boolean}
export const defaultChannel:ChannelPlan={vision:true,web:true,cache:true,native:true,injection:true,tools:true}
export type ChannelCheck={key:"strictness"|"deepseek_official"|"kimi_kvv"|"gpt_official"|"thinking"|"deep"|"forcecache",passed:number,total:number,observations?:{label:string,passed:boolean}[]}
export type VisionEvidence={strict:boolean,recognized:boolean,score:number,error?:"request"|"answer",deviation?:number}
export type FeatureEvidence={passed:boolean,requests:number,known:boolean}
export const sectionNames:Record<SectionKey,string>={
  fingerprint:"数值指纹",iq:"任务能力",vision:"识图能力",injection:"注入大小",tools:"工具调用",web:"联网检测",thinking:"推理回传",
  cache:"缓存读写",strictness:"Claude 协议校验",deep:"深度体检",forcecache:"强制缓存",deepseek_official:"DeepSeek 协议校验",kimi_kvv:"Kimi 协议校验",gpt_official:"GPT 协议校验"
}
export function channelOptions(alias:string,protocol:string,policy=defaultChannel){
  const family=modelFamily(alias)
  return {
    ...policy,vision:policy.vision&&["claude","gpt","gemini","grok","kimi","glm","qwen","mimo","step","seed"].includes(family),
    web:policy.web&&(protocol==="responses"||protocol==="anthropic"),
    cache:policy.cache&&(family==="gpt"&&["responses","openai"].includes(protocol)||family==="claude"&&protocol==="anthropic"),
    native:policy.native&&(family==="gpt"&&protocol==="responses"||family==="deepseek"&&protocol==="openai"||family==="claude"&&protocol==="anthropic")
  }
}
export function channelBudget(plan:ChannelPlan,alias:string,protocol:string){
  return Number(plan.vision)+Number(plan.web)+(plan.cache?6:0)+(plan.tools?2:0)+(plan.injection?injectionBudget(alias,protocol):0)
}

export function injectionBudget(alias:string,protocol:string){
  const family=modelFamily(alias)
  if(protocol==="anthropic"&&family==="claude")return 16
  if((protocol==="responses"||protocol==="openai")&&family==="gpt")return 28
  return 2
}
