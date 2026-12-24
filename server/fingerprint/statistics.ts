import type {NumericBank} from "./schema.ts"

type Reference=NumericBank["models"][number]
export const referenceReplyCount=(ref:Reference)=>ref.response_count??ref.reference_samples
export const validNumberCount=(ref:Reference)=>ref.counts.reduce((total,value)=>total+value,0)

export function referenceSummary(ref:Reference){
  return {id:ref.id,label:ref.display_name,family:ref.family,familyName:ref.family_name,...(ref.aliases?.length?{aliases:ref.aliases}:{}),
    ...(ref.local?{local:ref.local}:{}),samples:referenceReplyCount(ref),numbers:validNumberCount(ref)}
}

export function targetStats(bank:NumericBank,ids:string[]){
  if(!ids.length)return {}
  const selected=bank.models.filter(model=>ids.includes(model.id))
  if(selected.length!==ids.length)return {}
  const localReferences=selected.filter(ref=>ref.local).map(ref=>ref.id)
  return {
    ...(localReferences.length?{localReferences}:{}),
    referenceSamples:selected.every(ref=>referenceReplyCount(ref)!==undefined)?selected.reduce((total,ref)=>total+referenceReplyCount(ref)!,0):undefined,
    referenceNumbers:selected.reduce((total,ref)=>total+validNumberCount(ref),0)
  }
}
