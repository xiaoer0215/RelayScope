import type {NumericEvidence} from "./fingerprint-types.ts"

export function scoreTone(percent:number|null){
  if(percent===null||!Number.isFinite(percent)||percent<0||percent>100)return "neutral"
  return percent>80?"green":percent>50?"orange":"red"
}

export function targetTone(n?:Pick<NumericEvidence,"claimedReferences"|"usedSamples"|"targetWeight">){
  if(!n?.claimedReferences.length||!n.usedSamples)return "neutral"
  return scoreTone(n.targetWeight*100)
}
