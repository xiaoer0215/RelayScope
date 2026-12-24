import type {FastifyInstance,FastifyRequest} from "fastify"
import {z} from "zod"
import {identityProviders,providerNames,type IdentityProvider,type LoginConnections} from "../src/sign-in-policy.ts"
import {digest,rate} from "./auth.ts"
import {authSettings,type AuthSettings} from "./auth-settings.ts"
import type {Database,Executor} from "./database.ts"
import {requireMember} from "./members.ts"
import {notifyMember} from "./notifications.ts"
import {recordChange} from "./repository.ts"
import {AppError} from "./validation.ts"

const unlink=z.object({expectedMember:z.uuid(),provider:z.enum(identityProviders),linkedAt:z.number().int().positive()}).strict()
const stale=()=>new AppError(409,"登录账号已切换，请刷新后重试。")
const conflict=()=>new AppError(409,"此平台账号已绑定，无法重复绑定。")
const needsLogin=(req:FastifyRequest)=>!req.session.memberSignedAt||Date.now()-req.session.memberSignedAt>=600000

// Check the original session again after the network round trip. A concurrent logout,
// password reset or account suspension must invalidate an outstanding authorization.
async function activeMember(tx:Executor,req:FastifyRequest,id:string,epoch=req.session.memberEpoch,confirming=false){
  if(!req.session.memberId)throw new AppError(401,"请先登录用户中心")
  if(id!==req.session.memberId||epoch!==req.session.memberEpoch)throw stale()
  if(!confirming&&needsLogin(req))throw new AppError(403,"请重新登录后再管理快捷登录。")
  const lock=tx.driver==="mysql"?" FOR UPDATE":""
  const [session]=await tx.rows<{stored:string}>("SELECT `stored` FROM sessions WHERE token_hash=? AND expires_at>?"+lock,[digest(req.session.sessionStoreId),Date.now()])
  // Fastify retains the storage key while rotating the generation on login and logout.
  if(!session||JSON.parse(session.stored).__fastifySessionMetadata?.generation!==req.session.sessionId)
    throw new AppError(401,"登录已过期，请重新登录。")
  const [member]=await tx.rows<{member_id:string,epoch:number,password_hash:string}>(
    "SELECT member_id,epoch,password_hash FROM members WHERE member_id=? AND enabled=1"+lock,[id])
  if(!member||Number(member.epoch)!==epoch)throw new AppError(401,"登录已过期，请重新登录。")
  return member
}

async function connections(tx:Executor,settings:AuthSettings,member:{member_id:string,password_hash:string},lock=false){
  const suffix=lock&&tx.driver==="mysql"?" FOR UPDATE":""
  const linked=await tx.rows<{provider:IdentityProvider,created_at:number}>(
    "SELECT provider,created_at FROM member_identities WHERE member_id=?"+suffix,[member.member_id])
  const alternative=member.password_hash!=="social.disabled"||settings.mail.enabled&&
    !!(await tx.rows("SELECT 1 FROM member_emails WHERE member_id=? AND verified_at>0"+suffix,[member.member_id])).length
  return identityProviders.map(provider=>{
    const row=linked.find(item=>item.provider===provider)
    const canUnlink=!!row&&(alternative||linked.some(item=>item.provider!==provider&&settings.providers[item.provider]?.enabled))
    return {provider,enabled:settings.providers[provider].enabled,linkedAt:row?Number(row.created_at):null,canUnlink}
  })
}

// A fresh grant from the identity already linked to this account can confirm
// the same member without signing out or creating a different account.
export async function confirmLinkedIdentity(tx:Executor,req:FastifyRequest,provider:IdentityProvider,expectedMember:string,proof?:{epoch:number,subject:string}){
  const member=await activeMember(tx,req,expectedMember,proof?.epoch,true)
  const [identity]=await tx.rows<{subject_hash:string}>("SELECT subject_hash FROM member_identities WHERE member_id=? AND provider=?"+(tx.driver==="mysql"?" FOR UPDATE":""),[expectedMember,provider])
  if(!identity||proof&&identity.subject_hash!==digest(provider+"/"+proof.subject))throw new AppError(403,"快捷登录失败，请重新授权。")
  return {memberId:member.member_id,epoch:Number(member.epoch)}
}

export async function beginLink(tx:Executor,req:FastifyRequest,provider:IdentityProvider,expectedMember:string){
  const member=await activeMember(tx,req,expectedMember)
  if((await tx.rows("SELECT 1 FROM member_identities WHERE member_id=? AND provider=?",[expectedMember,provider])).length)throw conflict()
  return {memberId:expectedMember,epoch:Number(member.epoch)}
}

export async function completeLink(db:Database,req:FastifyRequest,provider:IdentityProvider,subject:string,revision:number,link:{memberId:string,epoch:number}){
  await db.transaction(async tx=>{
    // The same settings lock is taken when a provider creates a new account.
    const lock=tx.driver==="mysql"?" FOR UPDATE":""
    const [current]=await tx.rows("SELECT revision FROM auth_settings WHERE slot=1"+lock)
    if(Number(current?.revision)!==revision)throw new AppError(400,"快捷登录失败，请重新授权。")
    const {member_id:id}=await activeMember(tx,req,link.memberId,link.epoch)
    const key=digest(provider+"/"+subject)
    const [existing]=await tx.rows("SELECT 1 FROM member_identities WHERE provider=? AND (subject_hash=? OR member_id=?)"+lock,[provider,key,id])
    if(existing)throw conflict()
    await tx.run("INSERT INTO member_identities(provider,subject_hash,member_id,created_at) VALUES(?,?,?,?)",[provider,key,id,Date.now()])
    await recordChange(tx,"前台用户","已绑定快捷登录",id,provider)
    await notifyMember(tx,id,"security","已绑定快捷登录",providerNames[provider],"account/security")
  })
}

export function registerLoginConnections(app:FastifyInstance,db:Database,env:NodeJS.ProcessEnv){
  app.get("/api/v1/account/oauth/links",{config:rate(60)},async(req):Promise<LoginConnections>=>{
    const member=await requireMember(db,req)
    const providers=await connections(db,await authSettings(db,env),member)
    return {memberId:member.member_id,reauthenticate:needsLogin(req),passwordSet:member.password_hash!=="social.disabled",providers}
  })
  app.post("/api/v1/account/oauth/unlink",{onRequest:app.csrfProtection,config:rate(10,300000),bodyLimit:1024},async req=>{
    const {expectedMember,provider,linkedAt}=unlink.parse(req.body)
    const epoch=await db.transaction(async tx=>{
      const settings=await authSettings(tx,env,true)
      const member=await activeMember(tx,req,expectedMember)
      const current=(await connections(tx,settings,member,true)).find(item=>item.provider===provider)
      if(current?.linkedAt!==linkedAt)throw new AppError(409,"设置已更新，请刷新后重试。")
      if(!current.canUnlink)throw new AppError(409,"请至少保留一种可用的登录方式。")
      await tx.run("DELETE FROM member_identities WHERE member_id=? AND provider=? AND created_at=?",[expectedMember,provider,linkedAt])
      await tx.run("UPDATE members SET epoch=epoch+1 WHERE member_id=?",[expectedMember])
      await recordChange(tx,"前台用户","已解除快捷登录绑定",expectedMember,provider)
      await notifyMember(tx,expectedMember,"security","已解除快捷登录绑定",providerNames[provider],"account/security")
      return Number(member.epoch)+1
    })
    req.session.memberEpoch=epoch
    delete req.session.socialSignedAt
    return {ok:true}
  })
}
