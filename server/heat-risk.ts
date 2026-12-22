import {randomUUID} from "node:crypto"
import type {Executor} from "./database.ts"
import {dateOf,recordChange} from "./repository.ts"
import {AppError} from "./validation.ts"
import {notifyMember} from "./notifications.ts"
import {logHeat} from "./heat.ts"
import type {HeatReview} from "../src/access.ts"
import type {DirectoryStats} from "../src/community.ts"

type HeatTrend={beforeYesterday:number,yesterday:number,today:number}
type Alert={
  alert_id:string,service_id:string,domain:string,day_label:string,before_yesterday:number,
  yesterday:number,today:number,created_at:number,reviewed_at:number|null,reason:string|null,
  stage:"pending"|"confirmed",penalty:"first"|"repeat"|null
}
type Site={service_id:string,domain:string,profile:string,imposed_at:number|null,amount:number|null,reason:string|null,actor:string|null}
type ReviewInput={service:string,domain:string,action:"confirm"|"dismiss"|"restore"|"penalize",
  alertId?:string,imposedAt?:number,expectedHeat:number,reason:string}
export type HeatView="normal"|"alerts"|"sanctions"|"legacy"
const stale=()=>new AppError(409,"热度或处置状态已变化，请刷新后复核。")
const lock=(tx:Executor)=>tx.driver==="mysql"?" FOR UPDATE":""

// Counts are deduplicated visitors, before multiplying by 50. An alert has no effect on the score.
export function anomalyThreshold({beforeYesterday,yesterday,today}:HeatTrend){
  return beforeYesterday>0&&yesterday>beforeYesterday&&today>=50&&today>=yesterday*2.5
}
async function tellOwner(tx:Executor,service:string,domain:string,title:string,body:string){
  const [owner]=await tx.rows<{member_id:string}>(
    "SELECT o.member_id FROM service_owners o JOIN service_claims c ON c.claim_id=o.claim_id AND c.member_id=o.member_id AND c.domain=o.domain AND c.service_id=o.service_id "+
    "JOIN members m ON m.member_id=o.member_id AND m.enabled=1 WHERE o.service_id=? AND o.domain=? AND c.stage='approved' AND c.proof<>'demo-only'",[service,domain])
  if(owner)await notifyMember(tx,owner.member_id,"merchant",title,domain+" · "+body,"account/merchant")
}

// The caller serializes visits and review decisions on the service row.
export async function reviewTraffic(tx:Executor,service:string,domain:string,day:string,now:number,baseline:Map<string,number>){
  const key="heat:"+service
  const first=dateOf(Date.parse(day)-2*86400000)
  const previous=dateOf(Date.parse(day)-86400000)
  const rows=await tx.rows<{day_label:string,visitors:number}>(
    "SELECT day_label,visitors FROM visit_counts WHERE scope_id=? AND day_label BETWEEN ? AND ?",[key,first,day])
  const counts=new Map(rows.map(row=>[row.day_label,Math.max(0,Number(row.visitors)-(baseline.get(row.day_label+"|"+key)??0))]))
  const trend={beforeYesterday:counts.get(first)??0,yesterday:counts.get(previous)??0,today:counts.get(day)??0}
  const [state]=await tx.rows(
    "SELECT a.stage,a.penalty,h.imposed_at FROM services s LEFT JOIN heat_alerts a ON a.service_id=s.service_id AND a.domain=s.domain AND a.day_label=? "+
    "LEFT JOIN heat_sanctions h ON h.service_id=s.service_id AND h.domain=s.domain WHERE s.service_id=? AND s.domain=? AND s.active=1",[day,service,domain])
  if(!state||state.imposed_at!=null)return false
  if(state.stage==="confirmed"&&state.penalty==="first"){
    // Keep raw traffic for analysis, but do not let another visit reinstate revoked heat.
    await tx.run("UPDATE heat_alert_adjustments SET amount=? WHERE service_id=? AND domain=? AND day_label=?",[trend.today*50,service,domain,day])
    return false
  }
  if(state.stage||!anomalyThreshold(trend))return true
  const id=randomUUID()
  await tx.run("INSERT INTO heat_alerts(alert_id,service_id,domain,day_label,before_yesterday,yesterday,today,stage,created_at) VALUES(?,?,?,?,?,?,?,'pending',?) "+
    (tx.driver==="mysql"?"ON DUPLICATE KEY UPDATE alert_id=alert_id":"ON CONFLICT(service_id,domain,day_label) DO NOTHING"),
    [id,service,domain,day,trend.beforeYesterday,trend.yesterday,trend.today,now])
  // MySQL can report a matched row for a duplicate no-op. Check ownership of the inserted UUID.
  if((await tx.rows("SELECT 1 FROM heat_alerts WHERE alert_id=?",[id])).length){
    await tellOwner(tx,service,domain,"热度增长待复核",day+" 的独立访客数连续增长且增幅较大，系统已将该站点提交人工复核，目前未扣减热度。首次查实刷量将撤销异常当日的访问热度。再次查实将冻结负热度、降低排名并标记为不诚信服务商。如有推广活动，可通过“联系我们”补充流量来源。")
    await recordChange(tx,"系统","热度异常预警",service,domain+" · "+day+" · "+[trend.beforeYesterday,trend.yesterday,trend.today].join(" / "))
  }
  return true
}

export async function heatQueue(tx:Executor,stats:DirectoryStats,view:HeatView,actor?:string):Promise<HeatReview[]>{
  const sites=await tx.rows<Site>("SELECT s.service_id,s.domain,s.profile,h.imposed_at,h.amount,h.reason,h.actor FROM services s "+
    "LEFT JOIN heat_sanctions h ON h.service_id=s.service_id AND h.domain=s.domain WHERE s.active=1 ORDER BY s.ordinal_num")
  const alerts=await tx.rows<Alert>("SELECT a.* FROM heat_alerts a JOIN services s ON s.service_id=a.service_id AND s.domain=a.domain "+
    "WHERE s.active=1 AND a.stage IN ('pending','confirmed') ORDER BY a.day_label,a.created_at,a.alert_id")
  const pending=new Map<string,Alert>(),latest=new Map<string,Alert>(),counts=new Map<string,number>()
  for(const alert of alerts){
    const id=alert.service_id
    if(alert.stage==="pending"){
      if(!pending.has(id))pending.set(id,alert)
    }else{
      counts.set(id,(counts.get(id)??0)+1)
      latest.set(id,alert)
    }
  }
  const result:HeatReview[]=[]
  for(const site of sites){
    const service=site.service_id,prior=latest.get(service),open=pending.get(service)
    const frozen=site.imposed_at!==null
    const base={service,name:String(JSON.parse(site.profile).name),domain:site.domain,heat:stats[service]?.heat??0,
      offenses:counts.get(service)??(frozen?1:0)}
    if(view==="alerts"){
      if(open&&!frozen)result.push({...base,alertId:open.alert_id,dayLabel:open.day_label,beforeYesterday:Number(open.before_yesterday),
        yesterday:Number(open.yesterday),today:Number(open.today),createdAt:Number(open.created_at)})
    }else if(view==="sanctions"||view==="legacy"&&frozen&&!prior&&(!actor||site.actor===actor)){
      if(frozen||prior)result.push({...base,dayLabel:prior?.day_label,imposedAt:Number(site.imposed_at??prior?.reviewed_at),
        reason:site.reason??prior?.reason??undefined,penalty:frozen?"repeat":"first"})
    }else if(!open&&!prior&&!frozen)result.push(base)
  }
  if(view==="alerts")result.sort((a,b)=>a.createdAt!-b.createdAt!)
  if(view==="sanctions")result.sort((a,b)=>b.imposedAt!-a.imposedAt!)
  return result
}

export async function decideHeat(tx:Executor,input:ReviewInput,actor:string,operatorMember:string|undefined,
  readStats:()=>Promise<DirectoryStats>,baseline:()=>Promise<Map<string,number>>){
  const {service,domain,reason,action}=input
  const [site]=await tx.rows("SELECT domain FROM services WHERE service_id=? AND active=1"+lock(tx),[service])
  if(!site||site.domain!==domain)throw new AppError(409,"站点信息已变更，请刷新后复核。")
  if(operatorMember&&(await tx.rows("SELECT 1 FROM service_owners WHERE service_id=? AND domain=? AND member_id=?"+lock(tx),[service,domain,operatorMember])).length)
    throw new AppError(403,"不能处置本人管理的站点。")
  const [frozen]=await tx.rows("SELECT imposed_at FROM heat_sanctions WHERE service_id=? AND domain=?"+lock(tx),[service,domain])
  const alerts=await tx.rows<Alert>("SELECT * FROM heat_alerts WHERE service_id=? AND domain=? ORDER BY day_label,created_at,alert_id"+lock(tx),[service,domain])
  const firstOpen=alerts.find(a=>a.stage==="pending"),last=alerts.filter(a=>a.stage==="confirmed").at(-1)
  const current=(await readStats())[service]?.heat??0
  if(current!==input.expectedHeat)throw stale()
  const now=Math.max(Date.now(),Number(last?.reviewed_at??0)+1)
  let operation:string,description:string
  let freeze=false
  if(action==="restore"){
    const imposedAt=Number(frozen?.imposed_at??last?.reviewed_at)
    if(!input.imposedAt||input.imposedAt!==imposedAt||input.alertId)throw stale()
    if(frozen){
      if(!await tx.run("DELETE FROM heat_sanctions WHERE service_id=? AND domain=? AND imposed_at=?",[service,domain,imposedAt]))throw stale()
    }else if(last?.penalty==="first"){
      if(!await tx.run("DELETE FROM heat_alert_adjustments WHERE service_id=? AND domain=? AND day_label=?",[service,domain,last.day_label]))throw stale()
    }else throw stale()
    if(last&&Number(last.reviewed_at)===imposedAt){
      if(!await tx.run("UPDATE heat_alerts SET stage='restored' WHERE alert_id=? AND stage='confirmed'",[last.alert_id]))throw stale()
    }
    operation="撤销热度处置"
    description="平台已撤销最近一次热度处置，并按有效记录重新计算热度。"
  }else if(action==="penalize"){
    // Compatibility for legacy manual cases only. An anomaly cannot skip its review queue.
    if(frozen||alerts.length||input.alertId||input.imposedAt||current<=0)throw stale()
    freeze=true
    operation="查实刷热度"
    description="人工复核已确认违规，平台已冻结负热度并标记为不诚信服务商。"
  }else{
    if(!firstOpen||firstOpen.alert_id!==input.alertId||frozen||input.imposedAt)throw stale()
    const penalty=action==="dismiss"?null:last?"repeat":"first"
    const day=firstOpen.day_label
    if(!penalty){
      operation="排除热度预警"
      description=day+" 的访问增长已通过人工复核，未扣减热度。"
    }else if(penalty==="first"){
      const key="heat:"+service
      const [count]=await tx.rows("SELECT visitors FROM visit_counts WHERE scope_id=? AND day_label=?"+lock(tx),[key,day])
      const visitors=Number(count?.visitors??0)-((await baseline()).get(day+"|"+key)??0)
      if(!Number.isSafeInteger(visitors)||visitors<Number(firstOpen.today))throw stale()
      await tx.run("INSERT INTO heat_alert_adjustments(service_id,domain,day_label,amount,created_at,actor,reason) VALUES(?,?,?,?,?,?,?)",
        [service,domain,day,visitors*50,now,actor,reason])
      operation="首次查实刷热度"
      description=day+" 的异常访问已经人工核实，已撤销当天的访问热度。其他日期、评价、验真与探测记录保留。再次查实将冻结负热度并标记为不诚信服务商。"
    }else{
      freeze=true
      operation="再次查实刷热度"
      description=day+" 再次出现刷量，经人工核实，已冻结负热度、降低排名并标记为不诚信服务商。"
    }
    const changed=await tx.run("UPDATE heat_alerts SET stage=?,penalty=?,reviewed_at=?,reviewer=?,reason=? WHERE alert_id=? AND stage='pending'",
      [penalty?"confirmed":"dismissed",penalty,now,actor,reason,input.alertId])
    if(!changed)throw stale()
  }
  if(freeze)await tx.run("INSERT INTO heat_sanctions(service_id,domain,amount,imposed_at,actor,reason) VALUES(?,?,?,?,?,?)",
    [service,domain,Math.abs(current),now,actor,reason])
  const stats=(await readStats())[service]
  const heat=stats?.heat??0
  if(action!=="dismiss"){
    const source=action==="restore"?"restore":freeze?"freeze":"revoke"
    const effectiveDay=action==="restore"?last?.day_label:firstOpen?.day_label
    // imposed_at may be bumped to make a decision token unique. Keep actual event time for the ledger.
    const posted=Date.now()
    await logHeat(tx,service,source,effectiveDay??dateOf(posted),posted,heat-current,heat-current)
  }
  await recordChange(tx,actor,operation,service,[domain,input.alertId??input.imposedAt,current+" → "+heat,reason].filter(Boolean).join(" · "))
  await tellOwner(tx,service,domain,"热度复核结果",description+" 当前热度为 "+heat+"。如有异议，请通过“联系我们”提交说明。")
  return {heat,dishonest:!!stats?.dishonest}
}
