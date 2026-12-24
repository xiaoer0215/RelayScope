import {z} from "zod"
import type {FastifyInstance} from "fastify"
import {isGptReference,type GptFingerprintRules} from "../../src/gpt-fingerprint.ts"
import {operator,rate} from "../auth.ts"
import type {Database,Executor} from "../database.ts"
import {configuration,recordChange} from "../repository.ts"
import {AppError} from "../validation.ts"
import {activeBank} from "./repository.ts"

const reference=z.string().min(1).max(100)
const body=z.object({
  revision:z.number().int().positive(),waiveAbove90:z.boolean(),
  pairs:z.array(z.tuple([reference,reference])).max(128)
}).strict()

async function options(tx:Executor){
  const bank=await activeBank(tx)
  return bank.numeric.models.filter(model=>isGptReference(model.id,model.family))
    .map(model=>({id:model.id,label:model.display_name}))
}

export function registerGptRules(app:FastifyInstance,db:Database){
  const path="/api/v1/ops/fingerprints/gpt-rules"
  app.get(path,async(req,reply)=>{
    operator(req)
    reply.header("Cache-Control","private, no-store")
    const {settings}=await configuration(db)
    return {...settings.gptFingerprint,models:await options(db)}
  })
  app.post(path,{onRequest:app.csrfProtection,config:rate(20),bodyLimit:32768},async req=>{
    const actor=operator(req),input=body.parse(req.body)
    return db.transaction(async tx=>{
      if(tx.driver==="mysql"){
        // Bank activation also updates the catalog. Always lock in the same order.
        await tx.rows("SELECT slot FROM fingerprint_settings WHERE slot=1 FOR UPDATE")
        await tx.rows("SELECT config_id FROM app_config WHERE config_id=1 FOR UPDATE")
      }
      const {settings}=await configuration(tx)
      if(input.revision!==settings.gptFingerprint.revision)throw new AppError(409,"指纹规则已更新，请刷新后再保存。")
      const models=await options(tx),available=new Set(models.map(model=>model.id))
      const seen=new Set<string>()
      const pairs:GptFingerprintRules["pairs"]=[]
      for(const [a,b] of input.pairs){
        if(a===b||!available.has(a)||!available.has(b))throw new AppError(400,"请选择当前参考库中的两个不同 GPT 型号。")
        const pair:[string,string]=a<b?[a,b]:[b,a]
        const key=pair.join("|")
        if(seen.has(key))throw new AppError(400,"相近型号组合不能重复。")
        seen.add(key)
        pairs.push(pair)
      }
      const rules={revision:input.revision+1,waiveAbove90:input.waiveAbove90,pairs}
      settings.gptFingerprint=rules
      await tx.run("UPDATE app_config SET settings=? WHERE config_id=1",[JSON.stringify(settings)])
      await recordChange(tx,actor,"更新 GPT 指纹规则","gpt-fingerprint",
        "v"+rules.revision+" · 目标权重 > 90% 免扣"+(rules.waiveAbove90?"开启":"关闭")+" · 相近型号 "+pairs.length+" 组 "+pairs.map(pair=>pair.join(" / ")).join("、"),true)
      return {...rules,models}
    })
  })
}
