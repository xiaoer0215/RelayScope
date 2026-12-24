import {randomUUID} from "node:crypto"
import type {Executor} from "./database.ts"
import type {Review} from "../src/community.ts"
import type {ReviewReply,ReviewViewer} from "../src/access.ts"
import {profileCards,reviewCard,topicsFromProfile} from "./profiles.ts"
import {cleanImage} from "./member-media.ts"

type Item=Omit<Review,"author">&{writer:string,domain:string,serviceProfile:string}
type ReplyRow={review_id:string,member_id:string|null,id:string,body:string,at:number,official:number,parent:string|null}

const reviewSource=" FROM service_reviews r JOIN members m ON m.member_id=r.member_id JOIN services s ON r.service_id=s.service_id"
async function reviewScope(tx:Executor,scope:"public"|"mine"|"received"|"ops"){
  const [config]=await tx.rows("SELECT mode_name FROM app_config WHERE config_id=1")
  const active=scope==="public"?" AND r.service_id=? AND r.stage='approved' AND m.enabled=1 AND s.active=1":
    scope==="mine"?" AND r.member_id=?":scope==="received"?
      " AND r.stage='approved' AND m.enabled=1 AND s.active=1 AND EXISTS (SELECT 1 FROM service_owners o JOIN service_claims c ON c.claim_id=o.claim_id AND c.stage='approved' AND c.proof<>'demo-only' WHERE o.service_id=r.service_id AND o.domain=s.domain AND o.member_id=?)":""
  const fixtures=config?.mode_name==="live"&&scope!=="mine"?" AND m.handle NOT LIKE '演示·%'":""
  return " WHERE 1=1"+active+fixtures
}

// Locate against the same public rows and sort order as the returned page.
// Disabled authors, withdrawn reviews and other services cannot affect rank.
export async function publicReviewPage(tx:Executor,service:string,page:number,size:number,review?:string,reply?:string,member?:{id:string,epoch:number}){
  const where=await reviewScope(tx,"public")
  const [target]=review?await tx.rows<{at:number}>("SELECT r.updated_at AS at"+reviewSource+where+" AND r.review_id=?",[service,review]):[]
  const before=target?"COUNT(CASE WHEN r.updated_at>? OR (r.updated_at=? AND r.review_id>?) THEN 1 END)":"0"
  const [counts]=await tx.rows<{total:number,ahead_count:number}>("SELECT COUNT(*) AS total,"+before+" AS ahead_count"+reviewSource+where,
    target?[target.at,target.at,review!,service]:[service])
  const total=Number(counts.total)
  const selected=review?1+Math.floor(Number(counts.ahead_count)/size):Math.min(page,Math.max(1,Math.ceil(total/size)))
  const items=total?await reviewRows(tx,where,service,size,(selected-1)*size):[]
  const item=review?items.find(row=>row.id===review):undefined
  const unavailable=review&&!item?"review":reply&&!item?.replies?.some(row=>row.id===reply)?"reply":undefined
  const result={items,total,page:selected,unavailable}
  if(!member||!items.length)return result
  const viewer=await reviewPermissions(tx,items,member)
  return viewer?{...result,viewer}:result
}

async function reviewPermissions(tx:Executor,items:Review[],member:{id:string,epoch:number}){
  // Viewer-only controls are scoped to this page and a still-valid session.
  // Never expose another member's report or a predecessor's appeal details.
  const ids=items.map(row=>row.id)
  const permissions=await tx.rows<{review_id:string,mine:number,reported:number,appeal:string|null}>(
    "SELECT r.review_id,(r.member_id=m.member_id) AS mine,(f.flag_id IS NOT NULL) AS reported,a.appeal_id AS appeal "+
    "FROM service_reviews r JOIN members m ON m.member_id=? AND m.epoch=? AND m.enabled=1 "+
    "LEFT JOIN review_flags f ON f.review_id=r.review_id AND f.review_version=r.updated_at AND f.member_id=m.member_id "+
    "LEFT JOIN services s ON s.service_id=r.service_id AND s.active=1 "+
    "LEFT JOIN service_owners o ON o.service_id=s.service_id AND o.domain=s.domain AND o.member_id=m.member_id "+
    "LEFT JOIN service_claims c ON c.claim_id=o.claim_id AND c.member_id=m.member_id AND c.stage='approved' AND c.proof<>'demo-only' "+
    "LEFT JOIN review_appeals a ON a.review_id=r.review_id AND a.review_version=r.updated_at AND a.claim_id=c.claim_id "+
    "WHERE r.review_id IN ("+ids.map(()=>"?").join(",")+")",[member.id,member.epoch,...ids])
  if(!permissions.length)return
  if(items.some(row=>row.replies?.length)){
    const replies=await tx.rows<{id:string,mine:number,reported:number}>(
      "SELECT r.reply_id AS id,r.member_id=? AS mine,f.flag_id IS NOT NULL AS reported FROM review_replies r "+
      "LEFT JOIN review_reply_flags f ON f.reply_id=r.reply_id AND f.member_id=? "+
      "WHERE r.review_id IN ("+ids.map(()=>"?").join(",")+")",[member.id,member.id,...ids])
    const states=new Map(replies.map(reply=>[reply.id,{mine:!!reply.mine,reported:!!reply.reported}]))
    for(const row of items)for(const reply of row.replies??[])reply.viewer=states.get(reply.id)
  }
  return Object.fromEntries<ReviewViewer>(permissions.map(row=>[row.review_id,{mine:!!row.mine,reported:!!row.reported,appeal:row.appeal??undefined}]))
}

export async function receivedReviews(tx:Executor,member:{id:string,epoch:number}){
  const rows=await listReviews(tx,"received",member.id)
  if(!rows.length)return []
  const viewer=await reviewPermissions(tx,rows,member)
  return viewer?rows.map(row=>({...row,viewer:viewer[row.id]})):[]
}

export async function listReviews(tx:Executor,scope:"public"|"mine"|"received"|"ops",id?:string,page=1,size=20):Promise<Review[]>{
  const where=await reviewScope(tx,scope)
  return reviewRows(tx,where,id,scope==="public"?size:500,scope==="public"?(page-1)*size:0)
}

async function reviewRows(tx:Executor,where:string,id:string|undefined,size:number,offset:number):Promise<Review[]>{
  const rows=await tx.rows<Item>("SELECT r.review_id AS id,r.service_id AS service,s.domain,s.profile AS serviceProfile,r.member_id AS writer,r.stars,r.body,r.stage,r.updated_at AS updatedAt,p.kind AS conflict,COALESCE(w.action_name,'normal') AS action"+
    reviewSource+" LEFT JOIN review_weights w ON w.review_id=r.review_id LEFT JOIN review_conflicts p ON p.review_id=r.review_id"+where+
    " ORDER BY r.updated_at DESC,r.review_id DESC LIMIT "+size+" OFFSET "+offset,id?[id]:[])
  if(!rows.length)return []
  const ids=rows.map(r=>r.id),params=ids.map(()=>"?").join(",")
  const images=await tx.rows<{review_id:string,image_id:string}>("SELECT i.review_id,i.image_id FROM review_images i JOIN service_reviews r ON i.review_id=r.review_id AND i.review_version=r.updated_at WHERE i.review_id IN ("+params+") ORDER BY i.image_order",ids)
  const replies=await tx.rows<ReplyRow>("SELECT r.review_id,r.member_id,r.reply_id AS id,r.body,r.created_at AS at,r.is_official AS official,t.parent_id AS parent FROM review_replies r LEFT JOIN reply_targets t ON r.reply_id=t.reply_id WHERE r.review_id IN ("+params+") ORDER BY r.created_at,r.reply_id",ids)
  const cards=await profileCards(tx,[...rows.map(r=>r.writer),...replies.flatMap(r=>!r.official&&r.member_id?[r.member_id]:[])],true)
  const domains=new Map(rows.map(row=>[row.id,{domain:row.domain,topics:topicsFromProfile(row.serviceProfile)}]))
  const threads=new Map<string,ReviewReply[]>()
  for(const reply of replies){
    const card=reply.official?{nickname:"平台官方",official:true}:reply.member_id?cards.get(reply.member_id):undefined
    if(!card)continue
    const thread=threads.get(reply.review_id)??[]
    const target=domains.get(reply.review_id)!
    thread.push({id:reply.id,parent:reply.parent??undefined,body:reply.body,at:reply.at,official:!!reply.official,card:reviewCard(card,target.domain,target.topics)})
    threads.set(reply.review_id,thread)
  }
  return rows.map(({writer,domain,serviceProfile,conflict,...row})=>{
    const card=reviewCard(cards.get(writer)??{nickname:"用户"},domain,topicsFromProfile(serviceProfile))
    // The badge follows current ownership, the rating relationship is frozen.
    card.peer=conflict==="peer"||undefined
    if(card.peer)card.signature=undefined
    return {...row,conflict:conflict??undefined,action:conflict?"excluded":row.action,author:card.nickname,card,images:images.filter(i=>i.review_id===row.id).map(i=>i.image_id),replies:threads.get(row.id)??[]}
  })
}

export async function prepareReviewImages(images:string[]=[]){
  const items:string[]=[]
  for(const value of images)items.push(await cleanImage(value))
  return items
}
export async function saveReviewImages(tx:Executor,review:string,version:number,items:string[]){
  for(const [index,encoded] of items.entries()){
    await tx.run("INSERT INTO review_images(image_id,review_id,review_version,image_order,encoded) VALUES(?,?,?,?,?)",[randomUUID(),review,version,index,encoded])
  }
}
