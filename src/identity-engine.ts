import {replaySignals} from "./chanshui-replay.ts"
import {rankNumbers} from "./chanshui-numeric.ts"
import {validateSamples,type ModelRanking,type NumberSample} from "./identity-samples.ts"
import type {FingerprintFile} from "../server/fingerprint/schema.ts"

type PublicFile=Pick<FingerprintFile,"label"|"sourceCommit"|"source"|"numeric">
export function loadIdentityReference(data:Uint8Array){
  if(data.byteLength===0||data.byteLength>10*1024*1024)throw Error("Invalid reference length")
  const bank=JSON.parse(new TextDecoder().decode(data)) as PublicFile
  const {models,minimum_valid_numbers:minimum,robust}=bank.numeric
  if(!/^[a-f0-9]{40}$/.test(bank.sourceCommit)||!bank.source.startsWith("https://")||models.length<2||models.length>256||
    !Number.isInteger(minimum)||minimum<80||minimum>333||models.length!==robust.model_order.length||
    models.some((model,i)=>model.id!==robust.model_order[i]||model.counts.length!==355))throw Error("Mismatched reference index")
  const index={engine:"chanshui" as const,commit:bank.sourceCommit,source:bank.source,label:bank.label,minimum,
    models:models.map(({id,display_name,family,family_name,aliases,local})=>({id,display_name,family,family_name,aliases:aliases??[],...(local?{local}:{})}))}
  const analyze=(samples:NumberSample[]):ModelRanking=>{
    if(!samples.length||samples.length>10||samples.some(s=>!Number.isInteger(s.requested)||s.requested<292||s.requested>360||
      [s.numbers,s.bodyNumbers??[]].some(row=>!Array.isArray(row)||row.length>16000||row.some(n=>!Number.isInteger(n)||n<1||n>355))))throw Error("Invalid numeric input")
    const rows=validateSamples(samples,bank.numeric.minimum_valid_numbers).filter(r=>!r.issue).map(r=>r.numbers)
    const used=rows.length
    if(!used)return {engine:index.engine,version:index.commit,winner:"",decision:"invalid",individual:[],used,candidates:[]}
    const {candidates,individual,family}=rankNumbers(rows,bank.numeric)
    return {engine:index.engine,version:index.commit,replay:replaySignals(samples),winningFamily:family,winner:candidates[0].id,decision:used>=3?"ranked":"partial",used,
      individual:individual.map(row=>row.topModel),candidates:candidates.map(({id,weight})=>({id,weight}))}
  }
  return {index,analyze}
}
export type IdentityIndex=ReturnType<typeof loadIdentityReference>["index"]
export function createIdentityEngine(data:Uint8Array){return loadIdentityReference(data).analyze}
