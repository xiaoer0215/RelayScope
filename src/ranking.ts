import {providers,type Provider,type Group,type Model} from "./data.ts"
import {activeLine,settings,type Weights} from "./config.ts"
import {counts,totalsFor,monitorRevision,type Period,type Summary} from "./health.ts"
import {checkFor,checkRevision,type CheckBrief} from "./verification.ts"

export const boards={total:"综合排名",verification:"验真通过榜",availability:"稳定性榜"}
export type Board=keyof typeof boards
export function normalizeRankingPeriod(period:Period):Period{
  return period==="day"?"week":period
}
type Metrics=Pick<Summary,"expected"|"coverage"|"successful"|"uptime">
type SiteEvidence={p:Provider,group:Group|undefined,model:Model|undefined,metrics:Metrics,report?:CheckBrief,count:number,passed:number,targets:number,verifiedModels:number}
export type RankedSite=SiteEvidence&{rank:number}&ReturnType<typeof assessSite>

// Use the public hostname to break equal evidence without favouring older IDs.
function domainKey(domain:string){
  let hash=2166136261
  for(const c of domain)hash=Math.imul(hash^c.charCodeAt(0),16777619)
  return hash>>>0
}
export function siteTieBreak(a:Provider,b:Provider){
  // Keep equal-score rows stable across refreshes and pagination.
  return domainKey(a.domain)-domainKey(b.domain)||a.domain.localeCompare(b.domain)
}
export function wilson(passed:number,total:number){
  if(!total)return 0
  const z=1.96,p=passed/total
  return Math.max(0,(p+z*z/(2*total)-z*Math.sqrt((p*(1-p)+z*z/(4*total))/total))/(1+z*z/total))
}
export function assessSite(data:Pick<SiteEvidence,"metrics"|"count"|"passed"|"report">,w:Weights,board:Board){
  const {metrics:{expected,coverage,successful},report,count,passed}=data
  const availability=wilson(successful,coverage)
  const verification=wilson(passed,count)
  const unverified=!report?"暂无公开验真":report.activeSuite===false?"方案已更新":!count?"时段内未验真":
    report.verdict!=="consistent"?"最近验真未通过":count<w.minChecks?"验真不足 "+w.minChecks+" 次":""
  const missing=!coverage?"暂无监测样本":coverage*100<expected*w.coverage?"采样覆盖不足":!successful?"无成功请求":""
  const reason=board==="verification"?unverified:board==="total"?unverified||missing:missing
  const total=availability*w.availability+verification*w.verification
  const value=board==="total"?total:board==="availability"?100*availability:100*verification
  return {score:reason?null:value,availability,verification,reason}
}

function collect(p:Provider,period:Period):SiteEvidence{
  let coverage=0,successful=0,expected=0,targets=0,count=0,passed=0
  let report:CheckBrief|undefined,previous:CheckBrief|undefined
  let group=p.groups.at(0),model=group?.models[0]
  const verified=new Set<string>()
  for(const g of p.groups)for(const m of g.models){
    const sample=totalsFor(p,g,"api",period,m)
    if(sample.coverage){
      if(!targets&&!report){group=g;model=m}
      targets++
      coverage+=sample.coverage
      successful+=sample.successful
      expected+=sample.expected
    }
    const entry=checkFor(p.id,g.id,m.id,activeLine)
    if(!entry||entry.private||!entry.published||entry.custom||entry.origin==="user")continue
    if(!previous||entry.testedAt>previous.testedAt)previous=entry
    const history=entry.history?.[period]
    if(entry.activeSuite===false||!history?.count)continue
    count+=history.count
    passed+=history.passed
    verified.add(m.id)
    if(!report||entry.testedAt>report.testedAt||entry.testedAt===report.testedAt&&entry.id>report.id){
      report=entry
      group=g
      model=m
    }
  }
  return {p,group,model,report:report??previous,metrics:counts(coverage,successful,expected),count,passed,targets,verifiedModels:verified.size}
}
let revision=""
const evidence=new Map<Period,SiteEvidence[]>()
const cache=new Map<string,{list:RankedSite[],eligible:number,lookup:Map<string,RankedSite>}>()
export function rankings(period:Period="week",board:Board="total"){
  period=normalizeRankingPeriod(period)
  const current=[activeLine,checkRevision,monitorRevision,JSON.stringify(settings.weights)].join("/")
  if(revision!==current){
    revision=current
    cache.clear()
    evidence.clear()
  }
  const key=period+"/"+board
  const cached=cache.get(key)
  if(cached)return cached
  if(!evidence.has(period))evidence.set(period,providers.map(p=>collect(p,period)))
  const list:RankedSite[]=evidence.get(period)!.map(row=>({...row,...assessSite(row,settings.weights,board),rank:0}))
  list.sort((a,b)=>{
    const difference=a.score===null||b.score===null?Number(a.score===null)-Number(b.score===null):b.score-a.score
    return difference||(board==="availability"?0:b.count-a.count||(b.report?.score??-1)-(a.report?.score??-1))||b.metrics.coverage-a.metrics.coverage||siteTieBreak(a.p,b.p)
  })
  let eligible=0
  for(const row of list)if(row.score!==null)row.rank=++eligible
  const result={list,eligible,lookup:new Map(list.map(row=>[row.p.id,row]))}
  cache.set(key,result)
  return result
}
