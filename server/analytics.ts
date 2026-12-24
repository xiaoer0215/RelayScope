import {createHmac,randomBytes} from "node:crypto"
import {z} from "zod"
import type {FastifyInstance,FastifyRequest} from "fastify"
import type {Database,Executor} from "./database.ts"
import {secret} from "./database.ts"
import {safeContent,visibleText} from "./text.ts"
import {configuration,dateOf,demoEnd} from "./repository.ts"
import {operator,rate} from "./auth.ts"
import {serviceId,AppError} from "./validation.ts"
import {emptyEngagement,type DirectoryStats,type Traffic} from "../src/community.ts"
import {heatBalances,addMonthly,logHeat,type HeatMonths} from "./heat.ts"
import {registerHeatLog} from "./heat-log.ts"
import {providers} from "../src/data.ts"
import {decideHeat,heatQueue,reviewTraffic} from "./heat-risk.ts"

const oneDay=86400000
const validDate=z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(d=>Number.isFinite(Date.parse(d))&&new Date(d).toISOString().slice(0,10)===d)
const windowInput=z.object({from:validDate,to:validDate}).strict()
const visit=z.object({service:serviceId.optional(),action:z.enum(["view","outbound"]).default("view"),environment:z.string().regex(/^[a-f0-9]{64}$/).optional()}).strict()
const clientCookie="rs_day"
const deviceCookie="rs_device"
async function sampleVisitBaseline(tx:Executor){
  const result=new Map<string,number>()
  if((await configuration(tx)).mode!=="live")return result
  const [marker]=await tx.rows<{happened_at:number}>("SELECT happened_at FROM audit_events WHERE event_id='demo-community-v1'")
  if(!marker)return result
  const until=Math.min(demoEnd,Number(marker.happened_at)-oneDay)
  for(let offset=6;offset>=0;offset--){
    const day=dateOf(until-offset*oneDay)
    let siteVisits=0
    for(const p of providers){
      const listedAt=p.listedAt??demoEnd-(1024-p.index)*3600000
      if(listedAt&&dateOf(listedAt)>day)continue
      const n=p.index+1
      const value=(n*307+offset*187+n*offset*97)%911
      const count=Math.max(1,Math.floor((value+170)/(Math.sqrt(n)*6)))
      const outbound=Math.floor(count*(.19+(value%33)/100))
      const details=count-Math.floor(outbound*.25)
      result.set(day+"|heat:"+p.id,count)
      result.set(day+"|view:"+p.id,details)
      if(outbound)result.set(day+"|out:"+p.id,outbound)
      siteVisits+=count
    }
    if(siteVisits)result.set(day+"|site",Math.ceil(siteVisits*.63))
  }
  return result
}
export function countScopes(action:"view"|"outbound",id?:string){
  const scopes=["site"]
  if(id){
    if(action==="outbound")scopes.push("out:"+id)
    else scopes.push("view:"+id)
    scopes.push("heat:"+id)
  }
  return scopes
}

export async function recordVisitor(tx:Executor,driver:Database["driver"],day:string,scopes:string[],signatures:string[]){
  const inserted:string[]=[]
  // The counter row serializes concurrent requests for this scope. Record aliases even if one already matched.
  for(const scope of scopes){
    const mysql=driver==="mysql"
    await tx.run("INSERT INTO visit_counts(day_label,scope_id,visitors) VALUES(?,?,0) "+
      (mysql?"ON DUPLICATE KEY UPDATE visitors=visitors":"ON CONFLICT(day_label,scope_id) DO NOTHING"),[day,scope])
    const keys=[...new Set(signatures)]
    const prior=await tx.rows("SELECT signature FROM visit_keys WHERE day_label=? AND scope_id=? AND signature IN ("+keys.map(()=>"?").join(",")+")"+(mysql?" FOR UPDATE":""),[day,scope,...keys])
    for(const key of keys)if(!prior.some(row=>row.signature===key)){
      await tx.run("INSERT INTO visit_keys(day_label,scope_id,signature) VALUES(?,?,?)",[day,scope,key])
    }
    if(!prior.length){
      await tx.run("UPDATE visit_counts SET visitors=visitors+1 WHERE day_label=? AND scope_id=?",[day,scope])
      inserted.push(scope)
    }
  }
  return inserted
}

export async function traffic(tx:Executor,from:string,to:string):Promise<Traffic>{
  const count=(Date.parse(to)-Date.parse(from))/oneDay+1
  if(count<1||count>366)throw new AppError(400,"日期范围需为连续的 1 至 366 天")
  const days=Array.from({length:count},(_,i)=>({day:new Date(Date.parse(from)+oneDay*i).toISOString().slice(0,10),visitors:0,details:0,outbound:0}))
  const services=new Map<string,Traffic["services"][number]>()
  const totals:Traffic={from,to,visitors:0,details:0,outbound:0,heat:0,days,services:[]}
  const data=await tx.rows<{day_label:string,scope_id:string,visitors:number}>("SELECT day_label,scope_id,visitors FROM visit_counts WHERE day_label>=? AND day_label<=?",[from,to])
  const sample=await sampleVisitBaseline(tx)
  for(const row of data){
    const day=days[(Date.parse(row.day_label)-Date.parse(from))/oneDay]
    const [key,id]=row.scope_id.split(":")
    const n=Math.max(0,Number(row.visitors)-(sample.get(row.day_label+"|"+row.scope_id)??0))
    if(!n)continue
    if(key==="site"){totals.visitors+=n;day.visitors+=n;continue}
    const item=services.get(id)??{service:id,details:0,outbound:0,heat:0}
    if(key==="view"){totals.details+=n;day.details+=n;item.details+=n}
    if(key==="out"){totals.outbound+=n;day.outbound+=n;item.outbound+=n}
    if(key==="heat"){totals.heat+=n*50;item.heat+=n*50}
    services.set(id,item)
  }
  totals.services=[...services.values()].sort((a,b)=>b.heat-a.heat||b.outbound-a.outbound)
  return totals
}

export async function directoryStats(tx:Executor,now=Date.now()):Promise<DirectoryStats>{
  const data:DirectoryStats=Object.create(null)
  const months:HeatMonths=new Map()
  const today=dateOf(now)
  const counts=await tx.rows<{day_label:string,scope_id:string,visitors:number,revoked:number|null}>(
    "SELECT v.day_label,v.scope_id,v.visitors,a.amount AS revoked FROM visit_counts v JOIN services s ON s.service_id=substr(v.scope_id,instr(v.scope_id,':')+1) "+
    "LEFT JOIN heat_alert_adjustments a ON a.service_id=s.service_id AND a.domain=s.domain AND a.day_label=v.day_label WHERE s.active=1")
  const sample=await sampleVisitBaseline(tx)
  for(const row of counts){
    const [metric,id]=String(row.scope_id).split(":")
    const n=Math.max(0,Number(row.visitors)-(sample.get(String(row.day_label)+"|"+row.scope_id)??0))
    if(!n)continue
    const item=data[id]??={...emptyEngagement}
    if(metric==="heat"&&row.revoked==null&&row.day_label<=today)addMonthly(months,id,row.day_label,n*50)
    if(metric==="view")item.details+=n
    if(metric==="out")item.outbound+=n
  }
  const {mode}=await configuration(tx)
  for(const [id,heat] of await heatBalances(tx,months,now)){
    const item=data[id]??={...emptyEngagement}
    item.heat=heat
  }
  const sanctions=await tx.rows("SELECT h.service_id,h.amount FROM heat_sanctions h JOIN services s ON h.service_id=s.service_id AND h.domain=s.domain AND s.active=1")
  for(const row of sanctions){
    const item=data[String(row.service_id)]??={...emptyEngagement}
    item.heat=-Math.abs(Number(row.amount))||0
    item.dishonest=true
  }
  const fixtureFilter=mode==="live"?" AND m.handle NOT LIKE '演示·%'":""
  // The count includes all public discussions. The average and reputation sort
  // use only independent reviews, even when all remaining stars are excluded.
  const weight="(CASE WHEN p.review_id IS NOT NULL OR w.action_name='excluded' THEN 0.0 WHEN w.action_name='reduced' THEN 0.5 ELSE 1.0 END)"
  const ratings=await tx.rows("SELECT r.service_id,SUM(r.stars*"+weight+")/NULLIF(SUM("+weight+"),0) AS mean_stars,COUNT(*) AS n FROM service_reviews r JOIN services s ON s.service_id=r.service_id JOIN members m ON m.member_id=r.member_id LEFT JOIN review_weights w ON w.review_id=r.review_id LEFT JOIN review_conflicts p ON p.review_id=r.review_id WHERE m.enabled=1 AND s.active=1 AND r.stage='approved'"+fixtureFilter+" GROUP BY r.service_id")
  for(const row of ratings){
    const item=data[String(row.service_id)]??={...emptyEngagement}
    item.reviews=Number(row.n)
    item.rating=row.mean_stars==null?null:Math.round(Number(row.mean_stars)*10)/10
  }
  return data
}

export function registerAnalytics(app:FastifyInstance,db:Database,env:NodeJS.ProcessEnv){
  const key=secret(env,"VISIT_SECRET")||secret(env,"SESSION_SECRET")||randomBytes(32)
  let lastCleanup=""
  let cleanup:Promise<void>|undefined
  async function clearPriorDays(day:string){
    if(lastCleanup>=day)return
    if(!cleanup)cleanup=db.run("DELETE FROM visit_keys WHERE day_label<?",[day]).then(()=>{lastCleanup=day}).finally(()=>{cleanup=undefined})
    await cleanup
  }
  const hmac=(v:string)=>createHmac("sha256",key).update(v).digest("hex")
  function signatures(req:FastifyRequest,day:string,environment:string|undefined,device:string){
    const ip=req.ip.replace(/^::ffff:/,"")
    const result=[hmac(day+"/network/"+ip),hmac(day+"/device/"+device)]
    if(environment)result.push(hmac(day+"/environment/"+environment))
    if(req.session.memberId)result.push(hmac(day+"/account/"+req.session.memberId))
    return result
  }
  registerHeatLog(app,db,sampleVisitBaseline)
  app.get("/api/v1/directory-stats",async()=>directoryStats(db))
  app.get("/api/v1/ops/risk/heat",async req=>{
    const actor=operator(req)
    const {view}=z.object({view:z.enum(["normal","alerts","sanctions"]).optional()}).strict().parse(req.query)
    if(view==="sanctions"&&req.opsAccess?.role==="admin")throw new AppError(403,"撤销处置需超级管理员复核。")
    return db.transaction(async tx=>heatQueue(tx,await directoryStats(tx),view??"legacy",req.opsAccess?.role==="admin"?actor:undefined))
  })
  app.post("/api/v1/ops/risk/heat",{onRequest:app.csrfProtection,config:rate(16),bodyLimit:4096},async req=>{
    const actor=operator(req)
    const input=z.object({service:serviceId,domain:z.string().max(180),action:z.enum(["dismiss","confirm","restore","penalize"]),
      expectedHeat:z.number().int().safe(),imposedAt:z.number().int().positive().optional(),alertId:z.uuid().optional(),
      reason:visibleText(450),confirmed:z.literal(true)}).strict().parse(req.body)
    safeContent(input.reason)
    if(input.reason.length<8)throw new AppError(400,"请填写具体的核查依据。")
    if(input.action==="restore"&&req.opsAccess?.role!=="owner"&&req.opsAccess?.role!=="superadmin")throw new AppError(403,"撤销处置需超级管理员复核。")
    const now=Date.now()
    return db.transaction(tx=>decideHeat(tx,input,actor,req.session.operatorMember??req.session.memberId,
      ()=>directoryStats(tx,now),()=>sampleVisitBaseline(tx)))
  })
  app.post("/api/v1/visits",{onRequest:app.csrfProtection,config:rate(80),bodyLimit:1024},async(req,reply)=>{
    const body=visit.parse(req.body)
    if(!body.service&&body.action==="outbound")throw new AppError(400,"缺少对应服务商")
    const now=Date.now(),day=dateOf(now)
    const device=req.cookies[clientCookie]
    const token=device&&/^[0-9a-f]{48}$/.test(device)?device:randomBytes(24).toString("hex")
    if(token!==device)reply.setCookie(clientCookie,token,{httpOnly:true,sameSite:"strict",secure:env.PUBLIC_ORIGIN?.startsWith("https://")??false,path:"/",maxAge:Math.ceil((Date.parse(day)+16*3600000-now)/1000)})
    const stableDevice=req.cookies[deviceCookie]
    if(!stableDevice||!/^[0-9a-f]{48}$/.test(stableDevice))reply.setCookie(deviceCookie,randomBytes(24).toString("hex"),{httpOnly:true,sameSite:"strict",secure:env.PUBLIC_ORIGIN?.startsWith("https://")??false,path:"/",maxAge:365*oneDay/1000})
    const keys=signatures(req,day,body.environment,token)
    const scopes=countScopes(body.action,body.service)
    await clearPriorDays(day)
    const awarded=await db.transaction(async tx=>{
      const id=body.service
      const [site]=id?await tx.rows<{domain:string}>("SELECT domain FROM services WHERE active=1 AND service_id=?"+(tx.driver==="mysql"?" FOR UPDATE":""),[id]):[]
      if(id&&!site)throw new AppError(404,"服务商不存在")
      const counted=await recordVisitor(tx,db.driver,day,scopes,keys)
      if(!id||!counted.includes("heat:"+id))return false
      const baseline=now<demoEnd+3*oneDay?await sampleVisitBaseline(tx):new Map<string,number>()
      const credited=await reviewTraffic(tx,id,site.domain,day,now,baseline)
      await logHeat(tx,id,"visit",day,now,50,credited?50:0)
      return credited
    })
    return {addedHeat:awarded?50:0}
  })
  app.get("/api/v1/ops/traffic",async req=>{
    operator(req)
    const {from,to}=windowInput.parse(req.query)
    return traffic(db,from,to)
  })
}
