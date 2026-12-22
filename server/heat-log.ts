import type {FastifyInstance} from "fastify"
import {z} from "zod"
import type {Database,Executor} from "./database.ts"
import {operator,rate} from "./auth.ts"
import {requireMember} from "./members.ts"
import {AppError,serviceId} from "./validation.ts"
import {dateOf} from "./repository.ts"
import {addMonthly,heatBalances,type HeatMonths} from "./heat.ts"
import {heatSources,type HeatEntry,type HeatLog,type HeatSource} from "../src/heat-entries.ts"

const dayMs=86400000
const query=z.object({
  service:serviceId,from:z.iso.date().optional(),to:z.iso.date().optional(),
  source:z.enum(heatSources).optional(),page:z.coerce.number().int().min(1).max(1000000).default(1),
  size:z.coerce.number().int().min(1).max(100).default(10)
}).strict()
type Query=z.infer<typeof query>
type Totals={day_label:string,effective_day:string,source_name:HeatSource,n:number,amount:number,credited:number}
type Bucket={entries:number,summaries:HeatEntry[]}
type Site={domain:string,amount:number|null}
type Baseline=(tx:Executor)=>Promise<Map<string,number>>

// Only fetch individually timed entries for the requested page. Untimed daily totals
// follow the precise events of their day and are never assigned a synthetic time.
async function pageRows(tx:Executor,service:string,domain:string,source:HeatSource|undefined,from:string,to:string,
  days:Map<string,Bucket>,offset:number,size:number){
  let skipped=0,needed=0
  const rows:(HeatEntry|null)[]=[]
  for(const day of [...days.keys()].sort().reverse()){
    const {entries,summaries}=days.get(day)!
    const skip=Math.min(entries,offset)
    offset-=skip
    skipped+=skip
    const take=Math.min(entries-skip,size-rows.length)
    needed+=take
    for(let i=0;i<take;i++)rows.push(null)
    if(rows.length===size)break
    rows.push(...summaries.slice(offset,offset+size-rows.length))
    offset=Math.max(0,offset-summaries.length)
    if(rows.length===size)break
  }
  const events=needed?await tx.rows<Totals&{happened_at:number}>(
    "SELECT day_label,effective_day,source_name,happened_at,amount,credited FROM heat_entries "+
    "WHERE service_id=? AND domain=? AND day_label BETWEEN ? AND ?"+(source?" AND source_name=?":"")+
    " ORDER BY day_label DESC,happened_at DESC,entry_id DESC LIMIT "+needed+" OFFSET "+skipped,
    [service,domain,from,to,...(source?[source]:[])]):[]
  let i=0
  return rows.map(row=>{
    if(row)return row
    const event=events[i++]
    return {day:event.day_label,effectiveDay:event.effective_day,source:event.source_name,
      at:Number(event.happened_at),amount:Number(event.amount),credited:Number(event.credited)}
  })
}

async function readLog(tx:Executor,input:Query,baseline:Baseline,memberId?:string):Promise<HeatLog>{
  const {service,source,size}=input
  const now=Date.now(),today=dateOf(now)
  const to=input.to??today,from=input.from??dateOf(Date.parse(to)-29*dayMs)
  if(to>today||from>to||Date.parse(to)-Date.parse(from)>=366*dayMs)throw new AppError(400,"日期范围需为连续的 1 至 366 天")
  const owner=memberId?
    " JOIN service_owners o ON o.service_id=s.service_id AND o.domain=s.domain "+
    "JOIN service_claims c ON c.claim_id=o.claim_id AND c.service_id=o.service_id AND c.member_id=o.member_id AND c.domain=o.domain "+
    "AND c.stage='approved' AND c.proof<>'demo-only' JOIN members m ON m.member_id=o.member_id AND m.enabled=1 AND m.member_id=? ":""
  const [site]=await tx.rows<Site>("SELECT s.domain,h.amount FROM services s "+owner+
    "LEFT JOIN heat_sanctions h ON h.service_id=s.service_id AND h.domain=s.domain WHERE s.service_id=? AND s.active=1",
    memberId?[memberId,service]:[service])
  if(!site&&memberId)throw new AppError(403,"需要通过该站点的归属审核")
  if(!site)throw new AppError(404,"服务商不存在")
  const {domain}=site
  const days=new Map<string,Bucket>()
  const amounts=new Map<string,number>()
  const history=new Map<string,number>()
  let total=0,credited=0,rawVisitHeat=0
  function include(day:string,kind:HeatSource,amount:number,net:number,count:number){
    history.set(day,(history.get(day)??0)+net)
    if(day<from||day>to)return
    if(kind==="visit")rawVisitHeat+=amount
    if(source&&kind!==source)return
    const bucket=days.get(day)??{entries:0,summaries:[]}
    if(count)bucket.entries+=count
    else bucket.summaries.push({day,effectiveDay:day,source:kind,amount,credited:net,at:null})
    days.set(day,bucket)
    total+=count||1
    credited+=net
  }
  function daily(day:string,kind:HeatSource,amount:number){
    const key=day+"/"+kind
    if(amount)amounts.set(key,(amounts.get(key)??0)+amount)
  }

  // Remove the portion already represented by timed entries from the legacy daily
  // totals. Reversals can be posted on a later day than the underlying report.
  const events=await tx.rows<Totals>(
    "SELECT day_label,effective_day,source_name,COUNT(*) AS n,SUM(amount) AS amount,SUM(credited) AS credited FROM heat_entries "+
    "WHERE service_id=? AND domain=? AND day_label<=? GROUP BY day_label,effective_day,source_name ORDER BY day_label,source_name,effective_day",
    [service,domain,today])
  const freezes:{start:string,end?:string}[]=[]
  if(events.some(row=>row.source_name==="freeze")){
    const changes=await tx.rows<{day_label:string,source_name:string}>("SELECT day_label,source_name FROM heat_entries WHERE service_id=? AND domain=? "+
      "AND source_name IN ('freeze','restore') ORDER BY happened_at,entry_id",[service,domain])
    for(const change of changes){
      if(change.source_name==="freeze")freezes.push({start:change.day_label})
      else if(freezes.length&&!freezes.at(-1)!.end)freezes.at(-1)!.end=change.day_label
    }
  }
  for(const row of events){
    const kind=row.source_name
    if(kind==="visit"||kind==="ratings"||kind==="personal"||kind==="probe_score")daily(row.effective_day,kind,-Number(row.amount))
    include(row.day_label,kind,Number(row.amount),Number(row.credited),Number(row.n))
  }
  const months:HeatMonths=new Map()
  const sample=await baseline(tx)
  const visits=await tx.rows<{day_label:string,visitors:number,revoked:number|null}>(
    "SELECT v.day_label,v.visitors,a.amount AS revoked FROM visit_counts v LEFT JOIN heat_alert_adjustments a ON a.service_id=? "+
    "AND a.domain=? AND a.day_label=v.day_label WHERE v.scope_id=? AND v.day_label<=?",[service,domain,"heat:"+service,today])
  for(const row of visits){
    const day=row.day_label
    const amount=Math.max(0,Number(row.visitors)-(sample.get(day+"|heat:"+service)??0))*50
    daily(day,"visit",amount)
    if(row.revoked==null)addMonthly(months,service,day,amount)
  }
  const balances=await heatBalances(tx,months,now,{service,daily,grants(start,end,points){
    for(let cursor=start;cursor<end;cursor+=dayMs)daily(dateOf(cursor),"grants",points)
  }})
  const frozen=site.amount!=null
  const heat=frozen?-Math.abs(Number(site.amount))||0:balances.get(service)??0
  for(const [key,amount] of [...amounts].sort(([a],[b])=>a.localeCompare(b))){
    if(!amount)continue
    const [day,kind]=key.split("/")
    const paused=freezes.some(period=>day>period.start&&(!period.end||day<=period.end))
    include(day,kind as HeatSource,amount,paused?0:amount,0)
  }
  // A negative rating can exhaust the visible balance. Pre-ledger corrections
  // and retroactive changes can also shift a prior month's deduction threshold.
  let balance=0,minimum=0,lastDay=""
  for(const day of [...history.keys()].sort()){
    lastDay=day
    balance+=history.get(day)!
    if(freezes.some(period=>day>=period.start&&(!period.end||day<period.end)))continue
    const floor=Math.max(0,-balance)
    if(floor!==minimum)include(day,"settlement",floor-minimum,floor-minimum,0)
    minimum=floor
  }
  const correction=heat-(balance+minimum)
  if(correction&&lastDay)include(lastDay,"settlement",correction,correction,0)
  const pages=Math.max(1,Math.ceil(total/size)),page=Math.min(input.page,pages)
  const rows=await pageRows(tx,service,domain,source,from,to,days,(page-1)*size,size)
  return {service,domain,from,to,heat,frozen,rawVisitHeat,credited,page,pages,size,total,rows}
}

export function registerHeatLog(app:FastifyInstance,db:Database,baseline:Baseline){
  app.get("/api/v1/ops/traffic/heat",{config:rate(90)},async(req,reply)=>{
    operator(req)
    const input=query.parse(req.query)
    reply.header("Cache-Control","private, no-store")
    return db.transaction(tx=>readLog(tx,input,baseline))
  })
  app.get("/api/v1/account/site-heat",{config:rate(90)},async(req,reply)=>{
    reply.header("Cache-Control","private, no-store")
    return db.transaction(async tx=>{
      const member=await requireMember(tx,req)
      return readLog(tx,query.parse(req.query),baseline,member.member_id)
    })
  })
}
