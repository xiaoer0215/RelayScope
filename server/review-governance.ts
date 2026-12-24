import {randomUUID} from "node:crypto"
import type {FastifyInstance,FastifyRequest} from "fastify"
import {z} from "zod"
import type {Database,Executor} from "./database.ts"
import type {ReviewAction,ReviewFlag,RiskItem} from "../src/access.ts"
import {actionLabels} from "../src/access.ts"
import {operator,rate} from "./auth.ts"
import {profileCards,reviewCard,topicsFromProfile} from "./profiles.ts"
import {requireMember,requireOwner} from "./members.ts"
import {notifyMember} from "./notifications.ts"
import {recordChange} from "./repository.ts"
import {recordRating} from "./heat.ts"
import {safeContent,visibleText} from "./text.ts"
import {hasReviewContent,replyContentMessage} from "../src/review-policy.ts"
import {AppError,serviceId} from "./validation.ts"

const reference=z.object({review:z.uuid(),version:z.number().int().positive()}).strict()
const action=z.enum(["normal","reduced","excluded"])
const resolve=z.object({id:z.uuid(),note:visibleText(450)}).strict()
type Target={review:string,service:string,domain:string,member:string,owner:string|null,stars:number,body:string,action:ReviewAction,enabled:number,conflict:string|null}

export async function reviewTarget(tx:Executor,id:string,version:number,allowDisabled=false){
  const [row]=await tx.rows<Target>(
    "SELECT r.review_id AS review,r.service_id AS service,s.domain,r.member_id AS member,o.member_id AS owner,r.stars,r.body,m.enabled,p.kind AS conflict,COALESCE(w.action_name,'normal') AS action FROM service_reviews r JOIN members m ON m.member_id=r.member_id JOIN services s ON s.service_id=r.service_id LEFT JOIN service_owners o ON o.service_id=s.service_id AND o.domain=s.domain LEFT JOIN review_weights w ON r.review_id=w.review_id LEFT JOIN review_conflicts p ON p.review_id=r.review_id WHERE r.review_id=? AND r.updated_at=? AND r.stage='approved'"+
    (allowDisabled?"":" AND s.active=1 AND m.enabled=1")+(tx.driver==="mysql"?" FOR UPDATE":""),[id,version])
  if(!row)throw new AppError(409,"原评价已更新或不再公开，请刷新后核对。")
  if(row.conflict)row.action="excluded"
  return row
}
export function checkReviewer(req:FastifyRequest,item:Target,other?:string){
  if(req.session.operatorMember&&[item.member,item.owner,other].includes(req.session.operatorMember))
    throw new AppError(403,"不能处理与本人或所管理站点有关的评价。")
}
export async function setReviewAction(tx:Executor,item:Target,next:ReviewAction,actor:string,note:string){
  if(next===item.action)return
  if(item.conflict)throw new AppError(409,"同行和本站站长的评价不参与计分。")
  const now=Date.now()
  await tx.run("INSERT INTO review_weights(review_id,action_name,changed_at) VALUES(?,?,?) "+
    (tx.driver==="mysql"?"ON DUPLICATE KEY UPDATE action_name=VALUES(action_name),changed_at=VALUES(changed_at)":"ON CONFLICT(review_id) DO UPDATE SET action_name=excluded.action_name,changed_at=excluded.changed_at"),
    [item.review,next,now])
  if(item.enabled)await recordRating(tx,item.service,item.stars,item.stars,now,item.action,next)
  await recordChange(tx,actor,"复核评价计分",item.review,actionLabels[next]+" · "+note)
}

export function registerReviewGovernance(app:FastifyInstance,db:Database){
  const guard={onRequest:app.csrfProtection,config:rate(30,300000)}
  const lock=db.driver==="mysql"?" FOR UPDATE":""
  app.get("/api/v1/review-images/:id",{config:rate(200)},async(req,reply)=>{
    const {id}=z.object({id:z.uuid()}).parse(req.params)
    const [row]=await db.rows<{encoded:string}>("SELECT i.encoded FROM review_images i JOIN service_reviews r ON r.review_id=i.review_id AND r.updated_at=i.review_version JOIN services s ON r.service_id=s.service_id JOIN members m ON r.member_id=m.member_id WHERE i.image_id=? AND r.stage='approved' AND m.enabled=1 AND s.active=1",[id])
    if(!row)throw new AppError(404,"评价图片不存在或已更新。")
    return reply.type("image/webp").send(Buffer.from(row.encoded,"base64"))
  })

  for(const scope of ["ops","account","owner"]){
    const path=scope==="owner"?"account/site-reply":scope+"/review-reply"
    const replyInput=reference.extend({parent:z.uuid().optional(),body:visibleText(800),expectedMember:z.uuid().optional(),...(scope==="owner"?{service:serviceId}:{})})
    app.post("/api/v1/"+path,guard,async req=>{
      const input=replyInput.parse(req.body)
      const {review,version,body,expectedMember,parent}=input
      safeContent(body,true)
      if(!hasReviewContent(body,"reply"))throw new AppError(400,replyContentMessage)
      const official=scope==="ops"
      const actor=official?operator(req):"前台用户"
      return db.transaction(async tx=>{
        const member=official?req.session.operatorMember??null:(await requireMember(tx,req,expectedMember)).member_id
        const target=await reviewTarget(tx,review,version)
        if(official)checkReviewer(req,target)
        if(scope==="owner"){
          const service=String((input as {service:string}).service)
          if(service!==target.service)throw new AppError(403,"需要通过该站点的归属审核")
          await requireOwner(tx,member!,target.service)
        }
        let recipient:string|null=target.member
        if(parent){
          const [original]=await tx.rows<{member_id:string|null}>("SELECT member_id FROM review_replies WHERE reply_id=? AND review_id=?",[parent,review])
          if(!original)throw new AppError(409,"找不到所回复的内容，请刷新后重试。")
          recipient=original.member_id
        }
        const duplicate=await tx.rows("SELECT 1 FROM review_replies r LEFT JOIN reply_targets t ON t.reply_id=r.reply_id WHERE r.review_id=? AND r.is_official=? AND r.body=?"+
          (official?"":" AND r.member_id=?")+(parent?" AND t.parent_id=?":" AND t.parent_id IS NULL")+" LIMIT 1",
          [review,+official,body,...(official?[]:[member]),...(parent?[parent]:[])])
        if(duplicate.length)
          throw new AppError(409,"这条回复已经发布。")
        const id=randomUUID(),at=Date.now()
        await tx.run("INSERT INTO review_replies(reply_id,review_id,member_id,is_official,body,created_at) VALUES(?,?,?,?,?,?)",[id,review,member,+official,body,at])
        if(parent)await tx.run("INSERT INTO reply_targets(reply_id,parent_id) VALUES(?,?)",[id,parent])
        if(recipient&&recipient!==member&&recipient!==req.session.memberId){
          await notifyMember(tx,recipient,recipient===target.owner?"merchant":"reviews",parent?"你的回复收到新回应":"你的评价收到新回复",
            target.domain+" · "+(official?"平台回复":"用户回复"),"site/"+target.service+"?section=reviews&review="+review+"&reply="+id)
        }
        await recordChange(tx,actor,official?"官方回复评价":"用户回复评价",review,id)
        if(official||!member)return {id}
        const card=(await profileCards(tx,[member],true)).get(member)
        if(!card)throw new AppError(409,"账号状态已更改")
        const [site]=await tx.rows<{profile:string}>("SELECT profile FROM services WHERE service_id=? AND domain=?",[target.service,target.domain])
        const topics=site?topicsFromProfile(site.profile):[]
        return {id,reply:{id,body,at,parent,official:false,card:reviewCard(card,target.domain,topics)}}
      })
    })
  }

  app.post("/api/v1/account/review-flags",guard,async req=>{
    const {review,version,reply,reason,expectedMember}=reference.extend({reply:z.uuid().optional(),reason:visibleText(480),expectedMember:z.uuid().optional()}).parse(req.body)
    safeContent(reason)
    return db.transaction(async tx=>{
      const user=await requireMember(tx,req,expectedMember)
      const target=await reviewTarget(tx,review,version)
      const id=randomUUID()
      if(reply){
        const [original]=await tx.rows<{member_id:string|null}>(
          "SELECT r.member_id FROM review_replies r LEFT JOIN members m ON m.member_id=r.member_id "+
          "WHERE r.reply_id=? AND r.review_id=? AND (r.is_official=1 OR m.enabled=1)"+lock,[reply,review])
        if(!original)throw new AppError(409,"找不到所回复的内容，请刷新后重试。")
        if(original.member_id===user.member_id)throw new AppError(403,"不能举报自己的回复。")
        if((await tx.rows("SELECT 1 FROM review_reply_flags WHERE reply_id=? AND member_id=?"+lock,[reply,user.member_id])).length)
          throw new AppError(409,"你已举报过这条回复。")
        await tx.run("INSERT INTO review_reply_flags(flag_id,reply_id,member_id,reason,stage,created_at,note) VALUES(?,?,?,?,'open',?,'')",
          [id,reply,user.member_id,reason,Date.now()])
        return {id}
      }
      if(target.member===user.member_id)throw new AppError(403,"不能举报自己的评价。")
      if((await tx.rows("SELECT 1 FROM review_flags WHERE review_id=? AND review_version=? AND member_id=?",[review,version,user.member_id])).length)
        throw new AppError(409,"你已举报过此版本的评价。")
      await tx.run("INSERT INTO review_flags(flag_id,review_id,review_version,member_id,reason,body,stars,stage,created_at,note) VALUES(?,?,?,?,?,?,?,'open',?,'')",
        [id,review,version,user.member_id,reason,target.body,target.stars,Date.now()])
      return {id}
    })
  })
  app.get("/api/v1/ops/review-flags",async req=>{
    operator(req)
    return db.rows<ReviewFlag>(
      "SELECT * FROM ("+
      "SELECT f.flag_id AS id,f.review_id AS review,NULL AS reply,f.review_version AS version,r.service_id AS service,c.public_id AS member,a.public_id AS author,f.reason,f.stars,f.body,f.created_at AS createdAt,f.note,f.stage AS status,"+
      "CASE WHEN p.review_id IS NOT NULL THEN 'excluded' ELSE COALESCE(w.action_name,'normal') END AS action "+
      "FROM review_flags f JOIN service_reviews r ON r.review_id=f.review_id JOIN member_cards c ON c.member_id=f.member_id JOIN member_cards a ON a.member_id=r.member_id "+
      "LEFT JOIN review_weights w ON w.review_id=f.review_id LEFT JOIN review_conflicts p ON p.review_id=f.review_id "+
      "UNION ALL "+
      "SELECT f.flag_id,q.review_id,q.reply_id,q.created_at,r.service_id,c.public_id,a.public_id,f.reason,NULL,q.body,f.created_at,f.note,f.stage,NULL "+
      "FROM review_reply_flags f JOIN review_replies q ON q.reply_id=f.reply_id JOIN service_reviews r ON r.review_id=q.review_id "+
      "JOIN member_cards c ON c.member_id=f.member_id LEFT JOIN member_cards a ON a.member_id=q.member_id"+
      ") AS reports ORDER BY CASE WHEN status='open' THEN 0 ELSE 1 END,createdAt DESC,id LIMIT 500")
  })
  app.post("/api/v1/ops/review-flags",guard,async req=>{
    const actor=operator(req)
    const input=resolve.extend({action:action.optional()}).parse(req.body)
    safeContent(input.note,true)
    return db.transaction(async tx=>{
      const [flag]=await tx.rows<{review_id:string,review_version:number,member_id:string}>("SELECT review_id,review_version,member_id FROM review_flags WHERE flag_id=? AND stage='open'",[input.id])
      if(!flag){
        const [report]=await tx.rows<{reply:string,review:string,author:string|null,reporter:string,writer:string,owner:string|null,service:string,domain:string}>(
          "SELECT q.reply_id AS reply,q.review_id AS review,q.member_id AS author,f.member_id AS reporter,r.member_id AS writer,o.member_id AS owner,s.service_id AS service,s.domain "+
          "FROM review_reply_flags f JOIN review_replies q ON q.reply_id=f.reply_id JOIN service_reviews r ON r.review_id=q.review_id JOIN services s ON s.service_id=r.service_id "+
          "LEFT JOIN service_owners o ON o.service_id=s.service_id AND o.domain=s.domain WHERE f.flag_id=? AND f.stage='open'"+lock,[input.id])
        if(!report)throw new AppError(409,"该举报已处理。")
        if(input.action)throw new AppError(400,"回复举报不涉及评价计分。")
        if(req.session.operatorMember&&[report.author,report.reporter,report.writer,report.owner].includes(req.session.operatorMember))
          throw new AppError(403,"不能处理与本人或所管理站点有关的评价。")
        const closed=await tx.run("UPDATE review_reply_flags SET stage='closed',note=? WHERE flag_id=? AND stage='open'",[input.note,input.id])
        if(!closed)throw new AppError(409,"该举报已处理。")
        await notifyMember(tx,report.reporter,"reviews","回复举报已处理",report.domain+" · "+input.note,"site/"+report.service+"?section=reviews&review="+report.review+"&reply="+report.reply)
        await recordChange(tx,actor,"处理回复举报",input.id,input.note)
        return {ok:true}
      }
      const target=await reviewTarget(tx,flag.review_id,flag.review_version,true)
      checkReviewer(req,target,flag.member_id)
      const updated=await tx.run("UPDATE review_flags SET stage='closed',note=? WHERE flag_id=? AND stage='open'",[input.note,input.id])
      if(!updated)throw new AppError(409,"该举报已处理。")
      if(input.action)await setReviewAction(tx,target,input.action,actor,input.note)
      await notifyMember(tx,flag.member_id,"reviews","评价举报已处理",target.domain+" · "+input.note,"site/"+target.service+"?section=reviews&review="+target.review)
      if(input.action&&input.action!==target.action)await notifyMember(tx,target.member,"reviews","评价计分已更新",target.domain+" · "+actionLabels[input.action],"account/reviews?review="+target.review)
      await recordChange(tx,actor,"处理评价举报",input.id,input.note)
      return {ok:true}
    })
  })
  app.post("/api/v1/ops/review-weight",guard,async req=>{
    const actor=operator(req)
    const input=reference.extend({action,previous:action.optional(),note:visibleText(450)}).parse(req.body)
    safeContent(input.note,true)
    return db.transaction(async tx=>{
      const target=await reviewTarget(tx,input.review,input.version,true)
      checkReviewer(req,target)
      if(input.previous&&input.previous!==target.action)throw new AppError(409,"计分方式已变化，请刷新后核对。")
      await setReviewAction(tx,target,input.action,actor,input.note)
      if(input.action!==target.action)await notifyMember(tx,target.member,"reviews","评价计分已更新",target.domain+" · "+actionLabels[input.action],"account/reviews?review="+target.review)
      return {ok:true}
    })
  })

  app.get("/api/v1/ops/risk",async req=>{
    operator(req)
    return db.rows<RiskItem>("SELECT f.flag_id AS id,c.public_id AS member,f.total_count AS total,f.streak_count AS streak,f.stage AS status,f.updated_at AS updatedAt,f.note FROM risk_flags f JOIN member_cards c ON c.member_id=f.member_id ORDER BY CASE WHEN f.stage='open' THEN 0 ELSE 1 END,f.updated_at DESC LIMIT 500")
  })
  app.get("/api/v1/ops/risk/:id",async req=>{
    operator(req)
    const {id}=z.object({id:z.uuid()}).parse(req.params)
    return db.rows("SELECT r.review_id AS id,r.service_id AS service,r.stars,r.body,r.updated_at AS updatedAt,l.created_at AS firstLow,COALESCE(w.action_name,'normal') AS action FROM risk_flags f JOIN low_ratings l ON l.member_id=f.member_id JOIN service_reviews r ON r.review_id=l.review_id LEFT JOIN review_weights w ON w.review_id=r.review_id LEFT JOIN review_conflicts p ON p.review_id=r.review_id WHERE f.flag_id=? AND p.review_id IS NULL ORDER BY l.created_at DESC LIMIT 100",[id])
  })
  app.post("/api/v1/ops/risk",guard,async req=>{
    const actor=operator(req)
    const input=resolve.extend({updatedAt:z.number().int().positive()}).parse(req.body)
    safeContent(input.note,true)
    return db.transaction(async tx=>{
      const [flag]=await tx.rows("SELECT member_id FROM risk_flags WHERE flag_id=?"+lock,[input.id])
      if(flag&&flag.member_id===req.session.operatorMember)throw new AppError(403,"不能处理自己的风控记录。")
      if(!await tx.run("UPDATE risk_flags SET stage='closed',updated_at=?,note=? WHERE flag_id=? AND stage='open' AND updated_at=?",[Date.now(),input.note,input.id,input.updatedAt]))
        throw new AppError(409,"风控记录已更新，请重新核对。")
      await recordChange(tx,actor,"处理低星评价预警",input.id,input.note)
      return {ok:true}
    })
  })
}
