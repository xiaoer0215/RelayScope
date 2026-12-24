import type {FastifyInstance,FastifyRequest} from "fastify"
import {z} from "zod"
import {hasPermission} from "../src/access.ts"
import {money} from "../src/community.ts"
import {resolveAccess} from "./access.ts"
import {digest,operator,rate} from "./auth.ts"
import type {Database,Executor} from "./database.ts"
import {activityQuery,memberActivity,memberDirectory} from "./member-activity.ts"
import {notifyMember} from "./notifications.ts"
import {nickname,validateNickname,saveMerchantNickname} from "./profiles.ts"
import {recordChange} from "./repository.ts"
import {safeContent,visibleText} from "./text.ts"
import {AppError} from "./validation.ts"
import {ledger} from "./wallet.ts"

const target=z.object({id:z.uuid()}).strict()
const edit=target.extend({version:z.string().regex(/^[a-f0-9]{64}$/),nickname:z.union([nickname,z.literal("")]),signature:z.string().trim().max(100)})
const reset=target.extend({epoch:z.number().int().nonnegative(),newPassword:z.string().min(10).max(160),confirmed:z.literal(true)})
const adjustment=target.extend({
  requestId:z.uuid(),asset:z.enum(["credit","points"]),expected:z.number().int().min(0).max(1000000000),
  delta:z.number().int().min(-1000000000).max(1000000000).refine(value=>value!==0,"无效的账务变动"),
  reason:visibleText(180),confirmed:z.literal(true)
})
type Target={
  member_id:string,handle:string,enabled:number,epoch:number,credit:number,points:number,
  password_hash:string,role_name:string|null,settings:string,public_id:string,viewer_id:string,
  merchant_name:string|null,changed_at:number|null
}

// Re-read both grants inside the write transaction, including after password hashing.
async function managedMember(tx:Executor,req:FastifyRequest,id:string,action:"read"|"profile"|"activity"|"password"|"adjust",write=false){
  const lock=write&&tx.driver==="mysql"?" FOR UPDATE":""
  const self=req.session.operatorMember===id||req.session.memberId===id
  if(self&&(action==="password"||action==="adjust"))throw new AppError(403,"不能更改自己的账号。")
  if(lock&&req.session.operatorMember)
    await tx.rows("SELECT m.member_id FROM members m JOIN member_access a ON a.member_id=m.member_id WHERE m.member_id=? FOR UPDATE",[req.session.operatorMember])
  const actor=await resolveAccess(tx,req)
  if(!actor||actor.actor!==operator(req)||!hasPermission(actor.access,"members"))throw new AppError(403,"你没有此版块的管理权限。")
  const [row]=await tx.rows<Target>(
    "SELECT m.member_id,m.handle,m.viewer_id,m.enabled,m.epoch,m.credit,m.points,m.password_hash,a.role_name,c.settings,c.public_id,n.nickname AS merchant_name,n.changed_at "+
    "FROM members m JOIN member_cards c ON c.member_id=m.member_id LEFT JOIN member_access a ON a.member_id=m.member_id "+
    "LEFT JOIN enterprise_owners o ON o.member_id=m.member_id LEFT JOIN enterprise_cases e ON e.case_id=o.case_id AND e.kind='merchant' AND e.stage='approved' "+
    "LEFT JOIN merchant_names n ON n.member_id=e.member_id WHERE m.member_id=?"+lock,[id])
  if(!row||!row.enabled&&action!=="activity")throw new AppError(409,"账号状态已更改")
  if(!self&&row.role_name&&(actor.access.role==="admin"||row.role_name==="superadmin"&&actor.access.role!=="owner"))
    throw new AppError(403,"你没有此版块的管理权限。")
  return row
}

function details(row:Target){
  const settings=JSON.parse(row.settings)
  return {
    id:row.member_id,publicId:row.public_id,nickname:row.merchant_name??settings.nickname??"",signature:settings.signature??"",
    ...(row.merchant_name!==null?{merchantNameLocked:row.changed_at!==null}:{}),
    version:digest(JSON.stringify([row.member_id,row.settings,row.merchant_name,row.changed_at,row.public_id])),
    epoch:Number(row.epoch),passwordSet:row.password_hash!=="social.disabled",credit:Number(row.credit),points:Number(row.points)
  }
}

export function registerMemberManagement(app:FastifyInstance,db:Database,replacePassword:(current:string,next:string)=>Promise<string>){
  const guard={onRequest:app.csrfProtection,bodyLimit:4096}
  app.get("/api/v1/ops/members",{config:rate(90)},async(req,reply)=>{
    reply.header("Cache-Control","private, no-store")
    return db.transaction(tx=>memberDirectory(tx,req))
  })
  app.get("/api/v1/ops/members/:id",{config:rate(60)},async req=>{
    const {id}=target.parse(req.params)
    return details(await managedMember(db,req,id,"read"))
  })
  app.get("/api/v1/ops/members/:id/activity",{config:rate(60)},async(req,reply)=>{
    const {id}=target.parse(req.params)
    const query=activityQuery.parse(req.query)
    if(!hasPermission(req.opsAccess,query.kind))throw new AppError(403,"你没有此版块的管理权限。")
    reply.header("Cache-Control","private, no-store")
    return db.transaction(async tx=>{
      const row=await managedMember(tx,req,id,"activity")
      return memberActivity(tx,id,row.viewer_id,query)
    })
  })
  app.post("/api/v1/ops/members/profile",{...guard,config:rate(20)},async req=>{
    const input=edit.parse(req.body)
    safeContent(input.signature,true)
    return db.transaction(async tx=>{
      const row=await managedMember(tx,req,input.id,"profile",true)
      const current=details(row)
      if(input.version!==current.version)throw new AppError(409,"资料已更新，请重新读取。")
      validateNickname(input.nickname,row.handle)
      const changedName=current.nickname!==input.nickname
      const changedBio=current.signature!==input.signature
      if(!changedName&&!changedBio)throw new AppError(409,"资料未变更。")
      const settings=JSON.parse(row.settings)
      if(row.merchant_name!==null&&changedName)await saveMerchantNickname(tx,input.id,input.nickname)
      else if(changedName)settings.nickname=input.nickname
      settings.signature=input.signature
      await tx.run("UPDATE member_cards SET settings=? WHERE member_id=?",[JSON.stringify(settings),input.id])
      await recordChange(tx,operator(req),"编辑用户资料",input.id,[changedName&&"昵称",changedBio&&"个性签名"].filter(Boolean).join(" · "))
      await notifyMember(tx,input.id,"profile","个人资料已更新","管理员已编辑你的个人资料，请核对昵称和签名。","account/profile")
      return {ok:true}
    })
  })
  app.post("/api/v1/ops/members/password",{...guard,config:rate(6,300000)},async req=>{
    const {id,epoch,newPassword}=reset.parse(req.body)
    const prior=await managedMember(db,req,id,"password")
    if(prior.epoch!==epoch||prior.password_hash==="social.disabled")throw new AppError(409,"账号状态已更改")
    const hash=await replacePassword(prior.password_hash,newPassword)
    return db.transaction(async tx=>{
      const row=await managedMember(tx,req,id,"password",true)
      if(row.epoch!==epoch||row.password_hash!==prior.password_hash)throw new AppError(409,"账号状态已更改")
      if(!await tx.run("UPDATE members SET password_hash=?,epoch=epoch+1 WHERE member_id=? AND epoch=? AND enabled=1",[hash,id,epoch]))
        throw new AppError(409,"账号状态已更改")
      await tx.run("DELETE FROM email_challenges WHERE member_id=?",[id])
      await recordChange(tx,operator(req),"重置登录密码",id,"旧会话已失效")
      await notifyMember(tx,id,"security","登录密码已重置","管理员已重置你的登录密码。请及时修改密码，如有疑问请联系平台。","account/security")
      return {ok:true}
    })
  })
  app.post("/api/v1/ops/members/adjust",{...guard,config:rate(20)},async req=>{
    const {id,requestId,asset,delta,expected,reason}=adjustment.parse(req.body)
    safeContent(reason,true)
    const entry="ops-"+requestId
    return db.transaction(async tx=>{
      const row=await managedMember(tx,req,id,"adjust",true)
      const previous=Number(row[asset])
      if(previous!==expected||(await tx.rows("SELECT entry_id FROM member_ledger WHERE entry_id=?",[entry])).length)
        throw new AppError(409,"数据已存在或被其他人修改，请刷新后重试")
      const credit=asset==="credit",event=credit?"调整余额":"调整积分"
      // The guarded update and the unique ledger receipt commit together with the audit and notification.
      await ledger(tx,id,event,credit?0:delta,credit?delta:0,entry)
      const format=credit?money:String
      const change=format(previous)+" → "+format(previous+delta)+" ("+(delta>0?"+":"−")+format(Math.abs(delta))+")"
      await recordChange(tx,operator(req),event,id,change+" · "+reason+" · "+entry)
      await notifyMember(tx,id,"wallet",credit?"余额已调整":"积分已调整",change,"account/wallet")
      return {entryId:entry,asset,balance:previous+delta}
    })
  })
}
