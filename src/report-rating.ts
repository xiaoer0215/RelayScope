import type {CheckBrief,CheckResult,DisplayVerdict} from "./verification.ts"
import type {NumericEvidence} from "./fingerprint-types.ts"

export const fingerprintScoringNote="至少 3 组有效回复后，按目标权重四舍五入计算指纹原始分。检测到回放或其他候选权重达到 99.9% 时，该项为零。"

export function scoreTone(percent:number|null){
  if(percent===null||!Number.isFinite(percent)||percent<0||percent>100)return "neutral"
  return percent>80?"green":percent>50?"orange":"red"
}

export function targetTone(n?:Pick<NumericEvidence,"claimedReferences"|"usedSamples"|"targetWeight">){
  if(!Array.isArray(n?.claimedReferences)||!n.claimedReferences.length||!n.usedSamples||!Number.isFinite(n.targetWeight))return "neutral"
  return scoreTone(n.targetWeight*100)
}

// Numeric evidence can rule against the claimed model without identifying a
// specific replacement. Never infer this from the combined channel score.
export function reportOutcome(report:Pick<CheckBrief,"verdict"|"kind"|"outcome">&Partial<Pick<CheckResult,"evidence"|"details">>):DisplayVerdict{
  const e=report.evidence
  if(!e)return report.kind==="quick"?"quick":report.outcome??report.verdict
  if(e.kind==="quick"||report.kind==="quick")return "quick"
  const n=e.numeric
  if(report.verdict!=="conflict"&&!e.partial&&!report.details?.abilityOnly&&n&&
     !n.replay?.length&&Number.isFinite(n.usedSamples)&&n.usedSamples>=Math.max(3,n.minimumSamples??3)&&targetTone(n)==="red")return "questionable"
  return report.verdict
}
export function outcomeTone(value:DisplayVerdict){
  return value==="questionable"?"conflict":value==="quick"?"insufficient":value
}
