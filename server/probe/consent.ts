import {createCipheriv,createDecipheriv,randomBytes,randomUUID} from "node:crypto"
import {z} from "zod"
import type {FastifyInstance} from "fastify"
import {digest,freshId,operator,rate} from "../auth.ts"
import {secret,type Database,type Executor} from "../database.ts"
import {requireMember,requireOwner} from "../members.ts"
import {approveWebsite,webAllowed} from "./website.ts"
import {AppError,checkScope,ephemeralToken,hostname} from "../validation.ts"
import {recordChange} from "../repository.ts"
import {addSchedule} from "./schedule.ts"
import {baseAddress} from "../../src/endpoint.ts"
import {allowedRoute,grantRoute,type TargetRoute} from "./run.ts"
import {resolveTarget,takeCredentials} from "./service.ts"
import type {GrantInfo,ServiceRecord} from "../../src/contracts.ts"
import {executeGrant} from "./worker.ts"

const invitation=z.string().trim().regex(/^[a-f0-9]{48}$/)
const grantId=z.object({id:z.uuid()}).strict()
type Grant=GrantInfo&{baseUrl:string,protocol:string,alias:string,tokenRevision:number}
const selectGrant="SELECT s.grant_id AS id,s.token_revision AS tokenRevision,s.service_id AS service,s.group_id AS groupId,s.model_id AS model,s.line_id AS line,s.base_url AS baseUrl,s.protocol_name AS protocol,s.model_alias AS alias,s.created_at AS createdAt,s.expires_at AS expiresAt,s.agreed_at AS consentedAt,s.revoked_at AS revokedAt,s.next_run AS nextRun,s.summary,a.suite_enabled AS suiteEnabled,a.next_suite AS nextSuite,w.domain AS website,p.source_name AS source,p.first_run AS firstRun,p.last_run AS lastRun,p.report_id AS reportId,p.repeat_suite AS repeatSuite,c.is_published AS reportPublished,r.score AS reportScore FROM supplier_consent s LEFT JOIN probe_schedule p ON s.grant_id=p.grant_id LEFT JOIN model_checks c ON c.run_id=p.report_id LEFT JOIN report_scores r ON r.run_id=p.report_id LEFT JOIN grant_access a ON s.grant_id=a.grant_id LEFT JOIN website_probes w ON s.grant_id=w.grant_id "
type GrantRow=Omit<Grant,"group"|"suiteEnabled">&{groupId:string,suiteEnabled:number|null}
function asGrant({groupId,suiteEnabled,...row}:GrantRow):Grant{
  return {...row,group:groupId,suiteEnabled:!!suiteEnabled,repeatSuite:!!row.repeatSuite}
}
export async function grantList(tx:Executor){
  const {mode_name}=(await tx.rows("SELECT mode_name FROM app_config WHERE config_id=1"))[0]
  const rows=await tx.rows<GrantRow>(selectGrant+"ORDER BY s.created_at DESC")
  if(mode_name==="live"){
    const sites=await tx.rows<{service_id:string,profile:string}>("SELECT service_id,profile FROM services WHERE service_id IN (SELECT service_id FROM supplier_consent)")
    const fixtures=new Set(sites.filter(s=>JSON.parse(s.profile).simulated).map(s=>s.service_id))
    return rows.filter(row=>!fixtures.has(row.service)).map(asGrant)
  }
  return rows.map(asGrant)
}
export async function lookupGrant(tx:Executor,where:string,args:string[]){
  const [row]=await tx.rows<GrantRow>(selectGrant+"WHERE "+where,args)
  if(!row)throw new AppError(404,"未找到有效授权")
  return asGrant(row)
}
export async function requireMerchantGrant(tx:Executor,member:string,grant:Grant){
  await requireOwner(tx,member,grant.service)
  const [current]=await tx.rows("SELECT o.verified_at FROM service_owners o JOIN service_claims c ON o.claim_id=c.claim_id AND c.domain=o.domain AND c.member_id=o.member_id AND c.service_id=o.service_id AND c.stage='approved' AND c.proof<>'demo-only' WHERE o.service_id=? AND o.member_id=?"+(tx.driver==="mysql"?" FOR UPDATE":""),[grant.service,member])
  if(grant.source!=="merchant"||!current||grant.createdAt<Number(current.verified_at))throw new AppError(403,"请使用自己授权的专用令牌")
}
export const matchesTarget=(grant:Grant,target:TargetRoute)=>target.provider.access===grant.baseUrl&&target.model.alias===grant.alias&&target.group.protocol===grant.protocol&&(!grant.website||grant.website===target.provider.domain)
function vaultKey(env:NodeJS.ProcessEnv){
  const raw=secret(env,"SUPPLIER_KEY")
  if(!/^[0-9a-f]{64}$/i.test(raw)||raw===secret(env,"SESSION_SECRET"))throw new AppError(503,"尚未配置独立的供应商托管密钥")
  return Buffer.from(raw,"hex")
}
export function vaultEnabled(env:NodeJS.ProcessEnv){
  try{vaultKey(env).fill(0);return true}catch{return false}
}
const binding=(grant:Grant)=>Buffer.from(JSON.stringify(["rs1",grant.id,grant.service,grant.group,grant.model,grant.line,grant.baseUrl,grant.protocol,grant.alias,grant.suiteEnabled,...(grant.website?[grant.website]:[]),...(grant.repeatSuite?["recurring"]:[]),...(grant.source==="operator"?["operator"]:[])]))
// A dedicated key outside the database binds this value to exactly one consent scope.
export function seal(token:string,grant:Grant,env:NodeJS.ProcessEnv){
  const iv=randomBytes(12),key=vaultKey(env)
  try{
    const cipher=createCipheriv("aes-256-gcm",key,iv)
    cipher.setAAD(binding(grant))
    const body=Buffer.concat([cipher.update(token,"utf8"),cipher.final()])
    return [iv,body,cipher.getAuthTag()].map(part=>part.toString("base64url")).join(".")
  }finally{key.fill(0)}
}
export function unseal(data:string,grant:Grant,env:NodeJS.ProcessEnv){
  const [iv,body,tag]=data.split(".").map(v=>Buffer.from(v,"base64url"))
  const key=vaultKey(env)
  try{
    const decipher=createDecipheriv("aes-256-gcm",key,iv)
    decipher.setAAD(binding(grant))
    decipher.setAuthTag(tag)
    return Buffer.concat([decipher.update(body),decipher.final()])
  }finally{key.fill(0)}
}
export const running=new Map<string,AbortController>()
async function revoke(tx:Executor,id:string,actor:string,reason:string){
  const updated=await tx.run("UPDATE supplier_consent SET ciphertext=NULL,invite_hash=NULL,revoked_at=?,next_run=NULL,summary=? WHERE grant_id=? AND revoked_at IS NULL",[Date.now(),reason,id])
  if(!updated)throw new AppError(409,"授权已失效")
  await tx.run("DELETE FROM website_probes WHERE grant_id=?",[id])
  await tx.run("DELETE FROM grant_access WHERE grant_id=?",[id])
  running.get(id)?.abort()
  await recordChange(tx,actor,"撤销供应商授权",id,reason)
}
export async function revokeServiceGrants(tx:Executor,service:string,reason:string){
  const active=await tx.rows("SELECT grant_id FROM supplier_consent WHERE service_id=? AND revoked_at IS NULL",[service])
  for(const row of active)await revoke(tx,String(row.grant_id),"系统",reason)
}
export async function revokeChangedTargets(tx:Executor,item?:ServiceRecord,enabled?:string[]){
  const relevant=await tx.rows<GrantRow>(selectGrant+"WHERE s.revoked_at IS NULL"+(item?" AND s.service_id=?":""),item?[item.id]:[])
  for(const row of relevant){
    const grant=asGrant(row)
    if(item&&(!item.active||item.access!==grant.baseUrl||!item.groups.some(g=>g.id===grant.group&&g.protocol===grant.protocol&&g.modelIds.includes(grant.model)))
      ||enabled&&!enabled.includes(grant.line))await revoke(tx,grant.id,"系统","接入配置已变化，原授权已清除")
  }
}

function authorizeTarget(target:TargetRoute,env:NodeJS.ProcessEnv){
  if(!vaultEnabled(env))throw new AppError(409,"托管未配置，暂时无法授权")
  if(!allowedRoute(target,env))throw new AppError(409,"该接入地址尚未获部署方授权")
}
const operatorGrant=checkScope.extend({confirmed:z.literal(true),suiteEnabled:z.boolean(),destination:z.string().min(1).max(280),token:ephemeralToken}).strict()
export async function createOperatorGrant(tx:Executor,env:NodeJS.ProcessEnv,actor:string,input:z.infer<typeof operatorGrant>){
  if(tx.driver==="mysql")await tx.rows("SELECT service_id FROM services WHERE service_id=? FOR UPDATE",[input.service])
  const target=await resolveTarget(tx,input,input.suiteEnabled)
  if(target.provider.simulated||target.provider.access!==input.destination||!baseAddress(input.destination,target.group.protocol))
    throw new AppError(409,"请核对已保存的真实接入地址、协议与型号")
  authorizeTarget(target,grantRoute(target,env,"operator"))
  const now=Date.now(),id=randomUUID()
  const [prior]=await tx.rows("SELECT grant_id FROM supplier_consent WHERE service_id=? AND group_id=? AND model_id=? AND line_id=? AND revoked_at IS NULL AND agreed_at IS NOT NULL",[input.service,input.group,input.model,input.line])
  if(prior)throw new AppError(409,"该组合已有授权，请先撤销。")
  const grant:Grant={...checkScope.parse(input),id,tokenRevision:1,source:"operator",baseUrl:target.provider.access,protocol:target.group.protocol,alias:target.model.alias,createdAt:now,expiresAt:now,consentedAt:now,revokedAt:null,nextRun:now,summary:"已接入，等待首次探测",suiteEnabled:input.suiteEnabled,repeatSuite:input.suiteEnabled,nextSuite:input.suiteEnabled?now:null}
  const cipher=seal(input.token,grant,env)
  await tx.run("INSERT INTO supplier_consent(grant_id,expires_at,service_id,group_id,model_id,line_id,base_url,protocol_name,model_alias,created_at,agreed_at,ciphertext,next_run,summary) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
    [id,now,grant.service,grant.group,grant.model,grant.line,grant.baseUrl,grant.protocol,grant.alias,now,now,cipher,now,grant.summary])
  await tx.run("INSERT INTO grant_access(grant_id,revoke_hash,suite_enabled,next_suite) VALUES(?,?,?,?)",[id,digest(freshId()),+grant.suiteEnabled,grant.nextSuite])
  await addSchedule(tx,id,"operator",!!grant.repeatSuite)
  await recordChange(tx,actor,"接入授权探测令牌",id,[grant.service,grant.group,grant.model,input.suiteEnabled?"连通性与自动验真":"连通性"].join(" · "))
  return {id}
}

export function registerConsent(app:FastifyInstance,db:Database,env:NodeJS.ProcessEnv){
  const protect={onRequest:app.csrfProtection,config:rate(15,60000)}
  app.get("/api/v1/ops/probe-results",async req=>{
    operator(req)
    return grantList(db)
  })
  app.get("/api/v1/account/grants",async req=>{
    const user=await requireMember(db,req)
    const rows=await db.rows<GrantRow>(selectGrant+" JOIN service_owners o ON o.service_id=s.service_id JOIN service_claims claim ON claim.claim_id=o.claim_id AND claim.domain=o.domain AND claim.member_id=o.member_id AND claim.service_id=o.service_id AND claim.stage='approved' AND claim.proof<>'demo-only' JOIN services target ON target.service_id=s.service_id AND target.domain=o.domain WHERE o.member_id=? AND target.active=1 AND p.source_name='merchant' AND s.created_at>=o.verified_at ORDER BY s.revoked_at IS NULL DESC,s.created_at DESC",[user.member_id])
    return rows.map(asGrant)
  })
  app.get("/api/v1/account/probe-options",async req=>{
    const user=await requireMember(db,req)
    const rows=await db.rows("SELECT s.domain FROM services s JOIN service_owners o ON o.service_id=s.service_id AND o.domain=s.domain LEFT JOIN website_probes w ON s.service_id=w.service_id WHERE o.member_id=? AND s.active=1 AND w.service_id IS NULL",[user.member_id])
    return rows.map(row=>String(row.domain)).filter(domain=>webAllowed(domain,env))
  })
  app.post("/api/v1/ops/grants",{...protect,bodyLimit:8192},async req=>{
    const actor=operator(req)
    const input=operatorGrant.parse(req.body)
    delete (req.body as {token?:string}).token
    try{return await db.transaction(tx=>createOperatorGrant(tx,env,actor,input))}
    finally{input.token=""}
  })
  app.post("/api/v1/account/grants",protect,async req=>{
    const input=takeCredentials(req,checkScope.extend({confirmed:z.literal(true),suiteEnabled:z.boolean(),repeatSuite:z.boolean().optional(),website:hostname.optional(),destination:z.string().max(280),token:ephemeralToken}).strict())
    try{
      return await db.transaction(async tx=>{
        if(tx.driver==="mysql")await tx.rows("SELECT service_id FROM services WHERE service_id=? FOR UPDATE",[input.service])
        const owner=await requireMember(tx,req)
        await requireOwner(tx,owner.member_id,input.service)
        const target=await resolveTarget(tx,input,false)
        if(target.provider.access!==input.destination||target.provider.simulated&&env.DATA_MODE==="live"||!baseAddress(input.destination,target.group.protocol))
          throw new AppError(409,"目标接口发生变化，请重新核对")
        authorizeTarget(target,grantRoute(target,env,"merchant"))
        const now=Date.now(),id=randomUUID()
        const [current]=await tx.rows("SELECT grant_id FROM supplier_consent WHERE service_id=? AND group_id=? AND model_id=? AND line_id=? AND revoked_at IS NULL AND agreed_at IS NOT NULL",[input.service,input.group,input.model,input.line])
        if(current)throw new AppError(409,"该组合已有授权，请先撤销。")
        const grant={...checkScope.parse(input),id,tokenRevision:1,repeatSuite:input.suiteEnabled&&!!input.repeatSuite,website:input.website,baseUrl:target.provider.access,protocol:target.group.protocol,alias:target.model.alias,createdAt:now,expiresAt:now,consentedAt:now,revokedAt:null,nextRun:now,summary:"商家已授权，等待采样",suiteEnabled:input.suiteEnabled,nextSuite:input.suiteEnabled?now:null}
        const cipher=seal(input.token,grant,env)
        await tx.run("INSERT INTO supplier_consent(grant_id,expires_at,service_id,group_id,model_id,line_id,base_url,protocol_name,model_alias,created_at,agreed_at,ciphertext,next_run,summary) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
          [id,now,grant.service,grant.group,grant.model,grant.line,grant.baseUrl,grant.protocol,grant.alias,now,now,cipher,now,grant.summary])
        await tx.run("INSERT INTO grant_access(grant_id,revoke_hash,suite_enabled,next_suite) VALUES(?,?,?,?)",[id,digest(freshId()),+grant.suiteEnabled,grant.nextSuite])
        await addSchedule(tx,id,"merchant",grant.repeatSuite,input.website)
        await approveWebsite(tx,id,grant.service,target.provider.domain,input.website,env)
        await recordChange(tx,owner.handle,"商家授权主动检测",id,grant.service+" · "+(grant.suiteEnabled?"连通性与模型验真":"连通性")+(input.website?" · 官网":""))
        return {id}
      })
    }finally{input.token=""}
  })
  app.post("/api/v1/account/rotate-grant",{...protect,bodyLimit:8192},async req=>{
    const input=takeCredentials(req,checkScope.extend({
      id:z.uuid(),confirmed:z.literal(true),token:ephemeralToken,destination:z.string().min(1).max(280),
      tokenRevision:z.number().int().positive()
    }).strict())
    try{
      return await db.transaction(async tx=>{
        if(tx.driver==="mysql")await tx.rows("SELECT service_id FROM services WHERE service_id=? FOR UPDATE",[input.service])
        const member=await requireMember(tx,req)
        const grant=await lookupGrant(tx,"s.grant_id=? AND s.revoked_at IS NULL AND s.agreed_at IS NOT NULL",[input.id])
        await requireMerchantGrant(tx,member.member_id,grant)
        if(grant.service!==input.service||grant.group!==input.group||grant.model!==input.model||grant.line!==input.line||grant.baseUrl!==input.destination)
          throw new AppError(409,"目标接口发生变化，请重新核对")
        const target=await resolveTarget(tx,grant,false)
        if(!matchesTarget(grant,target)||target.provider.simulated&&env.DATA_MODE==="live"||!baseAddress(input.destination,target.group.protocol))
          throw new AppError(409,"授权目标已变化或采样未开放")
        authorizeTarget(target,grantRoute(target,env,"merchant"))
        if(running.has(grant.id))throw new AppError(409,"检测正在进行")
        // Preserve the exact scope, first/next run, reports and revocation rights.
        // A stale tab cannot silently replace a newer credential.
        // Older workers in another process cannot finish with the new revision.
        const updated=await tx.run("UPDATE supplier_consent SET ciphertext=?,token_revision=token_revision+1,summary=CASE WHEN summary='检测中' THEN '商家已授权，等待采样' ELSE summary END WHERE grant_id=? AND revoked_at IS NULL AND agreed_at IS NOT NULL AND token_revision=?",
          [seal(input.token,grant,env),grant.id,input.tokenRevision])
        if(!updated)throw new AppError(409,"授权已更新，请刷新后重试。")
        await recordChange(tx,member.handle,"更换专用探测令牌",grant.id,[grant.service,grant.group,grant.model,grant.line].join(" · "))
        return {id:grant.id,tokenRevision:input.tokenRevision+1}
      })
    }finally{input.token=""}
  })
  app.post("/api/v1/account/revoke-grant",protect,async req=>{
    const {id}=grantId.parse(req.body)
    return db.transaction(async tx=>{
      const member=await requireMember(tx,req)
      const grant=await lookupGrant(tx,"s.grant_id=?",[id])
      await requireMerchantGrant(tx,member.member_id,grant)
      await revoke(tx,id,member.handle,"认证商家已撤销，托管内容已清除")
      return {ok:true}
    })
  })
  // Old browser tabs receive a migration message. No invitation can be
  // issued, redeemed or exchanged for a token through these routes.
  for(const path of ["ops/invites","supplier/preview","supplier/accept"]){
    app.post("/api/v1/"+path,protect,async req=>{
      req.body=undefined
      throw new AppError(410,"邀请已停用，请由认证站长自助授权。")
    })
  }
  app.post("/api/v1/supplier/revoke",protect,async req=>{
    const {code}=z.object({code:invitation}).strict().parse(req.body)
    return db.transaction(async tx=>{
      const grant=await lookupGrant(tx,"a.revoke_hash=?",[digest(code)])
      await revoke(tx,grant.id,"供应商","供应商已撤回授权，托管内容已清除")
      return {ok:true}
    })
  })
  app.post("/api/v1/ops/revoke",protect,async req=>{
    const actor=operator(req)
    const {id}=grantId.parse(req.body)
    return db.transaction(async tx=>{
      await revoke(tx,id,actor,"管理方已撤销，邀请及托管内容已清除")
      return {ok:true}
    })
  })
  app.post("/api/v1/ops/run",protect,async req=>{
    const actor=operator(req)
    const {id}=grantId.parse(req.body)
    return executeGrant(db,env,id,actor)
  })
}
