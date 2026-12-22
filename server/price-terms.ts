import {z} from "zod"
import type {ServiceRecord} from "../src/contracts.ts"
import {exchangeSnapshot,validRechargeRatio,type Exchange,type PriceTerms} from "../src/commerce.ts"
import {readPublic} from "./detect.ts"
import {publicRechargeRatio} from "./public-metadata.ts"
import {publicHost} from "./network.ts"
import {AppError} from "./validation.ts"

const exchangeReply=z.object({
  base:z.literal("USD"),amount:z.literal(1),date:z.iso.date(),
  rates:z.object({CNY:z.number().min(0.1).max(100)})
})

async function readQuote(domain:string,path:string):Promise<unknown>{
  const signal=AbortSignal.timeout(5500)
  try{
    const host=await publicHost(domain,signal)
    const bytes=await readPublic(host,path,signal,path==="/api/status"?384000:4096)
    return bytes?JSON.parse(bytes.toString("utf8")):undefined
  }catch(error){
    if(error instanceof SyntaxError||error instanceof AppError||signal.aborted)return
    throw error
  }
}

type ListedSite=Pick<ServiceRecord,"domain"|"platform"|"commerce"|"simulated">
type FxResult=Pick<PriceTerms,"exchange"|"exchangeFallback">
type Cached<T>={until:number,result:Promise<T>}
export function createPriceLookup(read=readQuote,now=Date.now){
  const publicPrices=new Map<string,Cached<{rechargeRatio:number,rechargeCheckedAt:number}|undefined>>()
  let latest:Exchange=exchangeSnapshot,fx:Cached<FxResult>|undefined
  function exchange(){
    if(fx&&now()<fx.until)return fx.result
    const result=read("api.frankfurter.dev","/v1/latest?base=USD&symbols=CNY").then(body=>{
      const {data}=exchangeReply.safeParse(body)
      const valid=!!data&&data.date>=latest.date&&data.date<=new Date(now()).toISOString().slice(0,10)
      if(valid)latest={cnyPerUsd:data.rates.CNY,date:data.date}
      else if(fx)fx.until=now()+5*60000
      return {exchange:latest,exchangeFallback:!valid}
    }).catch(error=>{fx=undefined;throw error})
    fx={result,until:now()+6*3600000}
    return result
  }
  function publishedPrice(domain:string){
    const cached=publicPrices.get(domain)
    if(cached&&now()<cached.until)return cached.result
    if(publicPrices.size>=2048)publicPrices.delete(publicPrices.keys().next().value!)
    const result=read(domain,"/api/status").then(publicRechargeRatio).then(value=>{
      const item=publicPrices.get(domain)
      if(value===undefined&&item)item.until=now()+120000
      return value===undefined?undefined:{rechargeRatio:value,rechargeCheckedAt:now()}
    }).catch(error=>{publicPrices.delete(domain);throw error})
    publicPrices.set(domain,{result,until:now()+30*60000})
    return result
  }
  return async(site:ListedSite,offline=false,skipSite=false):Promise<PriceTerms>=>{
    const stored=site.commerce?.rechargeRatio
    const manual=validRechargeRatio(stored)
    const remote=!offline&&!site.simulated
    const [fx,published]=await Promise.all([
      remote?exchange():{exchange:exchangeSnapshot,exchangeFallback:true},
      !skipSite&&!manual&&remote&&site.platform==="New API"?publishedPrice(site.domain):undefined
    ])
    if(published)return {...fx,...published,source:"public"}
    return {...fx,rechargeRatio:manual?stored:undefined,source:manual?"profile":"unknown"}
  }
}
