import {savingsPercent,validRechargeRatio} from "./commerce.ts"
import {publishedGroups,type Provider,type Group,type Model} from "./data.ts"
import {preferredProtocol} from "./endpoint.ts"
import {modelReleaseDate} from "./model-releases.ts"

export type PriceRow={name:string,model?:Model,group:string,groupId?:string,ratio:number|null}
export type MarketComparison={peers:number,cheaper:string[],saving?:number}

// A model listed on several protocols is one offer. Preserve the selected
// protocol when possible, otherwise prefer the model's native endpoint.
export function planModels(routes:Group[],selected?:Group){
  const offers=new Map<string,{model:Model,group:Group}>()
  for(const group of routes)for(const model of group.models){
    const current=offers.get(model.id)
    if(!current||group===selected||current.group!==selected&&group.protocol===preferredProtocol(model.brand))
      offers.set(model.id,{model,group})
  }
  return [...offers.values()]
}

export function priceRows(site:Provider,models:Model[]):PriceRow[]{
  const current=publishedGroups(site.groups).flatMap(routes=>planModels(routes).map(({model,group})=>({
    name:model.name,model,group:routes[0].name,groupId:group.id,ratio:group.ratio
  })))
  if(current.length)return current
  return site.listing?.plans.flatMap(plan=>[...new Set(plan.models)].map(name=>{
    const key=name.toLowerCase().trim()
    const matches=models.filter(m=>m.name.toLowerCase()===key||m.alias.toLowerCase()===key)
    return {name,model:matches.length===1?matches[0]:undefined,group:plan.name,ratio:plan.ratio}
  }))??[]
}
// Group prices for the same model together. Dates refer to the model, never to a price edit.
const orderNames=new Intl.Collator("en",{numeric:true,sensitivity:"base"})
function modelVersion(name:string){
  const parts=name.replace(/\b20\d{6}\b/g,"").match(/\d+(?:[.-]\d+)*/)?.[0].split(/[.-]/).map(Number)??[]
  return [parts[0]??0,parts[1]??0,parts[2]??0]
}
export function newestModels<T>(items:T[],modelFor:(item:T)=>Pick<Model,"name"|"releasedOn"|"vendor"|"alias"|"brand">,tieBreak?:(left:T,right:T)=>number){
  const vendors=new Map<string,number>()
  const entries=items.map(row=>{
    const model=modelFor(row)
    const {vendor:brand,name}=model
    if(!vendors.has(brand))vendors.set(brand,vendors.size)
    return {row,brand,name,release:modelReleaseDate(model)??"",version:modelVersion(name)}
  })
  return entries.sort((a,b)=>{
    const release=b.release.localeCompare(a.release)
    if(release)return release
    if(a.brand!==b.brand)return Number(!a.brand)-Number(!b.brand)||vendors.get(a.brand)!-vendors.get(b.brand)!
    for(let i=0;i<3;i++)if(a.version[i]!==b.version[i])return b.version[i]-a.version[i]
    return orderNames.compare(a.name,b.name)||tieBreak?.(a.row,b.row)||0
  }).map(item=>item.row)
}
export function newestPrices(rows:PriceRow[]){
  return newestModels(rows,row=>({name:row.name,vendor:row.model?.vendor??"",releasedOn:row.model?.releasedOn,brand:row.model?.brand??"",alias:row.model?.alias??""}),
    (a,b)=>orderNames.compare(a.group,b.group))
}
function median(values:number[]){
  if(!values.length)return
  const sorted=[...values].sort((a,b)=>a-b),mid=sorted.length>>1
  return sorted.length%2?sorted[mid]:(sorted[mid-1]+sorted[mid])/2
}

// Use the advertised multiplier before currency and top-up conversions.
// The gaps are intentional. Those channels have no comparable Claude tier.
function comparisonKey(model:Model,ratio:number){
  if(model.brand!=="claude"&&model.brand!=="anthropic")return model.id
  if(ratio>=.01&&ratio<=.5)return model.id+"/low"
  if(ratio>=.75&&ratio<=1.4)return model.id+"/standard"
  if(ratio>=1.8&&ratio<=3)return model.id+"/high"
}

// All listings for one model use the same base rates for input and output.
// Comparing their exact factors avoids rounding prices or assuming a token mix.
export function peerPrices(site:Provider,providers:Provider[],models:Model[],rates:Record<string,number>,credit?:number){
  const byModel=new Map<string,Map<string,number>>()
  for(const peer of providers){
    if(peer.id===site.id||peer.domain===site.domain||peer.simulated)continue
    const rate=credit===undefined?1:peer.commerce?.rechargeRatio??rates[peer.id]
    if(!validRechargeRatio(rate))continue
    for(const {model,ratio} of priceRows(peer,models)){
      if(!model?.price||model.price.input+model.price.output<=0||ratio===null||!Number.isFinite(ratio)||ratio<0)continue
      const key=comparisonKey(model,ratio)
      if(!key)continue
      let peers=byModel.get(key)
      if(!peers)byModel.set(key,peers=new Map())
      const amount=rate*ratio
      if(Number.isFinite(amount))peers.set(peer.id,Math.min(amount,peers.get(peer.id)??Infinity))
    }
  }
  return (row:PriceRow):MarketComparison|undefined=>{
    const {model,ratio}=row
    if(!model?.price||model.price.input+model.price.output<=0||ratio===null||!Number.isFinite(ratio)||ratio<0)return
    const key=comparisonKey(model,ratio)
    const peers=key?byModel.get(key):undefined
    if(!peers?.size)return
    const amount=ratio*(credit??1)
    if(!Number.isFinite(amount))return
    const cheaper=[...peers].filter(([,value])=>value-amount>Number.EPSILON*Math.max(1,value,amount)*4).map(([id])=>id)
    return {peers:peers.size,cheaper,saving:savingsPercent(median([...peers.values()]),amount)}
  }
}
export function marketSummary(results:(MarketComparison|undefined)[]){
  const compared=results.filter((r):r is MarketComparison=>!!r)
  const below=compared.filter(r=>r.cheaper.length)
  const savings=compared.flatMap(row=>row.saving===undefined?[]:[row.saving])
  const middle=median(savings)
  return {compared:compared.length,lower:below.length,peers:new Set(below.flatMap(r=>r.cheaper)).size,
    saving:middle===undefined?undefined:Math.round(middle*100)/100}
}
