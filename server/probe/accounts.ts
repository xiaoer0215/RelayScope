import {createCipheriv,createDecipheriv,hkdfSync,randomBytes} from "node:crypto"
import type {FastifyInstance} from "fastify"
import {z} from "zod"
import {operator,rate} from "../auth.ts"
import {secret,type Database,type Executor} from "../database.ts"
import {recordChange} from "../repository.ts"
import {AppError,hostname,serviceId} from "../validation.ts"
import {vaultEnabled} from "./consent.ts"
import {registerApplicationTokens} from "./application-token.ts"

const target=z.object({service:serviceId,domain:hostname})
const account=z.object({username:z.string().trim().min(1).max(160),password:z.string().min(1).max(160)})
const request=z.discriminatedUnion("action",[
  target.extend({action:z.literal("status")}).strict(),
  target.extend({action:z.literal("save"),authorized:z.literal(true),...account.shape,version:z.string().max(32)}).strict(),
  target.extend({action:z.literal("view"),version:z.string().length(32)}).strict(),
  target.extend({action:z.literal("remove"),version:z.string().length(32)}).strict()
])

// Only a dedicated service account may be entrusted to the operator. The public application
// contains no credentials and remains usable when the optional vault is disabled.
export const dedicatedAccount=account.extend({authorized:z.literal(true)}).strict()
type Dedicated=z.infer<typeof account>
function accountKey(env:NodeJS.ProcessEnv,binding:string){
  if(env.DATA_MODE!=="live"||env.PROBE_OPERATOR_TARGETS!=="1"||!vaultEnabled(env))throw new AppError(403,"专用账号托管未启用")
  return Buffer.from(hkdfSync("sha256",Buffer.from(secret(env,"SUPPLIER_KEY"),"hex"),"relayscope/probe-account/v1",binding,32))
}
function protectAccount(env:NodeJS.ProcessEnv,id:string,domain:string,actor:string,input:Dedicated){
  const version=randomBytes(16).toString("hex")
  const key=accountKey(env,id)
  const raw=Buffer.from(JSON.stringify(account.parse(input)))
  try{
    const iv=randomBytes(12)
    const cipher=createCipheriv("aes-256-gcm",key,iv)
    cipher.setAAD(Buffer.from(JSON.stringify([id,domain,version,actor])))
    const body=Buffer.concat([cipher.update(raw),cipher.final()])
    return {version,sealed:Buffer.concat([iv,cipher.getAuthTag(),body]).toString("base64url")}
  }finally{key.fill(0);raw.fill(0)}
}
type Stored={version_id:string,ciphertext:string}
function readAccount(env:NodeJS.ProcessEnv,id:string,domain:string,actor:string,saved:Stored){
  const key=accountKey(env,id)
  try{
    const value=Buffer.from(saved.ciphertext,"base64url")
    const reader=createDecipheriv("aes-256-gcm",key,value.subarray(0,12))
    reader.setAuthTag(value.subarray(12,28))
    reader.setAAD(Buffer.from(JSON.stringify([id,domain,saved.version_id,actor])))
    const plain=Buffer.concat([reader.update(value.subarray(28)),reader.final()])
    try{return account.parse(JSON.parse(plain.toString()))}
    finally{plain.fill(0)}
  }catch{throw new AppError(409,"托管密钥或账号归属已变更，请重新保存专用账号")}
  finally{key.fill(0)}
}
export async function submitAccount(tx:Executor,env:NodeJS.ProcessEnv,id:string,domain:string,input:Dedicated){
  const {sealed,version}=protectAccount(env,"application/"+id,domain,"submission",input)
  await tx.run("INSERT INTO application_accounts(application_id,domain,version_id,updated_at,ciphertext) VALUES(?,?,?,?,?)",[id,domain,version,Date.now(),sealed])
}
export async function reviewAccount(tx:Executor,env:NodeJS.ProcessEnv,id:string,domain:string,actor:string,service?:string){
  const [row]=await tx.rows<Stored>("SELECT version_id,ciphertext FROM application_accounts WHERE application_id=? AND domain=?",[id,domain])
  if(!row)return
  if(service){
    const dedicated=readAccount(env,"application/"+id,domain,"submission",row)
    const {sealed,version}=protectAccount(env,service,domain,actor,dedicated)
    await tx.run("INSERT INTO operator_accounts(service_id,domain,version_id,updated_at,ciphertext) VALUES(?,?,?,?,?)",[service,domain,version,Date.now(),sealed])
  }
  await tx.run("DELETE FROM application_accounts WHERE application_id=?",[id])
  await recordChange(tx,actor,service?"移交专用账号":"清除申请专用账号",id,domain)
}
export async function readApplicationAccount(tx:Executor,env:NodeJS.ProcessEnv,id:string,domain:string){
  const [row]=await tx.rows<Stored>("SELECT c.version_id,c.ciphertext FROM application_accounts c JOIN applications a ON c.application_id=a.application_id AND c.domain=a.domain WHERE a.stage='pending' AND c.application_id=? AND c.domain=?"+(tx.driver==="mysql"?" FOR UPDATE":""),[id,domain])
  if(!row)throw new AppError(404,"没有可查看的专用账号")
  return readAccount(env,"application/"+id,domain,"submission",row)
}
export function registerOperatorAccounts(app:FastifyInstance,db:Database,env:NodeJS.ProcessEnv){
  app.post("/api/v1/ops/application-account",{onRequest:app.csrfProtection,config:rate(12),bodyLimit:1024},async(req,reply)=>{
    const actor=operator(req)
    const {id,domain}=z.object({id:z.uuid(),domain:hostname}).strict().parse(req.body)
    reply.header("Cache-Control","no-store")
    return db.transaction(async tx=>{
      const result=await readApplicationAccount(tx,env,id,domain)
      await recordChange(tx,actor,"查看申请专用账号",id,domain)
      return result
    })
  })
  registerApplicationTokens(app,db,env)
  app.post("/api/v1/ops/probe-account",{onRequest:app.csrfProtection,config:rate(40),bodyLimit:4096},async req=>{
    const actor=operator(req)
    const input=request.parse(req.body)
    const {service,domain}=input
    if(env.DATA_MODE!=="live"||env.PROBE_OPERATOR_TARGETS!=="1"||!vaultEnabled(env))throw new AppError(403,"专用账号托管未启用")
    try{
      return await db.transaction(async tx=>{
        const [site]=await tx.rows<{domain:string,profile:string}>("SELECT domain,profile FROM services WHERE service_id=?"+(tx.driver==="mysql"?" FOR UPDATE":""),[service])
        if(!site||JSON.parse(site.profile).simulated||site.domain!==domain)throw new AppError(409,"请先保存并确认服务商域名")
        const [saved]=await tx.rows<{version_id:string,updated_at:number,ciphertext:string}>("SELECT version_id,updated_at,ciphertext FROM operator_accounts WHERE service_id=? AND domain=?",[service,domain])
        const meta={version:saved?.version_id??"",updatedAt:Number(saved?.updated_at??0)}
        if(input.action==="status")return meta
        if(input.version!==meta.version)throw new AppError(409,"专用账号已更新，请重新打开该服务商")
        if(input.action==="remove"){
          await tx.run("DELETE FROM operator_accounts WHERE service_id=? AND domain=? AND version_id=?",[service,domain,input.version])
          await recordChange(tx,actor,"移除探测账号",service,domain)
          return {version:"",updatedAt:0}
        }
        if(input.action==="save"){
          const {version,sealed}=protectAccount(env,service,domain,actor,input)
          const updatedAt=Date.now()
          if(saved)await tx.run("UPDATE operator_accounts SET ciphertext=?,version_id=?,updated_at=? WHERE service_id=? AND domain=?",[sealed,version,updatedAt,service,domain])
          else await tx.run("INSERT INTO operator_accounts(service_id,domain,version_id,updated_at,ciphertext) VALUES(?,?,?,?,?)",[service,domain,version,updatedAt,sealed])
          await recordChange(tx,actor,"保存探测账号",service,domain)
          return {version,updatedAt}
        }
        const result=readAccount(env,service,domain,actor,saved)
        await recordChange(tx,actor,"查看探测账号",service,domain)
        return {...meta,...result}
      })
    }finally{if(input.action==="save"){input.username="";input.password=""}}
  })
}
