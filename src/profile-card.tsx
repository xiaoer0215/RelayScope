import {DefaultAvatar} from "./default-avatar"
import {BrandMark} from "./visuals"
import {BadgeCheck,Building2,CalendarDays,Globe2,Store,UserRound} from "lucide-react"
import type {ProfileCard} from "./access"
import {dateLabel} from "./api"
import {tr} from "./i18n"
import {Popover,PopoverContent,PopoverTrigger} from "./ui/popover"

export function Avatar({card,official=false}:{card:ProfileCard,official?:boolean}){
  const tone=official||card.official?"staff":card.webmaster==="verified"?"site":card.merchant?"business":card.company?"company":"user"
  const Icon=card.webmaster?Globe2:card.merchant?Store:card.company?Building2:UserRound
  return <span className="public-avatar" data-tone={tone} role="img" aria-label={official||card.official?tr("平台官方"):undefined}>
    {tone==="staff"?<BrandMark/>:card.avatar?<img alt="" src={card.avatar.startsWith("data:image/")?card.avatar:"/api/v1/avatars/"+card.avatar}/>:card.avatarSeed!==undefined?<DefaultAvatar seed={card.avatarSeed}/>:<Icon aria-hidden="true"/>}
  </span>
}
export function Badges({card,official=false}:{card:ProfileCard,official?:boolean}){
  if(official||card.official)return <span className="identity-seal" data-kind="staff"><BadgeCheck aria-hidden="true"/>{tr("官方")}</span>
  return <>
    {card.webmaster==="verified"&&<span className="identity-seal" data-kind="site"><BadgeCheck/>{tr("认证站长")}</span>}
    {card.merchant?<span className="identity-seal" data-kind="business"><BadgeCheck/>{tr("认证商家")}</span>:
      card.company&&<span className="identity-seal" data-kind="company"><Building2/>{tr("企业认证")}</span>}
  </>
}
export const nameFor=(name:string)=>["用户","平台官方","站点回复"].includes(name)?tr(name):name
export function PublicCard({card,official=false}:{card:ProfileCard,official?:boolean}){
  return <section className="identity-preview" data-kind={official||card.official?"staff":card.webmaster==="verified"?"site":card.merchant?"business":"member"}>
    <div className="identity-preview-head">
      <Avatar card={card} official={official}/>
      <div><div className="identity-card-name"><strong dir="auto">{nameFor(card.nickname)}</strong>
          <Badges card={card} official={official}/></div>
        {card.id&&card.nickname!==card.id&&<bdi dir="ltr" className="identity-public-id">ID · {card.id}</bdi>}
      </div>
    </div>
    {card.company&&<div className="identity-extra"><Building2/><bdi>{card.company}</bdi></div>}
    {card.sites?.map(item=><div key={item.domain} className="identity-extra"><Globe2/><span><bdi>{item.name}</bdi><bdi>{item.domain}</bdi></span></div>)}
    {card.signature&&<p dir="auto">{card.signature}</p>}
    {card.joinedAt&&<small className="identity-since"><CalendarDays aria-hidden="true"/>{tr("加入于 ")}<bdi>{dateLabel(card.joinedAt)}</bdi></small>}
  </section>
}
export function Author({card:profile,official=false,domain,showBadge=true}:{card:ProfileCard,official?:boolean,domain?:string,showBadge?:boolean}){
  const verified=profile.webmaster==="verified"&&!!domain&&profile.sites?.some(site=>site.domain===domain)
  const card={...profile,webmaster:verified?profile.webmaster:undefined,
    sites:verified&&!profile.official?profile.sites?.filter(site=>site.domain===domain):undefined}
  return <div className="review-author">
    <Popover>
      <PopoverTrigger className="profile-card-trigger" aria-label={tr("查看 {{name}} 的资料",{name:nameFor(card.nickname)})}>
        <Avatar card={card} official={official}/><bdi>{nameFor(card.nickname)}</bdi>
      </PopoverTrigger>
      <PopoverContent align="start" sideOffset={7} collisionPadding={12} className="author-popover w-80" aria-label={tr("个人资料卡")}>
        <PublicCard card={card} official={official}/>
      </PopoverContent>
    </Popover>
    {showBadge&&<Badges card={card} official={official}/>}
  </div>
}
