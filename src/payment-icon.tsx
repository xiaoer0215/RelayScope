import {faAlipay,faWeixin,faGooglePay,faApplePay,faStripeS,faPaypal,faBitcoin} from "@fortawesome/free-brands-svg-icons"
import {Banknote,CircleEllipsis,CreditCard,Ticket} from "lucide-react"
import {methodText,type Commerce} from "./commerce"
import {tr} from "./i18n"
const brands={
  alipay:[faAlipay,"#1677ff"],wechat:[faWeixin,"#08a94c"],google_pay:[faGooglePay,"#224d8e"],
  apple_pay:[faApplePay,"#121824"],stripe:[faStripeS,"#635bff"],paypal:[faPaypal,"#1455ac"],crypto:[faBitcoin,"#ed8d14"]
} as const
const symbols={card:CreditCard,transfer:Banknote,voucher:Ticket,other:CircleEllipsis}
export function paymentLabel(method:Commerce["methods"][number]){
  return Object.hasOwn(methodText,method)?tr(methodText[method]):method
}
export function PaymentIcon({method}:{method:Commerce["methods"][number]}){
  if(method==="usdt")return <svg className="pay-icon" viewBox="0 0 32 32" aria-hidden="true">
    <circle cx="16" cy="16" r="16" fill="#26a17b"/>
    <path fill="#fff" d="M7 7h18v4H18v4.3h-4V11H7zM14 17h4v9h-4z"/>
    <ellipse cx="16" cy="15.5" rx="11" ry="2.1" fill="none" stroke="#fff" strokeWidth="1.2"/>
  </svg>
  if(Object.hasOwn(brands,method)){
    const [brand,color]=brands[method as keyof typeof brands]
    const [width,height,,,path]=brand.icon
    return <svg className="pay-icon" viewBox={"0 0 "+width+" "+height} aria-hidden="true" fill={color}>
      {(Array.isArray(path)?path:[path]).map((d,i)=><path d={d} key={i}/>)}
    </svg>
  }
  const Icon=symbols[method as keyof typeof symbols]??CircleEllipsis
  return <Icon className="pay-icon" size={17} aria-hidden="true"/>
}

export function PaymentMark({method}:{method:Commerce["methods"][number]}){
  const name=paymentLabel(method)
  return <span className="payment-mark" role="img" tabIndex={0} aria-label={name}>
    <PaymentIcon method={method}/><span aria-hidden="true">{name}</span>
  </span>
}
export function DirectoryPayments({methods=[]}:{methods?:Commerce["methods"]}){
  const more=methods.slice(3).map(paymentLabel).join(" · ")
  return <div role="cell" className="pay-col" aria-label={tr("支付方式")}>
    {!methods.length?<span className="pay-none" title={tr("未提供")}>—</span>:methods.slice(0,3).map(method=><PaymentMark method={method} key={method}/>)}
    {more&&<span className="payment-mark" tabIndex={0} role="img" aria-label={more}>+{methods.length-3}
      <span aria-hidden="true">{more}</span></span>}
  </div>
}
