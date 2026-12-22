import type {Database,Executor} from "./database.ts"
import {defaultProfile,type ProfileCard,type ProfileSettings,type OwnProfile} from "../src/access.ts"
import type {FastifyInstance} from "fastify"
import {createHash,randomUUID} from "node:crypto"
import {z} from "zod"
import {memberAccess,parseAccess} from "./access.ts"
import {requireMember} from "./members.ts"
import {cleanImage,imageData,singleImageBody} from "./member-media.ts"
import {AppError} from "./validation.ts"
import {safeContent} from "./text.ts"
import {operator,rate} from "./auth.ts"
import {recordChange} from "./repository.ts"
import {notifyMember} from "./notifications.ts"

export const nickname=z.string().trim().normalize("NFKC").min(2).max(24)
  .regex(/^[\p{L}\p{N} _·.-]+$/u,"昵称仅支持文字、数字、空格和常用分隔符。")
  .refine(v=>!/^max_[a-z0-9]{5}$/i.test(v)&&!/管理|客服|官方|平台|运营|站长|认证商家|admin|staff|official|support|moderator|root|system|relayscope/i.test(v.replace(/[ ._·-]+/g,"")),"请勿在昵称中使用认证身份或系统标识。")
const profileInput=z.object({
  nickname:z.union([nickname,z.literal("")]),signature:z.string().trim().max(100),
  showNickname:z.boolean(),showAvatar:z.boolean(),showId:z.boolean(),showSignature:z.boolean(),showJoined:z.boolean(),
  avatar:imageData.nullable().optional()
}).strict()
export function validateNickname(value:string,handle:string){
  if(value&&value.toLowerCase()===handle.normalize("NFKC").toLowerCase())throw new AppError(400,"昵称请与登录账号区分，避免公开登录信息。")
  safeContent(value,true)
}
// Generate a small, stable avatar variation from the random member UUID. Never expose that UUID.
const avatarSeed=(id:string)=>createHash("sha256").update("profile-avatar-v1/"+id).digest().readUInt16BE(0)
export function topicsFromProfile(profile:string):string[]{
  try{
    const topics=JSON.parse(profile)?.topics
    return Array.isArray(topics)?topics.filter((topic:unknown):topic is string=>typeof topic==="string"):[]
  }catch{return []}
}
type CardRow={member_id:string,public_id:string,settings:string,image_id:string|null,joined_at:number,role_name:string,permissions:string,main_domain?:string,legal_name?:string,kind?:string,merchant_name?:string,changed_at?:number|null}

// A public card is built from an allowlist. Login names, UUIDs, review material
// and private profile values never enter the response.
export async function profileCards(tx:Executor,ids:string[],inReviews=false){
  const cards=new Map<string,ProfileCard>()
  const keys=[...new Set(ids)]
  for(let start=0;start<keys.length;start+=400){
    const batch=keys.slice(start,start+400),params=batch.map(()=>"?").join(",")
    const rows=await tx.rows<CardRow>("SELECT c.member_id,c.public_id,c.settings,a.image_id,m.joined_at,p.role_name,p.permissions,b.main_domain,e.legal_name,e.kind,n.nickname AS merchant_name FROM member_cards c JOIN members m ON c.member_id=m.member_id LEFT JOIN member_avatars a ON c.member_id=a.member_id LEFT JOIN member_access p ON c.member_id=p.member_id LEFT JOIN member_business_profiles b ON c.member_id=b.member_id LEFT JOIN enterprise_owners o ON o.member_id=c.member_id LEFT JOIN enterprise_cases e ON e.case_id=o.case_id AND e.stage='approved' LEFT JOIN merchant_names n ON n.member_id=c.member_id AND e.kind='merchant' WHERE m.enabled=1 AND c.member_id IN ("+params+")",batch)
    const owned=await tx.rows<{member_id:string,domain:string,profile:string}>("SELECT o.member_id,s.domain,s.profile FROM service_owners o JOIN service_claims c ON c.claim_id=o.claim_id AND c.stage='approved' AND c.proof<>'demo-only' JOIN services s ON s.service_id=o.service_id AND s.domain=o.domain AND s.active=1 WHERE o.member_id IN ("+params+") ORDER BY s.domain",batch)
    for(const row of rows){
      const settings={...defaultProfile,...JSON.parse(row.settings)} as ProfileSettings
      const role=parseAccess(row.role_name,row.permissions)?.role
      const sites=owned.filter(entry=>entry.member_id===row.member_id).map(entry=>{
        const profile=JSON.parse(entry.profile)
        return {name:String(profile.name),domain:entry.domain,...(inReviews?{topics:topicsFromProfile(entry.profile)}: {})}
      })
      const webmaster=sites.length?"verified":row.main_domain?"active":undefined
      const merchant=row.kind==="merchant"
      const forced=!!webmaster||merchant||!!row.legal_name||!!role
      const id=forced||settings.showId?row.public_id:undefined
      const name=settings.showNickname&&(merchant&&row.merchant_name||settings.nickname)||id||"用户"
      cards.set(row.member_id,{id,nickname:name,official:role?true:undefined,webmaster,sites:sites.length?sites:undefined,
        company:row.legal_name??undefined,merchant:merchant||undefined,
        avatarSeed:settings.showAvatar&&!row.image_id?avatarSeed(row.member_id):undefined,
        avatar:settings.showAvatar&&row.image_id||undefined,joinedAt:settings.showJoined?Number(row.joined_at):undefined,
        signature:settings.showSignature&&settings.signature||undefined})
    }
  }
  return cards
}
// A review only needs the author's relationship to the site being discussed.
// Never include the rest of their site portfolio in a public thread.
export function reviewCard(card:ProfileCard,domain:string,topics:string[]=[]):ProfileCard{
  const related=card.official?undefined:card.sites
  const ownSite=related?.some(site=>site.domain===domain)??false
  const peer=!card.official&&!ownSite&&topics.length>0&&!!related?.some(site=>
    site.domain!==domain&&site.topics?.some(topic=>topics.includes(topic)))
  const sites=ownSite?related?.filter(site=>site.domain===domain).map(({name,domain})=>({name,domain})):undefined
  return {...card,sites,webmaster:ownSite?"verified":card.webmaster==="active"?"active":undefined,
    signature:peer?undefined:card.signature,peer:peer||undefined}
}
export async function ownProfile(tx:Executor,member:string):Promise<OwnProfile>{
  const [row]=await tx.rows<CardRow>("SELECT c.public_id,c.settings,a.image_id,n.nickname AS merchant_name,n.changed_at FROM member_cards c LEFT JOIN member_avatars a ON c.member_id=a.member_id LEFT JOIN enterprise_owners o ON o.member_id=c.member_id LEFT JOIN enterprise_cases e ON e.case_id=o.case_id AND e.kind='merchant' AND e.stage='approved' LEFT JOIN merchant_names n ON n.member_id=e.member_id WHERE c.member_id=?",[member])
  if(!row)throw new AppError(409,"资料初始化中，请重新登录。")
  return {...defaultProfile,...JSON.parse(row.settings),id:row.public_id,avatar:row.image_id??undefined,avatarSeed:avatarSeed(member),
    ...(row.merchant_name?{nickname:row.merchant_name,merchantNameLocked:row.changed_at!=null}:{}),
    card:(await profileCards(tx,[member])).get(member)!,access:(await memberAccess(tx,member))?.access}
}
const publicId=z.string().trim().regex(/^Max_(?=[a-z0-9]*\d)[a-z0-9]{5}$/i)
  .transform(id=>"Max_"+id.slice(4).toUpperCase())

export async function saveMerchantNickname(tx:Executor,member:string,name:string){
  if(!name)throw new AppError(400,"商家昵称不能为空。")
  if(!await tx.run("UPDATE merchant_names SET nickname=?,changed_at=? WHERE member_id=? AND changed_at IS NULL",[name,Date.now(),member]))
    throw new AppError(409,"商家昵称仅可修改一次。")
}

export function registerProfiles(app:FastifyInstance,db:Database){
  const guard={onRequest:app.csrfProtection}
  const lock=db.driver==="mysql"?" FOR UPDATE":""
  app.post("/api/v1/account/profile",{...guard,config:rate(12),bodyLimit:singleImageBody},async req=>{
    const member=await requireMember(db,req)
    const {avatar,...settings}=profileInput.parse(req.body)
    validateNickname(settings.nickname,member.handle)
    safeContent(settings.signature,true)
    const image=avatar?await cleanImage(avatar,true):undefined
    return db.transaction(async tx=>{
      const active=await requireMember(tx,req)
      if(active.member_id!==member.member_id)throw new AppError(409,"账号状态已更改")
      const [card]=await tx.rows("SELECT settings FROM member_cards WHERE member_id=?"+lock,[member.member_id])
      const [merchant]=await tx.rows("SELECT n.nickname,n.changed_at FROM merchant_names n JOIN enterprise_owners o ON n.member_id=o.member_id JOIN enterprise_cases e ON e.case_id=o.case_id AND e.kind='merchant' AND e.stage='approved' WHERE n.member_id=?"+lock,[member.member_id])
      if(merchant&&settings.nickname!==merchant.nickname)await saveMerchantNickname(tx,member.member_id,settings.nickname)
      const stored=merchant?{...settings,nickname:JSON.parse(String(card.settings)).nickname}:settings
      await tx.run("UPDATE member_cards SET settings=? WHERE member_id=?",[JSON.stringify(stored),member.member_id])
      if(avatar!==undefined){
        await tx.run("DELETE FROM member_avatars WHERE member_id=?",[member.member_id])
        if(image)await tx.run("INSERT INTO member_avatars(member_id,image_id,encoded) VALUES(?,?,?)",[member.member_id,randomUUID(),image])
      }
      return ownProfile(tx,member.member_id)
    })
  })
  app.post("/api/v1/ops/members/public-id",{...guard,config:rate(30)},async req=>{
    const actor=operator(req)
    const input=z.object({id:z.uuid(),previous:publicId,publicId}).strict().parse(req.body)
    if(input.id===req.session.operatorMember)throw new AppError(403,"不能更改自己的公开 ID。")
    return db.transaction(async tx=>{
      const [member]=await tx.rows("SELECT m.handle_key,c.public_id FROM members m JOIN member_cards c ON m.member_id=c.member_id WHERE m.member_id=?"+lock,[input.id])
      if(!member||member.public_id!==input.previous)throw new AppError(409,"公开 ID 已更新，请刷新后重试。")
      const [access]=await tx.rows("SELECT role_name FROM member_access WHERE member_id=?"+lock,[input.id])
      if(access&&(req.opsAccess?.role==="admin"||access.role_name==="superadmin"&&req.opsAccess?.role!=="owner"))
        throw new AppError(403,"你没有此版块的管理权限。")
      if(String(member.handle_key).toLowerCase()===input.publicId.toLowerCase())
        throw new AppError(400,"公开 ID 不能与登录账号相同。")
      if(input.previous===input.publicId)return {publicId:input.publicId}
      try{
        const updated=await tx.run("UPDATE member_cards SET public_id=? WHERE member_id=? AND public_id=?",[input.publicId,input.id,input.previous])
        if(!updated)throw new AppError(409,"公开 ID 已更新，请刷新后重试。")
      }catch(error){
        if(error instanceof Error&&/UNIQUE constraint failed: member_cards\.public_id|Duplicate entry/.test(error.message))
          throw new AppError(409,"此公开 ID 已被使用。")
        throw error
      }
      await recordChange(tx,actor,"修改公开 ID",input.id,input.previous+" → "+input.publicId)
      await notifyMember(tx,input.id,"profile","公开 ID 已更新",input.previous+" → "+input.publicId,"account/profile")
      return {publicId:input.publicId}
    })
  })
  app.get("/api/v1/profiles/:id",{config:rate(100)},async req=>{
    const {id}=z.object({id:publicId}).parse(req.params)
    const [row]=await db.rows<{member_id:string}>("SELECT member_id FROM member_cards WHERE public_id=?",[id])
    const card=row&&(await profileCards(db,[row.member_id])).get(row.member_id)
    if(!card?.id)throw new AppError(404,"个人资料未公开。")
    return card
  })
  app.get("/api/v1/avatars/:id",{config:rate(180)},async(req,reply)=>{
    const {id}=z.object({id:z.uuid()}).parse(req.params)
    const [row]=await db.rows<{member_id:string,settings:string,encoded:string}>("SELECT a.member_id,c.settings,a.encoded FROM member_avatars a JOIN member_cards c ON c.member_id=a.member_id JOIN members m ON m.member_id=c.member_id WHERE m.enabled=1 AND a.image_id=?",[id])
    if(!row||!JSON.parse(row.settings).showAvatar&&
      (row.member_id!==req.session.memberId||(await requireMember(db,req)).member_id!==row.member_id))throw new AppError(404,"头像未公开。")
    return reply.type("image/webp").send(Buffer.from(row.encoded,"base64"))
  })
}
