import {createCipheriv,createDecipheriv,hkdfSync,randomBytes,randomUUID} from "node:crypto"
import type {FastifyInstance} from "fastify"
import {z} from "zod"
import {operator,rate} from "../auth.ts"
import {secret,type Database,type Executor} from "../database.ts"
import {AppError,ephemeralToken,hostname,shortId} from "../validation.ts"
import {getModels,getServices,recordChange,saveService} from "../repository.ts"
import {getSuites} from "../suites.ts"
import type {GrantPlans} from "../../src/contracts.ts"
import {scheduledPlan,scheduledPresets} from "../../src/verification-plan.ts"
import {createOperatorGrant,vaultEnabled} from "./consent.ts"
import {discoverModels} from "./models.ts"

const input=z.object({group:z.string().trim().min(1).max(32),token:ephemeralToken}).strict()
export const dedicatedTokenInput=input.extend({authorized:z.literal(true)}).strict()
type ApplicationToken=z.infer<typeof dedicatedTokenInput>
type Stored={application_id:string,domain:string,group_name:string,version_id:string,ciphertext:string,updated_at:number}

function key(env:NodeJS.ProcessEnv,binding:string){
  const raw=secret(env,"SUPPLIER_KEY")
  if(env.DATA_MODE!=="live"||env.PROBE_OPERATOR_TARGETS!=="1"||!vaultEnabled(env))throw new AppError(403,"专用探测令牌托管未启用")
  return Buffer.from(hkdfSync("sha256",Buffer.from(raw,"hex"),"relayscope/application-token/v1",binding,32))
}
function seal(env:NodeJS.ProcessEnv,id:string,domain:string,group:string,token:string){
  const version=randomBytes(16).toString("hex"),cipherKey=key(env,JSON.stringify([id,domain,group,version])),iv=randomBytes(12)
  try{
    const cipher=createCipheriv("aes-256-gcm",cipherKey,iv)
    cipher.setAAD(Buffer.from(JSON.stringify([id,domain,group,version])))
    const body=Buffer.concat([cipher.update(token,"utf8"),cipher.final()])
    return {version,ciphertext:Buffer.concat([iv,cipher.getAuthTag(),body]).toString("base64url")}
  }finally{cipherKey.fill(0)}
}
function open(env:NodeJS.ProcessEnv,row:Stored){
  const cipherKey=key(env,JSON.stringify([row.application_id,row.domain,row.group_name,row.version_id]))
  try{
    const value=Buffer.from(row.ciphertext,"base64url"),decipher=createDecipheriv("aes-256-gcm",cipherKey,value.subarray(0,12))
    decipher.setAuthTag(value.subarray(12,28))
    decipher.setAAD(Buffer.from(JSON.stringify([row.application_id,row.domain,row.group_name,row.version_id])))
    const plain=Buffer.concat([decipher.update(value.subarray(28)),decipher.final()])
    try{return input.parse({group:row.group_name,token:plain.toString("utf8")})}
    finally{plain.fill(0)}
  }catch{throw new AppError(409,"托管令牌已失效，请重新提交")}
  finally{cipherKey.fill(0)}
}

export async function submitToken(tx:Executor,env:NodeJS.ProcessEnv,id:string,domain:string,value:ApplicationToken){
  try{
    const {version,ciphertext}=seal(env,id,domain,value.group,value.token)
    await tx.run("INSERT INTO application_tokens(application_id,domain,group_name,version_id,updated_at,ciphertext) VALUES(?,?,?,?,?,?)",
      [id,domain,value.group,version,Date.now(),ciphertext])
  }finally{value.token=""}
}

const applicationTokenRequest=z.object({id:z.uuid(),domain:hostname}).strict()
type TokenRequest=z.infer<typeof applicationTokenRequest>
const assign=applicationTokenRequest.extend({
  previewId:z.uuid(),model:shortId,confirmed:z.literal(true),preset:z.enum(scheduledPresets).optional()
}).strict()

async function approvedToken(tx:Executor,{id,domain}:TokenRequest){
  const service="s-"+id.slice(0,12)
  if(tx.driver==="mysql")await tx.rows("SELECT service_id FROM services WHERE service_id=? FOR UPDATE",[service])
  const [row]=await tx.rows<Stored>("SELECT t.* FROM application_tokens t JOIN applications a ON a.application_id=t.application_id AND a.domain=t.domain WHERE a.stage='approved' AND t.application_id=? AND t.domain=?"+(tx.driver==="mysql"?" FOR UPDATE":""),[id,domain])
  const [site]=await getServices(tx,false,service)
  if(!row||!site||site.domain!==domain||site.simulated)throw new AppError(404,"没有可查看的专用探测令牌")
  // Never forward a submitted key to a different API, including an allow-listed origin.
  if(new URL(site.access).hostname!==domain)throw new AppError(409,"目标接口发生变化，请重新核对")
  return {site,row}
}

export function registerApplicationTokens(app:FastifyInstance,db:Database,env:NodeJS.ProcessEnv){
  const protect={onRequest:app.csrfProtection,config:rate(12),bodyLimit:1024}
  // Short-lived, session-bound selection. The credential never enters this cache.
  type Preview={session:string,application:string,revision:number,version:string,group:string,until:number,models:Map<string,{alias:string,suite:number}>}
  const previews=new Map<string,Preview>()
  app.addHook("onClose",async()=>{previews.clear()})
  app.post("/api/v1/ops/application-token",protect,async(req,reply)=>{
    const actor=operator(req),request=applicationTokenRequest.parse(req.body)
    reply.header("Cache-Control","no-store")
    return db.transaction(async tx=>{
      const {row}=await approvedToken(tx,request)
      const result=open(env,row)
      await recordChange(tx,actor,"查看申请专用令牌",request.id,request.domain)
      return result
    })
  })
  app.post("/api/v1/ops/application-token/models",protect,async(req,reply)=>{
    const actor=operator(req),request=applicationTokenRequest.parse(req.body)
    reply.header("Cache-Control","no-store")
    const {site,row}=await db.transaction(async tx=>{
      const scope=await approvedToken(tx,request)
      await recordChange(tx,actor,"读取令牌可用型号",request.id,request.domain)
      return scope
    })
    const key=open(env,row)
    try{
      const group=site.groups.find(g=>g.name===key.group)??site.groups.find(g=>g.id===key.group)
      if(!group||group.hidden)throw new AppError(409,"令牌分组与已发布的分组不一致，请先核对服务商资料。")
      const found=await discoverModels(site.access,group.protocol,key.token,AbortSignal.timeout(18000))
      const available=new Set(found.models.filter(alias=>!found.protocols[alias]?.length||found.protocols[alias].includes(group.protocol)))
      // A matched model can be missing from the saved group until transfer succeeds.
      // Evaluate the catalog suites in one batch without changing published groups.
      const {matches,suites}=await db.transaction(async tx=>{
        const matches=(await getModels(tx)).filter(m=>available.has(m.alias)&&(group.modelIds.length<80||group.modelIds.includes(m.id)))
        if(!matches.length)throw new AppError(409,"未匹配到可探测的型号，请先核对平台模型目录。")
        return {matches,suites:await getSuites(tx,matches)}
      })
      const models=new Map(matches.map((model,i)=>[model.id,{alias:model.alias,suite:suites[i].number}]))
      const plansByModel:Record<string,GrantPlans["plans"]>=Object.fromEntries(matches.map((model,i)=>[
        model.id,scheduledPresets.map(preset=>{
          const {total,allowed,reason}=scheduledPlan(suites[i],model.alias,group.protocol,true,preset)
          return {preset,total,allowed,reason}
        })
      ]))
      const previewId=randomUUID(),now=Date.now()
      for(const [id,item] of previews)if(item.until<=now)previews.delete(id)
      if(previews.size>=200)previews.delete(previews.keys().next().value!)
      previews.set(previewId,{session:req.session.sessionId,application:request.id,revision:site.revision,version:row.version_id,group:group.id,until:now+600000,models})
      return {previewId,models:[...models.keys()],plansByModel,group:group.id,destination:site.access}
    }finally{key.token=""}
  })
  app.post("/api/v1/ops/application-token/connect",protect,async req=>{
    const actor=operator(req),request=assign.parse(req.body)
    const preview=previews.get(request.previewId)
    const selected=preview?.models.get(request.model)
    if(!preview||!selected||preview.session!==req.session.sessionId||preview.until<=Date.now()||preview.application!==request.id)
      throw new AppError(409,"请重新读取可用模型。")
    const result=await db.transaction(async tx=>{
      const {site,row}=await approvedToken(tx,request)
      const group=site.groups.find(g=>g.id===preview.group)
      if(!group||group.hidden||site.revision!==preview.revision||row.version_id!==preview.version)throw new AppError(409,"请重新读取可用模型。")
      const model=(await getModels(tx)).find(m=>m.id===request.model)
      if(!model||model.alias!==selected.alias||request.preset&&(await getSuites(tx,[model]))[0].number!==selected.suite)
        throw new AppError(409,"请重新读取可用模型。")
      const key=open(env,row)
      try{
        if(!group.modelIds.includes(request.model)){
          group.modelIds.push(request.model)
          await saveService(tx,site,actor)
        }
        // Legacy clients only confirmed connectivity. Only an explicit preset grants recurring verification.
        const grant=await createOperatorGrant(tx,env,actor,{confirmed:true,service:site.id,group:group.id,model:request.model,line:env.PROBE_LINE??"main",
          destination:site.access,token:key.token,suiteEnabled:request.preset!==undefined,preset:request.preset})
        // Transfer custody atomically. Revocation must not leave a second copy on the application.
        const removed=await tx.run("DELETE FROM application_tokens WHERE application_id=? AND version_id=?",[request.id,row.version_id])
        if(!removed)throw new AppError(409,"请重新读取可用模型。")
        await recordChange(tx,actor,"移交申请探测令牌",request.id,site.domain)
        return grant
      }finally{key.token=""}
    })
    previews.delete(request.previewId)
    return result
  })
}
