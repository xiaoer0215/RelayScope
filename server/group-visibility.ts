import type {ServiceRecord,GroupRecord} from "../src/contracts.ts"
import type {Model} from "../src/data.ts"
import type {Executor} from "./database.ts"

// Hide presentation only. Discovery, operator edits and authorized schedules
// must keep the complete routing configuration and its existing history.
export function publicService(site:ServiceRecord,models:Model[]):ServiceRecord{
  const hidden=site.groups.filter(g=>g.hidden)
  if(!hidden.length)return site
  const groups=site.groups.filter(g=>!g.hidden)
  if(!site.listing)return {...site,groups}
  const plans=site.listing.plans.filter(p=>!hidden.some(g=>g.id===p.groupId||g.name===p.name))
  const ids=new Set(groups.flatMap(g=>g.modelIds))
  const declared=new Set(plans.flatMap(p=>p.models.map(name=>name.toLowerCase())))
  for(const m of models)if(declared.has(m.alias.toLowerCase())||declared.has(m.name.toLowerCase()))ids.add(m.id)
  const brands=[...new Set(models.filter(m=>ids.has(m.id)).map(m=>m.brand))]
  return {...site,groups,listing:{...site.listing,plans,brands,modelIds:[...ids]}}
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
