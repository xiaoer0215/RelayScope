import {z} from "zod"
import type {FastifyRequest} from "fastify"
import type {MemberCheck,MemberPage,MemberReview,MemberRow} from "../src/ops/member-data.ts"
import {hasPermission} from "../src/access.ts"
import {parseAccess} from "./access.ts"
import {digest} from "./auth.ts"
import {refreshSummaryScores} from "./historical-scores.ts"
import type {Executor,SqlValue} from "./database.ts"

const pagination=z.object({
  page:z.coerce.number().int().min(1).max(10000000).default(1),
  size:z.coerce.number().int().pipe(z.union([z.literal(10),z.literal(25),z.literal(50),z.literal(100)])).default(25)
}).strict()
const directoryQuery=pagination.extend({
  q:z.string().trim().max(100).default(""),status:z.enum(["all","active","disabled"]).default("all"),id:z.uuid().optional()
})
export const activityQuery=pagination.extend({kind:z.enum(["checks","reviews"])})

async function pageInfo(tx:Executor,source:string,args:SqlValue[],query:z.infer<typeof pagination>){
  const [count]=await tx.rows("SELECT COUNT(*) AS n FROM "+source,args)
  const total=Number(count.n),size=query.size,pages=Math.max(1,Math.ceil(total/size)),page=Math.min(query.page,pages)
  return {info:{page,pages,size,total},limit:" LIMIT "+size+" OFFSET "+(page-1)*size}
}

// Only reports that still exist count. The two tables cover current and legacy personal tests.
const currentRuns="private_runs p LEFT JOIN run_visibility v ON v.run_id=p.run_id LEFT JOIN services s ON s.service_id=v.service_id AND s.domain=v.bound_domain AND s.active=1"
const unexpired="(v.expires_at IS NULL OR v.expires_at=0 OR v.expires_at>?)"
const userTests="user_checks u JOIN model_checks c ON c.run_id=u.run_id"

export async function memberDirectory(tx:Executor,req:FastifyRequest):Promise<MemberPage<MemberRow>>{
  const query=directoryQuery.parse(req.query)
  const [config]=await tx.rows("SELECT mode_name FROM app_config WHERE config_id=1")
  const where:string[]=[],args:SqlValue[]=[]
  if(config?.mode_name==="live")where.push("m.handle NOT LIKE '演示·%'")
  if(query.id){where.push("m.member_id=?");args.push(query.id)}
  if(query.status!=="all"){where.push("m.enabled=?");args.push(Number(query.status==="active"))}
  const nickname=tx.driver==="mysql"?"JSON_UNQUOTE(JSON_EXTRACT(c.settings,'$.nickname'))":"json_extract(c.settings,'$.nickname')"
  if(query.q){
    const term="%"+query.q.toLowerCase().replace(/[!%_]/g,"!$&")+"%"
    const fields=["m.handle","m.member_id","c.public_id","COALESCE(n.nickname,"+nickname+")"]
    where.push("("+fields.map(field=>"LOWER("+field+") LIKE ? ESCAPE '!'").join(" OR ")+")")
    args.push(...fields.map(()=>term))
  }
  const source="members m LEFT JOIN member_cards c ON c.member_id=m.member_id LEFT JOIN member_access a ON a.member_id=m.member_id "+
    "LEFT JOIN enterprise_owners o ON o.member_id=m.member_id LEFT JOIN enterprise_cases e ON e.case_id=o.case_id AND e.stage='approved' AND e.kind='merchant' "+
    "LEFT JOIN merchant_names n ON n.member_id=e.member_id"+(where.length?" WHERE "+where.join(" AND "):"")
  const {info,limit}=await pageInfo(tx,source,args,query)
  type RecordRow={id:string,handle:string,credit:number,points:number,joinedAt:number,enabled:number,publicId:string,nickname:string,role_name:string,permissions:string,viewer_id:string}
  const members=await tx.rows<RecordRow>("SELECT m.member_id AS id,m.handle,m.credit,m.points,m.joined_at AS joinedAt,m.enabled,c.public_id AS publicId,"+
    "COALESCE(n.nickname,"+nickname+") AS nickname,a.role_name,a.permissions,m.viewer_id FROM "+source+
    " ORDER BY CASE WHEN a.role_name IS NULL THEN 0 ELSE 1 END,m.joined_at DESC,m.member_id DESC"+limit,args)
  if(!members.length)return {...info,rows:[]}
  const ids=members.map(m=>m.id),viewers=members.map(m=>digest(m.viewer_id)),marks="("+ids.map(()=>"?").join(",")+")"
  const sites=hasPermission(req.opsAccess,"claims")?await tx.rows<{id:string,n:number}>(
    "SELECT member_id AS id,COUNT(*) AS n FROM service_owners WHERE member_id IN "+marks+" GROUP BY member_id",ids):undefined
  const reviews=hasPermission(req.opsAccess,"reviews")?await tx.rows<{id:string,n:number}>(
    "SELECT member_id AS id,COUNT(*) AS n FROM service_reviews WHERE member_id IN "+marks+" GROUP BY member_id",ids):undefined
  const checks=hasPermission(req.opsAccess,"checks")?await tx.rows<{id:string,n:number}>(
    "SELECT viewer_hash AS id,SUM(n) AS n FROM ("+
    "SELECT p.viewer_hash,COUNT(*) AS n FROM "+currentRuns+" WHERE p.viewer_hash IN "+marks+" AND "+unexpired+" GROUP BY p.viewer_hash UNION ALL "+
    "SELECT u.viewer_hash,COUNT(*) AS n FROM "+userTests+" WHERE u.viewer_hash IN "+marks+" GROUP BY u.viewer_hash"+
    ") results GROUP BY viewer_hash",[...viewers,Date.now(),...viewers]):undefined
  const countMap=(rows?:{id:string,n:number}[])=>rows&&new Map(rows.map(row=>[row.id,Number(row.n)]))
  const siteCounts=countMap(sites),reviewCounts=countMap(reviews),checkCounts=countMap(checks)
  return {...info,rows:members.map((m,index)=>({
    id:m.id,handle:m.handle,publicId:m.publicId??undefined,nickname:m.nickname??undefined,credit:Number(m.credit),points:Number(m.points),
    joinedAt:Number(m.joinedAt),enabled:!!m.enabled,self:req.session.operatorMember===m.id||req.session.memberId===m.id,
    access:parseAccess(m.role_name,m.permissions),sites:siteCounts&&(siteCounts.get(m.id)??0),
    reviews:reviewCounts&&(reviewCounts.get(m.id)??0),checks:checkCounts&&(checkCounts.get(viewers[index])??0)
  }))}
}

export async function memberActivity(tx:Executor,id:string,viewerId:string,query:z.infer<typeof activityQuery>):Promise<MemberPage<MemberReview>|MemberPage<MemberCheck>>{
  if(query.kind==="reviews"){
    const source="service_reviews WHERE member_id=?"
    const {info,limit}=await pageInfo(tx,source,[id],query)
    const rows=await tx.rows<MemberReview>("SELECT review_id AS id,service_id AS service,stars,body,stage,updated_at AS updatedAt FROM "+source+" ORDER BY updated_at DESC,review_id DESC"+limit,[id])
    return {...info,rows}
  }
  const key=digest(viewerId),args=[key,Date.now(),key]
  const source="(SELECT p.run_id AS id,p.tested_at AS testedAt,1 AS custom FROM "+currentRuns+" WHERE p.viewer_hash=? AND "+unexpired+
    " UNION ALL SELECT c.run_id AS id,c.tested_at AS testedAt,0 AS custom FROM "+userTests+" WHERE u.viewer_hash=?) results"
  const {info,limit}=await pageInfo(tx,source,args,query)
  const page="SELECT * FROM "+source+" ORDER BY testedAt DESC,id DESC"+limit
  type Summary={id:string,testedAt:number,model:string,service:string|null,published:number|null,brief:string|null,score:number|null,suite:string}
  const rows=await tx.rows<Summary>("SELECT r.id,r.testedAt,COALESCE(p.model_id,c.model_id) AS model,COALESCE(s.service_id,c.service_id) AS service,"+
    "v.is_shared AS published,p.brief,b.score,b.version_label AS suite FROM ("+page+") r LEFT JOIN private_runs p ON r.custom=1 AND p.run_id=r.id "+
    "LEFT JOIN run_visibility v ON v.run_id=p.run_id LEFT JOIN services s ON s.service_id=v.service_id AND s.domain=v.bound_domain AND s.active=1 "+
    "LEFT JOIN model_checks c ON r.custom=0 AND c.run_id=r.id LEFT JOIN report_scores b ON b.run_id=c.run_id ORDER BY r.testedAt DESC,r.id DESC",args)
  for(const row of rows)if(row.brief){
    const brief=JSON.parse(row.brief)
    row.score=brief.score
    row.suite=brief.suite
  }
  await refreshSummaryScores(tx,rows.filter(row=>row.brief),"personal")
  await refreshSummaryScores(tx,rows.filter(row=>!row.brief),"platform")
  return {...info,rows:rows.map(({brief,suite,score,published,...row})=>({...row,score:typeof score==="number"?score:null,published:!!published}))}
}
