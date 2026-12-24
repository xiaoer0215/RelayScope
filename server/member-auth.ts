import {randomUUID} from "node:crypto"
import type {FastifyInstance} from "fastify"
import {z} from "zod"
import {derive,freshId,matchText,openMemberSession,rate} from "./auth.ts"
import {authSettings} from "./auth-settings.ts"
import {createCard} from "./community-v2.ts"
import {welcomeMember} from "./notifications.ts"
import type {Database,Executor} from "./database.ts"
import {addressInput,emailProof,issueEmailChallenge,requestInput,withEmailCode,type MailDelivery} from "./email-auth.ts"
import {requireMember} from "./members.ts"
import {requirePolicyAcceptance} from "./member-policies.ts"
import {registerMemberManagement} from "./member-management.ts"
import {nickname,validateNickname} from "./profiles.ts"
import {recordChange} from "./repository.ts"
import {AppError} from "./validation.ts"

// Keep historical handles valid for sign-in while new accounts use the current policy.
const handle=z.string().trim().normalize("NFKC").regex(/^[a-zA-Z0-9_\-\u4e00-\u9fa5]{3,24}$/)
const registrationHandle=z.string().regex(/^[a-zA-Z0-9]{7,15}$/,"7～15 位，仅限英文字母或数字。")
const password=z.string().min(10).max(160)
const environment=z.string().regex(/^[a-f0-9]{64}$/).optional()
const policies={policiesAccepted:z.boolean().optional()}
const registration=z.object({handle:registrationHandle,password,nickname:nickname.optional(),environment,...policies}).strict()
const verifiedRegistration=registration.extend({
  ...emailProof.shape,handle:z.union([registrationHandle,addressInput]).optional()
}).refine(input=>!input.handle?.includes("@")||input.handle===input.email)
const login=z.object({handle:z.union([handle,addressInput]),password,environment,...policies}).strict()
const reserved=/管理|客服|官方|平台|运营|站长|admin|staff|relay.?scope|official|operator|moderator|support|system|root/i
type MemberSession={member_id:string,enabled:number,epoch:number,viewer_id:string,password_hash:string}
const staleCode=()=>new AppError(400,"验证码无效或已过期，请重新获取。")
async function passwordHash(password:string){
  const salt=freshId()
  const hash=await derive(password,salt)
  return salt+"."+hash.toString("hex")
}
async function verifyPassword(password:string,encoded?:string){
  const [salt,expected]=(encoded??"missing.missing").split(".")
  const bytes=await derive(password,salt)
  return matchText(bytes.toString("hex"),expected)
}
async function verifiedUser(tx:Executor,email:string,id:string|null,epoch:number|null){
  const [member]=await tx.rows<MemberSession>("SELECT m.* FROM members m JOIN member_emails e ON e.member_id=m.member_id WHERE e.email=? AND m.member_id=? AND m.epoch=? AND m.enabled=1"+(tx.driver==="mysql"?" FOR UPDATE":""),[email,id,epoch])
  if(!member)throw staleCode()
  return member
}
export function registerMemberAuth(app:FastifyInstance,db:Database,env:NodeJS.ProcessEnv,deliver?:MailDelivery){
  const guard={onRequest:app.csrfProtection}
  let deriving=0
  async function limited<T>(run:()=>Promise<T>){
    if(deriving>=3)throw new AppError(429,"登录请求较多，请稍后重试")
    deriving++
    try{return await run()}finally{deriving--}
  }
  registerMemberManagement(app,db,(current,next)=>limited(async()=>{
    if(await verifyPassword(next,current))throw new AppError(400,"新密码与当前密码相同")
    return passwordHash(next)
  }))
  app.post("/api/v1/account/oauth/confirm",{...guard,config:rate(5,300000),bodyLimit:1024},async req=>limited(async()=>{
    const input=z.object({expectedMember:z.uuid(),password}).strict().parse(req.body)
    const member=await requireMember(db,req)
    if(input.expectedMember!==member.member_id)throw new AppError(409,"登录账号已切换，请刷新后重试。")
    if(!await verifyPassword(input.password,member.password_hash))throw new AppError(403,"当前密码不正确")
    await requireMember(db,req)
    req.session.memberSignedAt=Date.now()
    return {ok:true}
  }))
  app.get("/api/v1/account/email",async req=>{
    const member=await requireMember(db,req)
    const [confirmed]=await db.rows<{email:string}>("SELECT email FROM member_emails WHERE member_id=?",[member.member_id])
    return {email:confirmed?.email??null,passwordSet:member.password_hash!=="social.disabled"}
  })
  app.post("/api/v1/account/email/request",{...guard,config:rate(8,600000),bodyLimit:1024},async req=>{
    const input=requestInput.parse(req.body)
    if(input.purpose!=="bind")requirePolicyAcceptance(input.policiesAccepted)
    const member=input.purpose==="bind"?await requireMember(db,req):undefined
    if(member&&(await db.rows("SELECT member_id FROM member_emails WHERE member_id=?",[member.member_id])).length)
      throw new AppError(409,"账号已绑定邮箱。")
    return issueEmailChallenge(db,env,{...input,sessionId:req.session.sessionId,memberId:member?.member_id,epoch:member?.epoch},deliver)
  })
  app.post("/api/v1/account/email/verify",{...guard,config:rate(8,300000)},async req=>limited(async()=>{
    const input=emailProof.extend({password:password.optional()}).strict().parse(req.body)
    const member=await requireMember(db,req)
    const trustedSocial=member.password_hash==="social.disabled"&&req.session.socialSignedAt&&Date.now()-req.session.socialSignedAt<600000
    if(!trustedSocial&&(!input.password||!await verifyPassword(input.password,member.password_hash)))
      throw new AppError(403,member.password_hash==="social.disabled"?"请重新快捷登录后绑定邮箱。":"当前密码不正确")
    return withEmailCode(db,env,input,"bind",req.session.sessionId,async(tx,id,epoch)=>{
      if(id!==member.member_id||epoch!==member.epoch)throw staleCode()
      await requireMember(tx,req)
      await tx.run("INSERT INTO member_emails(member_id,email,verified_at) VALUES(?,?,?)",[id,input.email,Date.now()])
      await recordChange(tx,"前台用户","绑定登录邮箱",id,"")
      return {ok:true}
    })
  }))
  app.post("/api/v1/account/register",{...guard,config:rate(6,300000)},async req=>limited(async()=>{
    const {emailRegistration,revision}=await authSettings(db,env)
    const verified=emailRegistration?verifiedRegistration.parse(req.body):undefined
    const input=verified??registration.parse(req.body)
    requirePolicyAcceptance(input.policiesAccepted)
    // Keep email addresses in the verified address table only. Internal handles
    // can appear in administration and audit records and must not reveal them.
    const accountName=input.handle&&!input.handle.includes("@")?input.handle:"u"+freshId().slice(0,14)
    const key=accountName.toLowerCase()
    if(reserved.test(key.replace(/[_-]+/g,"")))throw new AppError(400,"请使用个人昵称，勿使用官方身份标识")
    validateNickname(input.nickname??"",accountName)
    const hash=await passwordHash(input.password)
    const id=randomUUID()
    const viewerId=!req.session.memberId&&req.session.viewerId?req.session.viewerId:freshId()
    async function createAccount(tx:Executor){
      const now=Date.now()
      await tx.run("INSERT INTO members(member_id,handle,handle_key,password_hash,viewer_id,joined_at,enabled,epoch,points,credit) VALUES(?,?,?,?,?,?,1,1,0,0)",[id,accountName,key,hash,viewerId,now])
      if(verified)await tx.run("INSERT INTO member_emails(member_id,email,verified_at) VALUES(?,?,?)",[id,verified.email,now])
      await createCard(tx,id,key,input.nickname)
      await welcomeMember(tx,id)
    }
    if(verified)await withEmailCode(db,env,verified,"register",req.session.sessionId,createAccount)
    else await db.transaction(async tx=>{
      // Recheck the policy after password hashing so an intervening change cannot skip verification.
      if((await authSettings(tx,env,true)).revision!==revision)throw new AppError(409,"设置已更新，请刷新后重试。")
      await createAccount(tx)
    })
    return openMemberSession(req,{member_id:id,epoch:1,viewer_id:viewerId})
  }))
  app.post("/api/v1/account/login",{...guard,config:rate(10,300000)},async req=>limited(async()=>{
    const input=login.parse(req.body)
    requirePolicyAcceptance(input.policiesAccepted)
    const key=input.handle.toLowerCase()
    const [member]=await db.rows<MemberSession>(key.includes("@")?
      "SELECT m.* FROM members m JOIN member_emails e ON e.member_id=m.member_id WHERE e.email=?":
      "SELECT * FROM members WHERE handle_key=?",[key])
    if(!await verifyPassword(input.password,member?.password_hash)||!member?.enabled)
      throw new AppError(401,"用户名或密码不正确，或账号已停用")
    return openMemberSession(req,member)
  }))
  app.post("/api/v1/account/email/login",{...guard,config:rate(10,300000)},async req=>{
    const input=emailProof.extend(policies).strict().parse(req.body)
    requirePolicyAcceptance(input.policiesAccepted)
    const member=await withEmailCode(db,env,input,"login",req.session.sessionId,(tx,id,epoch)=>verifiedUser(tx,input.email,id,epoch))
    return openMemberSession(req,member)
  })
  app.post("/api/v1/account/password/reset",{...guard,config:rate(6,300000)},async req=>limited(async()=>{
    const input=emailProof.extend({newPassword:password,...policies}).strict().parse(req.body)
    requirePolicyAcceptance(input.policiesAccepted)
    const next=await passwordHash(input.newPassword)
    await withEmailCode(db,env,input,"reset",req.session.sessionId,async(tx,id,epoch)=>{
      const member=await verifiedUser(tx,input.email,id,epoch)
      const changed=await tx.run("UPDATE members SET password_hash=?,epoch=epoch+1 WHERE member_id=? AND epoch=? AND enabled=1",[next,member.member_id,member.epoch])
      if(!changed)throw staleCode()
      await tx.run("DELETE FROM email_challenges WHERE member_id=?",[member.member_id])
      await recordChange(tx,"前台用户","重置登录密码",member.member_id,"")
    })
    await req.session.regenerate(["operator"])
    return {ok:true}
  }))
  app.post("/api/v1/account/logout",guard,async req=>{
    await req.session.regenerate(["operator"])
    return {ok:true}
  })
  app.post("/api/v1/account/password",{...guard,config:rate(5,300000)},async req=>limited(async()=>{
    const member=await requireMember(db,req)
    const input=z.object({password,newPassword:password}).strict().parse(req.body)
    if(!await verifyPassword(input.password,member.password_hash))throw new AppError(403,"当前密码不正确")
    if(input.newPassword===input.password)throw new AppError(400,"新密码与当前密码相同")
    const next=await passwordHash(input.newPassword)
    if(!await db.run("UPDATE members SET password_hash=?,epoch=epoch+1 WHERE member_id=? AND epoch=?",[next,member.member_id,member.epoch]))throw new AppError(409,"账号状态已更改")
    await req.session.regenerate(["operator"])
    return {ok:true}
  }))
}
