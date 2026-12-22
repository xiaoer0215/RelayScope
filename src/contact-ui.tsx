import {faDiscord,faQq,faTelegram,faWeixin} from "@fortawesome/free-brands-svg-icons"
import {Headset,Mail,Tickets} from "lucide-react"
import {contactKinds,contactLabels,contactLimits,contactLink,contactFormat,normalizedContact,type ContactKind,type Contacts} from "./contact"
import {tr} from "./i18n"
import {Input} from "./ui/input"
import {Popover,PopoverContent,PopoverTrigger} from "./ui/popover"
import type {Provider} from "./data"
import {Official} from "./community-context"
import {CopyButton} from "./shared"

const brands={qq:[faQq,"#222c40"],wechat:[faWeixin,"#099e51"],telegram:[faTelegram,"#2a9ad9"],discord:[faDiscord,"#5865f2"]} as const
function ContactIcon({kind}:{kind:ContactKind}){
  if(kind==="email")return <Mail size={17} aria-hidden="true"/>
  if(kind==="ticket")return <Tickets size={17} aria-hidden="true"/>
  const [brand,color]=brands[kind]
  const [w,h,,,path]=brand.icon
  return <svg width={17} height={17} viewBox={"0 0 "+w+" "+h} fill={color} aria-hidden="true">
    {(Array.isArray(path)?path:[path]).map((d,i)=><path key={i} d={d}/>)}
  </svg>
}
export function ContactFields({value={},change,domain}:{value?:Contacts,change:(v:Contacts)=>void,domain?:string}){
  const examples={qq:"12345678",wechat:"support_team",telegram:"@support_team / t.me/support_team",email:"support@"+(domain||"example.com"),discord:"https://discord.gg/…",ticket:"https://"+(domain||location.hostname)+"/support"}
  return <fieldset className="contact-fields commerce-fields full">
    <legend>{tr("公开联系方式")}</legend>
    <small>{tr("以下内容将在站点详情页公开。请仅填写获准公开的客服信息，未知可留空。")}</small>
    <div>{contactKinds.map(key=>{
      const raw=value[key]??""
      const invalid=!!raw.trim()&&!normalizedContact(key,raw)
      return <label key={key}><span><ContactIcon kind={key}/>{tr(contactLabels[key])}</span>
        <Input dir="ltr" name={"contact-"+key} placeholder={examples[key]} value={raw} maxLength={contactLimits[key]} inputMode={key==="qq"?"numeric":key==="email"?"email":key==="ticket"||key==="discord"?"url":"text"}
          onBlur={()=>{const formatted=normalizedContact(key,raw);if(formatted&&formatted!==raw)change({...value,[key]:formatted})}}
          autoComplete="off" aria-invalid={invalid} onChange={e=>{
            const text=e.currentTarget.value
            e.currentTarget.setCustomValidity(text.trim()&&!normalizedContact(key,text)?tr(contactFormat):"")
            change({...value,[key]:text})
          }}/>
      </label>
    })}</div>
  </fieldset>
}
export function ContactSummary({site}:{site:Provider}){
  const items=contactKinds.flatMap(key=>{
    const value=site.contacts?.[key]
    return value&&normalizedContact(key,value)?[{key,value}]:[]
  })
  if(!items.length)return null
  return <div className="contact-quick" data-commerce-item="contact"><dt><Headset size={15}/>{tr("联系服务商")}</dt><dd>
    <Popover>
      <PopoverTrigger type="button" aria-label={tr("联系服务商")+" · "+site.name}>
        {items.map(({key})=><span key={key} title={tr(contactLabels[key])}><ContactIcon kind={key}/></span>)}
      </PopoverTrigger>
      <PopoverContent align="start" sideOffset={8} collisionPadding={10} className="contact-card">
        <strong><Headset size={16}/><bdi>{site.name}</bdi> · {tr("联系服务商")}</strong>
        {items.map(({key,value})=><div key={key}>
          <ContactIcon kind={key}/>
          <span><small>{tr(contactLabels[key])}</small><bdi dir="ltr">{value}</bdi></span>
          <CopyButton compact label={tr("复制")+tr(contactLabels[key])} text={value}/>
          {key==="email"?<a className="official" href={contactLink(key,value)}>{tr("写邮件")}</a>:
            contactLink(key,value)&&<Official p={site} contact={key}>{tr("前往联系")}</Official>}
        </div>)}
      </PopoverContent>
    </Popover>
  </dd></div>
}
