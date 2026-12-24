import {recordRating,memberRatings} from "./heat.ts"
import {recordLowRating} from "./community-v2.ts"
import {recordReviewRelationship} from "./review-peers.ts"
import {enterpriseCase} from "./company.ts"
import {ownProfile} from "./profiles.ts"
import {listReviews,prepareReviewImages,publicReviewPage,saveReviewImages} from "./review-content.ts"
import {imageData,singleImageBody} from "./member-media.ts"
import {closeAppeals} from "./appeals.ts"
import {safeContent,visibleText} from "./text.ts"
import {hasReviewContent,reviewContentMessage} from "../src/review-policy.ts"
import {createHmac,randomUUID} from "node:crypto"
import type {FastifyInstance,FastifyRequest} from "fastify"
import {z} from "zod"
import {operator,rate} from "./auth.ts"
import {AppError,hostname,serviceId} from "./validation.ts"
import {merchantDomain,merchantName,validMerchantName} from "../src/merchant-profile.ts"
import {dateOf,recordChange} from "./repository.ts"
import {secret,type Database,type Executor} from "./database.ts"
import type {BusinessProfile,Member,Listing,Entry,AccountData,Claim,Order,SavedProvider} from "../src/community.ts"
import {markMessagesRead,memberMessages,messageSummary,notifyMember} from "./notifications.ts"
import {revokeServiceGrants} from "./probe/consent.ts"
import {paymentReady} from "./wallet.ts"
import {listOffers,revokeOffers} from "./offers.ts"


const reviewInput=z.object({review:z.uuid().optional(),images:z.array(imageData).max(3).optional(),version:z.number().int().nonnegative().optional(),service:serviceId,stars:z.number().int().min(1).max(5),body:visibleText(480),environment:z.string().regex(/^[a-f0-9]{64}$/).optional(),expectedMember:z.uuid().optional()}).strict()
const businessInput=z.object({
  mainDomain:z.string().max(2048),businessName:z.string().max(2048).default(""),
  environment:z.string().regex(/^[a-f0-9]{64}$/).optional()
}).strict()
type Row={member_id:string,handle:string,viewer_id:string,joined_at:number,points:number,credit:number,enabled:number,epoch:number,password_hash:string}

export async function requireMember(tx:Executor,req:FastifyRequest,expectedMember?:string){
  if(!req.session.memberId)throw new AppError(401,"请先登录用户中心")
  const [user]=await tx.rows<Row>("SELECT * FROM members WHERE member_id=?",[req.session.memberId])
  if(!user?.enabled||user.epoch!==req.session.memberEpoch)throw new AppError(401,"账号已停用或会话已失效，请重新登录")
  if(expectedMember&&user.member_id!==expectedMember)throw new AppError(409,"登录账号已切换，请确认账号后重新提交评价。")
  return user
}
export async function requireOwner(tx:Executor,id:string,service:string){
  const [confirmed]=await tx.rows("SELECT 1 AS confirmed FROM service_owners o JOIN service_claims c ON c.claim_id=o.claim_id AND c.stage='approved' AND c.proof<>'demo-only' JOIN services s ON s.service_id=o.service_id AND s.domain=o.domain JOIN members m ON m.member_id=o.member_id WHERE o.service_id=? AND o.member_id=? AND s.active=1 AND m.enabled=1",[service,id])
  if(!confirmed)throw new AppError(403,"需要通过该站点的归属审核")
}
export async function claimsFor(tx:Executor,id?:string){
  const [config]=await tx.rows<{mode_name:string}>("SELECT mode_name FROM app_config WHERE config_id=1")
  const live=config?.mode_name==="live"
  const rows=await tx.rows<Claim&{profile:string}>("SELECT c.claim_id AS id,c.service_id AS service,c.domain,c.stage,c.created_at AS createdAt,c.verified_at AS verifiedAt,c.note,m.handle AS applicant,s.profile"+(id?",c.proof":"")+" FROM service_claims c JOIN members m ON m.member_id=c.member_id JOIN services s ON s.service_id=c.service_id AND s.domain=c.domain WHERE s.active=1"+(id?" AND c.member_id=?":"")+(live?" AND c.proof<>'demo-only'":"")+" ORDER BY c.updated_at DESC LIMIT 500",id?[id]:[])
  const cutoff=Date.now()-7*86400000
  return rows.flatMap(({profile,proof,...row}):Claim[]=>{
    if(live&&JSON.parse(profile).simulated)return []
    if((row.stage==="proof"||row.stage==="pending")&&Number(row.verifiedAt??row.createdAt)<=cutoff)
      return [{...row,stage:"revoked",note:"已过期"}]
    return [row.stage==="proof"&&proof?{...row,proof}:row]
  })
}
export async function ordersFor(tx:Executor,id?:string){
  const [config]=await tx.rows<{mode_name:string}>("SELECT mode_name FROM app_config WHERE config_id=1")
  const fixtureFilter=config?.mode_name==="live"?" AND m.handle NOT LIKE '演示·%'":""
  return tx.rows<Order&{handle:string}>("SELECT o.order_id AS id,o.cents,o.stage,o.channel,o.created_at AS createdAt,o.paid_at AS paidAt,m.handle FROM payment_orders o JOIN members m ON m.member_id=o.member_id "+(id?"WHERE o.member_id=?":"WHERE 1=1")+fixtureFilter+" ORDER BY o.created_at DESC LIMIT "+(id?50:500),id?[id]:[])
}
const favoriteInput=z.object({service:serviceId,domain:hostname,saved:z.boolean(),expectedMember:z.uuid()}).strict()
function memberFavorites(tx:Executor,id:string){
  // Restrict the list to the exact provider the member saved, even after a directory change.
  return tx.rows<SavedProvider>("SELECT f.service_id AS service,f.domain,f.saved_at AS savedAt FROM member_favorites f JOIN services s ON s.service_id=f.service_id AND s.domain=f.domain AND s.active=1 WHERE f.member_id=? ORDER BY f.saved_at DESC,f.service_id",[id])
}
async function account(tx:Executor,req:FastifyRequest,env:NodeJS.ProcessEnv):Promise<AccountData>{
  const mode=env.DATA_MODE==="demo"?"demo":"live"
  const payments=paymentReady(env)
  const emptyBusiness:BusinessProfile={enabled:false,mainDomain:null,businessName:null,openedAt:null}
  if(!req.session.memberId)return {member:null,business:emptyBusiness,favorites:[],messages:[],ledger:[],orders:[],listings:[],reviews:[],claims:[],offers:[],owned:[],usage:[],mode,payments}
  const user=await requireMember(tx,req)
  const id=user.member_id
  const [signed]=await tx.rows("SELECT 1 AS found FROM points_checkin WHERE member_id=? AND day_label=?",[id,dateOf(Date.now())])
  const member:Member={id,joinedAt:user.joined_at,handle:user.handle,points:Number(user.points),credit:Number(user.credit),signed:!!signed}
  const [profile]=await tx.rows<{main_domain:string,business_name:string,opened_at:number}>("SELECT main_domain,business_name,opened_at FROM member_business_profiles WHERE member_id=?",[id])
  const business:BusinessProfile=profile?{enabled:true,mainDomain:profile.main_domain,businessName:profile.business_name,openedAt:Number(profile.opened_at)}:emptyBusiness
  const messages=await memberMessages(tx,id)
  const records=await tx.rows("SELECT a.application_id AS id,a.profile,a.domain,a.review_note AS note,a.stage,a.created_at AS createdAt,b.service_id AS service FROM applications a JOIN submissions_by_member b ON a.application_id=b.application_id WHERE b.member_id=? ORDER BY a.created_at DESC LIMIT 250",[id])
  const listings=records.map(({profile,...row})=>({...row,name:JSON.parse(String(profile)).name}) as Listing)
  const ledger=await tx.rows<Entry>("SELECT entry_id AS entryId,event_name AS event,points,credit,created_at AS createdAt FROM member_ledger WHERE member_id=? ORDER BY created_at DESC LIMIT 100",[id])
  const owned=(await tx.rows("SELECT o.service_id AS id FROM service_owners o JOIN service_claims c ON c.claim_id=o.claim_id AND c.proof<>'demo-only' JOIN services s ON s.service_id=o.service_id AND s.domain=o.domain WHERE o.member_id=? AND s.active=1",[id])).map(row=>String(row.id))
  return {member,business,profile:await ownProfile(tx,id),enterprise:await enterpriseCase(tx,id),messages,messageSummary:await messageSummary(tx,id),ledger,orders:await ordersFor(tx,id),listings,reviews:await listReviews(tx,"mine",id),claims:await claimsFor(tx,id),
    favorites:await memberFavorites(tx,id),offers:await listOffers(tx,"mine",id),owned,usage:await listOffers(tx,"usage",id),mode,payments}
}

export function registerMembers(app:FastifyInstance,db:Database,env:NodeJS.ProcessEnv){
  const guard={onRequest:app.csrfProtection}

  app.get("/api/v1/account",async req=>account(db,req,env))
  app.get("/api/v1/account/summary",async req=>{
    const {member_id:member}=await requireMember(db,req)
    return {member,favorites:await memberFavorites(db,member),...await messageSummary(db,member)}
  })
  app.post("/api/v1/account/favorites",{...guard,config:rate(60)},async req=>{
    const {service,domain,saved,expectedMember}=favoriteInput.parse(req.body)
    return db.transaction(async tx=>{
      const {member_id:id}=await requireMember(tx,req)
      if(id!==expectedMember)throw new AppError(409,"登录账号已切换，请刷新后重试。")
      if(!saved){
        await tx.run("DELETE FROM member_favorites WHERE member_id=? AND service_id=? AND domain=?",[id,service,domain])
        return {saved}
      }
      const [current]=await tx.rows("SELECT domain FROM services WHERE service_id=? AND active=1"+(tx.driver==="mysql"?" FOR UPDATE":""),[service])
      if(!current||current.domain!==domain)throw new AppError(404,"服务商不存在")
      const upsert=tx.driver==="mysql"?
        " ON DUPLICATE KEY UPDATE saved_at=IF(domain=?,saved_at,?),domain=?":
        " ON CONFLICT(member_id,service_id) DO UPDATE SET domain=excluded.domain,saved_at=excluded.saved_at WHERE member_favorites.domain<>excluded.domain"
      const now=Date.now()
      await tx.run("INSERT INTO member_favorites(member_id,service_id,domain,saved_at) VALUES(?,?,?,?)"+upsert,
        [id,service,domain,now,...(tx.driver==="mysql"?[domain,now,domain]:[])])
      return {saved}
    })
  })
  app.get("/api/v1/announcements",async()=>db.rows("SELECT p.message_id AS id,p.title,p.body,p.created_at AS createdAt,COALESCE(a.top_bar,0) AS topBar,COALESCE(a.popup,0) AS popup FROM platform_messages p LEFT JOIN announcement_placement a ON a.message_id=p.message_id WHERE p.kind='announcement' AND p.member_id IS NULL AND p.published_at IS NOT NULL ORDER BY p.created_at DESC,p.message_id LIMIT 50"))
  app.get("/api/v1/ops/messages",async req=>{
    operator(req)
    return db.rows("SELECT p.message_id AS id,p.member_id AS member,p.kind,p.title,p.body,p.created_at AS createdAt,p.published_at AS publishedAt,m.handle AS recipient,COALESCE(a.top_bar,0) AS topBar,COALESCE(a.popup,0) AS popup FROM platform_messages p LEFT JOIN announcement_placement a ON a.message_id=p.message_id LEFT JOIN members m ON m.member_id=p.member_id WHERE NOT EXISTS (SELECT 1 FROM message_targets n WHERE n.message_id=p.message_id) AND NOT EXISTS (SELECT 1 FROM support_tickets t WHERE t.reply_id=p.message_id) ORDER BY p.created_at DESC,p.message_id LIMIT 100")
  })
  app.post("/api/v1/ops/messages",{...guard,config:rate(10,300000)},async req=>{
    const actor=operator(req)
    const input=z.object({kind:z.enum(["announcement","direct"]),title:z.string().trim().min(2).max(100),body:visibleText(4000),topBar:z.boolean().default(false),popup:z.boolean().default(false),memberHandle:z.string().trim().max(40).optional()}).strict().parse(req.body)
    safeContent(input.title,true)
    safeContent(input.body,true)
    if(input.kind==="direct"&&(input.topBar||input.popup))throw new AppError(400,"站内信仅限指定收件人阅读")
    if(input.kind==="direct"&&!input.memberHandle)throw new AppError(400,"站内信需要填写收件人账号")
    let memberId:string|null=null
    if(input.memberHandle){
      const [member]=await db.rows<{member_id:string}>("SELECT member_id FROM members WHERE handle_key=?",[input.memberHandle.toLowerCase()])
      if(!member)throw new AppError(404,"未找到该收件人账号")
      memberId=member.member_id
    }
    if(input.kind==="announcement"&&memberId)throw new AppError(400,"公告不能指定个人收件人")
    const id=randomUUID(),now=Date.now()
    return db.transaction(async tx=>{
      await tx.run("INSERT INTO platform_messages(message_id,member_id,kind,title,body,created_at,published_at) VALUES(?,?,?,?,?,?,?)",[id,memberId,input.kind,input.title,input.body,now,now])
      if(input.kind==="announcement")await tx.run("INSERT INTO announcement_placement(message_id,top_bar,popup) VALUES(?,?,?)",[id,+input.topBar,+input.popup])
      await recordChange(tx,actor,input.kind==="announcement"?"发布公告":"发送站内信",id,input.kind==="direct"?(input.memberHandle??"")+" · "+input.title:input.title)
      return {id}
    })
  })
  app.post("/api/v1/ops/messages/withdraw",{...guard,config:rate(20,300000)},async req=>{
    const actor=operator(req)
    const {id}=z.object({id:z.string().min(1).max(36)}).strict().parse(req.body)
    return db.transaction(async tx=>{
      const changed=await tx.run("UPDATE platform_messages SET published_at=NULL WHERE message_id=? AND kind='announcement' AND member_id IS NULL AND published_at IS NOT NULL",[id])
      if(!changed)throw new AppError(404,"未找到已发布的公告")
      await recordChange(tx,actor,"撤回公告",id,"")
      return {id}
    })
  })
  app.get("/api/v1/account/messages",async req=>{
    const member=await requireMember(db,req)
    const query=z.union([z.object({page:z.coerce.number().int().min(1).max(1000000).default(1),unread:z.literal("1").optional()}).strict(),
      z.object({unreadSection:z.string().regex(/^[a-z]{1,32}$/)}).strict()]).parse(req.query)
    return "unreadSection" in query?memberMessages(db,member.member_id,1,query.unreadSection):memberMessages(db,member.member_id,query.page,undefined,!!query.unread)
  })
  app.get("/api/v1/account/messages/summary",async req=>{
    const member=await requireMember(db,req)
    return {member:member.member_id,...await messageSummary(db,member.member_id)}
  })
  app.post("/api/v1/account/messages/read",{...guard,config:rate(60)},async req=>{
    const expected={expectedMember:z.uuid().optional()}
    const input=z.union([z.object({...expected,id:z.uuid()}).strict(),z.object({...expected,all:z.literal(true)}).strict(),
      z.object({...expected,section:z.string().regex(/^[a-z]{1,32}$/)}).strict()]).parse(req.body)
    return db.transaction(async tx=>{
      const user=await requireMember(tx,req)
      if(input.expectedMember&&input.expectedMember!==user.member_id)throw new AppError(409,"登录账号已切换，请刷新后重试。")
      if(!await markMessagesRead(tx,user.member_id,input))throw new AppError(404,"站内信不存在")
      return {ok:true}
    })
  })
  app.post("/api/v1/account/merchant/open",{...guard,config:rate(4,3600000)},async req=>{
    const member=await requireMember(db,req)
    const parsed=businessInput.safeParse(req.body)
    if(!parsed.success)throw new AppError(400,"请核对输入的格式、长度和必填项")
    const input=parsed.data
    const domain=merchantDomain(input.mainDomain)
    if(!domain)throw new AppError(400,"请填写有效的主域名或官网地址，例如 example.com。")
    const name=merchantName(input.businessName,domain)
    if(!validMerchantName(name))throw new AppError(400,"请填写 2 至 80 个字符的站点名称。")
    safeContent(name,true)
    const old=await db.rows("SELECT member_id FROM member_business_profiles WHERE main_domain IN (?,?) AND member_id<>?",[domain,"www."+domain,member.member_id])
    if(old.length)throw new AppError(409,"这个主域名已由其他账号绑定")
    await db.transaction(async tx=>{
      const current=await tx.rows("SELECT member_id,main_domain FROM member_business_profiles WHERE member_id=?"+(tx.driver==="mysql"?" FOR UPDATE":""),[member.member_id])
      if(current.length){
        if(merchantDomain(String(current[0].main_domain))!==domain&&(await tx.rows("SELECT 1 FROM service_owners WHERE member_id=? LIMIT 1",[member.member_id])).length)
          throw new AppError(409,"已认证站长不能更改绑定的主域名。")
        await tx.run("UPDATE member_business_profiles SET main_domain=?,business_name=? WHERE member_id=?",[domain,name,member.member_id])
      }else{
        await tx.run("INSERT INTO member_business_profiles(member_id,main_domain,business_name,opened_at) VALUES(?,?,?,?)",[member.member_id,domain,name,Date.now()])
      }
      await recordChange(tx,member.handle,"更新站长资料",member.member_id,domain)
    })
    return {ok:true}
  })


  app.get("/api/v1/reviews/:service",async req=>{
    const {service}=z.object({service:serviceId}).parse(req.params)
    const {page,size,detail,review,reply}=z.object({
      page:z.coerce.number().int().min(1).max(1000000).default(1),size:z.coerce.number().int().min(1).max(100).default(20),
      detail:z.literal("1").optional(),review:z.guid().toLowerCase().optional(),reply:z.guid().toLowerCase().optional()
    }).strict().refine(input=>!input.reply||!!input.review).parse(req.query)
    if(detail||review){
      const {memberId,memberEpoch}=req.session
      const viewer=memberId&&memberEpoch!==undefined?{id:memberId,epoch:memberEpoch}:undefined
      return db.transaction(tx=>publicReviewPage(tx,service,page,size,review,reply,viewer))
    }
    return listReviews(db,"public",service,page,size)
  })
  app.post("/api/v1/reviews",{...guard,bodyLimit:3*singleImageBody,config:rate(16,300000)},async req=>{
    const sender=await requireMember(db,req)
    const input=reviewInput.parse(req.body)
    if(input.review||input.version)throw new AppError(409,"评价发布后不能修改，可通过回复补充说明。")
    safeContent(input.body,true)
    if(!hasReviewContent(input.body))throw new AppError(400,reviewContentMessage)
    const images=await prepareReviewImages(input.images)
    return db.transaction(async tx=>{
      const {member_id:id}=await requireMember(tx,req,input.expectedMember)
      if(id!==sender.member_id)throw new AppError(409,"账号状态已更改")
      if(tx.driver==="mysql")await tx.rows("SELECT member_id FROM members WHERE member_id=? AND enabled=1 FOR UPDATE",[id])
      const [service]=await tx.rows<{active:number,domain:string,profile:string,owner:string|null}>(
        "SELECT s.active,s.domain,s.profile,c.member_id AS owner FROM services s LEFT JOIN service_owners o ON o.service_id=s.service_id AND o.domain=s.domain"+
        " LEFT JOIN service_claims c ON c.claim_id=o.claim_id AND c.member_id=o.member_id AND c.stage='approved' AND c.proof<>'demo-only' WHERE s.service_id=?",[input.service])
      if(!service?.active)throw new AppError(404,"未找到已发布的服务商")
      const identitySecret=secret(env,"VISIT_SECRET")||secret(env,"SESSION_SECRET")
      const identityParts=[
        ["ip",req.ip?createHmac("sha256",identitySecret).update("review/ip/"+req.ip.replace(/^::ffff:/,"")).digest("hex"):""],
        ["device",req.cookies?.rs_device&&/^[0-9a-f]{48}$/.test(req.cookies.rs_device)?createHmac("sha256",identitySecret).update("review/device/"+req.cookies.rs_device).digest("hex"):""],
        ["environment",input.environment?createHmac("sha256",identitySecret).update("review/environment/"+input.environment).digest("hex"):""]
      ] as const
      const identities=identityParts.filter(([,signature])=>!!signature)
      const signatures=identities.map(([,signature])=>signature)
      const existing=signatures.length?await tx.rows<{signature_hash:string,member_id:string,merchant_flag:number}>("SELECT signature_hash,member_id,merchant_flag FROM review_identity_keys WHERE signature_hash IN ("+signatures.map(()=>"?").join(",")+")",signatures):[]
      for(const row of existing){
        if(row.member_id===id)continue
        // Older versions reserved keys on opening a dashboard, even before a review.
        if(!row.merchant_flag||(await tx.rows("SELECT 1 FROM service_reviews WHERE member_id=? LIMIT 1",[row.member_id])).length)
          throw new AppError(403,"同一 IP、设备或环境已关联其他评价账号，禁止重复评价。")
        await tx.run("UPDATE review_identity_keys SET member_id=?,merchant_flag=0 WHERE signature_hash=? AND member_id=?",[id,row.signature_hash,row.member_id])
      }
      for(const [kind,signature] of identities){
        if(!existing.some(row=>row.signature_hash===signature))await tx.run("INSERT INTO review_identity_keys(signature_hash,member_id,identity_type,merchant_flag,created_at) VALUES(?,?,?,?,?)",[signature,id,kind,0,Date.now()])
      }
      const reviewId=randomUUID(),now=Date.now()
      await tx.run("INSERT INTO service_reviews(review_id,member_id,service_id,stars,body,stage,updated_at) VALUES(?,?,?,?,?,'approved',?)",[reviewId,id,input.service,input.stars,input.body,now])
      await saveReviewImages(tx,reviewId,now,images)
      if(!await recordReviewRelationship(tx,id,reviewId,service)){
        if(input.stars<3)await recordLowRating(tx,id,reviewId,now)
        await recordRating(tx,input.service,0,input.stars,now)
      }
      if(service.owner&&service.owner!==id)await notifyMember(tx,service.owner,"merchant","站点收到新评价",
        service.domain+" 收到一条 "+input.stars+" 星评价，可查看详情并回复。","site/"+input.service+"?section=reviews&review="+reviewId)
      return {id:reviewId,updatedAt:now}
    })
  })
  app.post("/api/v1/ops/members",guard,async req=>{
    const actor=operator(req)
    const {id,enabled}=z.object({id:z.uuid(),enabled:z.boolean()}).strict().parse(req.body)
    return db.transaction(async tx=>{
      if(req.session.operatorMember===id)throw new AppError(403,"不能更改自己的账号状态。")
      const [target]=await tx.rows("SELECT m.member_id,a.role_name FROM members m LEFT JOIN member_access a ON a.member_id=m.member_id WHERE m.member_id=?"+(tx.driver==="mysql"?" FOR UPDATE":""),[id])
      if(target?.role_name&&(req.opsAccess?.role==="admin"||target.role_name==="superadmin"&&req.opsAccess?.role!=="owner"))
        throw new AppError(403,"无权调整此管理员的账号状态。")
      if(!await tx.run("UPDATE members SET enabled=?,epoch=epoch+1 WHERE member_id=? AND enabled<>?",[+enabled,id,+enabled]))throw new AppError(409,"账号状态已更改")
      await memberRatings(tx,id,enabled)
      if(!enabled){
        await revokeOffers(tx,"member_id",id,"站长账号已停用")
        for(const row of await tx.rows("SELECT service_id FROM service_owners WHERE member_id=?",[id])){
          await revokeServiceGrants(tx,String(row.service_id),"站长账号已停用，原托管授权已清除")
          await closeAppeals(tx,"service",String(row.service_id),"站长账号已停用")
        }
      }
      await recordChange(tx,actor,enabled?"恢复用户":"停用用户",id,"已更新用户访问权限",true)
      await notifyMember(tx,id,"security","用户状态已更新",enabled?"账号已恢复。":"账号已停用。","account/security")
      return {ok:true}
    })
  })
}
