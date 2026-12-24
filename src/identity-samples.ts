import {gptWaiver,type GptFingerprintRules} from "./gpt-fingerprint.ts"
import type {ReplayCode} from "./chanshui-replay.ts"
import {numericMinimum,parseNumericReply} from "./chanshui-numeric.ts"
import {fingerprintDecision,fingerprintPercent} from "./chanshui-score.ts"
import {referenceFamily} from "./chanshui-family.ts"
import {numericCoverage} from "./fingerprint-types.ts"
import type {Model} from "./data.ts"
import type {IdentityIndex} from "./identity-engine.ts"
export type NumberSample={numbers:number[],bodyNumbers?:number[],requested:number}
export type SampleProblem="short"|"long"|"repeated"|"pattern"|"empty"
export type SampleCheck=NumberSample&{index:number,minimum:number,issue?:"short"|"empty",warning?:"repeated"|"pattern"}
export type Prediction={id:string,weight:number|null}
export type ModelRanking={
  /** The keyless numeric detector uses the Chanshui implementation too. */
  engine?:"chanshui",
  replay?:ReplayCode[],winningFamily?:string,version:string,winner:string,decision:"partial"|"ranked"|"invalid",
  candidates:Prediction[],individual:string[],used:number
}
export const sampleMessages={
  empty:"没有有效数值",short:"数字不足",long:"数字过多",pattern:"规律化输出",repeated:"回复重复"
} as const

export function manualReply(text:string){return parseNumericReply(text.slice(0,16000).normalize("NFKC"))}
export function manualNumbers(text:string){return manualReply(text).numbers}

// Keep catalog-only versions separate from measured references. A later bank
// containing a matching ID or alias automatically takes over exact checks.
export function familyOnlyModels(catalog:Model[],references:IdentityIndex["models"]){
  return catalog.flatMap(({id,name,alias})=>{
    const coverage=numericCoverage(references,[alias])
    if(!coverage.covered||coverage.references.length)return []
    const related=references.filter(row=>referenceFamily(row.family)===coverage.family)
    if(!related.length||related.some(row=>row.family!==related[0].family))return []
    const {family,family_name}=related[0]
    return [{id:"model:"+id,alias,display_name:name,family,family_name,count:related.length}]
  })
}

export function validateSamples(inputs:NumberSample[],bankMinimum=80){
  const seen=new Set<string>()
  return inputs.map(({numbers,bodyNumbers,requested},index):SampleCheck=>{
    const minimum=numericMinimum(requested,bankMinimum)
    let issue:SampleCheck["issue"],warning:SampleCheck["warning"]
    if(!numbers.length)issue="empty"
    else if(numbers.length<minimum)issue="short"
    else {
      // Keep editing hints out of numeric attribution. Replay is evaluated separately.
      const key=numbers.slice(0,100).join(",")
      if(seen.has(key))warning="repeated"
      else if(new Set(numbers).size<=2||numbers.every((x,i)=>i<2||x-numbers[i-1]===numbers[1]-numbers[0]))warning="pattern"
      else {
        for(let period=2;period<=Math.min(80,Math.floor(numbers.length/2));period++){
          if(numbers.every((x,i)=>x===numbers[i%period])){warning="pattern";break}
        }
      }
      seen.add(key)
    }
    return {index,numbers,...(bodyNumbers?{bodyNumbers}:{}),requested,minimum,issue,warning}
  })
}

export type IdentityDecision="replay"|"aligned"|"version"|"substituted"|"suspicious"|"unclear"|"partial"|"identified"
// Do not round a value up across a decision or early-stop threshold.
export function formatWeight(value:number){
  if(!Number.isFinite(value)||value<0||value>1)return "—"
  if(value>0&&value<.0001)return "<0.01%"
  const rounded=Math.round(value*10000)
  for(const threshold of [5000,8000,9000]){
    if(rounded===threshold&&value>threshold/10000)return ">"+threshold/100+"%"
  }
  for(const threshold of [6000,9000,9990,10000]){
    if(rounded===threshold&&value<threshold/10000)return threshold===10000?">99.99%":"<"+threshold/100+"%"
  }
  return rounded/100+"%"
}
export function classifyIdentity(result:ModelRanking,target:string,families:Map<string,string>,rules?:GptFingerprintRules){
  const first=result.candidates[0]
  if(!first||!result.used||result.decision==="invalid")return
  const candidate=target||first.id
  if(!families.has(candidate))return
  const weight=result.candidates.find(r=>r.id===candidate)?.weight??null
  const votes=result.individual.filter(id=>id===candidate).length
  const top=first.weight??0
  const family=referenceFamily(result.winningFamily??families.get(first.id)??"")
  const known=!!family&&family!=="unknown"
  const fp=fingerprintDecision(result.used,top,first.id===target&&family===referenceFamily(families.get(target)??""),known)
  const complete=result.decision==="ranked"&&result.used>=3
  let decision:IdentityDecision
  if(!complete)decision="partial"
  else if(result.replay?.length)decision="replay"
  else if(!target)decision=known&&top>=.6?"identified":"unclear"
  else if(fp.match)decision="aligned"
  else if(fp.conflict)decision="substituted"
  else if(fp.suspicious)decision="suspicious"
  else decision="unclear"
  // A blind search has no claim against which to score a substitution.
  const score=result.replay?.length?0:!complete||!known?null:!target?Math.round(top*100):fp.conflict?0:fingerprintPercent(weight)
  const second=result.candidates[1]
  const waiver=decision==="aligned"&&score!==100&&rules?gptWaiver(rules,target,
    {...first,family:families.get(first.id)??""},second&&{...second,family:families.get(second.id)??""}):undefined
  return {score:waiver?100:score,...(waiver?{gptWaiver:waiver}:{}),decision,candidate,votes,clear:!["unclear","partial","replay","suspicious"].includes(decision),weight,complete}
}

// Sum weights across versions, but keep the per-response family votes independent.
// Never use this result as evidence for a specific release.
export function familyRanking(rank:ModelRanking,families:Map<string,string>):ModelRanking{
  const weights=new Map<string,number|null>()
  for(const row of rank.candidates){
    const family=families.get(row.id)
    if(!family)continue
    const current=weights.get(family)
    weights.set(family,row.weight===null?current??null:Math.min(1,(current??0)+row.weight))
  }
  const individual=rank.individual.map(id=>families.get(id)??"")
  const votes=(id:string)=>individual.filter(f=>f===id).length
  const candidates=Array.from(weights,([id,weight])=>({id,weight}))
    .sort((a,b)=>(b.weight??0)-(a.weight??0)||votes(b.id)-votes(a.id))
  return {...rank,winningFamily:rank.winningFamily??candidates[0]?.id,winner:candidates[0]?.id??"",individual,candidates}
}
