import {createHash} from "node:crypto"
import {readFileSync} from "node:fs"
import {gzipSync} from "node:zlib"
import {z} from "zod"
import type {FastifyInstance} from "fastify"
import type {Database} from "../database.ts"
import {operator,rate} from "../auth.ts"
import {AppError} from "../validation.ts"
import {recordChange} from "../repository.ts"
import {fingerprintFileSchema} from "./schema.ts"
import {activateBank,activeBank,activeVersion,bankById,bankSummary,fingerprintIndex,saveBank} from "./repository.ts"
import {buildDubiasBank,downloadDubias,supplementRevision} from "./dubias.ts"
import {registerGptRules} from "./gpt-rules.ts"
import {registerCapture} from "./capture.ts"
import {portableBank,withCaptures} from "./capture-bank.ts"
import {captureMessages} from "../../src/capture-types.ts"

const bankId=z.string().regex(/^numeric-[a-f0-9]{8}-[a-f0-9]{12}$/)
export function registerFingerprints(app:FastifyInstance,db:Database){
  registerCapture(app,db)
  registerGptRules(app,db)
  // Only the active aggregate numeric data is public. Never expose task
  // answers, tokenizer probes, inactive uploads or raw user replies here.
  let snapshot:{id:string,data:Buffer,gzip:Buffer,hash:string}|undefined
  app.get("/api/v1/verification/identity-reference",{config:rate(60)},async(req,reply)=>{
    const {id,label,source,sourceCommit,numeric}=await activeBank(db)
    if(!snapshot||id!==snapshot.id){
      const data=Buffer.from(JSON.stringify({label,source,sourceCommit,numeric}))
      snapshot={id,data,gzip:gzipSync(data,{level:2}),hash:createHash("sha256").update(data).digest("hex")}
    }
    const tag='"'+snapshot.hash+'"'
    reply.type("application/json").header("Vary","Accept-Encoding").header("Cache-Control","private, no-cache")
      .header("Cross-Origin-Resource-Policy","same-origin").header("ETag",tag).header("X-Reference-SHA256",snapshot.hash)
    if(req.headers["if-none-match"]===tag)return reply.code(304).send()
    if(/\bgzip\b/.test(req.headers["accept-encoding"]??""))return reply.header("Content-Encoding","gzip").send(snapshot.gzip)
    return reply.send(snapshot.data)
  })
  app.get("/api/v1/ops/fingerprints",async req=>{operator(req);return fingerprintIndex(db)})
  app.get("/api/v1/ops/fingerprints/:id/export",async(req,reply)=>{
    operator(req)
    const {id}=z.object({id:bankId}).parse(req.params),bank=await bankById(db,id)
    if(!bank)throw new AppError(404,"参考库不存在")
    return reply.header("Content-Disposition",'attachment; filename="'+id+'.json"').send(portableBank(bank))
  })
  app.post("/api/v1/ops/fingerprints/import",{onRequest:app.csrfProtection,config:rate(4,120000),bodyLimit:8*1024*1024},async req=>{
    const actor=operator(req),file=fingerprintFileSchema.parse(req.body)
    return db.transaction(async tx=>{
      const bank=await saveBank(tx,file)
      await recordChange(tx,actor,"导入数值参考库",bank.id,file.label+" · "+file.numeric.models.length+" 个参考型号",true)
      return bankSummary(bank)
    })
  })
  let syncing=false
  app.post("/api/v1/ops/fingerprints/sync",{onRequest:app.csrfProtection,config:rate(4,120000)},async req=>{
    const actor=operator(req)
    z.object({}).strict().parse(req.body)
    if(syncing)throw new AppError(409,"参考库正在同步，请稍后重试。")
    syncing=true
    try{
      // Keep network activity outside the write transaction. This only
      // prepares a version. Activation still uses the revision-checked route.
      const {bank:current,revision}=await activeVersion(db)
      const upstream=await downloadDubias().then(snapshot=>{
        const local=JSON.parse(readFileSync(new URL("../data/chanshui-supplements.json",import.meta.url),"utf8"))
        if(local.revision!==supplementRevision)throw Error("Unexpected supplement revision")
        return buildDubiasBank(snapshot,local.items,current.tokenizer)
      }).catch(()=>{throw new AppError(502,"Dubias 同步失败，请检查网络或参考库格式。")})
      let file
      try{file=withCaptures(upstream,current.local?.items??[])}
      catch(error){
        if(error instanceof AppError&&error.message===captureMessages.conflict)throw new AppError(409,captureMessages.syncConflict)
        throw error
      }
      return await db.transaction(async tx=>{
        if((await activeVersion(tx)).revision!==revision)throw new AppError(409,captureMessages.changed)
        const next=await saveBank(tx,file)
        await recordChange(tx,actor,"同步 Dubias 数值参考库",next.id,file.label+" · "+file.numeric.models.length+" 个参考型号")
        return bankSummary(next)
      })
    }finally{syncing=false}
  })
  app.post("/api/v1/ops/fingerprints/activate",{onRequest:app.csrfProtection,config:rate(10)},async req=>{
    const actor=operator(req),input=z.object({id:bankId,revision:z.number().int().positive()}).strict().parse(req.body)
    return db.transaction(async tx=>{
      const bank=await bankById(tx,input.id)
      if(!bank)throw new AppError(404,"参考库不存在")
      return activateBank(tx,bank,input.revision,actor)
    })
  })
}
