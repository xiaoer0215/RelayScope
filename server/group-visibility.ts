import type {ServiceRecord,GroupRecord} from "../src/contracts.ts"
import type {Model} from "../src/data.ts"
import type {Executor} from "./database.ts"
import {discoveredGroupId} from "./directory-identifiers.ts"
import {publicProfileText} from "./public-profile-text.ts"

// Hide presentation only. Discovery, operator edits and authorized schedules
// must keep the complete routing configuration and its existing history.
export function planRoutes(routes:GroupRecord[],includeHidden=false){
  const visible=routes.filter(g=>includeHidden||!g.hidden)
  // Only associate routes from the same upstream group. A manually repriced
  // channel is a separate offer, even when it still has a generated name.
  return visible.map(g=>{
    if(!g.name.endsWith(" · "+g.protocol)||!g.id.startsWith("grp-"))return g
    const base=routes.find(b=>b!==g&&b.protocol!==g.protocol&&b.name.slice(0,18)+" · "+g.protocol===g.name&&
      discoveredGroupId(b.name,b.protocol)===b.id&&discoveredGroupId(b.name,g.protocol)===g.id)
    if(!base)return g
    const sameTerms=(b:GroupRecord)=>b.ratio===g.ratio&&b.use===g.use&&b.rpm===g.rpm&&b.concurrency===g.concurrency
    const primary=(includeHidden||!base.hidden)&&sameTerms(base)?base:visible.find(b=>sameTerms(b)&&
      b.name===base.name.slice(0,18)+" · "+b.protocol&&discoveredGroupId(base.name,b.protocol)===b.id)
    return {...g,name:base.name,planId:primary?.id??g.id}
  })
}
export function publicService(site:ServiceRecord,models:Model[]):ServiceRecord{
  const summary=publicProfileText(site.summary)
  const profile={...site,summary,intro:publicProfileText(site.intro)||summary,topics:site.topics.filter(publicProfileText)}
  if(!site.groups.length)return profile
  const groups=planRoutes(site.groups)
  if(!site.listing)return {...profile,groups}
  // Once a site has routes, its imported plans are for operator review only.
  // Hiding every current route must not bring the historical list back.
  const ids=new Set(groups.flatMap(g=>g.modelIds))
  const brands=[...new Set(models.filter(m=>ids.has(m.id)).map(m=>m.brand))]
  return {...profile,groups,listing:{...site.listing,plans:[],brands,modelIds:[...ids]}}
}

export function routeVisible(profile:string,model:string){
  const group=JSON.parse(profile) as GroupRecord
  return !group.hidden&&group.modelIds.includes(model)
}

export async function publicGroupIndex(tx:Executor,service?:string){
  const rows=await tx.rows<{service_id:string,group_id:string,profile:string}>(
    "SELECT service_id,group_id,profile FROM service_groups"+(service?" WHERE service_id=?":""),service?[service]:[])
  const routes=new Map(rows.map(row=>[row.service_id+"/"+row.group_id,row.profile]))
  return (site:string,group:string,model?:string)=>{
    const profile=routes.get(site+"/"+group)
    return !!profile&&!!model&&routeVisible(profile,model)
  }
}
