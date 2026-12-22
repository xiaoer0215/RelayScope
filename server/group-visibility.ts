import type {ServiceRecord,GroupRecord} from "../src/contracts.ts"
import type {Model} from "../src/data.ts"
import type {Executor} from "./database.ts"
import {discoveredGroupId} from "./directory-identifiers.ts"

// Hide presentation only. Discovery, operator edits and authorized schedules
// must keep the complete routing configuration and its existing history.
export function publicService(site:ServiceRecord,models:Model[]):ServiceRecord{
  if(!site.groups.length)return site
  const visible=site.groups.filter(g=>!g.hidden)
  // Only join protocol routes generated from exactly the same public name.
  // A look-alike or a manually repriced channel remains a separate plan.
  const groups=visible.map(g=>{
    if(!g.name.endsWith(" · "+g.protocol)||!g.id.startsWith("grp-"))return g
    const base=visible.find(b=>b!==g&&b.protocol!==g.protocol&&b.name.slice(0,18)+" · "+g.protocol===g.name&&
      b.ratio===g.ratio&&b.use===g.use&&b.rpm===g.rpm&&b.concurrency===g.concurrency&&
      discoveredGroupId(b.name,b.protocol)===b.id&&discoveredGroupId(b.name,g.protocol)===g.id)
    return base?{...g,planId:base.id}:g
  })
  if(!site.listing)return {...site,groups}
  // Once a site has routes, its imported plans are for operator review only.
  // Hiding every current route must not bring the historical list back.
  const ids=new Set(groups.flatMap(g=>g.modelIds))
  const brands=[...new Set(models.filter(m=>ids.has(m.id)).map(m=>m.brand))]
  return {...site,groups,listing:{...site.listing,plans:[],brands,modelIds:[...ids]}}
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
