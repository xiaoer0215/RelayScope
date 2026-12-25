import {decodeOutcome,slotMs,successfulOutcome,normalizeWebsite,isWebsiteReading} from "./sample-series.ts"
import {websiteAccess} from "./website-access.ts"
import {activeLine,mode} from "./config.ts"
import type {Measurement} from "./contracts.ts"
import type { Provider,Group,Model } from "./data.ts"

export type Status="normal"|"degraded"|"down"|"unknown"
export const descriptions:Record<Status,string>={normal:"正常",degraded:"波动",down:"异常",unknown:"暂无样本"}
export const periods={day:"24 小时",week:"7 天",month:"30 天"}
export type Period=keyof typeof periods
export type Target="web"|"api"
export let monitorRevision=0
export let snapshot="2026-12-17 12:00"
export const interval=slotMs/60000
export let end=Date.UTC(2026,11,17,12,0)
const step=slotMs
export const lengths={day:288,week:2016,month:8640}
export const bucketCounts={day:24,week:24,month:30}
export const defaultPeriod:Record<Target,Period>={api:"week",web:"day"}
export const hoursPerBucket=(period:Period)=>lengths[period]*interval/60/bucketCounts[period]
type EventType="timeout"|"server"|"limit"|"gap"|"empty"
// Offsets count backwards in five-minute steps from 11:55, Beijing time.
type EventSpec=[stepsAgo:number,length:number,kind:EventType]
const apiEvents:EventSpec[][]=[
  [[46,1,"timeout"],[161,4,"empty"],[433,8,"server"]],
  [[85,6,"empty"],[245,1,"limit"],[514,12,"timeout"]],
  [[16,1,"limit"],[91,1,"server"],[105,5,"empty"],[980,4,"timeout"]],
  [[0,2,"empty"],[11,2,"timeout"],[35,6,"empty"],[75,6,"limit"],[144,10,"gap"]],
  [[390,2,"server"]],
  [[51,2,"limit"],[152,4,"server"],[255,9,"empty"]],
  [[0,16,"server"],[43,14,"timeout"],[70,2,"server"],[98,22,"empty"],[230,15,"gap"]],
  [[173,1,"timeout"],[598,1,"server"]],
  [[148,12,"gap"],[230,2,"empty"]],
  [[10,2,"empty"],[137,3,"limit"],[211,5,"empty"]],
  [[0,8640,"gap"]],
  [[0,12,"gap"],[52,9,"empty"],[113,10,"timeout"]]
]
const webEvents:EventSpec[][]=[
  [[650,4,"server"]],[],[[140,1,"timeout"]],[[36,2,"server"]],[],[[250,2,"empty"]],
  [[102,6,"timeout"]],[],[[0,3,"timeout"],[211,12,"server"]],[],[[24,1,"server"]],[[0,3,"gap"]]
]
const labels={timeout:"请求超时",server:"服务错误",limit:"请求限流",gap:"未采样",empty:"回复为空"}
export type Sample={time:number,code:string,note:string,status:Status,latencyMs?:number}
export type Summary={
  status:Status,coverage:number,expected:number,successful:number,qualified:number,slow:number,failed:number,
  uptime:number|null,latencyMs?:number
}
export type Bucket=Summary&{start:number,end:number,slices:Sample[]}
export type History=Summary&{target:Target,period:Period,buckets:Bucket[],latest:Sample,samples:Sample[],events:Sample[][]}
const stamp=(time:number)=>new Date(time).toISOString()
export const dateLabel=(time:number)=>stamp(time).slice(5,10).replace("-","/")
export const clock=(time:number)=>stamp(time).slice(11,16)
export const dateTime=(time:number)=>dateLabel(time)+" "+clock(time)
export function rangeLabel(from:number,to:number){
  return dateTime(from)+" – "+(dateLabel(from)===dateLabel(to)?clock(to):dateTime(to))
}
export const percent=(n:number|null)=>n===null?"—":(n<100?Math.min(n,99.99):n).toFixed(2)+"%"
export function summarize(samples:Sample[],target:Target="api"):Summary{
  let coverage=0,successful=0,slow=0,latencyMs=0
  for(const sample of samples){
    if(sample.status==="unknown")continue
    coverage++
    if(sample.status!=="down")successful++
    if(sample.status==="degraded")slow++
    latencyMs=Math.max(latencyMs,sample.latencyMs??0)
  }
  return counts(coverage,successful,samples.length,target==="web"?{slow,latencyMs}:undefined)
}
// For websites, connected responses include slow pages. Only on-time responses meet the availability target.
export function counts(coverage:number,successful:number,expected:number,web?:{slow:number,latencyMs?:number}):Summary{
  const failed=coverage-successful
  const slow=web?.slow??0,qualified=successful-slow
  const status=!coverage?"unknown":!successful||web&&failed?"down":failed||slow?"degraded":"normal"
  return {status,coverage,expected,successful,qualified,slow,failed,...(web?.latencyMs?{latencyMs:web.latencyMs}:{}),uptime:coverage?qualified/coverage*100:null}
}
type Plan={events:EventSpec[],web:boolean}
function samplePlan(p:Provider,g:Group|undefined,target:Target,model:Model|undefined):Plan{
  const web=target==="web"
  const channel=web||!g?0:p.groups.indexOf(g)
  const modelIndex=web||!g||!model?0:Math.max(0,g.models.findIndex(m=>m.id===model.id))
  const seed=17*p.index+channel*11+modelIndex*47+(web?5:0)
  const primary=web?webEvents[p.index]:apiEvents[p.index]
  const events:EventSpec[]=[]
  if(primary){
    if((channel||modelIndex)&&p.index!==10)events.push([14+seed%37,1+seed%4,"empty"],[50+seed%121,1+seed%2,"limit"],[420+seed*3,11,"server"])
    else events.push(...primary)
    if(!web&&modelIndex>0&&p.index!==10)events.push([modelIndex===2&&p.index===0?0:3+seed%9,modelIndex%3+1,"empty"])
    if(!web&&channel===1&&p.index===3&&modelIndex===0)events.push([0,1,"limit"])
    if(!web&&channel===1&&p.index===0)events.push([4,1,"timeout"],[121,1,"timeout"])
    if(!web&&channel===2&&p.index===0)events.push([0,5,"empty"])
    if(!web&&p.index===11&&channel===1)events.unshift([0,8640,"gap"])
  }else{
    // Keep an identical recent window when users switch between 24 hours, 7 days and 30 days.
    const variant=(seed*71+Math.floor(seed/13))%101
    if(variant<3)events.push([0,8640,"gap"])
    else if(variant<5)events.push([0,6+seed%20,"server"])
    else if(variant<8)events.push([0,1+seed%6,web?"timeout":"empty"])
    else if(variant===8)events.push([0,2,web?"timeout":"empty"])
    if(variant%4!==0)events.push([7+seed%142,1+seed%5,"empty"])
    if(variant%3===0)events.push([16+(seed*13)%216,1+seed%3,"timeout"])
    if(variant%8===1)events.push([100+(seed*17)%145,3+seed%22,"server"])
    if(!web&&variant%5===1)events.push([23+(seed*29)%258,1+seed%5,"limit"])
    if(variant%13===1)events.push([111,12,"gap"])
    events.push([360+(seed*7)%730,seed%14+1,"empty"])
  }
  for(let week=0;week<4;week++){
    events.push([1120+week*1820+(seed*2)%600,web?1:seed%6+3,week%2?"timeout":"empty"])
    if(!web)events.push([1590+week*2010+(seed%111),seed%11+4,"server"])
  }
  return {events,web}
}
function sampleAt(plan:Plan,ago:number):Sample{
  const {events,web}=plan
  let type:EventType|undefined
  for(const [offset,count,kind] of events){
    if(ago>=offset&&ago<offset+count){type=kind;break}
  }
  const time=end-(ago+1)*step
  const fail=type==="limit"||type==="server"||type==="timeout"||type==="empty"
  const status:Status=type==="gap"?"unknown":fail?"down":"normal"
  return {time,status,code:type==="server"?"503":type==="limit"?"429":type==="timeout"?"超时":type==="gap"?"—":"200",note:type?labels[type]:web?"页面可访问":"模型正常返回"}
}
const received=new Map<string,Map<number,Sample>>()
const series=new Map<string,number[]>()
const schedules=new Map<string,number[]>()
function monitoringSlots(path:string,start:number,until:number){
  const segments=schedules.get(path)
  if(!segments)return
  const slots=new Set<number>()
  for(let i=0;i<segments.length;i+=3){
    const first=segments[i],spacing=segments[i+1],count=segments[i+2]
    const from=Math.max(0,Math.ceil((start-first)/spacing))
    for(let j=from;j<count&&first+j*spacing<until;j++)slots.add(first+j*spacing)
  }
  // Late measurements occupy their actual slot. A missed scheduled slot stays visible.
  const runs=series.get(path)
  if(runs){
    for(let i=0;i<runs.length&&runs[i]<until;i+=3){
      const stop=Math.min(runs[i]+runs[i+1]*step,until)
      for(let time=Math.max(runs[i],start);time<stop;time+=step)slots.add(time)
    }
  }else{
    for(const time of received.get(path)?.keys()??[])if(time>=start&&time<until)slots.add(time)
  }
  return slots
}
function sampleKey(p:Provider,g:Group|undefined,target:Target,model:Model|undefined){
  return activeLine+"/"+p.id+(target==="web"?"":g&&model?"/"+g.id+"/"+model.id:"/unconfigured")
}
const missingAt=(time:number):Sample=>({time,status:"unknown",code:"—",note:"未采样"})
const currentWeb=new Map<string,Sample>()
const subscribers=new Set<()=>void>()
export function onWebChange(listener:()=>void){
  subscribers.add(listener)
  return ()=>{subscribers.delete(listener)}
}
export function installMonitoring(time:number,list:Measurement[],current:Record<string,Sample>={}){
  monitorRevision++
  end=time
  snapshot=stamp(time).slice(0,16).replace("T"," ")
  lastSamples.clear()
  rollups.clear()
  summaries.clear()
  received.clear()
  series.clear()
  schedules.clear()
  currentWeb.clear()
  for(const {line,service,group,model,sample,spans,schedule} of list){
    const key=line+"/"+service+(group?"/"+group+"/"+model:"")
    if(schedule||!group&&mode==="live")schedules.set(key,schedule??[])
    if(spans)series.set(key,spans)
    if(sample.status==="unknown")continue
    if(!received.has(key))received.set(key,new Map())
    received.get(key)!.set(sample.time,group?sample:normalizeWebsite(sample))
  }
  for(const [id,sample] of Object.entries(current)){
    if(!isWebsiteReading(sample))continue
    const key=activeLine+"/"+id
    const reading={...normalizeWebsite(sample),time:sample.time+28800000}
    if(reading.time<end)continue
    currentWeb.set(key,reading)
    lastSamples.set(key,reading)
    if(!schedules.has(key))schedules.set(key,[])
  }
  for(const listener of subscribers)listener()
}
function records(p:Provider,g:Group|undefined,target:Target,period:Period,model:Model|undefined):Sample[]{
  const plan=mode==="demo"&&p.simulated?samplePlan(p,g,target,model):null
  const key=sampleKey(p,g,target,model)
  const samples=received.get(key)
  const runs=series.get(key)
  let index=0
  return Array.from({length:lengths[period]},(_,i)=>{
    const ago=lengths[period]-i-1
    const time=end-(ago+1)*step
    if(runs){
      while(index<runs.length&&runs[index]+runs[index+1]*step<=time)index+=3
      if(index<runs.length&&runs[index]<=time)return decodeOutcome(runs[index+2],target==="web",time)
    }
    return samples?.get(time)??(plan?sampleAt(plan,ago):missingAt(time))
  })
}
// Global filters need only the most recent probe. Bucket histories are created for the visible page.
const lastSamples=new Map<string,Sample>()
export function rememberWeb(p:Provider,sample:Sample){
  if(!isWebsiteReading(sample))return
  const key=sampleKey(p,undefined,"web",undefined)
  const reading={...normalizeWebsite(sample),time:sample.time+28800000}
  if(reading.time<end||(currentWeb.get(key)?.time??0)>=reading.time)return
  currentWeb.set(key,reading)
  lastSamples.set(key,reading)
  if(!schedules.has(key))schedules.set(key,[])
  for(const period of Object.keys(periods)){
    rollups.delete(period+"/"+key)
    summaries.delete(period+"/"+key)
  }
  monitorRevision++
  for(const listener of subscribers)listener()
}
// Lists show the last recorded observation even when the current slot is empty.
export function lastApiRecord(p:Provider,g:Group,model:Model){
  const key=sampleKey(p,g,"api",model)
  const recent=received.get(key)
  const runs=series.get(key)
  let best:Sample|undefined
  if(recent)for(const sample of recent.values())if(!best||sample.time>best.time)best=sample
  if(runs)for(let index=runs.length-3;index>=0;index-=3){
    const time=runs[index]+(runs[index+1]-1)*step
    if(best&&time<=best.time)break
    const item=decodeOutcome(runs[index+2],false,time)
    if(item.status!=="unknown"){best=item;break}
  }
  if(best||mode!=="demo"||!p.simulated)return best
  const plan=samplePlan(p,g,"api",model)
  if(plan.events.some(([offset,len,type],i)=>i===0&&offset===0&&len>=lengths.month&&type==="gap"))return
  for(let ago=0;ago<lengths.month;ago++){
    const row=sampleAt(plan,ago)
    if(row.status!=="unknown")return row
  }
}
export function latestFor(p:Provider,g:Group|undefined,target:Target,model:Model|undefined=g?.models[0]){
  const key=sampleKey(p,g,target,model)
  let sample=lastSamples.get(key)
  if(!sample){
    const recent=received.get(key)
    sample=(schedules.has(key)&&recent?[...recent.values()].at(-1):recent?.get(end-step))??(mode==="demo"&&p.simulated?sampleAt(samplePlan(p,g,target,model),0):missingAt(end-step))
    lastSamples.set(key,sample)
  }
  return sample
}

// Each catalog run contains adjacent five-minute slots with the same outcome.
// The open slot is separate and may already show a recovery.
function* websiteRunsNewestFirst(key:string){
  const current=currentWeb.get(key)
  if(current)yield {first:current.time,last:current.time,status:current.status}
  const runs=series.get(key)
  if(runs?.length){
    for(let i=runs.length-3;i>=0;i-=3){
      const first=runs[i],last=first+(runs[i+1]-1)*step
      yield {first,last,status:decodeOutcome(runs[i+2],true,first).status}
    }
    return
  }
  const samples=Array.from(received.get(key)?.values()??[]).sort((a,b)=>b.time-a.time)
  for(const {time,status} of samples)yield {first:time,last:time,status}
}

export function webAccessStatus(p:Provider):"open"|"paused"|"stopped"{
  if(mode!=="live"||p.simulated)return "open"
  return websiteAccess(websiteRunsNewestFirst(sampleKey(p,undefined,"web",undefined)),end)
}
export function webAccessPaused(p:Provider):boolean{
  return webAccessStatus(p)!=="open"
}

export type OverviewBucket=Omit<Bucket,"slices">
export type Overview=Summary&Pick<History,"latest"|"target">&{buckets:OverviewBucket[]}
const rollups=new Map<string,Overview>()

export type SiteApiOverview=Summary&{
  target:"api",period:Period,buckets:OverviewBucket[],
  routes:{group:Group,model:Model,buckets:OverviewBucket[]}[]
}

// One request belongs to one group/model pair. Sum the counts before computing
// rates so simultaneous probes and routes with different schedules keep their weight.
export function siteApiOverview(p:Provider,period:Period=defaultPeriod.api):SiteApiOverview{
  const routes:SiteApiOverview["routes"]=[]
  const seen=new Set<string>()
  const size=lengths[period]*step/bucketCounts[period]
  const start=end-lengths[period]*step
  const totals=Array.from({length:bucketCounts[period]},()=>({coverage:0,successful:0,expected:0}))
  let coverage=0,successful=0,expected=0
  for(const group of p.groups){
    if(group.hidden)continue
    for(const model of group.models){
      const path=sampleKey(p,group,"api",model)
      if(seen.has(path))continue
      seen.add(path)
      if(mode==="live"&&!received.has(path)&&!series.has(path)&&!schedules.has(path))continue
      const row=overviewFor(p,group,"api",period,model)
      if(!row.expected&&!row.coverage)continue
      routes.push({group,model,buckets:row.buckets})
      coverage+=row.coverage
      successful+=row.successful
      expected+=row.expected
      row.buckets.forEach((bucket,i)=>{
        totals[i].coverage+=bucket.coverage
        totals[i].successful+=bucket.successful
        totals[i].expected+=bucket.expected
      })
    }
  }
  const buckets=totals.map((b,i)=>({
    start:start+i*size,end:start+(i+1)*size,...counts(b.coverage,b.successful,b.expected)
  }))
  return {...counts(coverage,successful,expected),target:"api",period,buckets,routes}
}

// Store only the values used in a list row. The individual request log is reserved for the report page.
export function overviewFor(p:Provider,g:Group|undefined,target:Target,period:Period,model:Model|undefined=g?.models[0]):Overview{
  const path=sampleKey(p,g,target,model)
  const key=period+"/"+path
  const cached=rollups.get(key)
  if(cached)return cached
  if(mode!=="demo"||!p.simulated||received.has(path)){
    const runs=series.get(path)
    const data=runs?rangeOverview(runs,period,latestFor(p,g,target,model),target):sparseOverview(Array.from(received.get(path)?.values()??[]),period,end,target)
    if(mode==="live"&&!received.has(path)&&!schedules.has(path)){
      data.expected=0
      for(const bucket of data.buckets)bucket.expected=0
    }
    const start=end-lengths[period]*step
    const slots=monitoringSlots(path,start,end)
    if(slots){
      data.latest=latestFor(p,g,target,model)
      data.expected=slots.size
      const width=(end-start)/data.buckets.length
      for(const bucket of data.buckets)bucket.expected=0
      for(const time of slots)data.buckets[Math.floor((time-start)/width)].expected++
    }
    if(target==="web"&&mode==="live"){
      data.latest=latestFor(p,g,target,model)
      const reading=currentWeb.get(path)
      if(reading){
        const last=data.buckets.at(-1)!
        for(const summary of [last,data]){
          const slow=summary.slow+Number(reading.status==="degraded")
          const latencyMs=Math.max(summary.latencyMs??0,reading.latencyMs??0)
          Object.assign(summary,counts(summary.coverage+1,summary.successful+Number(reading.status!=="down"),summary.expected+1,{slow,latencyMs}))
        }
        last.end=reading.time+1
      }
    }
    if(mode==="demo"&&p.simulated){
      const h=historyFor(p,g,target,period,model)
      Object.assign(data,summarize(h.samples,target),{latest:h.latest,buckets:h.buckets})
    }
    if(rollups.size>=1250)rollups.delete(rollups.keys().next().value!)
    rollups.set(key,data)
    return data
  }
  const plan=samplePlan(p,g,target,model)
  const count=lengths[period]
  const bucketSize=count/bucketCounts[period]
  const flags=new Uint8Array(count)
  // Reverse the write order to preserve first-match priority for overlapping incidents.
  for(let i=plan.events.length-1;i>=0;i--){
    const [from,n,kind]=plan.events[i]
    if(from<count)flags.fill(kind==="gap"?1:3,from,Math.min(count,from+n))
  }
  const buckets:OverviewBucket[]=[]
  let covered=0,passed=0
  for(let first=0;first<count;first+=bucketSize){
    let coverage=0,successful=0
    for(let ago=first;ago<first+bucketSize;ago++){
      if(flags[ago]!==1)coverage++
      if(!flags[ago])successful++
    }
    buckets.push({start:end-(first+bucketSize)*step,end:end-first*step,...counts(coverage,successful,bucketSize,plan.web?{slow:0}:undefined)})
    covered+=coverage
    passed+=successful
  }
  const result={target,buckets:buckets.reverse(),latest:latestFor(p,g,target,model),...counts(covered,passed,count,plan.web?{slow:0}:undefined)}
  if(rollups.size>=1250)rollups.delete(rollups.keys().next().value!)
  rollups.set(key,result)
  return result
}

function rangeOverview(runs:number[],period:Period,latest:Sample,target:Target):Overview{
  const expected=lengths[period],size=expected/bucketCounts[period],start=end-expected*step
  const buckets:OverviewBucket[]=[]
  let covered=0,passed=0,cursor=0,slowTotal=0,peak=0
  for(let at=start;at<end;at+=size*step){
    const until=at+size*step
    let coverage=0,successful=0,latencyMs=0,slow=0
    while(cursor<runs.length&&runs[cursor]<until){
      const from=runs[cursor],to=from+runs[cursor+1]*step
      const count=Math.max(0,Math.min(until,to)-Math.max(at,from))/step
      coverage+=count
      if(count&&target==="web"){
        const reading=decodeOutcome(runs[cursor+2],true,from)
        if(reading.status!=="down")successful+=count
        if(reading.status==="degraded")slow+=count
        latencyMs=Math.max(latencyMs,reading.latencyMs??0)
      }else if(successfulOutcome(runs[cursor+2]))successful+=count
      if(to>until)break
      cursor+=3
    }
    covered+=coverage
    passed+=successful
    slowTotal+=slow
    peak=Math.max(peak,latencyMs)
    buckets.push({start:at,end:until,...counts(coverage,successful,size,target==="web"?{slow,latencyMs}:undefined)})
  }
  return {target,latest,buckets,...counts(covered,passed,expected,target==="web"?{slow:slowTotal,latencyMs:peak}:undefined)}
}
export function sparseOverview(source:Sample[],period:Period,until:number,target:Target="api"):Overview{
  const count=lengths[period],size=count/bucketCounts[period]
  const start=until-count*step
  const samples=source.filter(s=>s.time>=start&&s.time<until)
  const groups=Array.from({length:bucketCounts[period]},()=>[] as Sample[])
  for(const sample of samples)groups[Math.floor((sample.time-start)/(step*size))].push(sample)
  const buckets=groups.map((items,i)=>{
    return {...summarize(items,target),start:start+i*size*step,end:start+(i+1)*size*step,expected:size}
  })
  return {...summarize(samples,target),target,expected:count,buckets,latest:samples.find(s=>s.time===until-step)??missingAt(until-step)}
}
const summaries=new Map<string,Summary>()
export function totalsFor(p:Provider,g:Group|undefined,target:Target,period:Period,model:Model|undefined){
  const path=sampleKey(p,g,target,model)
  const key=period+"/"+path
  const existing=summaries.get(key)
  if(existing)return existing
  const expected=lengths[period]
  let result:Summary
  const runs=series.get(path)
  if(mode==="live"&&!runs&&!schedules.has(path)&&!received.has(path)){
    // Avoid allocating an entire chart for each unmonitored model when
    // sorting the directory. The detailed history still renders empty bars.
    result=counts(0,0,0)
  }else if(schedules.has(path)){
    const data=overviewFor(p,g,target,period,model)
    result=counts(data.coverage,data.successful,data.expected,target==="web"?data:undefined)
  }else if(target!=="web"&&runs&&(!p.simulated||mode!=="demo")){
    let coverage=0,successful=0
    for(let i=0;i<runs.length;i+=3){
      const size=Math.max(0,Math.min(end,runs[i]+runs[i+1]*step)-Math.max(end-expected*step,runs[i]))/step
      coverage+=size
      if(successfulOutcome(runs[i+2]))successful+=size
    }
    result=counts(coverage,successful,expected)
  }else if(mode==="demo"&&p.simulated&&!received.has(path)){
    // Only touch simulated exceptions. Healthy five-minute slots need no allocations.
    const events=samplePlan(p,g,target,model).events
    let coverage=expected,successful=expected
    const visited=new Set<number>()
    for(const [from,count,kind] of events){
      if(from===0&&count>=expected&&!visited.size){
        successful=0
        if(kind==="gap")coverage=0
        break
      }
      for(let i=from;i<Math.min(expected,from+count);i++){
        if(visited.has(i))continue
        visited.add(i)
        successful--
        if(kind==="gap")coverage--
      }
    }
    result=counts(coverage,successful,expected,target==="web"?{slow:0}:undefined)
  }else{
    const data=overviewFor(p,g,target,period,model)
    result=counts(data.coverage,data.successful,data.expected,target==="web"?data:undefined)
  }
  summaries.set(key,result)
  return result
}
export function historyFor(p:Provider,g:Group|undefined,target:Target,period:Period,model:Model|undefined=g?.models[0]):History{
  const all=records(p,g,target,period,model)
  const path=sampleKey(p,g,target,model)
  const planned=monitoringSlots(path,end-lengths[period]*step,end)??(mode==="live"&&!received.has(path)?new Set<number>():undefined)
  const size=lengths[period]/bucketCounts[period]
  const buckets=Array.from({length:bucketCounts[period]},(_,i)=>{
    const range=all.slice(i*size,(i+1)*size)
    const slices=planned?range.filter(s=>planned.has(s.time)):range
    return {...summarize(slices,target),start:range[0].time,end:range.at(-1)!.time+step,slices}
  })
  // The current website slot is available before the next catalog boundary.
  // Closed slots are represented only once by snapshotMeasurements.
  const reading=currentWeb.get(path)
  if(reading){
    const last=buckets.at(-1)!
    last.slices.push(reading)
    last.end=reading.time+1
    Object.assign(last,summarize(last.slices,target))
  }
  const samples=planned?buckets.flatMap(b=>b.slices):all
  const events:Sample[][]=[]
  for(const s of samples){
    if(s.status==="normal")continue
    const prev=events.at(-1)?.at(-1)
    if(prev&&prev.note===s.note&&s.time-prev.time===step)events.at(-1)!.push(s)
    else events.push([s])
  }
  const latest=planned?latestFor(p,g,target,model):samples.at(-1)!
  return {...summarize(samples,target),period,target,buckets,latest,samples,events:events.reverse()}
}
