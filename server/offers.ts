import {publicGroupIndex} from "./group-visibility.ts"
import {createCipheriv,createDecipheriv,createHmac,randomBytes,randomUUID} from "node:crypto"
import type {FastifyInstance,FastifyReply} from "fastify"
import {z} from "zod"
import {operator,rate} from "./auth.ts"
import {secret,type Database,type Executor} from "./database.ts"
import {dateOf,getModels,getServices,recordChange} from "./repository.ts"
import {requireMember,requireOwner} from "./members.ts"
import {notifyMember} from "./notifications.ts"
import {ledger} from "./wallet.ts"
import {AppError,ephemeralToken,label,serviceId,shortId} from "./validation.ts"
import {allowedOrigins,ProbeFailure,singleUseClient} from "./probe/run.ts"
import {safeContent} from "./text.ts"
import type {Offer} from "../src/community.ts"
import type {Protocol} from "../src/data.ts"

const inventory=z.number().int().min(1).max(100)
const common={service:serviceId,title:label(60),details:label(280),total:inventory,consent:z.literal(true),claimPolicy:z.enum(["once","monthly"]).default("once")}
const cards=z.array(z.string().trim().min(4).max(180).regex(/^[a-zA-Z0-9_.:-]+$/)).max(100).optional()
const offerInput=z.discriminatedUnion("kind",[
  z.object({...common,kind:z.literal("trial"),group:shortId,model:shortId,token:ephemeralToken.optional(),
    calls:z.number().int().min(1).max(1000),expiresAt:z.number().int().min(1).max(253402300799999).optional()}).strict(),
  z.object({...common,kind:z.literal("voucher"),cards,amount:z.number().int().min(1).max(10000).optional()}).strict(),
  z.object({...common,kind:z.literal("credit"),cards,amount:z.number().int().min(1).max(10000)}).strict()
])
const action=z.object({id:z.uuid()}).strict()
const claimAction=action.extend({claimId:z.uuid().optional()}).strict()
const decision=action.extend({approved:z.boolean(),note:z.string().trim().max(220)}).strict()
type OfferRow={offer_id:string,service_id:string,member_id:string,kind:Offer["kind"],title:string,details:string,total:number,remaining:number,stage:Offer["stage"],created_at:number,scope:string,note:string,ciphertext:string|null}
type Scope={base?:string,group?:string,model?:string,alias?:string,protocol?:Protocol,amount?:number,delivery?:"voucher",calls?:number,expiresAt?:number,claimPolicy?:"once"|"monthly"}
const columns="f.offer_id,f.service_id,f.member_id,f.kind,f.title,f.details,f.total,f.remaining,f.stage,f.created_at,f.scope,f.note"
function present(row:OfferRow&{calls_left?:number|null},privateView=false):Offer{
  const {amount,group,model,delivery,calls,expiresAt,claimPolicy}=JSON.parse(row.scope) as Scope
  return {id:row.offer_id,service:row.service_id,kind:row.kind,title:row.title,details:row.details,total:row.total,
    remaining:row.remaining,createdAt:row.created_at,stage:row.stage,group,model,amount,delivery,calls,expiresAt,
    callsLeft:row.calls_left??undefined,note:privateView?row.note:undefined,claimPolicy:claimPolicy??"once"}
}
export async function listOffers(tx:Executor,scope:"ops"|"public"|"mine"|"usage",id?:string,service?:string){
  if(scope==="usage"){
    const rows=await tx.rows<OfferRow&{claim_id:string|null,used_at:number}>("SELECT "+columns+",c.claim_id,COALESCE(c.used_at,u.used_at) AS used_at,COALESCE(c.calls_left,p.calls_left) AS calls_left FROM offers f JOIN offer_usage u ON u.offer_id=f.offer_id LEFT JOIN offer_claims c ON c.offer_id=u.offer_id AND c.member_id=u.member_id LEFT JOIN trial_passes p ON p.offer_id=u.offer_id AND p.member_id=u.member_id WHERE u.member_id=? AND COALESCE(c.stage,u.stage)='done' ORDER BY COALESCE(c.used_at,u.used_at) DESC,c.claim_id DESC LIMIT 100",[id!])
    return rows.map(row=>({...present(row),used:true,claimId:row.claim_id??undefined,claimedAt:row.used_at}))
  }
  if(scope==="public"){
    const rows=await tx.rows<OfferRow&{used:string|null,used_at:number|null,claim_id:string|null}>("SELECT "+columns+",u.stage AS used,u.used_at,p.calls_left,(SELECT c.claim_id FROM offer_claims c WHERE c.offer_id=f.offer_id AND c.member_id=u.member_id AND c.used_at=u.used_at ORDER BY c.claim_id DESC LIMIT 1) AS claim_id FROM offers f JOIN services s ON f.service_id=s.service_id JOIN service_owners o ON o.service_id=s.service_id AND o.domain=s.domain AND f.member_id=o.member_id JOIN members m ON m.member_id=o.member_id LEFT JOIN offer_usage u ON f.offer_id=u.offer_id AND u.member_id=? LEFT JOIN trial_passes p ON p.offer_id=f.offer_id AND p.member_id=u.member_id WHERE s.active=1 AND m.enabled=1 AND m.handle NOT LIKE '演示·%' AND f.stage='approved' AND (f.remaining>0 OR u.stage='done')"+(service?" AND f.service_id=?":"")+" ORDER BY f.created_at DESC LIMIT 500",[id??"",...(service?[service]:[])])
    const offers=rows.map(row=>{
      const item=present(row),claimable=!row.used||item.claimPolicy==="monthly"&&dateOf(Number(row.used_at)).slice(0,7)!==dateOf(Date.now()).slice(0,7)
      return {...item,used:!!row.used,claimable:claimable&&row.remaining>0,claimId:claimable?undefined:row.claim_id??undefined,claimedAt:row.used_at??undefined}
    }).filter(o=>!o.expiresAt||o.expiresAt>Date.now())
    if(!offers.some(item=>item.group))return offers
    const visible=await publicGroupIndex(tx,service)
    return offers.filter(o=>!o.group||visible(o.service,o.group,o.model))
  }
  const rows=await tx.rows<OfferRow>("SELECT "+columns+" FROM offers f "+(scope==="mine"?"WHERE f.member_id=? ":"JOIN members m ON m.member_id=f.member_id WHERE m.handle NOT LIKE '演示·%' ")+"ORDER BY f.created_at DESC LIMIT 500",scope==="mine"?[id!]:[])
  return rows.map(row=>present(row,true))
}
function vaultKey(env:NodeJS.ProcessEnv){
  const raw=secret(env,"OFFER_KEY")
  if(!/^[0-9a-f]{64}$/i.test(raw)||[secret(env,"SESSION_SECRET"),secret(env,"SUPPLIER_KEY")].includes(raw))throw new AppError(503,"未配置商家专用托管密钥")
  return Buffer.from(raw,"hex")
}
function encrypt(value:string,binding:string,env:NodeJS.ProcessEnv){
  const iv=randomBytes(12),key=vaultKey(env)
  try{
    const cipher=createCipheriv("aes-256-gcm",key,iv)
    cipher.setAAD(Buffer.from(binding))
    const bytes=Buffer.concat([cipher.update(value,"utf8"),cipher.final()])
    return Buffer.concat([iv,cipher.getAuthTag(),bytes]).toString("base64url")
  }finally{key.fill(0)}
}
function decrypt(value:string,binding:string,env:NodeJS.ProcessEnv){
  const data=Buffer.from(value,"base64url"),key=vaultKey(env)
  try{
    const cipher=createDecipheriv("aes-256-gcm",key,data.subarray(0,12))
    cipher.setAAD(Buffer.from(binding))
    cipher.setAuthTag(data.subarray(12,28))
    return Buffer.concat([cipher.update(data.subarray(28)),cipher.final()])
  }finally{key.fill(0)}
}
const active=new Map<string,Set<AbortController>>()
function tokenHash(token:string,env:NodeJS.ProcessEnv){
  const key=vaultKey(env)
  try{return createHmac("sha256",key).update(token).digest("hex")}
  finally{key.fill(0)}
}
async function endOffer(tx:Executor,row:OfferRow,stage:"rejected"|"revoked",note:string){
  const change=await tx.run("UPDATE offers SET stage=?,note=?,updated_at=?,ciphertext=NULL WHERE offer_id=? AND stage=? AND remaining=?",[stage,note,Date.now(),row.offer_id,row.stage,row.remaining])
  if(!change)throw new AppError(409,"发布记录已更新，请重新确认")
  const scope=JSON.parse(row.scope) as Scope
  if(row.kind==="credit"&&!scope.delivery&&row.remaining>0){
    const amount=Number(scope.amount)*row.remaining
    if(!await tx.run("UPDATE members SET credit=credit+? WHERE member_id=? AND credit<=?",[amount,row.member_id,1000000000-amount]))throw new AppError(409,"账户余额上限，无法退回")
    await tx.run("INSERT INTO member_ledger(entry_id,member_id,event_name,points,credit,created_at) VALUES(?,?,?,0,?,?)",["refund-"+row.offer_id,row.member_id,"退回未领取额度",amount,Date.now()])
  }
  for(const controller of active.get(row.offer_id)??[])controller.abort()
  if(scope.calls)await tx.run("UPDATE trial_passes SET ciphertext=NULL WHERE offer_id=?",[row.offer_id])
  if(scope.calls)await tx.run("UPDATE offer_claims SET ciphertext=NULL WHERE offer_id=?",[row.offer_id])
  await tx.run("UPDATE voucher_inventory SET ciphertext=NULL WHERE offer_id=? AND recipient IS NULL",[row.offer_id])
}

export async function revokeOffers(tx:Executor,column:"member_id"|"service_id",id:string,note:string){
  const rows=await tx.rows<OfferRow>("SELECT * FROM offers WHERE "+column+"=? AND stage IN ('pending','approved')",[id])
  for(const row of rows){
    await endOffer(tx,row,"revoked",note)
    await notifyMember(tx,row.member_id,"publish","福利活动已下架",row.title+" · "+note,"account/publish?offer="+row.offer_id)
  }
}
async function getOffer(tx:Executor,id:string){
  const [row]=await tx.rows<OfferRow>("SELECT * FROM offers WHERE offer_id=?"+(tx.driver==="mysql"?" FOR UPDATE":""),[id])
  if(!row)throw new AppError(404,"未找到发布记录")
  return row
}
async function reserve(tx:Executor,offer:OfferRow,user:string){
  if(user===offer.member_id)throw new AppError(403,"商家不可领取自己的活动")
  await requireOwner(tx,offer.member_id,offer.service_id)
  const ok=await tx.run("UPDATE offers SET remaining=remaining-1 WHERE offer_id=? AND stage='approved' AND remaining>0",[offer.offer_id])
  if(!ok)throw new AppError(409,"尚未上架或名额已用完")
  const scope=JSON.parse(offer.scope) as Scope,now=Date.now()
  const [previous]=await tx.rows<{used_at:number,stage:string}>("SELECT used_at,stage FROM offer_usage WHERE offer_id=? AND member_id=?",[offer.offer_id,user])
  if(previous&&(scope.claimPolicy!=="monthly"||previous.stage==="running"||dateOf(Number(previous.used_at)).slice(0,7)===dateOf(now).slice(0,7)))throw new AppError(409,scope.claimPolicy==="monthly"?"本月已经领取过该福利":"每位用户仅可参与一次")
  const stage=offer.kind==="trial"&&!scope.calls?"running":"done",claim=randomUUID()
  if(previous)await tx.run("UPDATE offer_usage SET used_at=?,stage=?,card_id=NULL WHERE offer_id=? AND member_id=?",[now,stage,offer.offer_id,user])
  else await tx.run("INSERT INTO offer_usage(offer_id,member_id,used_at,stage) VALUES(?,?,?,?)",[offer.offer_id,user,now,stage])
  await tx.run("INSERT INTO offer_claims(claim_id,offer_id,member_id,used_at,stage) VALUES(?,?,?,?,?)",[claim,offer.offer_id,user,now,stage])
  return claim
}
async function ensureTarget(tx:Executor,service:string,group:string,model:string,env:NodeJS.ProcessEnv){
  const [provider]=await getServices(tx,false,service)
  const current=provider?.groups.find(item=>!item.hidden&&item.id===group&&item.modelIds.includes(model))
  const item=(await getModels(tx)).find(m=>m.id===model)
  if(!provider||!current||!item)throw new AppError(409,"接口配置已变化")
  if(!allowedOrigins(env).includes(new URL(provider.access).origin))throw new AppError(409,"目标接口未在平台授权范围中")
  return {base:provider.access,group,model,alias:item.alias,protocol:current.protocol}
}

async function trialTarget(tx:Executor,offer:OfferRow,env:NodeJS.ProcessEnv){
  const scope=JSON.parse(offer.scope) as Scope
  if(!offer.ciphertext||!scope.group||!scope.model||scope.expiresAt&&scope.expiresAt<=Date.now())throw new AppError(409,"试用已截止")
  const current=await ensureTarget(tx,offer.service_id,scope.group,scope.model,env)
  if(Object.entries(current).some(([key,value])=>scope[key as keyof Scope]!==value))throw new AppError(409,"接口已变化，请商家重新授权")
  return {...current,calls:scope.calls,expiresAt:scope.expiresAt,claimPolicy:scope.claimPolicy}
}

type Pass={claim_id?:string,offer_id:string,member_id:string,pass_hash:string,ciphertext:string|null,calls_left:number,used_at?:number}
async function trialPass(tx:Executor,offer:string,member:string,claim?:string){
  const [current]=await tx.rows<Pass>("SELECT claim_id,offer_id,member_id,pass_hash,ciphertext,calls_left,used_at FROM offer_claims WHERE offer_id=? AND member_id=? AND pass_hash IS NOT NULL"+(claim?" AND claim_id=?":"")+" ORDER BY used_at DESC,claim_id DESC LIMIT 1",[offer,member,...(claim?[claim]:[])])
  if(current||claim)return current
  return (await tx.rows<Pass>("SELECT offer_id,member_id,pass_hash,ciphertext,calls_left FROM trial_passes WHERE offer_id=? AND member_id=?",[offer,member]))[0]
}
async function runTrial(db:Database,env:NodeJS.ProcessEnv,reply:FastifyReply,prompt:string,
  source:{id:string,member:string,claimId?:string}|{hash:string,member:string}){
  const {offer,member,scope,pass,claim}=await db.transaction(async tx=>{
    const bound="hash" in source?(await tx.rows<Pass>("SELECT claim_id,offer_id,member_id,pass_hash,ciphertext,calls_left,used_at FROM offer_claims WHERE pass_hash=?",[source.hash]))[0]??(await tx.rows<Pass>("SELECT offer_id,member_id,pass_hash,ciphertext,calls_left FROM trial_passes WHERE pass_hash=?",[source.hash]))[0]:undefined
    if("hash" in source&&bound?.member_id!==source.member)throw new AppError(401,"试用令牌无效")
    const member=source.member
    const offer=await getOffer(tx,"id" in source?source.id:bound!.offer_id)
    if(offer.kind!=="trial"||offer.stage!=="approved")throw new AppError(409,"试用已截止")
    const scope=await trialTarget(tx,offer,env)
    let claim:string|undefined,pass:Pass|undefined=bound
    if(scope.calls){
      await requireOwner(tx,offer.member_id,offer.service_id)
      pass??=await trialPass(tx,offer.offer_id,member,"claimId" in source?source.claimId:undefined)
      if(!pass)throw new AppError(409,"请先领取试用令牌或检查剩余次数。")
      const ok=pass.claim_id?await tx.run("UPDATE offer_claims SET calls_left=calls_left-1 WHERE claim_id=? AND calls_left>0 AND ciphertext IS NOT NULL AND EXISTS (SELECT 1 FROM members WHERE member_id=? AND enabled=1)",[pass.claim_id,member]):await tx.run("UPDATE trial_passes SET calls_left=calls_left-1 WHERE offer_id=? AND member_id=? AND calls_left>0 AND ciphertext IS NOT NULL AND EXISTS (SELECT 1 FROM members WHERE member_id=? AND enabled=1)",[offer.offer_id,member,member])
      if(!ok)throw new AppError(409,"请先领取试用令牌或检查剩余次数。")
      if(pass.claim_id)await tx.run("UPDATE trial_passes SET calls_left=calls_left-1 WHERE offer_id=? AND member_id=? AND pass_hash=? AND calls_left>0",[offer.offer_id,member,pass.pass_hash])
    }else claim=await reserve(tx,offer,member)
    return {offer,member,scope,pass,claim}
  })
  const id=offer.offer_id,controller=new AbortController()
  if(!active.has(id))active.set(id,new Set())
  active.get(id)!.add(controller)
  const stop=()=>controller.abort()
  reply.raw.once("close",stop)
  let key:Buffer|undefined
  try{
    const timeout=Math.min(28000,(scope.expiresAt??Infinity)-Date.now())
    if(timeout<=0||!offer.ciphertext)throw new AppError(409,"试用已截止")
    key=decrypt(offer.ciphertext,"trial/"+id+"/"+offer.member_id+"/"+offer.scope,env)
    const signal=AbortSignal.any([controller.signal,AbortSignal.timeout(timeout)])
    const client=await singleUseClient(scope.base,scope.alias,scope.protocol,key.toString(),signal)
    const output=await client(prompt,{maxOutputTokens:512})
    if(!output.text.trim()||output.text.includes(key.toString())||output.invalid||!output.ended)throw new AppError(502,"上游未返回有效回复")
    const text=output.text.slice(0,3000)
    return await db.transaction(async tx=>{
      const current=await getOffer(tx,id)
      if(signal.aborted||current.stage!=="approved"||current.scope!==offer.scope||scope.expiresAt&&scope.expiresAt<=Date.now())throw new AppError(409,"试用已中止")
      if(scope.calls){
        const [remaining]=pass?.claim_id?await tx.rows<Pass>("SELECT calls_left FROM offer_claims WHERE claim_id=?",[pass.claim_id]):await tx.rows<Pass>("SELECT calls_left FROM trial_passes WHERE offer_id=? AND member_id=?",[id,member])
        return {text,callsLeft:remaining.calls_left}
      }
      const ok=await tx.run("UPDATE offer_usage SET stage='done' WHERE offer_id=? AND member_id=? AND stage='running'",[id,member])
      if(!ok)throw new AppError(409,"试用已中止")
      if(claim)await tx.run("UPDATE offer_claims SET stage='done' WHERE claim_id=? AND stage='running'",[claim])
      await tx.run("UPDATE offers SET ciphertext=NULL WHERE offer_id=? AND remaining=0 AND NOT EXISTS(SELECT 1 FROM offer_usage WHERE offer_id=? AND stage='running')",[id,id])
      return {text}
    })
  }catch(error){
    await db.transaction(async tx=>{
      if(scope.calls){
        if(pass?.claim_id)await tx.run("UPDATE offer_claims SET calls_left=calls_left+1 WHERE claim_id=? AND calls_left<?",[pass.claim_id,scope.calls])
        await tx.run("UPDATE trial_passes SET calls_left=calls_left+1 WHERE offer_id=? AND member_id=? AND pass_hash=? AND calls_left<?",[id,member,pass!.pass_hash,scope.calls])
        return
      }
      const changed=await tx.run("DELETE FROM offer_usage WHERE offer_id=? AND member_id=? AND stage='running'",[id,member])
      if(changed)await tx.run("UPDATE offers SET remaining=remaining+1 WHERE offer_id=?",[id])
      if(claim)await tx.run("DELETE FROM offer_claims WHERE claim_id=? AND stage='running'",[claim])
    })
    if(error instanceof ProbeFailure&&error.quotaExhausted){
      await db.transaction(async tx=>{
        const current=await getOffer(tx,id)
        if(current.stage!=="approved")return
        await endOffer(tx,current,"revoked","上游令牌额度已用尽或没有可用资源，试用已截止。")
        await notifyMember(tx,current.member_id,"publish","在线试用已截止",current.title+" · 上游令牌额度已用尽或没有可用资源，请核实后重新发布。","account/publish?offer="+id)
      })
      throw new AppError(409,"上游试用额度已用尽，活动已截止")
    }
    throw new AppError(502,"本次试用未完成，请稍后再试")
  }finally{
    key?.fill(0)
    reply.raw.off("close",stop)
    active.get(id)?.delete(controller)
    if(!active.get(id)?.size)active.delete(id)
  }
}

export function registerOffers(app:FastifyInstance,db:Database,env:NodeJS.ProcessEnv){
  const guard={onRequest:app.csrfProtection,config:rate(12)}
  app.get("/api/v1/offers",async req=>{
    const {service}=z.object({service:serviceId.optional()}).strict().parse(req.query)
    return listOffers(db,"public",req.session.memberId,service)
  })
  app.post("/api/v1/account/offers",guard,async req=>{
    const body=req.body as {token?:string,cards?:string[]}
    let input:z.infer<typeof offerInput>
    try{input=offerInput.parse(body)}
    finally{if(body&&typeof body==="object"){delete body.token;delete body.cards}}
    try{
      const {service,title,details,total}=input,kind=input.kind==="credit"?"voucher":input.kind
      safeContent(title,true)
      safeContent(details,true)
      const id=randomUUID(),now=Date.now()
      return await db.transaction(async tx=>{
        const {member_id:member}=await requireMember(tx,req)
        await requireOwner(tx,member,service)
        let scope:Scope={claimPolicy:input.claimPolicy},cipher:string|null=null
        if(input.kind==="trial"){
          if(!input.token||title.includes(input.token)||details.includes(input.token))throw new AppError(400,"需要独立的专用试用令牌，不能出现在展示内容中")
          if(input.expiresAt&&input.expiresAt<=now)throw new AppError(400,"截止时间必须晚于当前时间。")
          scope={...await ensureTarget(tx,service,input.group,input.model,env),calls:input.calls,expiresAt:input.expiresAt,claimPolicy:input.claimPolicy}
          cipher=encrypt(input.token,"trial/"+id+"/"+member+"/"+JSON.stringify(scope),env)
        }
        // Keep pre-v40 balance offers redeemable, but issue all new credit as vouchers.
        if(input.kind!=="trial")scope={amount:input.amount,delivery:"voucher",claimPolicy:input.claimPolicy}
        if(input.kind!=="trial"&&(!input.cards||input.cards.length!==total||new Set(input.cards).size!==total))throw new AppError(400,"请按数量填写互不重复的兑换码")
        await tx.run("INSERT INTO offers(offer_id,member_id,service_id,kind,title,details,total,remaining,stage,created_at,updated_at,scope,ciphertext,note) VALUES(?,?,?,?,?,?,?,?,'pending',?,?,?,?,'')",
          [id,member,service,kind,title,details,total,total,now,now,JSON.stringify(scope),cipher])
        if(input.kind!=="trial"&&input.cards){
          for(let i=0;i<total;i++){
            const cid=randomUUID(),code=input.cards[i]
            if(title.includes(code)||details.includes(code)||/^(?:sk-|rs_trial_)/i.test(code))throw new AppError(400,"请检查卡密内容，不能使用 API Key 或展示在介绍中")
            const hash=tokenHash(code,env)
            const encrypted=encrypt(code,"voucher/"+id+"/"+cid,env)
            await tx.run("INSERT INTO voucher_inventory(card_id,offer_id,secret_hash,ciphertext) VALUES(?,?,?,?)",[cid,id,hash,encrypted])
          }
        }
        await recordChange(tx,"认证商家","申请发布活动",id,kind+" · "+service)
        return {id}
      })
    }finally{
      if(input.kind==="trial")delete input.token
      else delete input.cards
    }
  })
  app.post("/api/v1/ops/offer-review",guard,async req=>{
    const actor=operator(req),data=decision.parse(req.body)
    return db.transaction(async tx=>{
      const row=await getOffer(tx,data.id)
      if(req.session.operatorMember===row.member_id)throw new AppError(403,"不能审核自己的福利申请。")
      if(!data.approved&&row.stage==="approved")await endOffer(tx,row,"revoked",data.note)
      else if(row.stage!=="pending")throw new AppError(409,"该记录已处理")
      else if(!data.approved)await endOffer(tx,row,"rejected",data.note)
      else{
        await requireOwner(tx,row.member_id,row.service_id)
        if(row.kind==="trial")await trialTarget(tx,row,env)
        const ok=await tx.run("UPDATE offers SET stage='approved',note=?,updated_at=? WHERE offer_id=? AND stage='pending'",[data.note,Date.now(),row.offer_id])
        if(!ok)throw new AppError(409,"该记录已处理")
      }
      await recordChange(tx,actor,data.approved?"活动上架":"活动停用",row.offer_id,row.kind)
      await notifyMember(tx,row.member_id,"publish",data.approved?"福利活动已上架":row.stage==="approved"?"福利活动已下架":"福利申请未通过",
        row.title+(data.note?" · "+data.note:""),"account/publish?offer="+row.offer_id)
      return {ok:true}
    })
  })
  app.post("/api/v1/account/withdraw",guard,async req=>{
    const {id}=action.parse(req.body)
    return db.transaction(async tx=>{
      const {member_id:member}=await requireMember(tx,req)
      const row=await getOffer(tx,id)
      if(row.member_id!==member||!["approved","pending"].includes(row.stage))throw new AppError(403,"无法撤销当前记录")
      await endOffer(tx,row,"revoked","商家主动撤回")
      await recordChange(tx,"认证商家","撤回活动",id,row.kind)
      return {ok:true}
    })
  })
  app.post("/api/v1/account/redeem",guard,async req=>{
    const {id}=action.parse(req.body)
    return db.transaction(async tx=>{
      const {member_id:member}=await requireMember(tx,req)
      const offer=await getOffer(tx,id)
      const scope=JSON.parse(offer.scope) as Scope
      if(offer.kind==="trial"&&!scope.calls)throw new AppError(400,"请使用在线试用入口")
      const claim=await reserve(tx,offer,member)
      if(scope.calls){
        await trialTarget(tx,offer,env)
        const token="rs_trial_"+randomBytes(32).toString("base64url")
        const hash=tokenHash(token,env),cipher=encrypt(token,"pass/"+id+"/"+member,env)
        const updated=await tx.run("UPDATE trial_passes SET pass_hash=?,ciphertext=?,calls_left=? WHERE offer_id=? AND member_id=?",[hash,cipher,scope.calls,id,member])
        if(!updated)await tx.run("INSERT INTO trial_passes(offer_id,member_id,pass_hash,ciphertext,calls_left) VALUES(?,?,?,?,?)",[id,member,hash,cipher,scope.calls])
        await tx.run("UPDATE offer_claims SET pass_hash=?,ciphertext=?,calls_left=? WHERE claim_id=?",[hash,cipher,scope.calls,claim])
        return {received:true,callsLeft:scope.calls}
      }
      if(offer.kind==="credit"&&!scope.delivery){
        const amount=Number(scope.amount)
        await ledger(tx,member,"领取商家赠送额度",0,amount)
        return {amount}
      }
      const [card]=await tx.rows("SELECT card_id FROM voucher_inventory WHERE offer_id=? AND recipient IS NULL ORDER BY card_id LIMIT 1"+(db.driver==="mysql"?" FOR UPDATE":""),[id])
      if(!card||!await tx.run("UPDATE voucher_inventory SET recipient=?,claimed_at=? WHERE card_id=? AND recipient IS NULL",[member,Date.now(),card.card_id]))throw new AppError(409,"名额已被领取")
      await tx.run("UPDATE offer_usage SET card_id=? WHERE offer_id=? AND member_id=?",[card.card_id,id,member])
      await tx.run("UPDATE offer_claims SET card_id=? WHERE claim_id=?",[card.card_id,claim])
      return {received:true}
    })
  })
  app.post("/api/v1/account/voucher",guard,async req=>{
    const {id,claimId}=claimAction.parse(req.body)
    const {member_id:member}=await requireMember(db,req)
    const [card]=claimId?await db.rows("SELECT v.card_id,v.ciphertext FROM voucher_inventory v JOIN offer_claims c ON c.card_id=v.card_id WHERE v.recipient=? AND v.offer_id=? AND c.member_id=? AND c.claim_id=?",[member,id,member,claimId]):await db.rows("SELECT v.card_id,v.ciphertext FROM voucher_inventory v JOIN offer_usage u ON u.card_id=v.card_id WHERE v.recipient=? AND v.offer_id=? AND u.member_id=?",[member,id,member])
    if(!card)throw new AppError(404,"未找到已领取的卡密")
    if(!card.ciphertext)throw new AppError(503,"卡密暂不可读取，请联系平台管理员")
    const clear=decrypt(String(card.ciphertext),"voucher/"+id+"/"+card.card_id,env)
    try{return {code:clear.toString()}}finally{clear.fill(0)}
  })
  app.post("/api/v1/account/trial-token",guard,async req=>{
    const {id,claimId}=claimAction.parse(req.body)
    return db.transaction(async tx=>{
      const {member_id:member}=await requireMember(tx,req)
      const offer=await getOffer(tx,id)
      const pass=await trialPass(tx,id,member,claimId)
      if(!pass)throw new AppError(404,"试用令牌无效")
      if(offer.stage!=="approved"||!pass.ciphertext||pass.calls_left<=0)throw new AppError(409,"试用已截止")
      await requireOwner(tx,offer.member_id,offer.service_id)
      await trialTarget(tx,offer,env)
      const clear=decrypt(pass.ciphertext,"pass/"+id+"/"+member,env)
      try{return {token:clear.toString(),callsLeft:pass.calls_left}}finally{clear.fill(0)}
    })
  })
  app.post("/api/v1/account/trial",{...guard,config:rate(4),bodyLimit:6000},async(req,reply)=>{
    const {id,prompt,claimId}=claimAction.extend({prompt:label(600),confirmed:z.literal(true)}).strict().parse(req.body)
    const {member_id:member}=await requireMember(db,req)
    return runTrial(db,env,reply,prompt,{id,member,claimId})
  })
  app.post("/api/v1/trial",{...guard,config:rate(4),bodyLimit:6000},async(req,reply)=>{
    const {member_id:member}=await requireMember(db,req)
    const token=/^Bearer (rs_trial_[a-zA-Z0-9_-]{43})$/.exec(req.headers.authorization??"")?.[1]
    if(!token)throw new AppError(401,"试用令牌无效")
    const {prompt}=z.object({prompt:label(600)}).strict().parse(req.body)
    return runTrial(db,env,reply,prompt,{hash:tokenHash(token,env),member})
  })
}
