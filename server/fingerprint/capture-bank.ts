import {captureMessages as messages,type CapturedReference} from "../../src/capture-types.ts"
import {bareModel,modelFamily,referenceFamily} from "../../src/chanshui-family.ts"
import {mergeReference} from "../../src/chanshui-numeric.ts"
import {referenceMatches} from "../../src/fingerprint-types.ts"
import {AppError} from "../validation.ts"
import {storedBankSchema,type FingerprintBank,type FingerprintFile,type LocalReference,type StoredBank} from "./schema.ts"

export function portableBank(bank:FingerprintBank):FingerprintFile{
  const {id:_,checksum:__,createdAt:___,local:____,...file}=bank
  return file
}

export function captureSummaries(bank:FingerprintBank):CapturedReference[]{
  return (bank.local?.items??[]).map(({samples,...item})=>({
    ...item,samples:samples.length,numbers:samples.reduce((count,row)=>count+row.length,0)
  }))
}

// Respect the same aliases, provider prefixes and dated names as the public
// detector. A custom ID must not shadow a shipped model via its request name.
export function checkCapture(bank:StoredBank,input:Pick<LocalReference,"id"|"aliases"|"model">){
  const replacing=bank.local?.items.some(ref=>ref.id===input.id)
  const names=[input.id,input.model,...input.aliases]
  if(bank.numeric.models.some(ref=>!(replacing&&ref.id===input.id)&&
    (referenceMatches(ref,names)||referenceMatches(input,[ref.id,...ref.aliases??[]]))))
    throw new AppError(409,messages.conflict)
  if(!replacing&&(bank.numeric.models.length>=256||(bank.local?.items.length??0)>=20))
    throw new AppError(409,messages.capacity)
}

// Numeric features depend on the upstream means, scales and projection bases.
// Retain only the original training integers, never copy old centroids across banks.
export function withCaptures(file:FingerprintFile,items:LocalReference[]):StoredBank{
  if(!items.length)return file
  const numeric=structuredClone(file.numeric)
  for(const item of items){
    checkCapture({...file,numeric},item)
    if(item.samples.some(row=>row.length<numeric.minimum_valid_numbers))throw new AppError(409,messages.syncConflict)
    const name=bareModel(item.id)
    const family=modelFamily(name)||modelFamily(item.model)||name.match(/^[a-z]{2,40}(?=[-.\d]|$)/)?.[0]||"unknown"
    const familyName=numeric.models.find(model=>referenceFamily(model.family)===family)?.family_name??family
    mergeReference(numeric,{id:item.id,display_name:item.label,family,family_name:familyName,aliases:item.aliases,samples:item.samples})
    // Informational provenance only. Modification rights always use the
    // private snapshot, never a marker that could be supplied in an import.
    numeric.models.at(-1)!.local=true
  }
  const suffix=" · +"+items.length+" local"
  const next=storedBankSchema.parse({...file,numeric,label:file.label.slice(0,100-suffix.length)+suffix,local:{baseLabel:file.label,items}})
  if(Buffer.byteLength(JSON.stringify(next))>8*1024*1024)throw new AppError(409,messages.capacity)
  return next
}

export function changeCapture(bank:FingerprintBank,id:string,replacement?:LocalReference){
  const file=portableBank(bank)
  const items=(bank.local?.items??[]).filter(ref=>ref.id!==id)
  if(!replacement&&items.length===(bank.local?.items.length??0))throw new AppError(409,messages.protected)
  if(bank.local){
    // Captured rows are always appended, in order. Trim every parallel matrix
    // before rebuilding, without mutating a cached or in-flight snapshot.
    const numeric=structuredClone(bank.numeric),r=numeric.robust
    const start=numeric.models.length-bank.local.items.length
    if(start<2||bank.local.items.some((item,i)=>numeric.models[start+i].id!==item.id))throw new AppError(409,messages.failure)
    for(const rows of [numeric.models,r.model_order,r.hellinger.centroids,r.ordered_blocks.centroids,...r.ordered_blocks.environment_centroids])
      rows.length=start
    file.label=bank.local.baseLabel
    file.numeric=numeric
  }
  if(replacement)items.push(replacement)
  return withCaptures(file,items)
}
