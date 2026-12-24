import {ContactSummary} from "./contact-ui"
import {RechargeValue,usePrices} from "./price-view"
import {PaymentIcon,PaymentMark,paymentLabel} from "./payment-icon"
import {Banknote,CreditCard,Info,ReceiptText,HandCoins,Layers3,Wallet,Check,ChevronDown,X} from "lucide-react"
import {Select} from "@base-ui/react/select"
import {tr,language} from "./i18n"
import {afterSalesSupport,emptyCommerce,currencies,paymentMethods,supportLevels,supportText,currencyText,displayFactor,groupPrice,priceAmounts,priceComparison,rechargeMin,rechargeMax,validRechargeRatio,type Commerce,type ModelPrice} from "./commerce"
import {models,ratioText,type Group,type Model,type DeclaredPlan,type Provider} from "./data"
import {NativeSelect} from "./ui/native-select"
import {Input} from "./ui/input"
import {Popover,PopoverTrigger,PopoverContent} from "./ui/popover"
import {ModelIcon} from "./visuals"

export function CommerceSummary({value=emptyCommerce,site}:{value?:Commerce,site?:Provider}){
  const methods=value.methods.length?value.methods:site?.publicPaymentMethods??[]
  return <dl className="commerce-summary">
    <div data-commerce-item="payments"><dt><CreditCard/>{tr("支付方式")}</dt><dd>{methods.length?<span className="payment-icons" aria-label={methods.map(paymentLabel).join(" · ")}>
      {methods.slice(0,3).map(m=><PaymentMark key={m} method={m}/>)}
      {methods.length>3&&<Popover>
        <PopoverTrigger type="button" className="payment-more" aria-label={tr("支付方式")+" +"+(methods.length-3)}>+{methods.length-3}</PopoverTrigger>
        <PopoverContent className="payment-details" align="end" sideOffset={8} collisionPadding={12}>
          <strong>{tr("支付方式")}</strong>
          <ul>{methods.map(m=><li key={m}><PaymentIcon method={m}/><bdi>{paymentLabel(m)}</bdi></li>)}</ul>
        </PopoverContent>
      </Popover>}
    </span>:tr("未提供")}</dd></div>
    <div data-commerce-item="currency"><dt><Banknote/>{tr("结算币种")}</dt><dd>{tr(currencyText(value.currency))}</dd></div>
    <div data-commerce-item="recharge"><dt><Wallet/>{tr("充值比例")}</dt><dd><RechargeValue stored={value.rechargeRatio}/></dd></div>
    {(["refunds","invoices"] as const).map(key=>{
      const support=afterSalesSupport(value[key])
      const Status=support==="no"?X:Check
      return <div key={key} data-commerce-item={key}><dt>{key==="refunds"?<HandCoins/>:<ReceiptText/>}{tr(key==="refunds"?"退款":"开票")}</dt>
        <dd data-support={support} title={tr(supportText[support])}><Status aria-hidden="true"/><span className="sr-only">{tr(supportText[support])}</span></dd></div>
    })}
    {site&&<ContactSummary site={site}/>} 
  </dl>
}

export function CommerceFields({value,change,lockCurrency=false,detected}:{value:Commerce,change:(v:Commerce)=>void,lockCurrency?:boolean,detected?:{paymentMethods?:Commerce["methods"],rechargeRatio?:number}}){
  return <fieldset className="commerce-fields full">
    <legend>{tr("支付与售后")}</legend>
    {(!!detected?.paymentMethods?.length||detected?.rechargeRatio!==undefined)&&<small className="recharge-hint">{tr("支付方式和充值比例留空时，系统会同步官网公开配置。手动填写后以填写值为准。")}</small>}
    <div className="commerce-picks" role="group" aria-label={tr("支付方式")}>
      <span>{tr("支付方式")}<small>{tr("可多选，未知可留空")}</small></span>
      <div>{paymentMethods.map(m=>{
        const selected=value.methods.includes(m)
        return <button type="button" key={m} aria-pressed={selected} onClick={()=>change({...value,methods:selected?
          value.methods.filter(item=>item!==m):[...value.methods,m]})}><PaymentIcon method={m}/>{paymentLabel(m)}{selected&&<Check size={14}/>}</button>
      })}</div>
    </div>
    <div className="commerce-selects">
      <label>{tr("结算币种")}<NativeSelect disabled={lockCurrency} value={value.currency} onChange={e=>change({...value,currency:e.currentTarget.value as Commerce["currency"]})}>
        {currencies.map(id=><option key={id} value={id}>{tr(currencyText(id))}</option>)}
      </NativeSelect></label>
      <label>{tr("充值比例")}<span className="recharge-input" dir="ltr"><span aria-hidden="true">1 :</span>
        <Input type="number" inputMode="decimal" min={rechargeMin} max={rechargeMax} step="any" placeholder={detected?.rechargeRatio===undefined?tr("选填"):String(detected.rechargeRatio)} value={value.rechargeRatio??""}
          aria-label={tr("充值比例")} onChange={e=>change({...value,rechargeRatio:e.currentTarget.value===""?undefined:e.currentTarget.valueAsNumber})}/>
      </span></label>
      {(["refunds","invoices"] as const).map(k=><label key={k}>{tr(k==="refunds"?"是否支持退款":"是否支持开票")}
        <NativeSelect value={afterSalesSupport(value[k])} onChange={e=>change({...value,[k]:e.currentTarget.value})}>
          {supportLevels.filter(id=>id!=="unknown").map(id=><option key={id} value={id}>{tr(supportText[id])}</option>)}
        </NativeSelect>
      </label>)}
    </div>
    <small className="recharge-hint">{tr("填写购买 1 美元额度所需的人民币金额。例如 1:1 填 1，1:6.7 填 6.7。未知可留空。")}</small>
  </fieldset>
}
const formatters=new Map<string,Intl.NumberFormat>()
export function formatRate(rate:number,currency:"USD"|"CNY"="USD"){
  const key=currency
  let formatter=formatters.get(key)
  if(!formatter){
    formatter=new Intl.NumberFormat(language,{style:"currency",currency,currencyDisplay:"narrowSymbol",minimumFractionDigits:2,maximumFractionDigits:2})
    formatters.set(key,formatter)
  }
  return rate>0&&rate<.005?"<"+formatter.format(.01):formatter.format(rate)
}
export function PricePair({amount,currency}:{amount?:{input:number,output:number},currency:"USD"|"CNY"}){
  if(!amount)return <>—</>
  return <bdi dir="ltr" title={formatRate(amount.input,currency)+" / "+formatRate(amount.output,currency)}>
    {formatRate(amount.input,currency)} / {formatRate(amount.output,currency)}
  </bdi>
}
export const priceSource=(price:ModelPrice)=>price.source==="operator"?tr("平台配置"):price.source==="archive"?tr("历史价格"):price.source==="repository"?tr("仓库报价"):price.source

function QuoteFormula({base,ratio,rate}:{base:ModelPrice,ratio:number,rate:{input:number,output:number}}){
  const {view:{currency,exchange,rechargeRatio}}=usePrices()
  const fx=displayFactor(exchange.cnyPerUsd)
  const conversion=validRechargeRatio(rechargeRatio)?
    " × "+displayFactor(rechargeRatio)+(currency==="USD"?" ÷ "+fx:""):
    currency==="CNY"?" × "+fx:""
  return <>{(["input","output"] as const).map(key=><p key={key}>
    {tr(key==="input"?"输入基价":"输出基价")} <bdi dir="ltr">{formatRate(base[key])} × {displayFactor(ratio)}{conversion} ≈ {formatRate(rate[key],currency)}</bdi>
  </p>)}</>
}

export function RecordedRates({plan}:{plan:DeclaredPlan}){
  const {view}=usePrices()
  const {currency}=view
  if(!plan.models.length)return <>—</>
  if(plan.ratio===null)return <>{new Intl.ListFormat(language,{type:"unit"}).format(plan.models)}</>
  return <span className="recorded-rates">{plan.models.map(name=>{
    const key=name.trim().toLowerCase()
    const matches=models.filter(m=>m.alias.toLowerCase()===key||m.name.toLowerCase()===key)
    const base=matches.length===1?matches[0].price:undefined
    const rate=priceAmounts(groupPrice(base,plan.ratio),view,"credit")
    return <span key={name}>
      <bdi>{name}</bdi>
      {base&&rate&&<Popover>
        <PopoverTrigger className="recorded-price">
          <span>{tr("按历史倍率估算")}</span>
          <PricePair amount={rate} currency={currency}/><Info size={13}/>
        </PopoverTrigger>
        <PopoverContent className="price-help" align="end">
          <strong>{name} · {tr("按历史倍率估算")}</strong>
          <QuoteFormula base={base} ratio={plan.ratio!} rate={rate}/>
          <PriceBasis/>
          <span>{currency} / {tr("百万 token · 估算")}</span>
          <span>{priceSource(base)} · {base.asOf}</span>
          <p>{tr("按标准文本、短上下文和未缓存输入估算。实际扣费以服务商账单为准。")}</p>
        </PopoverContent>
      </Popover>}
    </span>
  })}</span>
}

export function PriceBasis(){
  const {view,terms}=usePrices()
  return <>
    <p>{tr("标准价 = 模型基价 × 分组倍率")}</p>
    <p>{tr("充值后人民币成本 = 美元标准价 × 充值比例。再除以参考汇率得到美元成本。")}</p>
    {view.rechargeRatio!==undefined&&<p>{tr("例如，基价 $5、倍率 0.2×，标准价为 $1。按 1:{{ratio}} 充值，支付 {{cny}}，折合约 {{usd}}。",{
      ratio:displayFactor(view.rechargeRatio),cny:formatRate(view.rechargeRatio,"CNY"),usd:formatRate(view.rechargeRatio/view.exchange.cnyPerUsd)
    })}</p>}
    <p>{tr("折扣 =（1 − 现价 ÷ 对比价）× 100%。先计算再四舍五入，金额最多显示两位小数。")}</p>
    <span>{tr(terms.exchangeFallback?"汇率快照":"参考汇率")} · ECB · {view.exchange.date} · <bdi dir="ltr">1 USD ≈ {displayFactor(view.exchange.cnyPerUsd)} CNY</bdi></span>
  </>
}

export function GroupQuote({group,model,choose}:{group:Group,model:Model,choose:(model:Model)=>void}){
  const {view}=usePrices()
  const {currency}=view
  const base=model.price
  const {actual:shown,base:convertedBase}=priceComparison(model,group.ratio,view)
  return <section className="group-quote" aria-label={tr("模型价格")}>
    <div className="quote-select">
      <Select.Root value={model.id} items={group.models.map(item=>({value:item.id,label:item.name}))} onValueChange={id=>{
        const next=group.models.find(item=>item.id===id)
        if(next&&next.id!==model.id)choose(next)
      }}>
        <Select.Trigger className="quote-trigger" aria-label={tr("查看模型价格")+" · "+model.name} title={model.name}>
          <ModelIcon model={model} size={20}/>
          <Select.Value className="quote-model" dir="auto"/>
          <Select.Icon><ChevronDown size={16} aria-hidden="true"/></Select.Icon>
        </Select.Trigger>
        <Select.Portal>
          <Select.Positioner className="quote-positioner" align="start" alignItemWithTrigger={false} sideOffset={5} collisionPadding={10}>
            <Select.Popup className="quote-menu">
              <Select.List aria-label={tr("查看模型价格")}>
                {group.models.map(item=><Select.Item key={item.id} value={item.id} label={item.name} className="quote-option">
                  <ModelIcon model={item} size={20}/>
                  <Select.ItemText dir="auto">{item.name}</Select.ItemText>
                  <Select.ItemIndicator><Check size={16} aria-hidden="true"/></Select.ItemIndicator>
                </Select.Item>)}
              </Select.List>
            </Select.Popup>
          </Select.Positioner>
        </Select.Portal>
      </Select.Root>
      <div className="quote-details">
        <Layers3 size={14} aria-hidden="true"/>
        <bdi className="quote-group">{group.name}</bdi>
        <bdi className="quote-ratio"><span className="sr-only">{tr("分组倍率")} </span>{tr(ratioText(group.ratio))}</bdi>
      </div>
    </div>
    <div className="quote-prices" aria-live="polite">
      {(["input","output"] as const).map(k=><div key={k}>
        <span>{tr(k==="input"?"输入现价":"输出现价")}</span>
        <div><bdi dir="ltr">{shown?formatRate(shown[k],currency):"—"}</bdi>
        {convertedBase&&<small>{tr("基价")} <bdi dir="ltr">{formatRate(convertedBase[k],currency)}</bdi></small>}</div>
      </div>)}
    </div>
    <div className="quote-basis">
      <Popover>
        <PopoverTrigger className="read-link">{tr("计价依据")}<Info size={14}/></PopoverTrigger>
        <PopoverContent className="price-help" align="end">
          <strong>{view.rechargeRatio===undefined?tr("标准价"):tr("充值后")}</strong>
          {base&&shown&&group.ratio!==null&&<QuoteFormula base={base} ratio={group.ratio} rate={shown}/>}
          <PriceBasis/>
          <p>{tr("按标准文本、短上下文和未缓存输入估算。实际扣费以服务商账单为准。")}</p>
          {base&&<span>{priceSource(base)} · {base.asOf}</span>}
        </PopoverContent>
      </Popover>
      <small>{!base?tr("暂无模型基价"):!shown?tr("倍率未公布"):currency+" / "+tr("百万 token · 估算")}</small>
    </div>
  </section>
}
