import {providers,groupMatcher,listingMatches,sitePath,type Provider,type Group,type Model,type Query} from "./data.ts"
import {activeLine} from "./config.ts"
import {checkFor} from "./verification.ts"
import {rankings,siteTieBreak,wilson} from "./ranking.ts"
import type {DirectoryStats} from "./community.ts"
import {defaultPeriod,totalsFor,lastApiRecord,latestFor,type Sample,type Target,type Status,type Period} from "./health.ts"

type RouteMatch={p:Provider,group:Group,model:Model}
export type SiteMatch=(RouteMatch|{p:Provider,group:undefined,model:undefined})&{placement?:"ad"|"pin"}
export type MetricOrder=""|"rate"|"verification"|"heat"|"rating"
export type CatalogQuery=Query&{target:Target,period?:Period,health:Status|"",metric:MetricOrder,reverse:boolean}
function placementOrder(a:string,b:string,priority:readonly string[]){
  const x=priority.indexOf(a),y=priority.indexOf(b)
  return (x<0?priority.length:x)-(y<0?priority.length:y)
}
export function orderDirectoryMetric<T extends {p:Provider}>(items:T[],values:Map<T,number|null>,metric:MetricOrder,reverse=false,placements:readonly string[]=[],pins:readonly string[]=[]){
  const priority=reverse?[]:[...new Set(placements)].slice(0,5).concat(pins)
  items.sort((a,b)=>{
    const x=values.get(a)??null,y=values.get(b)??null
    const tie=siteTieBreak(a.p,b.p)
    if(x===null||y===null)return Number(x===null)-Number(y===null)||tie
    const difference=reverse?x-y:y-x
    if(!reverse&&((metric==="heat"&&x>=0&&y>=0)||(metric==="verification"&&!difference))){
      return placementOrder(a.p.id,b.p.id,priority)||difference||tie
    }
    return difference||tie
  })
}
export function catalogResults(query:CatalogQuery,source=providers,stats:DirectoryStats={},now=Date.now(),includePromotions=false){
  const matches:SiteMatch[]=[]
  const matchesFor=groupMatcher(query)
  const ranked=rankings().lookup
  for(const p of source){
    const options=matchesFor(p)
    if(!options.length){
      if(!listingMatches(p,query))continue
      if(query.health&&latestFor(p,undefined,query.target).status!==query.health)continue
      matches.push({p,group:undefined,model:undefined})
      continue
    }
    const featured=ranked.get(p.id)
    const primary=featured?.group&&featured.model&&options.find(({group,models})=>group.id===featured.group?.id&&featured.model&&models.includes(featured.model))
    const row={p,group:primary?.group??options[0].group,model:primary&&featured?.model?featured.model:options[0].models[0]}
    if(query.health&&latestFor(p,row.group,query.target,row.model).status!==query.health)continue
    matches.push(row)
  }
  const pins=includePromotions?[...matches]
    .filter(({p})=>(p.pinOrder??0)>0&&!stats[p.id]?.dishonest)
    .sort((a,b)=>(a.p.pinOrder??0)-(b.p.pinOrder??0)||a.p.index-b.p.index)
    .map(({p})=>p.id):[]
  const placements=includePromotions?[...matches]
    .filter(({p})=>(p.adOrder??0)>0&&(p.adUntil??0)>now&&!stats[p.id]?.dishonest)
    .sort((a,b)=>(a.p.adOrder??0)-(b.p.adOrder??0)||a.p.index-b.p.index)
    .slice(0,5)
    .map(({p})=>p.id):[]
  if(query.metric||query.order==="heat"){
    const scores=new Map<SiteMatch,number|null>()
    for(const row of matches){
      const {p,group,model}=row
      const value=query.metric==="rating"?stats[p.id]?.rating??null:
        query.metric==="heat"||!query.metric&&query.order==="heat"?stats[p.id]?.heat??0:
        query.metric==="verification"?group&&model?checkFor(p.id,group.id,model.id,activeLine)?.score??null:null:
        totalsFor(p,group,query.target,query.period??defaultPeriod[query.target],model).uptime
      scores.set(row,value)
    }
    orderDirectoryMetric(matches,scores,query.metric||"heat",query.reverse,placements,pins)
  }else if(query.order==="recent"){
    matches.sort((a,b)=>b.p.updated.localeCompare(a.p.updated)||a.p.name.localeCompare(b.p.name,"zh-CN"))
  }else if(query.order==="newest")matches.sort((a,b)=>(b.p.listedAt??0)-(a.p.listedAt??0)||b.p.index-a.p.index)
  else if(query.order==="name")matches.sort((a,b)=>a.p.name.localeCompare(b.p.name,"zh-CN"))
  else{
    // Display preferences are intentionally separate from leaderboard scores.
    const scores=new Map(matches.map(({p})=>{
      const entry=ranked.get(p.id)
      const web=totalsFor(p,undefined,"web","week",undefined)
      const current=latestFor(p,undefined,"web")
      return [p.id,[
        entry?.rank||Number.MAX_SAFE_INTEGER,
        -(entry?.verification??0),
        -(entry?.availability??0),
        -(entry?.metrics.coverage??0),
        current.status==="normal"?0:current.status==="degraded"?1:current.status==="unknown"?2:3,
        -wilson(web.qualified,web.coverage),
        -Number(p.groups.some(g=>g.ratio!==null&&g.models.length>0)),
        -Number(p.models.length>0),
        -Number(!!p.logoId)
      ]]
    }))
    const priority=placements.concat(pins)
    matches.sort(({p:a},{p:b})=>{
      const penalty=Number(!!stats[a.id]?.dishonest)-Number(!!stats[b.id]?.dishonest)
      if(penalty)return penalty
      const preference=placementOrder(a.id,b.id,priority)
      if(preference)return preference
      const x=scores.get(a.id)!,y=scores.get(b.id)!
      for(let i=0;i<x.length;i++)if(x[i]!==y[i])return x[i]-y[i]
      return siteTieBreak(a,b)
    })
  }
  const eligible=!query.reverse&&(query.metric==="verification"||query.metric==="heat"||!query.metric&&(query.order==="default"||query.order==="heat"))
  if(eligible)for(const item of matches){
    if(query.metric==="verification"&&(!item.group||!item.model||!checkFor(item.p.id,item.group.id,item.model.id,activeLine)))continue
    if(placements.includes(item.p.id))item.placement="ad"
    else if(pins.includes(item.p.id))item.placement="pin"
  }
  return matches
}
export type ReportRow=RouteMatch&{record:Sample}
export function* reportResults(query:Query&{health:Status|""},source=providers):Generator<ReportRow>{
  const matchesFor=groupMatcher(query,true)
  for(const p of source){
    for(const {group,models} of matchesFor(p)){
      for(const model of models){
        const record=lastApiRecord(p,group,model)
        if(record&&record.status!=="unknown"&&(!query.health||record.status===query.health))yield {p,group,model,record}
      }
    }
  }
}
export function reportPath({p,group,model}:RouteMatch){
  return "report/"+p.id+"?group="+group.id+"&probe="+model.id
}
export function monitorPath(p:Provider,g:Group|undefined,target:Target,period?:Period,bucket=-1,model:Model|undefined=g?.models[0]){
  const range=period?"&period="+period:""
  if(!g)return "site/"+p.id+"?target=web"+range+"&section=checks"+(bucket>=0?"&hour="+bucket:"")
  // A sample belongs to the exact route measured, even when today's
  // configuration guide recommends a different protocol for that model.
  const path=target==="api"&&bucket>=0&&model?
    "site/"+p.id+"?group="+g.id+"&probe="+model.id:sitePath(p,g,model)
  return path+"&target="+target+range+(bucket>=0?"&section=checks&hour="+bucket:"")
}

export const pageSizes = [20,50,100]
export function paginate<T>(items:T[],requested:number,size:number){
  const total=items.length
  const pages=Math.max(1,Math.ceil(total/size))
  const page=Math.min(pages,Math.max(1,requested))
  const first=(page-1)*size
  return {total,pages,page,size,first,rows:items.slice(first,first+size)}
}
export type PageInfo=Omit<ReturnType<typeof paginate>,"rows">
export function pageSteps(page:number, pages:number) {
  const count=Math.min(5,pages)
  const start=Math.max(1,Math.min(pages-count+1,page-2))
  const steps=Array.from({length:count},(_,i)=>start+i)
  if(start>1)steps.unshift(1,...(start>2?[0]:[]))
  if(steps.at(-1)!<pages)steps.push(...(steps.at(-1)!<pages-1?[0]:[]),pages)
  return steps
}
