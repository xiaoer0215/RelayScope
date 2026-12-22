import type {Executor} from "./database.ts"
import {validRechargeRatio,type PriceTerms} from "../src/commerce.ts"
import {createPriceLookup} from "./price-terms.ts"
import type {ServiceRecord} from "../src/contracts.ts"
import {recordPublicRate} from "./directory-cache.ts"
export {recordPublicRate} from "./directory-cache.ts"

const hour=3600000
const lookup=createPriceLookup()

// Detail pages and market comparisons use the same domain and expiry rules.
// Returning a cached quote never extends the age of the actual observation.
export async function sitePriceTerms(tx:Executor,site:ServiceRecord,demo:boolean,read=lookup,now=Date.now):Promise<PriceTerms>{
  if(demo||site.simulated||site.platform!=="New API"||validRechargeRatio(site.commerce?.rechargeRatio))return read(site,demo)
  const time=now()
  const [saved]=await tx.rows<{price:number,checked_at:number}>(
    "SELECT price,checked_at FROM public_recharge_rates WHERE service_id=? AND domain=? AND checked_at BETWEEN ? AND ?",
    [site.id,site.domain,time-24*hour,time])
  // The directory refresh has already requested the public configuration.
  // While its quote is fresh the detail page only needs the shared FX quote.
  const fresh=!!saved&&validRechargeRatio(saved.price)&&Number(saved.checked_at)>=time-6*hour
  const terms=await read(site,demo,fresh)
  if(saved&&validRechargeRatio(saved.price)&&saved.checked_at>=(terms.rechargeCheckedAt??0)){
    return {...terms,source:"public",rechargeRatio:saved.price,rechargeCheckedAt:saved.checked_at}
  }
  if(terms.source==="public"&&terms.rechargeCheckedAt!==undefined&&validRechargeRatio(terms.rechargeRatio)){
    await recordPublicRate(tx,site.id,site.domain,terms.rechargeRatio,terms.rechargeCheckedAt)
  }
  return terms
}

export async function marketRates(tx:Executor,now=Date.now()){
  const rows=await tx.rows<{service_id:string,price:number,profile:string}>(
    "SELECT s.service_id,s.profile,r.price FROM services s LEFT JOIN public_recharge_rates r ON r.service_id=s.service_id AND s.domain=r.domain AND r.checked_at BETWEEN ? AND ? WHERE s.active=1",[now-24*hour,now])
  const rates:Record<string,number>=Object.create(null)
  for(const row of rows){
    const p=JSON.parse(row.profile) as ServiceRecord
    if(p.simulated)continue
    const value=p.commerce?.rechargeRatio??(p.platform==="New API"?row.price:undefined)
    if(validRechargeRatio(value))rates[row.service_id]=value
  }
  return rates
}


