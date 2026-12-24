import {matchHomepageBadge,registerBadge} from "./ownership-badge.ts"
import {publicContacts} from "./contact.ts"
import {parseAccess} from "./access.ts"
import {listReviews} from "./review-content.ts"
import {closeAppeals} from "./appeals.ts"
import {revokeServiceGrants} from "./probe/consent.ts"
import {randomUUID} from "node:crypto"
import {resolveTxt} from "node:dns/promises"
import {z} from "zod"
import type {FastifyInstance} from "fastify"
import {freshId,operator,rate} from "./auth.ts"
import {getServices,recordChange,saveService} from "./repository.ts"
import {claimsFor,ordersFor,requireMember} from "./members.ts"
import {notifyMember} from "./notifications.ts"
import {listOffers,revokeOffers} from "./offers.ts"
import {publicHost} from "./network.ts"
import {readPublic,storeLogo} from "./detect.ts"
import {ownerModelLists} from "./directory-models.ts"
import {planRoutes} from "./group-visibility.ts"
import {proofHosts,siteLogoUrl} from "../src/ownership-host.ts"
import {safeContent} from "./text.ts"
import {AppError,serviceId,shortId,terms} from "./validation.ts"
import type {Database,Executor} from "./database.ts"
import type {Moderation} from "../src/community.ts"
import type {ServiceRecord} from "../src/contracts.ts"

const proofAge=7*86400000
const target=z.object({service:serviceId}).strict()
const requestId=z.object({id:z.uuid()}).strict()
const decision=requestId.extend({approved:z.boolean(),note:z.string().trim().max(220)}).strict()
type ClaimRow={claim_id:string,member_id:string,stage:string,service_id:string,domain:string,proof:string,created_at:number,verified_at:number}
async function claim(tx:Executor,id:string){
  const [row]=await tx.rows<ClaimRow>("SELECT * FROM service_claims WHERE claim_id=?",[id])
  if(!row)throw new AppError(404,"归属申请不存在")
  return row
}
async function validateSite(tx:Executor,row:ClaimRow,lock=false){
  const suffix=lock&&tx.driver==="mysql"?" FOR UPDATE":""
  const [site]=await tx.rows("SELECT s.domain FROM services s JOIN members m ON m.member_id=? AND m.enabled=1 WHERE s.service_id=? AND s.active=1"+suffix,[row.member_id,row.service_id])
  if(site?.domain!==row.domain)throw new AppError(409,"网站或账号已变化，无法核验")
  if((await tx.rows("SELECT 1 AS owned FROM service_owners WHERE service_id=?"+suffix,[row.service_id])).length)throw new AppError(409,"该站点已绑定其他站长")
}
export async function updateOwnership(tx:Executor,previous:ServiceRecord|undefined,current:ServiceRecord){
  if(!previous)return
  const changedDomain=previous.domain!==current.domain
  const changedScope=previous.access!==current.access||previous.groups.some(g=>!current.groups.some(item=>item.id===g.id&&item.protocol===g.protocol&&g.modelIds.every(id=>item.modelIds.includes(id))))
  if(changedDomain||changedScope||!current.active)await revokeOffers(tx,"service_id",current.id,"服务资料或授权目标已变更")
  if(!changedDomain)return
  await revokeServiceGrants(tx,current.id,"域名已变更，原托管授权已清除")
  await closeAppeals(tx,"service",current.id,"网站归属已变更")
  const affected=await tx.rows<{member_id:string}>("SELECT DISTINCT member_id FROM service_claims WHERE service_id=? AND stage IN ('pending','proof','approved') AND proof<>'demo-only'",[current.id])
  for(const row of affected)await notifyMember(tx,row.member_id,"merchant","站点域名已变更",previous.domain+" · 需重新验证站点归属。","account/merchant")
  await tx.run("DELETE FROM service_owners WHERE service_id=?",[current.id])
  await tx.run("UPDATE service_claims SET stage='revoked',updated_at=?,note='域名已变更，需重新验证' WHERE service_id=? AND stage IN ('pending','proof','approved')",[Date.now(),current.id])
}
export async function moderation(tx:Executor):Promise<Moderation>{
  const [config]=await tx.rows<{mode_name:string}>("SELECT mode_name FROM app_config WHERE config_id=1")
  const fixtureFilter=config?.mode_name==="live"?" WHERE handle NOT LIKE '演示·%'":""
  type User={id:string,handle:string,credit:number,points:number,joinedAt:number,enabled:number,publicId:string,settings:string,merchantName?:string,permissions:string,role_name:string}
  const members=await tx.rows<User>("SELECT m.member_id AS id,m.handle,m.credit,m.points,m.joined_at AS joinedAt,m.enabled,c.public_id AS publicId,c.settings,n.nickname AS merchantName,a.role_name,a.permissions FROM members m LEFT JOIN member_cards c ON c.member_id=m.member_id LEFT JOIN member_access a ON a.member_id=m.member_id LEFT JOIN enterprise_owners o ON o.member_id=m.member_id LEFT JOIN enterprise_cases e ON e.case_id=o.case_id AND e.stage='approved' AND e.kind='merchant' LEFT JOIN merchant_names n ON n.member_id=e.member_id"+fixtureFilter+" ORDER BY m.joined_at DESC LIMIT 2000")
  return {members:members.map(({settings,role_name,permissions,merchantName,...m})=>({...m,nickname:merchantName||(settings?JSON.parse(settings).nickname:undefined),enabled:!!m.enabled,access:parseAccess(role_name,permissions)})),reviews:await listReviews(tx,"ops"),claims:await claimsFor(tx),offers:await listOffers(tx,"ops"),orders:await ordersFor(tx)}
}
export async function matchProof(domain:string,proof:string,signal:AbortSignal){
  const candidates=proofHosts(domain)
  // Older claims used the complete www host. Keep accepting that record for the same service.
  const queries=candidates.map(async host=>{
    const answer=await resolveTxt(host)
    if(answer.some(row=>row.join("")===proof))return true
    throw new Error("no-match")
  })
  const expired=new Promise<false>(resolve=>signal.addEventListener("abort",()=>resolve(false),{once:true}))
  return Promise.race([Promise.any(queries).catch(()=>false),expired])
}
async function ownedDomain(tx:Executor,service:string,member:string,lock=false){
  const [row]=await tx.rows("SELECT o.domain FROM service_owners o JOIN services s ON s.service_id=o.service_id AND s.domain=o.domain AND s.active=1 WHERE o.member_id=? AND o.service_id=?"+(lock&&tx.driver==="mysql"?" FOR UPDATE":""),[member,service])
  if(!row)throw new AppError(403,"请先认领该站点")
  return String(row.domain)
}
async function siteIcon(db:Database,url:string,domain:string){
  const link=siteLogoUrl(url,domain)
  if(!link)throw new AppError(400,"请填写本站域名下的 HTTPS 图标链接，不含参数或片段。")
  const signal=AbortSignal.timeout(8000)
  const host=await publicHost(link.hostname,signal)
  const logoId=await storeLogo(db,[link.pathname],signal,host)
  if(!logoId)throw new AppError(422,"无法读取站标，请核对图片链接和格式。")
  return logoId
}
export function registerOwnership(app:FastifyInstance,db:Database,env:NodeJS.ProcessEnv){
  registerBadge(app)
  const guard={onRequest:app.csrfProtection,config:rate(10,300000)}
  app.get("/api/v1/account/site-groups",async(req,reply)=>{
    const {service}=target.parse(req.query)
    reply.header("Cache-Control","private, no-store")
    return db.transaction(async tx=>{
      const member=await requireMember(tx,req)
      const domain=await ownedDomain(tx,service,member.member_id)
      const [site]=await getServices(tx,false,service)
      if(!site||site.domain!==domain)throw new AppError(409,"官网已变更，请刷新页面")
      return {...await ownerModelLists(tx,site),probeLine:env.PROBE_LINE||"main"}
    })
  })
  app.post("/api/v1/account/site-groups",{...guard,bodyLimit:4096},async req=>{
    const {service,revision,hidden}=target.extend({revision:z.number().int().positive(),hidden:z.array(shortId).max(40)}).strict().parse(req.body)
    return db.transaction(async tx=>{
      const member=await requireMember(tx,req)
      const domain=await ownedDomain(tx,service,member.member_id,true)
      const [site]=await getServices(tx,false,service)
      if(!site||site.domain!==domain||site.revision!==revision)throw new AppError(409,"资料版本已变化，请重新加载服务商")
      const ids=new Set(hidden)
      if(ids.size!==hidden.length||hidden.some(id=>!site.groups.some(g=>g.id===id)))throw new AppError(400,"指定的分组不可用")
      const routes=planRoutes(site.groups,true)
      const hiddenPlans=new Set(routes.filter(g=>ids.has(g.id)).map(g=>g.planId??g.id))
      const allPlans=new Set(routes.map(g=>g.planId??g.id))
      const groups=site.groups.map((g,index)=>({...g,hidden:hiddenPlans.has(routes[index].planId??g.id)||undefined}))
      const updated=await saveService(tx,{...site,groups},member.handle)
      await recordChange(tx,member.handle,"更新分组展示",service,"展示 "+(allPlans.size-hiddenPlans.size)+" 个，隐藏 "+hiddenPlans.size+" 个")
      return {revision:updated.revision}
    })
  })
  app.post("/api/v1/account/site-profile",{...guard,bodyLimit:4096},async req=>{
    const input=target.extend({
      revision:z.number().int().positive(),name:z.string().trim().min(1).max(80).regex(/^[^\p{Cc}\p{Cf}]+$/u),
      contacts:publicContacts.optional(),terms,url:z.string().trim().min(1).max(1600).optional()
    }).strict().parse(req.body)
    const member=await requireMember(db,req)
    const domain=await ownedDomain(db,input.service,member.member_id)
    safeContent(input.name,true)
    const logoId=input.url?await siteIcon(db,input.url,domain):undefined
    return db.transaction(async tx=>{
      const current=await requireMember(tx,req)
      if(current.member_id!==member.member_id||domain!==await ownedDomain(tx,input.service,current.member_id,true))throw new AppError(409,"官网已变更，请刷新页面")
      const [site]=await getServices(tx,false,input.service)
      if(!site||site.domain!==domain||site.revision!==input.revision)throw new AppError(409,"资料版本已变化，请重新加载服务商")
      const commerce={...input.terms,currency:site.commerce?.currency??"unknown" as const}
      const saved=await saveService(tx,{...site,name:input.name,contacts:input.contacts??site.contacts,commerce,...(logoId?{logoId,merchantLogo:true}:{})},current.handle)
      return {name:saved.name,contacts:saved.contacts,commerce:saved.commerce,logoId:saved.logoId,profileRevision:saved.revision}
    })
  })
  app.post("/api/v1/account/site-logo",{...guard,bodyLimit:2300},async req=>{
    const {service,url}=target.extend({url:z.string().trim().min(1).max(1600)}).strict().parse(req.body)
    const member=await requireMember(db,req)
    const domain=await ownedDomain(db,service,member.member_id)
    const logoId=await siteIcon(db,url,domain)
    return db.transaction(async tx=>{
      const current=await requireMember(tx,req)
      if(current.member_id!==member.member_id||domain!==await ownedDomain(tx,service,current.member_id,true))throw new AppError(409,"官网已变更，请刷新页面")
      const [site]=await getServices(tx,false,service)
      if(!site||site.domain!==domain)throw new AppError(409,"官网已变更，请刷新页面")
      await saveService(tx,{...site,logoId,merchantLogo:true},current.handle)
      return {logoId}
    })
  })
  app.post("/api/v1/account/claims",guard,async req=>{
    const {service}=target.parse(req.body)
    return db.transaction(async tx=>{
      const {member_id:member}=await requireMember(tx,req)
      const [p]=await getServices(tx,false,service)
      if(!p||p.simulated&&env.DATA_MODE==="live")throw new AppError(404,"站点不存在")
      if(!(await tx.rows("SELECT 1 FROM member_business_profiles WHERE member_id=?",[member])).length)throw new AppError(403,"请先填写站长资料并开通站长中心")
      if((await tx.rows("SELECT 1 FROM service_owners WHERE service_id=?",[service])).length)throw new AppError(409,"站点已有认证站长")
      const now=Date.now(),id=randomUUID()
      const old=await tx.rows("SELECT claim_id FROM service_claims WHERE service_id=? AND member_id=? AND COALESCE(verified_at,created_at)>? AND stage IN ('pending','proof')",[service,member,now-proofAge])
      if(old.length)throw new AppError(409,"已有申请，请查看下方验证记录")
      await tx.run("UPDATE service_claims SET stage='revoked',note='已过期' WHERE service_id=? AND member_id=? AND stage IN ('pending','proof')",[service,member])
      await tx.run("INSERT INTO service_claims(claim_id,member_id,service_id,domain,proof,stage,created_at,updated_at,note) VALUES(?,?,?,?,?,'proof',?,?,'')",[id,member,service,p.domain,"relayscope="+freshId(),now,now])
      return {id}
    })
  })
  app.post("/api/v1/account/check-domain",guard,async req=>{
    const {id,method}=requestId.extend({method:z.enum(["file","dns","badge"])}).strict().parse(req.body)
    const member=await requireMember(db,req)
    const row=await claim(db,id)
    if(member.member_id!==row.member_id||row.stage!=="proof")throw new AppError(403,"不能验证此申请")
    if(Date.now()-row.created_at>proofAge)throw new AppError(410,"归属验证已过期，请重新发起")
    await validateSite(db,row)
    const signal=AbortSignal.timeout(9000)
    let valid=false
    if(method==="dns"){
      valid=await matchProof(row.domain,row.proof,signal)
      if(!valid)throw new AppError(409,"未找到 DNS TXT 验证记录，请等待生效后重试")
    }else if(method==="file"){
      const host=await publicHost(row.domain,signal)
      const file=await readPublic(host,"/.well-known/relayscope.txt",signal,2048)
      valid=file?.toString().trim()===row.proof
    }else{
      if(!env.PUBLIC_ORIGIN)throw new AppError(409,"网页徽章暂不可用，请改用 DNS 或网站文件。")
      valid=await matchHomepageBadge(env.PUBLIC_ORIGIN,{domain:row.domain,id:row.service_id},row.proof,signal)
      if(!valid)throw new AppError(409,"在官网首页的 HTML 中未找到本次申请的徽章，请核对后重试。")
    }
    if(!valid)throw new AppError(409,"未找到匹配的归属证明")
    return db.transaction(async tx=>{
      await requireMember(tx,req,row.member_id)
      await validateSite(tx,row,true)
      const now=Date.now()
      if(now-row.created_at>proofAge)throw new AppError(410,"归属验证已过期，请重新发起")
      const approved=await tx.run("UPDATE service_claims SET stage='approved',verified_at=?,updated_at=?,note=? WHERE claim_id=? AND member_id=? AND service_id=? AND domain=? AND proof=? AND created_at=? AND stage='proof'",
        [now,now,"域名验证通过，已自动认证",id,row.member_id,row.service_id,row.domain,row.proof,row.created_at])
      if(!approved)throw new AppError(409,"申请已更新")
      await tx.run("INSERT INTO service_owners(service_id,member_id,claim_id,domain,verified_at) VALUES(?,?,?,?,?)",[row.service_id,row.member_id,id,row.domain,now])
      await recordChange(tx,member.handle,"域名验证并自动确认站长归属",row.service_id,method+" · "+id,true)
      await notifyMember(tx,row.member_id,"merchant","站长认证已通过",row.domain+" · 域名验证通过，已自动认证。","account/merchant?site="+row.service_id)
      return {ok:true,stage:"approved"}
    })
  })
  const ops={onRequest:app.csrfProtection}
  app.post("/api/v1/ops/claims",ops,async req=>{
    const actor=operator(req),input=decision.parse(req.body)
    return db.transaction(async tx=>{
      const row=await claim(tx,input.id)
      if(row.member_id===req.session.operatorMember)throw new AppError(403,"不能审核自己的站点认领申请。")
      const now=Date.now()
      if(row.stage==="approved"&&!input.approved){
        if(!await tx.run("DELETE FROM service_owners WHERE claim_id=?",[input.id]))throw new AppError(409,"此站长绑定已失效")
        await tx.run("UPDATE service_claims SET stage='revoked',note=?,updated_at=? WHERE claim_id=?",[input.note,now,input.id])
        await revokeOffers(tx,"service_id",row.service_id,"站长绑定已撤销")
        await revokeServiceGrants(tx,row.service_id,"站长归属已撤销，原托管授权已清除")
        await closeAppeals(tx,"service",row.service_id,"站长绑定已撤销")
      }else{
        if(row.stage!=="pending"||!row.verified_at)throw new AppError(409,"需先完成域名验证并提交审核")
        if(input.approved){
          if(now-row.verified_at>proofAge)throw new AppError(409,"归属验证已过期")
          await validateSite(tx,row,true)
          await tx.run("INSERT INTO service_owners(service_id,member_id,claim_id,domain,verified_at) VALUES(?,?,?,?,?)",[row.service_id,row.member_id,input.id,row.domain,now])
        }
        if(!await tx.run("UPDATE service_claims SET stage=?,updated_at=?,note=? WHERE claim_id=? AND stage='pending'",[input.approved?"approved":"rejected",now,input.note,input.id]))throw new AppError(409,"申请已处理")
      }
      await recordChange(tx,actor,input.approved?"确认站长归属":"拒绝或撤销归属",row.service_id,input.id,true)
      await notifyMember(tx,row.member_id,"merchant",input.approved?"站长认证已通过":row.stage==="approved"?"站长绑定已撤销":"站长认证未通过",
        row.domain+(input.note?" · "+input.note:""),input.approved?"account/merchant?site="+row.service_id:"account/merchant?group="+row.service_id)
      return {ok:true}
    })
  })
}
