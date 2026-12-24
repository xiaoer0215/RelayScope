import {readFileSync} from "node:fs"
import {createHash} from "node:crypto"
import type {Executor,Database} from "../database.ts"
import {getModels,recordChange} from "../repository.ts"
import {detectorsFor,defaultNumericPlan} from "../../src/detection.ts"
import {numericPolicy,type Suite} from "../../src/verification.ts"
import type {FingerprintBankSummary,FingerprintIndex} from "../../src/fingerprint-types.ts"
import {AppError} from "../validation.ts"
import {fingerprintFileSchema,storedBankSchema,type FingerprintBank,type FingerprintFile,type StoredBank} from "./schema.ts"

const bundled=fingerprintFileSchema.parse(JSON.parse(readFileSync(new URL("../data/numeric-reference.json",import.meta.url),"utf8")))
const cache=new Map<string,FingerprintBank>()
export function bankSummary(bank:FingerprintBank):FingerprintBankSummary{
  return {id:bank.id,label:bank.label,checksum:bank.checksum,createdAt:bank.createdAt,modelCount:bank.numeric.models.length,
    source:bank.source,sourceCommit:bank.sourceCommit,notice:bank.notice}
}
export async function saveBank(tx:Executor,file:StoredBank){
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
  const file=storedBankSchema.parse(JSON.parse(String(row.profile)))
  const checksum=createHash("sha256").update(JSON.stringify(file)).digest("hex")
  if(checksum!==row.checksum)throw new AppError(503,"参考库完整性校验失败，请检查数据库备份")
  const bank={...file,id:String(row.bank_id),checksum,createdAt:Number(row.created_at)}
  if(cache.size>=8)cache.delete(cache.keys().next().value!)
  cache.set(id,bank)
  return bank
}
export async function activeVersion(tx:Executor){
  const [row]=await tx.rows<{bank_id:string,revision:number}>("SELECT bank_id,revision FROM fingerprint_settings WHERE slot=1")
  if(!row)throw new AppError(503,"数值参考库尚未初始化")
  const bank=await bankById(tx,row.bank_id)
  if(!bank)throw new AppError(503,"当前数值参考库不可用")
  return {bank,revision:Number(row.revision)}
}
export async function activeBank(tx:Executor){
  return (await activeVersion(tx)).bank
}
export async function activateBank(tx:Executor,bank:FingerprintBank,revision:number,actor:string,operation="切换数值参考库",detail=bank.label){
  const changed=await tx.run("UPDATE fingerprint_settings SET bank_id=?,revision=revision+1 WHERE slot=1 AND revision=?",[bank.id,revision])
  if(!changed)throw new AppError(409,"参考库配置已更新，请刷新后重试")
  await recordChange(tx,actor,operation,bank.id,detail+" · 既有报告保留原快照",true)
  return fingerprintIndex(tx)
}
export async function fingerprintIndex(tx:Executor):Promise<FingerprintIndex>{
  const {bank,revision}=await activeVersion(tx)
  const versions=await tx.rows("SELECT bank_id,checksum,created_at,model_count,profile FROM fingerprint_banks ORDER BY created_at DESC")
  const activeIds=new Set(bank.numeric.models.map(model=>model.id))
  return {revision,activeId:bank.id,
    tokenizerClasses:bank.tokenizer?.classes.map(item=>({id:item.id,label:item.series})),banks:versions.map(row=>{
    const file=JSON.parse(String(row.profile)) as FingerprintFile
    const ids=new Set(file.numeric.models.map(model=>model.id))
    const added=[...ids].filter(id=>!activeIds.has(id)),missing=[...activeIds].filter(id=>!ids.has(id))
    return {id:String(row.bank_id),label:file.label,checksum:String(row.checksum),createdAt:Number(row.created_at),modelCount:Number(row.model_count),
      ...(added.length||missing.length?{changes:{added,missing}}:{}),
      source:file.source,sourceCommit:file.sourceCommit,notice:file.notice}
  }),references:bank.numeric.models.map(model=>({id:model.id,label:model.display_name,family:model.family,familyName:model.family_name,
    ...(model.local?{local:true as const}:{}),aliases:model.aliases??[],samples:model.response_count??model.reference_samples??0}))}
}
export async function installFingerprints(db:Database){
  await db.transaction(async tx=>{
    const [settings]=await tx.rows<{bank_id:string,revision:number}>("SELECT bank_id,revision FROM fingerprint_settings WHERE slot=1")
    const bank=await saveBank(tx,bundled)
    if(!settings){
      await tx.run("INSERT INTO fingerprint_settings(slot,bank_id,revision) VALUES(1,?,1)",[bank.id])
    }
    // Revision 2 can be an automatic upgrade from the first shipped bank.
    // An operator's explicit activation (including rollback) always wins.
    const first="numeric-ff823004-bf5b55fd615c",previous="numeric-329cd9b1-eedc34236571"
    if(settings&&[first,previous].includes(settings.bank_id)){
      const revision=Number(settings.revision)
      const automatic=revision===1||revision===2&&settings.bank_id===previous&&!!(await tx.rows(
        "SELECT bank_id FROM fingerprint_banks WHERE bank_id=?",[first])).length
      if(automatic&&!(await tx.rows("SELECT event_id FROM audit_events WHERE operation=? LIMIT 1",["切换数值参考库"])).length){
        const changed=await tx.run("UPDATE fingerprint_settings SET bank_id=?,revision=revision+1 WHERE slot=1 AND bank_id=? AND revision=?",
          [bank.id,settings.bank_id,revision])
        if(changed)await recordChange(tx,"系统","升级内置数值参考库",bank.id,settings.bank_id+" → "+bank.id,true)
      }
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
