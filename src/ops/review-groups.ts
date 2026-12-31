import type {Detection} from "../community.ts"
import type {GroupRecord,SuggestedGroup} from "../contracts.ts"
import type {Model,Protocol} from "../data.ts"
import type {Suite} from "../verification.ts"
import {modelLookup} from "../model-lookup.ts"
import type {VendorCatalogGroup} from "../api-catalog.ts"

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

export type VendorGroupSuggestion={name:string,protocol:VendorCatalogGroup["protocol"],modelIds:string[]}

export function applyVendorGroupSuggestions(groups:ReviewGroup[],suggestions:VendorGroupSuggestion[],previous:VendorCatalogGroup[]=[]){
  const next=groups.filter(group=>group.name||group.modelIds.length||group.use||group.ratio!==null||
    group.concurrency!==null||group.rpm!==null||group.hidden)
  const routes:VendorCatalogGroup[]=previous.filter(route=>next.some(group=>group.id===route.groupId&&group.protocol===route.protocol))
  const created:ReviewGroup[]=[]
  let added=0,limited=false
  for(const suggestion of suggestions){
    const prior=routes.find(route=>route.protocol===suggestion.protocol&&
      (route.name===suggestion.name||suggestion.name==="OpenAI Chat"&&route.name==="OpenAI"))
    const index=prior?next.findIndex(group=>group.id===prior.groupId&&group.protocol===suggestion.protocol):
      next.findIndex(group=>group.name===suggestion.name&&group.protocol===suggestion.protocol)
    if(index>=0){
      const current=next[index]
      const all=new Set([...current.modelIds,...suggestion.modelIds])
      const merged={modelIds:[...all].slice(0,80),limited:all.size>80}
      added+=merged.modelIds.length-current.modelIds.length
      limited||=merged.limited
      next[index]={...current,...prior&&current.name===prior.name&&prior.name!==suggestion.name&&{
        name:suggestion.name,...current.use===current.name&&{use:suggestion.name}
      },modelIds:merged.modelIds,catalogAutoGroup:merged.modelIds.length?undefined:true}
      if(prior){
        const routeIndex=routes.findIndex(route=>route.groupId===prior.groupId)
        routes[routeIndex]={...prior,name:suggestion.name}
      }
      if(!routes.some(route=>route.groupId===current.id))routes.push({groupId:current.id,name:suggestion.name,protocol:suggestion.protocol})
      continue
    }
    if(next.length>=40){limited=true;continue}
    let name=suggestion.name
    for(let suffix=2;next.some(group=>group.name===name);suffix++){
      const ending=" ("+suffix+")"
      name=suggestion.name.slice(0,32-ending.length)+ending
    }
    const modelIds=suggestion.modelIds.slice(0,80)
    const group={...manualGroup(nextGroupId(next),name),protocol:suggestion.protocol,
      modelIds,autoAddModels:false,catalogAutoGroup:!modelIds.length}
    next.push(group)
    created.push(group)
    added+=group.modelIds.length
    if(!routes.some(route=>route.groupId===group.id))routes.push({groupId:group.id,name:suggestion.name,protocol:suggestion.protocol})
    limited||=suggestion.modelIds.length>80
  }
  return {groups:next,routes,created,added,limited}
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
