import {compatibleNames,referenceFamily} from "../../src/chanshui-family.ts"
import {channelCalculation,fingerprintPercent} from "../../src/chanshui-score.ts"
import {gptWaiver,isGptReference,type GptFingerprintRules} from "../../src/gpt-fingerprint.ts"
import type {NumericEvidence} from "../../src/fingerprint-types.ts"
import type {Assessment,CheckResult,Evidence} from "../../src/verification.ts"

export type WaiverEvidence=Pick<Evidence,"requested"|"returned"|"partial"|"kind">&{
  numeric?:Pick<NumericEvidence,"method"|"state"|"usedSamples"|"minimumSamples"|"claimedReferences"|"familyAgreement"|
    "winningFamily"|"variantConflict"|"replay"|"topWeight"|"targetWeight"|"candidates"|"cross">
}

// Only apply the site's scoring exception after the frozen identity check has
// passed on its own. Keep raw observations, coverage and all other losses intact.
export function waivedAssessment(saved:Assessment,score:number|null,e:WaiverEvidence,rules:GptFingerprintRules){
  if(!rules.waiveAbove90&&!rules.pairs.length||saved.gptWaiver||saved.verdict!=="consistent"||saved.score!==score||
    score===null||saved.abilityOnly||saved.method!=="chanshui"||!Array.isArray(saved.items)||
    saved.version?.split(" / ")[0]!=="RS-ID 3.6 · Chanshui 339216d6"||e.kind==="quick"||e.partial)return
  const n=e.numeric
  if(!n||n.method!=="chanshui"||n.state!=="match"||!Array.isArray(n.claimedReferences)||n.claimedReferences.length!==1||
    !Number.isInteger(n.usedSamples)||!Number.isInteger(n.minimumSamples)||n.minimumSamples<1||n.usedSamples<Math.max(3,n.minimumSamples)||
    !n.winningFamily||referenceFamily(n.winningFamily)!=="gpt"||n.familyAgreement!==true||n.variantConflict||n.replay?.length||
    n.cross?.state==="substituted"||!isGptReference(e.requested,n.winningFamily))return
  const first=n.candidates?.[0],second=n.candidates?.[1]
  if(!first?.claimed||first.id!==n.claimedReferences[0]||first.weight!==n.topWeight||first.weight!==n.targetWeight||
    !compatibleNames(e.requested,first.id)||e.returned&&!compatibleNames(e.requested,e.returned))return
  const waiver=gptWaiver(rules,first.id,first,second)
  if(!waiver)return
  const fingerprints=saved.items.filter(part=>part.key==="fingerprint")
  const part=fingerprints[0]
  if(fingerprints.length!==1||!part.known||part.rawMax!==100||part.rawPoints!==fingerprintPercent(n.targetWeight)||
    part.points>=part.max||!channelCalculation(saved))return
  const items=saved.items.map(item=>item===part?{...item,points:item.max,rawPoints:100}:item)
  return {...saved,score:score+part.max-part.points,items,gptWaiver:waiver}
}

export function projectGptReport(report:CheckResult,rules:GptFingerprintRules):CheckResult{
  if(report.verdict!=="consistent"||report.kind==="quick")return report
  const details=waivedAssessment(report.details,report.score,report.evidence,rules)
  return details?{...report,details,score:details.score,gptWaiver:details.gptWaiver}:report
}

// A seal binds the original observations and the specific reason for a waiver.
// Reconstruct the two deterministic alternatives for verification only. Never
// use these candidates as the current score without an enabled rule.
export function* priorWaivers(report:CheckResult){
  const [first,second]=report.evidence.numeric?.candidates??[]
  if(!first)return
  const previous:GptFingerprintRules={revision:1,waiveAbove90:true,pairs:[]}
  const threshold=projectGptReport(report,previous)
  if(threshold!==report)yield threshold
  if(!second)return
  const pair=projectGptReport(report,{...previous,waiveAbove90:false,pairs:[[first.id,second.id]]})
  if(pair!==report)yield pair
}
