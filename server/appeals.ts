import {checkReviewer,reviewTarget,setReviewAction} from "./review-governance.ts"
import {profileCards} from "./profiles.ts"
import {randomUUID} from "node:crypto"
import {z} from "zod"
import type {FastifyInstance} from "fastify"
import {operator,rate} from "./auth.ts"
import {AppError} from "./validation.ts"
import {requireMember,requireOwner} from "./members.ts"
import {notifyMember} from "./notifications.ts"
import {recordChange} from "./repository.ts"
import type {Database,Executor} from "./database.ts"
import type {Appeal,AppealStage} from "../src/community.ts"

import {safeContent,visibleText} from "./text.ts"

const submit=z.object({review:z.uuid(),version:z.number().int().positive(),expectedMember:z.uuid().optional(),issue:visibleText(480),handling:visibleText(2000),usageLog:visibleText(4000)}).strict()
const decision=z.object({id:z.uuid(),upheld:z.boolean(),action:z.enum(["reduced","excluded"]).optional(),decision:visibleText(450)}).strict()
const fields="a.appeal_id AS id,a.review_id AS review,a.review_version AS version,r.service_id AS service,a.stage,a.decision,a.created_at AS createdAt,a.updated_at AS updatedAt"
const sources=" FROM review_appeals a JOIN service_reviews r ON r.review_id=a.review_id JOIN service_claims c ON a.claim_id=c.claim_id"
export async function appealsFor(tx:Executor,kind:"author"|"merchant"|"ops",user?:string){
  const filter=kind==="merchant"?" WHERE c.member_id=? AND c.stage='approved'":kind==="author"?" WHERE r.member_id=?":""
  return tx.rows<Appeal>("SELECT "+fields+sources+filter+" ORDER BY CASE WHEN a.stage='open' THEN 0 ELSE 1 END,a.updated_at DESC LIMIT 500",user?[user]:[])
}
async function event(tx:Executor,id:string,stage:AppealStage,actor:string){
  await tx.run("INSERT INTO appeal_events(event_id,appeal_id,stage,actor,happened_at) VALUES(?,?,?,?,?)",[randomUUID(),id,stage,actor,Date.now()])
  const [item]=await tx.rows<{author:string,merchant:string,domain:string,decision:string}>(
    "SELECT r.member_id AS author,c.member_id AS merchant,c.domain,a.decision"+sources+" WHERE a.appeal_id=?",[id])
  const title={open:"你的评价正在复核",upheld:"评价申诉成立",dismissed:"评价申诉未成立",closed:"评价申诉已关闭"}[stage]
  const content=item.domain+(item.decision?" · "+item.decision:"")
  await notifyMember(tx,item.author,"reviews",title,content,"account/reviews?appeal="+id)
  if(stage!=="open"&&item.merchant!==item.author)await notifyMember(tx,item.merchant,"merchant",title,content,"account/merchant?appeal="+id)
}
export async function closeAppeals(tx:Executor,scope:"review"|"service",key:string,note:string){
  const list=await tx.rows<{id:string}>("SELECT a.appeal_id AS id"+sources+" WHERE a.stage='open' AND "+(scope==="review"?"a.review_id":"r.service_id")+"=?",[key])
  for(const {id} of list)if(await tx.run("UPDATE review_appeals SET stage='closed',decision=?,updated_at=? WHERE appeal_id=? AND stage='open'",[note,Date.now(),id]))await event(tx,id,"closed","系统")
}
export function registerAppeals(app:FastifyInstance,db:Database){
  const guard={onRequest:app.csrfProtection}
  const lock=db.driver==="mysql"?" FOR UPDATE":""
  app.get("/api/v1/account/appeals",async req=>{
    const user=await requireMember(db,req)
    return {submitted:await appealsFor(db,"merchant",user.member_id),received:await appealsFor(db,"author",user.member_id)}
  })
  app.get("/api/v1/ops/appeals",async req=>{
    operator(req)
    return appealsFor(db,"ops")
  })
  app.post("/api/v1/account/appeals",{...guard,config:rate(10,300000)},async req=>{
    const data=submit.parse(req.body)
    for(const value of [data.issue,data.handling,data.usageLog])safeContent(value)
    return db.transaction(async tx=>{
      const user=await requireMember(tx,req,data.expectedMember)
      const [review]=await tx.rows<{service:string,body:string,stars:number,member:string}>("SELECT r.service_id AS service,r.stars,r.body,r.member_id AS member FROM service_reviews r JOIN members m ON r.member_id=m.member_id WHERE r.review_id=? AND r.updated_at=? AND r.stage='approved' AND m.enabled=1"+lock,[data.review,data.version])
      if(!review)throw new AppError(409,"评价已更新或不再公开，请刷新后核对")
      if(review.member===user.member_id)throw new AppError(403,"不能申诉自己的评价。")
      await requireOwner(tx,user.member_id,review.service)
      const [owner]=await tx.rows("SELECT claim_id FROM service_owners WHERE service_id=? AND member_id=?"+lock,[review.service,user.member_id])
      if(!owner)throw new AppError(403,"此站点的站长绑定已变化")
      const [existing]=await tx.rows("SELECT appeal_id FROM review_appeals WHERE review_id=? AND review_version=?",[data.review,data.version])
      if(existing)throw new AppError(409,"该版本的评价已提交申诉，查看处理进度即可")
      const now=Date.now(),id=randomUUID()
      await tx.run("INSERT INTO review_appeals(appeal_id,review_id,review_version,claim_id,stars,body,issue,handling,usage_log,stage,decision,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,'open','',?,?)",
        [id,data.review,data.version,owner.claim_id,review.stars,review.body,data.issue,data.handling,data.usageLog,now,now])
      await event(tx,id,"open","站长")
      await recordChange(tx,user.handle,"发起评价申诉",id,review.service)
      return {id}
    })
  })
  for(const scope of ["ops","account"]){
    app.get("/api/v1/"+scope+"/appeals/:id",async req=>{
      const {id}=z.object({id:z.uuid()}).parse(req.params)
      if(scope==="ops")operator(req)
      const merchant=scope==="account"?await requireMember(db,req):null
      const [row]=await db.rows<Appeal&{author:string,merchant:string,body:string,stars:number,issue:string,handling:string,usageLog:string}>(
        "SELECT "+fields+",r.member_id AS author,c.member_id AS merchant,a.stars,a.body,a.issue,a.handling,a.usage_log AS usageLog,p.kind AS conflict"+sources+
        " LEFT JOIN review_conflicts p ON p.review_id=r.review_id"+
        " WHERE a.appeal_id=?"+
        (merchant?" AND c.member_id=? AND c.stage='approved' AND EXISTS(SELECT 1 FROM service_owners o WHERE o.claim_id=c.claim_id)":""),
        merchant?[id,merchant.member_id]:[id])
      if(!row)throw new AppError(404,"找不到可查看的申诉")
      if(merchant)await requireOwner(db,merchant.member_id,row.service)
      const events=await db.rows("SELECT stage,actor,happened_at AS time FROM appeal_events WHERE appeal_id=? ORDER BY happened_at,CASE WHEN stage='open' THEN 0 ELSE 1 END",[id])
      const cards=await profileCards(db,[row.author,row.merchant],true)
      return {...row,author:cards.get(row.author)?.nickname??"用户",merchant:cards.get(row.merchant)?.nickname??"站长",events}
    })
  }
  app.post("/api/v1/ops/appeals",guard,async req=>{
    const actor=operator(req),data=decision.parse(req.body)
    safeContent(data.decision,true)
    return db.transaction(async tx=>{
      const [item]=await tx.rows("SELECT a.review_id,a.review_version FROM review_appeals a JOIN service_owners o ON o.claim_id=a.claim_id JOIN members m ON m.member_id=o.member_id AND m.enabled=1 WHERE a.appeal_id=? AND a.stage='open'",[data.id])
      if(!item)throw new AppError(409,"申诉已处理或站长身份已变更")
      const valid=await reviewTarget(tx,String(item.review_id),Number(item.review_version),true)
      checkReviewer(req,valid)
      const stage=data.upheld?"upheld":"dismissed"
      if(!await tx.run("UPDATE review_appeals SET stage=?,decision=?,updated_at=? WHERE appeal_id=? AND stage='open'",[stage,data.decision,Date.now(),data.id]))throw new AppError(409,"已处理，请刷新列表")
      if(data.upheld)await setReviewAction(tx,valid,data.action??"excluded",actor,data.decision)
      await event(tx,data.id,stage,"平台复核")
      await recordChange(tx,actor,data.upheld?"申诉成立，调整计分":"申诉未成立，维持计分",data.id,String(item.review_id))
      return {ok:true}
    })
  })
}
