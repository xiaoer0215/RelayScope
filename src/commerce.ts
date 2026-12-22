export const currencies=["unknown","USD","CNY","EUR","HKD","JPY","GBP","CAD","INR","VND","RUB","USDT","credits"] as const
export const paymentMethods=["alipay","wechat","google_pay","apple_pay","stripe","card","crypto","paypal","transfer","usdt","voucher","other"] as const
export const supportLevels=["unknown","yes","conditional","no"] as const
export type Commerce={
  currency:typeof currencies[number],methods:(typeof paymentMethods[number])[],
  refunds:typeof supportLevels[number],invoices:typeof supportLevels[number],
  /** CNY paid to purchase one USD of site credit, independent of the market exchange rate. */
  rechargeRatio?:number
}
// Older catalog records may omit these fields or explicitly use "unknown".
export function afterSalesSupport(value?:Commerce["refunds"]|null){
  return value==="yes"||value==="conditional"?value:"no"
}
export const emptyCommerce:Commerce={methods:[],currency:"unknown",refunds:"no",invoices:"no"}
export const methodText={alipay:"Alipay",wechat:"WeChat Pay",google_pay:"Google Pay",apple_pay:"Apple Pay",stripe:"Stripe",crypto:"Cryptocurrency",card:"Bank card",paypal:"PayPal",transfer:"Bank transfer",usdt:"Tether (USDT)",voucher:"Voucher",other:"Other"}
export const supportText={unknown:"未提供",yes:"支持",conditional:"有条件支持",no:"不支持"}
export const currencyText=(code:Commerce["currency"])=>code==="unknown"?"未提供":code==="credits"?"站内积分":code
export type ModelPrice={
  input:number,output:number,asOf:string,sourceUrl?:string,source:"OpenAI"|"Anthropic"|"Google"|"Google Cloud"|"xAI"|"Kimi"|"LiteLLM"|"OpenRouter"|"DeepSeek"|"models.dev"|"operator"|"archive"|"repository"
}
export function savingsPercent(base:number|undefined,price:number|undefined){
  if(base===undefined||!Number.isFinite(base)||base<=0||price===undefined||!Number.isFinite(price)||price<0)return
  const result=Math.round((1-price/base)*10000)/100
  if(Number.isFinite(result))return result
}
// Standard text rates in USD per million tokens. A missing multiplier must never become 0 or 1.
export function groupPrice(price:ModelPrice|null|undefined,ratio:number|null){
  if(!price||ratio===null||!Number.isFinite(ratio)||ratio<0)return
  return {input:price.input*ratio,output:price.output*ratio}
}

export const rechargeMin=0.000001,rechargeMax=100000
// Multipliers need enough precision to distinguish small gateway discounts.
// Keep at most three decimals and let Intl trim trailing zeroes (0.060 → 0.06).
const decimals=new Intl.NumberFormat("en-US",{useGrouping:false,maximumFractionDigits:3})
export function displayFactor(value:number){
  if(!Number.isFinite(value)||value<0)return "—"
  return value>0&&value<.001?"<0.001":decimals.format(value)
}
export function validRechargeRatio(value:unknown):value is number{
  return typeof value==="number"&&Number.isFinite(value)&&value>=rechargeMin&&value<=rechargeMax
}
export type DisplayCurrency="USD"|"CNY"
export type Exchange={cnyPerUsd:number,date:string}
export type PriceTerms={
  exchange:Exchange,exchangeFallback:boolean,rechargeRatio?:number,source:"profile"|"public"|"unknown",rechargeCheckedAt?:number
}
export const exchangeSnapshot:Exchange={cnyPerUsd:6.7038,date:"2026-12-18"}
export type PriceView={currency:DisplayCurrency,exchange:Exchange,rechargeRatio?:number}
type PriceAmount={input:number,output:number}
// Official USD quotes only follow the currency market. The site's credit purchase
// rate applies once to the grouped price, including when it is exactly 1:1.
export function priceAmounts(price:PriceAmount|null|undefined,view:PriceView,kind:"standard"|"credit"){
  if(!price)return
  const {exchange:{cnyPerUsd},currency,rechargeRatio}=view
  if(!Number.isFinite(cnyPerUsd)||cnyPerUsd<=0)return
  const credit=kind==="credit"&&validRechargeRatio(rechargeRatio)
  const factor=credit?(currency==="CNY"?rechargeRatio:rechargeRatio/cnyPerUsd):(currency==="CNY"?cnyPerUsd:1)
  const input=price.input*factor,output=price.output*factor
  if([input,output].every(value=>Number.isFinite(value)&&value>=0))return {input,output}
}

export function priceComparison(model:{price?:ModelPrice|null,officialPrice?:ModelPrice}|undefined,ratio:number|null,view:PriceView){
  const adjusted=groupPrice(model?.price,ratio)
  const actual=priceAmounts(adjusted,view,"credit")
  const official=priceAmounts(model?.officialPrice,view,"standard")
  // Compute the percentage before display rounding and independently of the currency toggle.
  const usd=priceAmounts(adjusted,{...view,currency:"USD"},"credit")
  return {actual,official,base:priceAmounts(model?.price,view,"standard"),
    input:savingsPercent(model?.officialPrice?.input,usd?.input),
    output:savingsPercent(model?.officialPrice?.output,usd?.output)}
}
