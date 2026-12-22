import {createContext,useContext,useEffect,useState,type ReactNode} from "react"
import {get,timestamp} from "./api"
import {tr} from "./i18n"
import {displayFactor,exchangeSnapshot,validRechargeRatio,type DisplayCurrency,type PriceTerms,type PriceView} from "./commerce"
import type {Provider} from "./data"

type SitePrices={
  view:PriceView,terms:PriceTerms,pending:boolean,
  setCurrency:(currency:DisplayCurrency)=>void,setCredit:(active:boolean)=>void
}
const PriceContext=createContext<SitePrices|null>(null)
export function SitePricing({site,children}:{site:Provider,children:ReactNode}){
  const [currency,setCurrency]=useState<DisplayCurrency>("USD")
  const [credit,setCredit]=useState(true)
  const [quote,setQuote]=useState<PriceTerms>()
  const stored=site.commerce?.rechargeRatio
  useEffect(()=>{
    const request=new AbortController()
    setQuote(undefined)
    get<PriceTerms>("services/"+encodeURIComponent(site.id)+"/pricing",AbortSignal.any([request.signal,AbortSignal.timeout(8500)]))
      .then(result=>{if(!request.signal.aborted)setQuote(result)})
      .catch(()=>{
        if(!request.signal.aborted)setQuote({exchange:exchangeSnapshot,exchangeFallback:true,
          rechargeRatio:stored,source:validRechargeRatio(stored)?"profile":"unknown"})
      })
    return ()=>request.abort()
  },[site.id,site.domain,site.platform,stored])
  const terms:PriceTerms=quote??{exchange:exchangeSnapshot,exchangeFallback:true,rechargeRatio:stored,source:validRechargeRatio(stored)?"profile":"unknown"}
  const view={currency,exchange:terms.exchange,rechargeRatio:credit?terms.rechargeRatio:undefined}
  return <PriceContext.Provider value={{view,terms,pending:!quote,setCurrency,setCredit}}>{children}</PriceContext.Provider>
}

export function usePrices(){
  const prices=useContext(PriceContext)
  if(!prices)throw new Error("Missing site pricing context")
  return prices
}
export function RechargeValue({stored}:{stored?:number}){
  const prices=useContext(PriceContext)
  const ratio=prices?.terms.rechargeRatio??stored
  if(!validRechargeRatio(ratio))return <>{prices?.pending?tr("读取中…"):tr("未提供")}</>
  return <bdi dir="ltr" title={tr("每 1 美元额度需支付 {{amount}} 元人民币",{amount:displayFactor(ratio)})}>1 : {displayFactor(ratio)}</bdi>
}

export function PriceControls({compact=false}:{compact?:boolean}){
  const {terms,view,pending,setCurrency,setCredit}=usePrices()
  const hasRatio=validRechargeRatio(terms.rechargeRatio)
  const credit=view.rechargeRatio!==undefined
  return <div className={"price-controls"+(compact?" compact":"")}>
    {hasRatio&&<div role="group" aria-label={tr("计价方式")}>
      <button type="button" aria-pressed={credit} onClick={()=>setCredit(true)}>{tr("充值后")}</button>
      <button type="button" aria-pressed={!credit} onClick={()=>setCredit(false)}>{tr("标准价")}</button>
    </div>}
    <div role="group" aria-label={tr("显示币种")} dir="ltr">
      {(["USD","CNY"] as const).map(code=><button type="button" key={code} aria-pressed={view.currency===code} onClick={()=>setCurrency(code)}>{code}</button>)}
    </div>
    {!compact&&<span className="exchange-note" role="status">
      {pending?tr("正在读取计价信息…"):<>
        {hasRatio?<span>{tr("充值比例")} <bdi dir="ltr">1 : {displayFactor(terms.rechargeRatio!)}</bdi> · {terms.source==="public"?tr("官网公开配置"):tr("站点资料")}
          {terms.rechargeCheckedAt!==undefined&&<> · <time dateTime={new Date(terms.rechargeCheckedAt).toISOString()}>{timestamp(terms.rechargeCheckedAt)}</time></>}
        </span>:tr("未获取充值比例，仅展示标准价")}
        <span>{terms.exchangeFallback?tr("汇率快照"):tr("参考汇率")} <bdi dir="ltr">1 USD ≈ {displayFactor(terms.exchange.cnyPerUsd)} CNY</bdi> · <time>{terms.exchange.date}</time></span>
      </>}
    </span>}
  </div>
}
