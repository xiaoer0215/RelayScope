import {bareModel,referenceFamily} from "./chanshui-family.ts"

export type GptFingerprintRules={revision:number,waiveAbove90:boolean,pairs:[string,string][]}
export type GptWaiver="pair"|"above90"
export const defaultGptRules:GptFingerprintRules={revision:1,waiveAbove90:false,pairs:[]}

export function isGptReference(id:string,family:string){
  return typeof id==="string"&&typeof family==="string"&&/^gpt[-.]?\d/.test(bareModel(id))&&referenceFamily(family)==="gpt"
}

type Candidate={id:string,family:string,weight:number|null}
// Run only after an independent, complete identity match. Reference IDs are
// compared directly, never transitively via aliases or a whole-family sum.
export function gptWaiver(rules:GptFingerprintRules|undefined,target:string,first?:Candidate,second?:Candidate):GptWaiver|undefined{
  if(!rules||!first||first.id!==target||!isGptReference(first.id,first.family))return
  const weight=first.weight
  if(weight===null||!Number.isFinite(weight)||weight<.6||weight>1)return
  if(second&&second.id!==target&&isGptReference(second.id,second.family)&&second.weight!==null&&
      Number.isFinite(second.weight)&&second.weight>0&&second.weight<=weight&&
      // 0.61 + 0.29 can be one representable step below 0.90. Only the
      // sum gets this allowance. The individual rule below stays strict.
      weight+second.weight>=.9-Number.EPSILON/2&&weight+second.weight<=1+1e-12&&
      rules.pairs.some(([a,b])=>a===target&&b===second.id||b===target&&a===second.id))return "pair"
  if(rules.waiveAbove90&&weight>.9)return "above90"
}
