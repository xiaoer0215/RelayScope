import {readFileSync} from "node:fs"
import {createHash} from "node:crypto"
import type {Executor,Database} from "../database.ts"
import {getModels} from "../repository.ts"
import {detectorsFor,defaultNumericPlan} from "../../src/detection.ts"
import {numericPolicy,type Suite} from "../../src/verification.ts"
import type {FingerprintBankSummary,FingerprintIndex} from "../../src/fingerprint-types.ts"
import {AppError} from "../validation.ts"
import {fingerprintFileSchema,type FingerprintBank,type FingerprintFile} from "./schema.ts"

const bundled=fingerprintFileSchema.parse(JSON.parse(readFileSync(new URL("../data/numeric-reference.json",import.meta.url),"utf8")))
const cache=new Map<string,FingerprintBank>()
export function bankSummary(bank:FingerprintBank):FingerprintBankSummary{
  return {id:bank.id,label:bank.label,checksum:bank.checksum,createdAt:bank.createdAt,modelCount:bank.numeric.models.length,
    source:bank.source,sourceCommit:bank.sourceCommit,notice:bank.notice}
}
export async function saveBank(tx:Executor,file:FingerprintFile){
  const encoded=JSON.stringify(file),checksum=createHash("sha256").update(encoded).digest("hex")
  const existing=await tx.rows<{bank_id:string}>("SELECT bank_id FROM fingerprint_banks WHERE checksum=?",[checksum])
  if(existing.length)return (await bankById(tx,existing[0].bank_id))!
  const id="numeric-"+file.sourceCommit.slice(0,8)+"-"+checksum.slice(0,12),createdAt=Date.now()
  await tx.run("INSERT INTO fingerprint_banks(bank_id,checksum,created_at,model_count,profile) VALUES(?,?,?,?,?)",[id,checksum,createdAt,file.numeric.models.length,encoded])
  const bank={...file,id,checksum,createdAt}
  if(cache.size>=8)cache.delete(cache.keys().next().value!)
  cache.set(id,bank)
  return bank
}
export async function bankById(tx:Executor,id:string):Promise<FingerprintBank|undefined>{
  const cached=cache.get(id)
  if(cached){
    const [metadata]=await tx.rows("SELECT checksum,created_at FROM fingerprint_banks WHERE bank_id=?",[id])
    if(!metadata)return
    if(cached.checksum===metadata.checksum&&cached.createdAt===Number(metadata.created_at))return cached
  }
  const [row]=await tx.rows("SELECT bank_id,checksum,created_at,profile FROM fingerprint_banks WHERE bank_id=?",[id])
  if(!row)return
  const file=fingerprintFileSchema.parse(JSON.parse(String(row.profile)))
  const checksum=createHash("sha256").update(JSON.stringify(file)).digest("hex")
  if(checksum!==row.checksum)throw new AppError(503,"参考库完整性校验失败，请检查数据库备份")
  const bank={...file,id:String(row.bank_id),checksum,createdAt:Number(row.created_at)}
  if(cache.size>=8)cache.delete(cache.keys().next().value!)
  cache.set(id,bank)
  return bank
}
export async function activeBank(tx:Executor){
  const [row]=await tx.rows<{bank_id:string}>("SELECT bank_id FROM fingerprint_settings WHERE slot=1")
  if(!row)throw new AppError(503,"数值参考库尚未初始化")
  const bank=await bankById(tx,row.bank_id)
  if(!bank)throw new AppError(503,"当前数值参考库不可用")
  return bank
}
export async function fingerprintIndex(tx:Executor):Promise<FingerprintIndex>{
  const [settings]=await tx.rows<{bank_id:string,revision:number}>("SELECT bank_id,revision FROM fingerprint_settings WHERE slot=1")
  const bank=await bankById(tx,settings.bank_id)
  if(!bank)throw new AppError(503,"当前数值参考库不可用")
  const versions=await tx.rows("SELECT bank_id,checksum,created_at,model_count,profile FROM fingerprint_banks ORDER BY created_at DESC")
  return {revision:Number(settings.revision),activeId:settings.bank_id,
    tokenizerClasses:bank.tokenizer?.classes.map(item=>({id:item.id,label:item.series})),banks:versions.map(row=>{
    const file=JSON.parse(String(row.profile)) as FingerprintFile
    return {id:String(row.bank_id),label:file.label,checksum:String(row.checksum),createdAt:Number(row.created_at),modelCount:Number(row.model_count),
      source:file.source,sourceCommit:file.sourceCommit,notice:file.notice}
  }),references:bank.numeric.models.map(model=>({id:model.id,label:model.display_name,family:model.family,familyName:model.family_name,
    aliases:model.aliases??[],samples:model.response_count??model.reference_samples??0}))}
}
export async function installFingerprints(db:Database){
  await db.transaction(async tx=>{
    const [settings]=await tx.rows("SELECT bank_id FROM fingerprint_settings WHERE slot=1")
    if(!settings){
      const bank=await saveBank(tx,bundled)
      await tx.run("INSERT INTO fingerprint_settings(slot,bank_id,revision) VALUES(1,?,1)",[bank.id])
    }
    // Only advance the untouched, previously shipped default. Keep operator
    // selections and the original rows used by signed reports intact.
    if(settings?.bank_id==="numeric-ff823004-bf5b55fd615c"){
      const bank=await saveBank(tx,bundled)
      await tx.run("UPDATE fingerprint_settings SET bank_id=?,revision=revision+1 WHERE slot=1 AND bank_id=? AND revision=1",[bank.id,settings.bank_id])
    }
    await activeBank(tx)
    const catalog=await getModels(tx)
    const rows=await tx.rows<{model_id:string,profile:string}>("SELECT model_id,profile FROM verification_suites ORDER BY version_num")
    const latest=new Map(rows.map(row=>[row.model_id,JSON.parse(row.profile) as Suite]))
    for(const model of catalog){
      const current=latest.get(model.id)
      if(!current||current.numeric)continue
      const systemDefault=current.number===1&&!current.baseline&&!current.comparison.length
      const weights=systemDefault?{...numericPolicy,...(current.adapter==="claude"?{stream:15,numeric:30}:current.adapter==="gemini"?{ability:20,numeric:30}:{})}:{...current.weights,numeric:0}
      const detectors=detectorsFor(current).map(item=>!systemDefault&&item.id==="numeric"?{...item,enabled:false}:item)
      const suite:Suite={...current,number:current.number+1,weights,detectors,
        numeric:{...defaultNumericPlan,referenceIds:[]}}
      await tx.run("INSERT INTO verification_suites(model_id,version_num,created_at,profile) VALUES(?,?,?,?)",[suite.model,suite.number,Date.now(),JSON.stringify(suite)])
    }
  })
}
