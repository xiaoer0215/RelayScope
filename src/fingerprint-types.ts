import {canonicalModel,compatibleNames,modelFamily,referenceFamily} from "./chanshui-family.ts"
import type {NumericPlan} from "./detection.ts"

export type NumericCandidate={
  id:string,label:string,family:string,familyName:string,weight:number,similarity:number,score:number,claimed:boolean
}
export type NumericSample={
  index:number,requested:number,received:number,usable:boolean,durationMs:number,
  topModel?:string,topWeight?:number,error?:"request"|"empty"|"truncated"|"pattern"|"excess"|"repeated",httpStatus?:number,supplemental?:boolean,extended?:boolean
}
export type SamplingRound={
  attempted:number,valid:number,leader?:string,weight?:number,stopWeight?:number
}
export type CrossEvidence={version:string,state:"aligned"|"version"|"substituted"|"unclear"|"unavailable",target:string,winner?:string,weight?:number,targetWeight?:number,votes?:number,checked?:number,blocks?:number,concordant?:number}
export type NumericEvidence={
  samplingRounds?:SamplingRound[]
  replay?:import("./chanshui-replay.ts").ReplayCode[],familyCovered?:boolean,variantConflict?:boolean,cross?:CrossEvidence
  adaptive?:{base:number,limit:number,recovery:number},stability?:number,familyWeight?:number,agreementMode?:"leave-one-out"
  method:"robust-numeric-v1"|"chanshui",winningFamily?:string,lowConfidence?:boolean,bankId:string,bankLabel:string,source:string,sourceCommit:string,
  referenceSamples?:number,referenceNumbers?:number,localReferences?:string[],
  checksum:string,modelCount:number,minimumSamples:number,usedSamples:number,minimumWeight:number,minimumAgreement:number,minimumMargin:number,
  state:"match"|"mismatch"|"suspicious"|"insufficient"|"unmapped",claimedReferences:string[],
  candidates:NumericCandidate[],samples:NumericSample[],targetWeight:number,topWeight:number,
  agreement:number,familyAgreement:boolean|null,reason:string
}

// Share the exact decision boundaries with the report, including floating-point ties.
export function numericThresholds(n:Pick<NumericEvidence,"usedSamples"|"minimumSamples"|"topWeight"|"minimumWeight"|"minimumMargin"|"agreement"|"minimumAgreement"|"candidates"|"agreementMode"|"stability">){
  const margin=n.usedSamples>0&&n.candidates.length>=2?Math.max(0,n.topWeight-n.candidates[1].weight):null
  const rule=(value:number|null,minimum:number)=>({value,minimum,met:value!==null&&value>=minimum})
  return {
    samples:rule(n.usedSamples,n.minimumSamples),
    weight:rule(n.usedSamples>0?n.topWeight:null,n.minimumWeight),
    margin:rule(margin,n.minimumMargin),
    agreement:rule(n.usedSamples>=2?(n.agreementMode?n.stability??0:n.agreement):null,n.minimumAgreement)
  }
}

export type TokenizerEvidence={
  baselineDrift?:boolean,variableInput?:boolean,firstBaseline?:number,lastBaseline?:number,
  method:"input-delta-v1"|"chanshui-posterior",kind?:string,confidence?:number,probability?:number,unknown?:number,generated:string,classes:number,compared:number,matched:number,minimum:number,
  expected?:string,top?:string,label?:string,state:"match"|"review"|"observed"|"ambiguous"|"insufficient"|"drift",reason:string
}

export type FingerprintReference={id:string,label:string,family:string,familyName:string,aliases:string[],samples:number,local?:true}
export type FingerprintBankSummary={
  id:string,label:string,checksum:string,createdAt:number,modelCount:number,source:string,sourceCommit:string,notice:string
  changes?:{added:string[],missing:string[]}
}
export type ReferenceLibrary={
  label:string,source:string,sourceCommit:string,
  references:(Pick<FingerprintReference,"id"|"label"|"family"|"familyName"|"local">&{samples?:number,numbers:number,aliases?:string[]})[]
}
export type FingerprintIndex={revision:number,activeId:string,tokenizerClasses?:{id:string,label:string}[],banks:FingerprintBankSummary[],references:FingerprintReference[]}


export const referenceName=canonicalModel
export function referenceDisplayName(ref:{id:string,label:string},catalog:readonly {alias:string,name:string}[]){
  if(ref.label!==ref.id)return ref.label
  const id=canonicalModel(ref.id)
  const matches=catalog.filter(model=>canonicalModel(model.alias)===id)
  return matches.length===1?matches[0].name:ref.label
}
export function referenceMatches(reference:{id:string,aliases?:string[]},aliases:string[]){
  return [reference.id,...reference.aliases??[]].some(candidate=>aliases.some(alias=>compatibleNames(alias,candidate)))
}

export function mappedReferences(references:{id:string,aliases?:string[]}[],aliases:string[],plan?:Pick<NumericPlan,"referenceMode"|"referenceIds">){
  if(plan&&(plan.referenceMode==="manual"||!plan.referenceMode&&plan.referenceIds.length)){
    // Never narrow a manual target silently when switching to a different reference bank.
    const available=new Set(references.map(item=>item.id))
    return plan.referenceIds.every(id=>available.has(id))?[...new Set(plan.referenceIds)]:[]
  }
  return references.filter(item=>referenceMatches(item,aliases)).map(item=>item.id)
}

export function numericCoverage(models:{id:string,family:string,aliases?:string[]}[],aliases:string[],plan?:Pick<NumericPlan,"referenceMode"|"referenceIds">){
  const references=mappedReferences(models,aliases,plan)
  const family=modelFamily(aliases[0]??"")
  const manual=plan&&(plan.referenceMode==="manual"||!plan.referenceMode&&plan.referenceIds.length>0)
  const covered=references.length>0||!manual&&!!family&&models.some(model=>referenceFamily(model.family)===family)
  return {references,covered,family}
}

