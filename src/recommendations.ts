import {familiesAt,providers,type Model,type Provider} from "./data.ts"

function sharedFraction(a:Set<string>,b:Set<string>){
  const shared=[...a].filter(value=>b.has(value))
  return {shared,ratio:shared.length/Math.max(1,a.size+b.size-shared.length)}
}

// Suggestions explain an overlap, independent of ads, reviews, visits and leaderboard scores.
export function relatedProviders(current:Provider,selected?:Model,source=providers){
  const ownModels=new Set(current.models.map(m=>m.id))
  const brands=new Set(familiesAt(current).map(m=>m.brand))
  const topics=new Set(current.topics)
  const ownHost=current.domain.replace(/^www\./,"")
  const candidates=source.flatMap(provider=>{
    if(provider.id===current.id||provider.domain.replace(/^www\./,"")===ownHost)return []
    if(!current.simulated&&provider.simulated)return []
    const target=selected&&provider.models.find(m=>m.id===selected.id)
    const models=sharedFraction(ownModels,new Set(provider.models.map(m=>m.id)))
    const vendors=sharedFraction(brands,new Set(familiesAt(provider).map(m=>m.brand)))
    const scenes=sharedFraction(topics,new Set(provider.topics))
    const sharedScene=scenes.shared.find(t=>t!=="综合接入")
    if(!models.shared.length&&!vendors.shared.length&&!scenes.shared.length)return []
    const model=target??provider.models.find(m=>ownModels.has(m.id))
    const group=model&&provider.groups.find(g=>g.models.includes(model))
    const family=familiesAt(provider).find(m=>brands.has(m.brand))
    const reason=model?.name??sharedScene??family?.family??scenes.shared[0]
    const relevance=(target?3:0)+models.ratio*2+vendors.ratio+scenes.ratio+(sharedScene?.length?0.35:0)
    return [{provider,reason,group,model,relevance}]
  })
  candidates.sort((a,b)=>b.relevance-a.relevance||a.provider.name.localeCompare(b.provider.name,"zh-CN")||a.provider.id.localeCompare(b.provider.id))
  const hosts=new Set<string>()
  return candidates.filter(({provider})=>{
    const host=provider.domain.replace(/^www\./,"")
    if(hosts.has(host))return false
    hosts.add(host)
    return true
  }).slice(0,4)
}
