import {batchInsert,type Database,type Executor,type SqlValue} from "./database.ts"
import {apiFailures,decodeOutcome,outcome,retentionWindow,slotMs,startOfDay,utcDay,inBeijing} from "../src/sample-series.ts"
import type {Measurement,ServiceRecord} from "../src/contracts.ts"
import type {Sample} from "../src/health.ts"

const slotsPerDay=utcDay/slotMs
const blank="-".repeat(slotsPerDay)
const offset=4096
const insert="INSERT INTO sample_days(line_id,day_at,service_id,group_id,model_id,slots)"
type Key=[string,number,string,string,string]
type Row={line_id:string,service_id:string,group_id:string,model_id:string,day_at:number,slots:string,valid_from:number|null}

// 288 one-character outcomes per UTC day. SQL patches one slot atomically even for adjacent concurrent writes.
export async function putSlot(tx:Executor,keys:Key,packed:number){
  const [line,time,service,group,model]=keys
  const day=startOfDay(time),i=(time-day)/slotMs
  const value=String.fromCharCode(offset+packed)
  const slots=blank.slice(0,i)+value+blank.slice(i+1)
  const args=[line,day,service,group,model,slots]
  if(tx.driver==="mysql"){
    await tx.run(insert+" VALUES(?,?,?,?,?,?) ON DUPLICATE KEY UPDATE slots=INSERT(slots,?,1,?)",[...args,i+1,value])
  }else{
    await tx.run(insert+" VALUES(?,?,?,?,?,?) ON CONFLICT(line_id,day_at,service_id,group_id,model_id) DO UPDATE SET slots=substr(slots,1,?) || ? || substr(slots,?)",[...args,i,value,i+2])
  }
}

export async function migrateSampleDays(db:Database,suffix:string){
  await db.run("CREATE TABLE IF NOT EXISTS sample_days(line_id VARCHAR(24) NOT NULL,day_at BIGINT NOT NULL,service_id VARCHAR(50) NOT NULL,group_id VARCHAR(32) NOT NULL,model_id VARCHAR(40) NOT NULL,slots VARCHAR(288) NOT NULL,PRIMARY KEY(line_id,day_at,service_id,group_id,model_id),FOREIGN KEY(service_id) REFERENCES services(service_id))"+suffix)
  // Backfill the visible window from immutable raw rows, one source/day and bounded batch at a time.
  const sources=await db.rows<{line_id:string,last_at:number}>("SELECT line_id,MAX(measured_at) AS last_at FROM measurements GROUP BY line_id")
  for(const source of sources){
    const first=startOfDay(Number(source.last_at)-retentionWindow)
    for(let day=first;day<=Number(source.last_at);day+=utcDay){
      await db.transaction(async tx=>{
        const groups=new Map<string,{key:SqlValue[],items:string[]}>()
        let cursor:[number,string,string,string]=[day-1,"","",""]
        for(;;){
          const rows=await tx.rows<{service_id:string,group_id:string,model_id:string,measured_at:number,payload:string}>(
            "SELECT measured_at,service_id,group_id,model_id,payload FROM measurements WHERE line_id=? AND measured_at>=? AND measured_at<? AND (measured_at,service_id,group_id,model_id)>(?,?,?,?) ORDER BY measured_at,service_id,group_id,model_id LIMIT 4096",
            [source.line_id,day,day+utcDay,...cursor])
          for(const row of rows){
            const path=[row.service_id,row.group_id,row.model_id]
            cursor=[Number(row.measured_at),row.service_id,row.group_id,row.model_id]
            const id=path.join("/")
            if(!groups.has(id))groups.set(id,{key:[source.line_id,day,...path],items:blank.split("")})
            const sample=JSON.parse(row.payload) as Sample
            const code=Number(sample.code)
            const failure=Object.values(apiFailures).find(([,key])=>key===sample.code)
            const value=failure?.[0]??outcome(sample.code==="DNS"?"dns":Number.isInteger(code)&&code>=100&&code<=599?code:"timeout",sample.status==="normal"||sample.status==="degraded",sample.latencyMs)
            groups.get(id)!.items[(cursor[0]-day)/slotMs]=String.fromCharCode(offset+value)
          }
          if(rows.length<4096)break
        }
        if(!groups.size)return
        await tx.run("DELETE FROM sample_days WHERE line_id=? AND day_at=?",[source.line_id,day])
        await batchInsert(tx,insert,[...groups.values()].map(item=>[...item.key,item.items.join("")]))
      })
    }
  }
}

// Keep only runs of actual measurements. Gaps remain missing, even at midnight or the edge of a rolling period.
export async function snapshotMeasurements(tx:Executor,services:Pick<ServiceRecord,"id"|"groups">[],line:string,end:number):Promise<Measurement[]>{
  if(!services.length)return []
  const scope=services.length===1?[services[0].id]:[]
  const start=end-retentionWindow
  const valid=new Set<string>()
  for(const p of services){
    valid.add(p.id+"//")
    for(const g of p.groups)if(!g.hidden)for(const id of g.modelIds)valid.add([p.id,g.id,id].join("/"))
  }
  const results=new Map<string,Measurement>()
  const days=await tx.rows<Row>("SELECT d.*,h.valid_from FROM sample_days d LEFT JOIN target_history h ON h.service_id=d.service_id AND h.group_id=d.group_id AND h.model_id=d.model_id WHERE d.line_id=? AND d.day_at>=? AND d.day_at<?"+
    (scope.length?" AND d.service_id=?":"")+" ORDER BY d.day_at,d.service_id,d.group_id,d.model_id",[line,startOfDay(start),end,...scope])
  for(const row of days){
    const {service_id:service,group_id:group,model_id:model}=row
    const id=[service,group,model].join("/")
    if(!valid.has(id))continue
    const base=Number(row.day_at)
    const from=Math.max(0,Math.ceil((Math.max(start,Number(row.valid_from??0))-base)/slotMs))
    const until=Math.min(slotsPerDay,(end-base)/slotMs)
    if(from>=until)continue
    const slots=row.slots.slice(from,until)
    for(const run of slots.matchAll(/([^-])\1*/g)){
      const code=run[1].charCodeAt(0)-offset
      const at=inBeijing(base+(from+run.index)*slotMs),size=run[0].length
      const sample=decodeOutcome(code,!group,at+(size-1)*slotMs)
      let item=results.get(id)
      if(!item){item={service,group,model,line,sample,spans:[]};results.set(id,item)}
      item.sample=sample
      const a=item.spans!,n=a.length
      if(n&&a[n-1]===code&&a[n-3]+a[n-2]*slotMs===at)a[n-2]+=size
      else a.push(at,size,code)
    }
  }
  // Plans are compact series of [first slot, interval, count]. A policy change
  // closes the preceding period without changing historical denominators.
  const plans=await tx.rows<{service:string,gid:string,model:string,firstRun:number,revokedAt:number|null,website:number}>(
    "SELECT s.service_id AS service,s.group_id AS gid,s.model_id AS model,p.first_run AS firstRun,s.revoked_at AS revokedAt,p.has_website AS website FROM probe_schedule p JOIN supplier_consent s ON p.grant_id=s.grant_id WHERE s.line_id=? AND p.first_run<? AND (s.revoked_at IS NULL OR s.revoked_at>=?)"+
    (scope.length?" AND s.service_id=?":""),[line,end,start,...scope])
  if(plans.length){
    const periods=await tx.rows<{active_from:number,interval_hours:number}>("SELECT active_from,interval_hours FROM probe_periods WHERE active_from<? ORDER BY revision",[end])
    const changes=await tx.rows<{service_id:string,group_id:string,model_id:string,valid_from:number}>("SELECT service_id,group_id,model_id,valid_from FROM target_history WHERE valid_from>=?"+(scope.length?" AND service_id=?":""),[start,...scope])
    const resets=new Map(changes.map(row=>[[row.service_id,row.group_id,row.model_id].join("/"),Number(row.valid_from)]))
    const slot=(t:number)=>Math.floor(t/slotMs)*slotMs
    for(const plan of plans){
      const first=Number(plan.firstRun)
      const targets=[[plan.gid,plan.model]]
      if(plan.website)targets.push(["",""])
      for(const [group,model] of targets){
        const id=[plan.service,group,model].join("/")
        if(!valid.has(id))continue
        for(let i=0;i<periods.length;i++){
          const step=periods[i].interval_hours*3600000
          const from=Math.max(first,start,Number(periods[i].active_from),resets.get(id)??0)
          const until=Math.min(Number(plan.revokedAt??end),Number(periods[i+1]?.active_from??end),end)
          const at=first+Math.ceil((from-first)/step)*step
          if(at>=until)continue
          const count=Math.ceil((until-at)/step)
          let row=results.get(id)
          if(!row){
            row={service:plan.service,group,model,line:line,sample:{time:inBeijing(slot(at)),status:"unknown",note:"未采样",code:"—"}}
            results.set(id,row)
          }
          ;(row.schedule??=[]).push(inBeijing(slot(at)),step,count)
        }
      }
    }
  }
  const rows=[...results.values()]
  for(const row of rows)if(row.spans?.length===3&&row.spans[1]===1)delete row.spans
  return rows
}
