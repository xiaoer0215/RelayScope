// The public worker and API use the same Chanshui feature space.
import {referenceFamily,differentLine} from "../../src/chanshui-family.ts"
import {replaySignals} from "../../src/chanshui-replay.ts"
import {rankNumbers} from "../../src/chanshui-numeric.ts"
import {fingerprintDecision} from "../../src/chanshui-score.ts"
import {validateSamples} from "../../src/identity-samples.ts"
import {targetStats} from "./statistics.ts"
import {mappedReferences,numericCoverage} from "../../src/fingerprint-types.ts"
import type {NumericPlan} from "../../src/detection.ts"
import type {NumericEvidence,NumericSample,SamplingRound} from "../../src/fingerprint-types.ts"
import type {FingerprintBank,NumericBank} from "./schema.ts"
export {parseNumbers,parseNumericReply,numberCounts,hellingerFeature,orderedFeature,scoreNumbers,softmax,distributionSimilarity} from "../../src/chanshui-numeric.ts"

export function resolveReferences(bank:NumericBank,aliases:string[]){
  return mappedReferences(bank.models,aliases)
}
export type NumericInput={numbers:number[],bodyNumbers?:number[],requested:number,durationMs:number,elapsedMs?:number,error?:NumericSample["error"],httpStatus?:number,supplemental?:boolean,extended?:boolean}

// The live request scheduler and the offline holdout replay must use the same
// unrounded leader weight. The final verdict has a separate threshold.
export function samplingRound(result:NumericEvidence):SamplingRound{
  const round:SamplingRound={attempted:result.samples.length,valid:result.usedSamples}
  const first=result.candidates[0]
  if(!round.valid||!first)return round
  round.leader=first.id
  round.weight=result.topWeight
  if(result.familyCovered)round.stopWeight=first.claimed&&result.familyAgreement!==false ? .90 : .999
  return round
}

export function attributeNumeric(inputs:NumericInput[],snapshot:FingerprintBank,plan:NumericPlan,aliases:string[]):NumericEvidence{
  const bank=snapshot.numeric
  const {references,covered:familyCovered,family:requestedFamily}=numericCoverage(bank.models,aliases,plan)
  const claimed=new Set(references)
  const checks=validateSamples(inputs.map(row=>row.error?{...row,numbers:[]}:row),bank.minimum_valid_numbers)
  const samples:NumericSample[]=inputs.map((input,index)=>{
    const issue=checks[index].issue
    const error=input.error??(issue==="short"?"truncated":issue)
    return {index:index+1,requested:input.requested,received:input.numbers.length,usable:!error,durationMs:input.durationMs,
      error,httpStatus:input.httpStatus,supplemental:input.supplemental,extended:input.extended}
  })
  const rows=inputs.filter((_,i)=>samples[i].usable).map(input=>input.numbers)
  const {candidates:all,individual,family,familyWeight}=rankNumbers(rows,bank,claimed)
  samples.filter(s=>s.usable).forEach((sample,i)=>Object.assign(sample,individual[i]))
  const top=all[0],targetWeight=all.filter(model=>model.claimed).reduce((sum,model)=>sum+model.weight,0)
  const agreement=rows.length>=2?individual.filter(row=>row.topModel===top.id).length/rows.length:0
  const familyAgreement=!rows.length?null:claimed.size?bank.models.some(model=>claimed.has(model.id)&&referenceFamily(model.family)===referenceFamily(family)):
    familyCovered?requestedFamily===referenceFamily(family):null
  const variantConflict=familyAgreement===true&&differentLine(aliases[0]??"",top.id)
  const replay=replaySignals(inputs.filter(row=>!row.error))
  const fp=fingerprintDecision(rows.length,top.weight,top.claimed&&familyAgreement!==false,!!family&&family!=="unknown")
  let state:NumericEvidence["state"]="insufficient",reason="有效数值样本不足，暂不判断模型身份。"
  if(!familyCovered){state="unmapped";reason="当前型号尚未建立参考映射。候选结果仅供观察，不能据此判断真伪。"}
  else if(replay.length)reason="检测到数值样本回放特征，指纹项计零分。"
  else if(fp.match){state="match";reason="首选候选与目标型号一致。"}
  else if(fp.conflict&&!references.length){state="mismatch";reason="指纹强烈指向其他候选，所测型号缺少直接基线。"}
  else if(fp.conflict){state="mismatch";reason=variantConflict?"数值指纹指向同厂商的其他产品线。":familyAgreement?"数值行为更接近同一家族的其他参考型号，需要复核具体版本。":"多组数值行为更接近其他模型家族，与目标参考基线存在冲突。"}
  else if(fp.suspicious){state="suspicious";reason="候选指向其他型号，证据尚未达到确认替换的阈值。"}
  else if(rows.length>=3)reason="首选型号的相对权重低于 60%，暂时无法区分具体型号。"
  const candidates=all.filter((candidate,i)=>i<8||candidate.claimed).slice(0,28)
  return {method:"chanshui",replay,bankId:snapshot.id,bankLabel:snapshot.label,source:snapshot.source,sourceCommit:snapshot.sourceCommit,
    ...targetStats(bank,references),checksum:snapshot.checksum,modelCount:bank.models.length,minimumSamples:3,usedSamples:rows.length,
    minimumWeight:.6,minimumAgreement:0,minimumMargin:0,state,claimedReferences:references,
    candidates,samples,targetWeight,topWeight:top.weight,agreement,lowConfidence:top.weight<.6,winningFamily:rows.length?family:"unknown",familyWeight,familyAgreement,familyCovered,variantConflict,reason}
}
