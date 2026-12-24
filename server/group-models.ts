import type {Model,Protocol} from "../src/data.ts"
import {selectProtocol} from "../src/endpoint.ts"
import type {Executor} from "./database.ts"
import {getServices,saveService} from "./repository.ts"

// Only catalog insertions participate. Renames, alias edits and restarts must
// not reselect a model that an operator has deliberately removed.
export async function addNewGroupModels(tx:Executor,added:Model[],actor:string){
  const ids=new Map<Protocol,string[]>()
  for(const model of added){
    const route=selectProtocol("",model.alias,model.brand)
    if(route.source!=="model")continue
    const current=ids.get(route.protocol)??[]
    current.push(model.id)
    ids.set(route.protocol,current)
  }
  if(!ids.size)return
  const sites=await tx.rows<{service_id:string}>(
    "SELECT DISTINCT service_id FROM service_groups WHERE profile LIKE ? ORDER BY service_id",['%"autoAddModels"%'])
  for(const {service_id} of sites){
    const [site]=await getServices(tx,true,service_id)
    if(!site||site.simulated)continue
    const groups=site.groups.map(group=>{
      if(!group.autoAddModels||group.modelIds.length>=80)return group
      const next=ids.get(group.protocol)?.filter(id=>!group.modelIds.includes(id))
      if(!next?.length)return group
      return {...group,modelIds:[...group.modelIds,...next].slice(0,80)}
    })
    if(groups.some((group,i)=>group!==site.groups[i]))await saveService(tx,{...site,groups},actor)
  }
}
