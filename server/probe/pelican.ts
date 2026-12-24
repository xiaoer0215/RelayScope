import {routeVisible} from "../group-visibility.ts"
import {randomUUID} from "node:crypto"
import {z} from "zod"
import {pelicanPrompt,readPelican,renderPelican} from "./drawing.ts"
export {rasterizePelican} from "./drawing.ts"
import type {FastifyInstance,FastifyRequest} from "fastify"
import {operator,rate} from "../auth.ts"
import {requireMember} from "../members.ts"
import {getModels,recordChange} from "../repository.ts"
import {resolveModelPlan} from "../../src/chanshui-family.ts"
import {AppError,serviceId} from "../validation.ts"
import type {Database,Executor} from "../database.ts"
import {lookupGrant,matchesTarget,requireMerchantGrant,running,unseal} from "./consent.ts"
import {illustrationTimeoutMs} from "./transport.ts"
import {resolveTarget} from "./service.ts"
import {allowedRoute,grantRoute,singleUseClient} from "./run.ts"

async function resolveIllustration(tx:Executor,req:FastifyRequest,id:string,ops:boolean,env:NodeJS.ProcessEnv){
  const actor=ops?operator(req):await requireMember(tx,req)
  const grant=await lookupGrant(tx,"s.grant_id=? AND s.revoked_at IS NULL AND s.agreed_at IS NOT NULL",[id])
  if(typeof actor!=="string")await requireMerchantGrant(tx,actor.member_id,grant)
  if(grant.source!==(ops?"operator":"merchant"))throw new AppError(403,"请使用自己授权的专用令牌")
  const route=await resolveTarget(tx,grant,false)
  const transport=grantRoute(route,env,grant.source)
  if(env.DATA_MODE!=="live"||route.provider.simulated||!matchesTarget(grant,route)||!allowedRoute(route,transport))throw new AppError(403,"授权目标已变化或采样未开放")
  return {grant,route,actor:typeof actor==="string"?actor:actor.handle}
}

export function registerPelicans(app:FastifyInstance,db:Database,env:NodeJS.ProcessEnv){
  const active=new Set<AbortController>()
  const cleanup=async()=>{try{await db.run("DELETE FROM pelican_runs WHERE expires_at>0 AND expires_at<=?",[Date.now()])}catch(error){app.log.error({err:error},"过期鹈鹕作品清理失败")}}
  const cleanupTimer=setInterval(cleanup,60000)
  cleanupTimer.unref()
  app.addHook("onReady",cleanup)
  app.addHook("onClose",async()=>clearInterval(cleanupTimer))
  app.addHook("onClose",async()=>{for(const controller of active)controller.abort()})
  for(const area of ["ops","account"]){
    app.post("/api/v1/"+area+"/pelican",{onRequest:app.csrfProtection,config:rate(4,600000),bodyLimit:512},async(req,reply)=>{
      const {id}=z.object({id:z.uuid(),confirmed:z.literal(true)}).strict().parse(req.body)
      if(running.has(id)||active.size>=2)throw new AppError(409,"检测正在进行")
      const controller=new AbortController()
      const cancel=()=>controller.abort()
      reply.raw.once("close",cancel)
      running.set(id,controller)
      active.add(controller)
      let token:Buffer|undefined
      try{
        const {grant,route}=await resolveIllustration(db,req,id,area==="ops",env)
        const [saved]=await db.rows("SELECT ciphertext FROM supplier_consent WHERE grant_id=? AND revoked_at IS NULL AND token_revision=?",[id,grant.tokenRevision])
        if(!saved?.ciphertext)throw new AppError(409,"请使用专用限额令牌")
        const signal=AbortSignal.any([controller.signal,AbortSignal.timeout(illustrationTimeoutMs+15000)])
        token=unseal(String(saved.ciphertext),grant,env)
        const ask=await singleUseClient(route.provider.access,route.model.alias,route.group.protocol,token.toString(),signal,true)
        const result=await ask(pelicanPrompt)
        if(result.truncated)throw new AppError(422,"已达到输出上限，绘图被截断。")
        if(!result.complete||!result.structure||result.invalid)throw new AppError(422,"模型未返回可展示的完整 SVG 图形。")
        const image=await renderPelican(result.text)
        const version=randomUUID()
        await db.transaction(async tx=>{
          if(tx.driver==="mysql")await tx.rows("SELECT service_id FROM services WHERE service_id=? FOR UPDATE",[grant.service])
          const {actor,route:now,grant:current}=await resolveIllustration(tx,req,id,area==="ops",env)
          if(signal.aborted||now.provider.domain!==route.provider.domain||current.tokenRevision!==grant.tokenRevision)throw new AppError(409,"授权对象已变化")
          const scope=[grant.service,grant.model,grant.group]
          await tx.run("DELETE FROM pelican_examples WHERE service_id=? AND model_id=? AND group_id=?",scope)
          await tx.run("INSERT INTO pelican_examples(service_id,model_id,group_id,version_id,domain,created_at,image_data) VALUES(?,?,?,?,?,?,?)",
            [...scope,version,route.provider.domain,Date.now(),JSON.stringify(image)])
          await recordChange(tx,actor,"生成鹈鹕",grant.service,grant.model)
        })
        return {version}
      }finally{
        reply.raw.off("close",cancel)
        token?.fill(0)
        running.delete(id)
        active.delete(controller)
      }
    })
  }
  const visible=" FROM pelican_examples e JOIN services s ON s.service_id=e.service_id AND s.domain=e.domain AND s.active=1 JOIN service_groups g ON g.service_id=e.service_id AND g.group_id=e.group_id "
  app.get("/api/v1/pelicans",async(req,reply)=>{
    const {service,recent}=z.object({service:serviceId.optional(),recent:z.literal("1").optional()}).strict().parse(req.query)
    if(recent){
      const asOf=Date.now()
      // Either source may supply the entire first page. Use the same tie-breaker before and after merging.
      const rows=await db.rows<{run_id:string,model_id:string,tested_at:number,image_data:string,service_id:string|null}>(
        "SELECT p.run_id,p.model_id,p.tested_at,i.image_data,s.service_id FROM run_visibility v JOIN private_runs p ON p.run_id=v.run_id JOIN run_illustrations i ON i.run_id=p.run_id LEFT JOIN services s ON s.service_id=v.service_id AND s.active=1 AND s.domain=v.bound_domain WHERE v.is_shared=1 AND (v.expires_at=0 OR v.expires_at>?) ORDER BY p.tested_at DESC,p.run_id DESC LIMIT 10",
        [asOf])
      reply.header("Cache-Control","private, no-store")
      const catalog=await getModels(db)
      const byId=new Map(catalog.map(m=>[m.id,m]))
      const records=rows.map(row=>{
        const image=readPelican(row.image_data)
        return {version:row.run_id,id:row.run_id,model:byId.get(row.model_id)?.id??"",createdAt:Number(row.tested_at),
          verdict:image.assessment?.verdict??"unknown",animated:!!image.animated,
          ...(row.service_id?{service:row.service_id}:{})}
      })
      const direct=await db.rows<{run_id:string,model_alias:string,tested_at:number,verdict:string,animated:number,duration_ms:number,usage:string|null}>(
        "SELECT run_id,model_alias,tested_at,verdict,animated,duration_ms,`usage` FROM pelican_runs WHERE (expires_at=0 OR expires_at>?) ORDER BY tested_at DESC,run_id DESC LIMIT 10",[asOf])
      return [...direct.map(row=>{
        const usage=row.usage?JSON.parse(row.usage) as {outputTokens?:number}:undefined
        // A supplied alias may contain a private route or hostname. Only display names from the public catalog.
        const model=byId.get(row.model_alias)??resolveModelPlan(catalog,row.model_alias)
        return {version:String(row.run_id),id:String(row.run_id),model:model?.alias??"",modelName:model?.name,
          createdAt:Number(row.tested_at),verdict:row.verdict,animated:!!row.animated,durationMs:Number(row.duration_ms),
          ...(typeof usage?.outputTokens==="number"&&Number.isFinite(usage.outputTokens)?{outputTokens:usage.outputTokens}:{})}
      }),...records]
        .sort((a,b)=>b.createdAt-a.createdAt||b.id.localeCompare(a.id)).slice(0,10)
    }
    const rows=await db.rows("SELECT g.profile,e.service_id AS service,e.model_id AS model,e.group_id AS groupId,e.version_id AS version,e.created_at AS createdAt"+visible+(service?"WHERE e.service_id=? ":"")+"ORDER BY e.created_at DESC",service?[service]:[])
    const examples=rows.filter(row=>routeVisible(String(row.profile),String(row.model))).slice(0,10)
    if(!examples.length)return []
    const images=await db.rows<{version_id:string,image_data:string}>("SELECT version_id,image_data FROM pelican_examples WHERE version_id IN ("+examples.map(()=>"?").join(",")+")",examples.map(row=>String(row.version)))
    const details=new Map(images.map(row=>{
      const image=readPelican(row.image_data)
      return [row.version_id,{verdict:image.assessment?.verdict??"unknown",animated:!!image.animated}]
    }))
    return examples.flatMap(({profile,...sample})=>{
      const detail=details.get(String(sample.version))
      return detail?[{...sample,...detail}]:[]
    })
  })
  app.get("/api/v1/pelicans/:version",async(req,reply)=>{
    const {version}=z.object({version:z.uuid()}).parse(req.params)
    const [row]=await db.rows("SELECT e.image_data,e.model_id,g.profile"+visible+"WHERE e.version_id=?",[version])
    if(row&&!routeVisible(String(row.profile),String(row.model_id)))throw new AppError(404,"未找到图片")
    let imageData=row?.image_data
    if(!imageData){
      const [personal]=await db.rows<{image_data:string}>(
        "SELECT i.image_data FROM run_visibility v JOIN run_illustrations i ON i.run_id=v.run_id WHERE v.run_id=? AND v.is_shared=1 AND (v.expires_at=0 OR v.expires_at>?)",
        [version,Date.now()])
      imageData=personal?.image_data
    }
    if(!imageData){
      const [direct]=await db.rows<{image_data:string}>("SELECT image_data FROM pelican_runs WHERE run_id=? AND (expires_at=0 OR expires_at>?)",[version,Date.now()])
      imageData=direct?.image_data
    }
    if(!imageData)throw new AppError(404,"未找到图片")
    const image=readPelican(String(imageData))
    const {still,review}=z.object({still:z.literal("1").optional(),review:z.literal("1").optional()}).parse(req.query)
    reply.header("Cache-Control","private, no-store")
    if(review)return reply.send({review:image.review??null,assessment:image.assessment??null})
    if(!still&&image.animated&&image.svg)return reply.type("image/svg+xml")
      .header("Content-Security-Policy","default-src 'none'; sandbox; frame-ancestors 'none'")
      .send(Buffer.from(image.svg,"base64"))
    return reply.type("image/png").send(Buffer.from(image.png,"base64"))
  })
}
