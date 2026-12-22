import {savingsPercent,validRechargeRatio} from "./commerce.ts"
import type {Provider,Model} from "./data.ts"

export type PriceRow={name:string,model?:Model,group:string,groupId?:string,ratio:number|null}
export type MarketComparison={peers:number,cheaper:string[],saving?:number}

export function priceRows(site:Provider,models:Model[]):PriceRow[]{
  const current=site.groups.flatMap(group=>group.models.map(model=>({name:model.name,model,group:group.name,groupId:group.id,ratio:group.ratio})))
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
export function newestPrices(rows:PriceRow[]){
  const vendors=new Map<string,number>()
  const entries=rows.map(row=>{
    const brand=row.model?.vendor??""
    if(!vendors.has(brand))vendors.set(brand,vendors.size)
    return {row,brand,release:row.model?.releasedOn??"",version:modelVersion(row.name)}
  })
  return entries.sort((a,b)=>{
    const release=b.release.localeCompare(a.release)
    if(release)return release
    if(a.brand!==b.brand)return Number(!a.brand)-Number(!b.brand)||vendors.get(a.brand)!-vendors.get(b.brand)!
    for(let i=0;i<3;i++)if(a.version[i]!==b.version[i])return b.version[i]-a.version[i]
    return orderNames.compare(a.row.name,b.row.name)||orderNames.compare(a.row.group,b.row.group)
  }).map(item=>item.row)
}
function median(values:number[]){
  if(!values.length)return
  const sorted=[...values].sort((a,b)=>a-b),mid=sorted.length>>1
  return sorted.length%2?sorted[mid]:(sorted[mid-1]+sorted[mid])/2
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
      let peers=byModel.get(model.id)
      if(!peers)byModel.set(model.id,peers=new Map())
      const amount=rate*ratio
      if(Number.isFinite(amount))peers.set(peer.id,Math.min(amount,peers.get(peer.id)??Infinity))
    }
  }
  return (row:PriceRow):MarketComparison|undefined=>{
    const {model,ratio}=row
    if(!model?.price||model.price.input+model.price.output<=0||ratio===null||!Number.isFinite(ratio)||ratio<0)return
    const peers=byModel.get(model.id)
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
