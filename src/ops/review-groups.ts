import type {Detection} from "../community.ts"
import type {GroupRecord,SuggestedGroup} from "../contracts.ts"
import type {Model,Protocol} from "../data.ts"
import type {Suite} from "../verification.ts"
import {modelLookup} from "../model-lookup.ts"

export type ReviewGroup=Omit<GroupRecord,"protocol">&{protocol:Protocol|""}

export function reviewCandidates(profile:Detection,models:Model[],suites:Suite[]){
  const incomplete=profile.accountRead?.unlinked??[]
  if(!incomplete.length)return []
  const lookup=modelLookup(models,new Map(suites.flatMap(suite=>
    (suite.aliases??[]).map(alias=>[alias,suite.model] as const))))
  const known=new Set(models.map(model=>model.id))
  const names=new Set(profile.groups?.map(group=>group.name))
  return incomplete.map(group=>{
    const modelIds=new Set<string>()
    for(const alias of group.models){
      const id=lookup(alias)
      if(id&&known.has(id))modelIds.add(id)
    }
    let name=group.name.slice(0,32)
    for(let i=2;names.has(name);i++){
      const suffix=" ("+i+")"
      name=group.name.slice(0,32-suffix.length)+suffix
    }
    names.add(name)
    return {name,use:group.name,ratio:group.ratio,protocol:group.protocol??"",autoAddModels:true,
      concurrency:null,rpm:null,modelIds:[...modelIds].slice(0,80)} satisfies Omit<ReviewGroup,"id">
  })
}

export function nextGroupId(groups:ReviewGroup[]){
  let i=1
  while(groups.some(group=>group.id==="g"+i))i++
  return "g"+i
}

export function manualGroup(id:string,name=""):ReviewGroup{
  return {id,name,use:name,protocol:"",ratio:null,modelIds:[],concurrency:null,rpm:null,autoAddModels:true}
}

export function reviewGroups(profile:Detection,models:Model[],suites:Suite[],suggestions:SuggestedGroup[]=[],tokenGroup=""){
  const known=new Set(models.map(m=>m.id))
  const proposed=new Map(suggestions.map(g=>[g.name,g]))
  const result:ReviewGroup[]=profile.groups.map(g=>{
    const declared=proposed.get(g.name)
    return {...g,modelIds:g.modelIds.filter(id=>known.has(id)),
      ...declared?.protocol===g.protocol&&{autoAddModels:declared.autoAddModels}}
  })
  for(const group of reviewCandidates(profile,models,suites)){
    const manual=proposed.get(group.name)
    proposed.delete(group.name)
    result.push({...group,id:nextGroupId(result),...manual&&{
      protocol:group.protocol||manual.protocol,ratio:group.ratio??manual.ratio,autoAddModels:manual.autoAddModels,
      modelIds:manual.modelIds.filter(id=>known.has(id))
    }})
  }
  for(const group of proposed.values()){
    if(!result.some(g=>g.name===group.name))result.push({...manualGroup(nextGroupId(result)),...group,use:group.name,modelIds:group.modelIds.filter(id=>known.has(id))})
  }
  return result.length?result:[manualGroup("g1",tokenGroup)]
}

// A reread can promote an incomplete group to a discovered route and change
// its ID. Preserve edits field by field so a price edit still accepts new IDs.
export function mergeGroupEdits(before:ReviewGroup[],edited:ReviewGroup[],incoming:ReviewGroup[]){
  const remaining=incoming.slice()
  const result:ReviewGroup[]=[]
  for(const current of edited){
    const prior=before.find(g=>g.id===current.id)
    const i=remaining.findIndex(g=>g.name===(prior?.name||current.name)||g.id.startsWith("grp-")&&g.id===current.id)
    if(i<0){
      if(!prior||JSON.stringify(current)!==JSON.stringify(prior))result.push(current)
      continue
    }
    const [next]=remaining.splice(i,1)
    if(!prior){result.push(current);continue}
    const merged={...next}
    for(const field of Object.keys(current) as (keyof ReviewGroup)[]){
      if(JSON.stringify(current[field])!==JSON.stringify(prior[field]))Object.assign(merged,{[field]:current[field]})
    }
    result.push(merged)
  }
  for(const group of remaining){
    if(before.some(g=>g.name===group.name&&!edited.some(e=>e.id===g.id)))continue
    if(group.name||!result.length)result.push(group)
  }
  const used:ReviewGroup[]=[]
  for(const group of result)used.push(used.some(g=>g.id===group.id)?{...group,id:nextGroupId(used)}:group)
  return used
}
