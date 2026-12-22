import {href,tr} from "./i18n"
import {Building2,Globe2,IdCard,Settings2,ShieldHalf} from "lucide-react"
import {ProfileEditor,BusinessPage,CompanyPage} from "./profile-settings"
import {Avatar} from "./profile-card"
import {AppealRecords,CountingLabel} from "./review-actions"
import {ReviewPhotos} from "./member-media"
import {Activity,ChevronDown,FileCheck2,LayoutGrid,Menu,MessageSquareText,Ticket} from "lucide-react"
import {MyReports} from "./verify"
import {useState} from "react"
import {useNavGroups} from "./ui/use-nav-groups"
import {ArrowRight,Bookmark,CalendarCheck,ChevronRight,ClipboardCheck,Gift,KeyRound,LogOut,Mail,ShieldCheck,Store,Wallet} from "lucide-react"
import {accountSections,currentRoute,Link,useApp,type AccountSection} from "./state"
import {environmentDigest,useCommunity} from "./community-context"
import {money,stageNames,type AccountData,type Member} from "./community"
import {byId,providers} from "./data"
import {merchantDomain,merchantName,validMerchantName} from "./merchant-profile"
import {SignIn,EmailSecurity} from "./sign-in"
import {timestamp,dateLabel} from "./api"
import {StarRow} from "./reviews"
import {ClaimPage,MerchantProbe} from "./merchant"
import {OfferPublisher,Redemptions} from "./benefits"
import {EmptyList,MemberBlock,useMemberAction} from "./member-forms"
import {Button} from "./ui/button"
import {Input} from "./ui/input"
import {Inbox,SectionMessages,UnreadCount,useAccountFocus} from "./inbox"
import {LifeBuoy} from "lucide-react"
import {ContactSupport} from "./support"
import {SiteMark} from "./visuals"
import {StarButton} from "./shared"

export {SignIn} from "./sign-in"

function CheckIn({user}:{user:Member}){
  const {send,busy,alert}=useMemberAction()
  return <div><Button variant={user.signed?"outline":"default"} disabled={busy||user.signed} onClick={()=>send("account/checkin",{},tr("签到成功，已增加 10 积分"))}><CalendarCheck/>{user.signed?tr("今天已签到"):tr("签到 +10 积分")}</Button>{alert}</div>
}
function Home({data}:{data:AccountData}){
  const user=data.member!
  const {favorites}=useCommunity()
  const {send,busy}=useMemberAction()
  return <>
    <div className="account-metrics">
      {[
        {label:tr("可用余额"),value:money(user.credit),path:"account/wallet",icon:Wallet},
        {label:tr("我的积分"),value:user.points,path:"account/wallet",icon:CalendarCheck},
        {label:tr("已领取福利"),value:data.usage.length,path:"account/benefits",icon:Gift},
        {label:tr("我的收藏"),value:favorites.length,path:"account/favorites",icon:Bookmark}
      ].map(item=><Link to={item.path} key={item.label}><span><item.icon size={16}/>{item.label}</span><b>{item.value}</b><ChevronRight size={16}/></Link>)}
    </div>
    <MemberBlock title={tr("常用功能")}>
      <div className="member-shortcuts">
        {[
          {to:"account/verifications",title:tr("我的验真"),hint:tr("查看个人报告与评分证据"),icon:ClipboardCheck},
          {to:"submit",title:tr("提交收录"),hint:tr("填写官网，自动识别分组"),icon:ArrowRight},
          {to:"offers",title:tr("免费福利"),hint:tr("领取额度、卡密或在线试用"),icon:Gift},
          {to:"account/profile",title:tr("个人资料"),hint:tr("修改头像、昵称和公开范围"),icon:IdCard},
          {to:"account/merchant",title:tr("站长中心"),hint:tr("认领网站、管理站点和分组"),icon:Globe2},
          {to:"account/business",title:tr("商家中心"),hint:tr("开发中"),icon:Store}
        ].map(item=><Link key={item.to} to={item.to}><item.icon size={20}/><span><b>{item.title}</b><small>{item.hint}</small></span><ChevronRight size={16}/></Link>)}
      </div>
    </MemberBlock>
    {data.profile?.access&&<MemberBlock title={tr("管理工作台")} note={tr("使用当前账号已获授权的管理功能。")} action={
      <Button disabled={busy} onClick={async()=>{if(await send("account/operator",{},"",false))location.assign(href("ops"))}}><Settings2 size={15}/>{tr("进入工作台")}</Button>
    }><div className="profile-help"><ShieldHalf size={15}/>{tr("仅显示已授权的版块。")}</div></MemberBlock>}
    <MemberBlock title={tr("最近动态")} action={<Link className="read-link" to="account/wallet">{tr("查看明细")}<ArrowRight size={14}/></Link>}>
      <Ledger data={data} limit={5}/>
    </MemberBlock>
  </>
}
function SavedProviders(){
  const {favorites}=useCommunity()
  if(!favorites.length)return <MemberBlock title={tr("还没有收藏服务商")} action={<Link className="read-link" to="providers">{tr("浏览服务商")}<ArrowRight size={14}/></Link>}>
    <EmptyList>{tr("在服务商详情页点击收藏，即可在登录同一账号的设备上查看。")}</EmptyList>
  </MemberBlock>
  return <MemberBlock title={tr("已收藏")+" · "+favorites.length} action={<Link className="read-link" to="saved">{tr("在收藏中搜索")}<ArrowRight size={14}/></Link>}>
    {favorites.map(p=><div key={p.id} className="member-row">
      <Link to={"site/"+p.id} className="flex min-w-0 flex-1 items-center gap-3">
        <SiteMark p={p} size={32}/>
        <span className="grid min-w-0 gap-0.5"><bdi className="truncate font-semibold">{p.name}</bdi><bdi className="truncate text-xs text-[var(--soft)]">{p.domain}</bdi></span>
      </Link>
      {!!p.models.length&&<span className="max-sm:!hidden">{tr("支持 {{n}} 款模型",{n:p.models.length})}</span>}
      <StarButton p={p} label remove/>
    </div>)}
  </MemberBlock>
}
function Ledger({data,limit=100}:{data:AccountData,limit?:number}){
  if(!data.ledger.length)return <EmptyList>{tr("暂无积分或余额变动。每日签到可领取 10 积分。")}</EmptyList>
  return <>{data.ledger.slice(0,limit).map(entry=><div key={entry.entryId} className="member-row"><b>{entry.event}</b><time>{timestamp(entry.createdAt)}</time>
    <span>{entry.points!==0&&(entry.points>0?"+":"")+entry.points+tr(" 积分 ")}{entry.credit!==0&&(entry.credit>0?"+":"−")+money(Math.abs(entry.credit))}</span></div>)}</>
}
function Balance({data}:{data:AccountData}){
  const {send,alert,busy}=useMemberAction()
  const [amount,setAmount]=useState("10")
  const [units,setUnits]=useState("1")
  const user=data.member!
  return <>
    <div className="panel-pair">
      <MemberBlock title={tr("余额 ")+money(user.credit)} note={!data.payments?tr("在线支付暂未开通"):tr("单笔充值 1～1,000 元，支付成功后自动到账。")}>
        <form className="inline-member" onSubmit={async e=>{
          e.preventDefault()
          const result=await send<{id:string,checkout?:string}>("account/orders",{cents:Math.round(Number(amount)*100)},tr("订单已创建"))
          if(result?.checkout)location.assign(result.checkout)
        }}>
          <Input name="amount" aria-label={tr("充值金额（元）")} type="number" required min={1} max={1000} step=".01" value={amount} onChange={e=>setAmount(e.target.value)}/>
          <Button type="submit" disabled={!data.payments||busy}>{tr("在线充值")}</Button>
        </form>
      </MemberBlock>
      <MemberBlock title={user.points+tr(" 积分")} note={tr("每 1 元可兑换 100 积分，兑换后不可退回。")}>
        <form className="inline-member" onSubmit={async e=>{
          e.preventDefault()
          if(confirm(tr("使用 ")+units+tr(" 元兑换 ")+Number(units)*100+tr(" 积分？")))await send("account/convert",{units:Number(units)},tr("兑换成功"))
        }}>
          <Input name="units" aria-label={tr("兑换金额（元）")} type="number" min={1} max={1000} required value={units} onChange={e=>setUnits(e.target.value)}/>
          <Button type="submit" disabled={busy||user.credit<Number(units)*100} variant="outline">{tr("兑换积分")}</Button>
        </form>
      </MemberBlock>
    </div>
    {alert}
    <MemberBlock title={tr("充值订单")} note={tr("展示最近 50 笔订单。")}>
      {!data.orders.length&&<EmptyList>{tr("暂无充值订单")}</EmptyList>}
      {data.orders.map(o=><div key={o.id} className="member-row"><b>{money(o.cents)}</b><time>{timestamp(o.createdAt)}</time><span title={o.id}>{tr("单号")} {o.id.slice(0,8)}</span><span>{o.stage==="pending"?tr("待支付"):stageNames[o.stage]}</span>
        </div>)}
    </MemberBlock>
    <MemberBlock title={tr("收支明细")}><Ledger data={data}/></MemberBlock>
  </>
}
function Security(){
  const {send,busy,alert,fail}=useMemberAction()
  const {go}=useApp()
  return <MemberBlock title={tr("修改登录密码")} note={tr("修改后需要在所有设备重新登录。")}>
    <form className="member-form small-form" onSubmit={async e=>{
      e.preventDefault()
      const data=new FormData(e.currentTarget)
      const newPassword=String(data.get("newPassword"))
      if(newPassword!==data.get("confirm")){fail(tr("两次输入的新密码不一致"));return}
      if(await send("account/password",{password:String(data.get("password")),newPassword},tr("密码已修改，请重新登录")))go("#/login")
    }}>
      <label>{tr("当前密码")}<Input type="password" autoComplete="current-password" name="password" required minLength={10} maxLength={160}/></label>
      <label>{tr("新密码")}<Input type="password" autoComplete="new-password" name="newPassword" required minLength={10} maxLength={160}/></label>
      <label>{tr("确认新密码")}<Input type="password" autoComplete="new-password" name="confirm" required minLength={10} maxLength={160}/></label>
      {alert}<Button type="submit" disabled={busy}><KeyRound/>{tr("确认修改")}</Button>
    </form>
  </MemberBlock>
}
function PersonalReviews({data}:{data:AccountData}){
  return <><MemberBlock title={tr("我的评价")}>
    {!data.reviews.length&&<EmptyList>{tr("尚未发布评价")}</EmptyList>}
    {data.reviews.map(row=><article key={row.id} id={"review-"+row.id} className="member-item"><header>
      <Link className="read-link" to={"site/"+row.service+"?section=reviews"}>{byId(row.service)?.name??row.service}</Link><StarRow value={row.stars}/>
      <time>{timestamp(row.updatedAt)}</time><span>{row.stage==="approved"?tr("已公开"):tr("已隐藏")}</span></header>
      <p>{row.body}</p><ReviewPhotos images={row.images}/><CountingLabel action={row.action}/>
    </article>)}
  </MemberBlock><AppealRecords scope="received"/></>
}
function Applications({data}:{data:AccountData}){
  return <MemberBlock title={tr("我的收录申请")} note={tr("收录记录归当前账号。管理站点还需独立验证域名归属。")} action={<Link className="primary-link" to="submit">{tr("提交收录")}</Link>}>
    {!data.listings.length&&<EmptyList>{tr("尚未提交收录申请")}</EmptyList>}
    {data.listings.map(item=><div key={item.id} id={"listing-"+item.id} className="member-item"><header><b>{item.name}</b><span>{item.domain}</span>
      <time>{timestamp(item.createdAt)}</time><span>{stageNames[item.stage]}</span></header>
      {item.note&&<p>{tr("平台反馈 ·")} {item.note}</p>}
      {item.service&&<div className="panel-actions"><Link to={"site/"+item.service}>{tr("查看服务商")}</Link>
      <Link to={"account/merchant?group="+item.service}>{data.owned.includes(item.service)?tr("管理站点"):tr("验证归属")}</Link></div>}
    </div>)}
  </MemberBlock>
}

const sectionIcons={overview:LayoutGrid,favorites:Bookmark,profile:IdCard,company:Building2,business:Store,verifications:ClipboardCheck,wallet:Wallet,listings:FileCheck2,reviews:MessageSquareText,messages:Mail,support:LifeBuoy,benefits:Gift,security:KeyRound,merchant:Globe2,publish:Ticket,probe:Activity}
const business:AccountSection[]=["merchant","publish","probe"]
function AccountMenu({logout,busy,verified,webmaster,merchant}:{logout?:()=>void,busy:boolean,verified:boolean,webmaster:boolean,merchant:boolean}){
  const {r}=useApp()
  const {account}=useCommunity()
  const unread=account?.messageSummary?.unread??{}
  const [expanded,setExpanded]=useState(false)
  const groups:{id:string,title:string,icon:typeof LayoutGrid,items:AccountSection[]}[]=[
    {id:"personal",title:tr("用户中心"),icon:LayoutGrid,items:["overview","profile","wallet","security","company"]},
    {id:"activity",title:tr("我的记录"),icon:ClipboardCheck,items:["favorites","verifications","listings","reviews","benefits"]},
    {id:"inbox",title:tr("消息与工单"),icon:Mail,items:["messages","support"]}
  ]
  if(verified||webmaster||business.includes(r.account)||unread.merchant||unread.publish||unread.probe)
    groups.push({id:"sites",title:tr("站长工具"),icon:Globe2,items:verified?business:["merchant"]})
  if(merchant||r.account==="business")groups.push({id:"business",title:tr("商家服务"),icon:Store,items:["business"]})
  const current=!verified&&business.includes(r.account)?"merchant":r.account
  const active=groups.find(group=>group.items.includes(current))?.id??"personal"
  const navigation=useNavGroups(active,current)
  const countFor=(item:AccountSection)=>item==="merchant"&&!verified?
    business.reduce((total,key)=>total+(unread[key]??0),0):unread[item]??0
  return <nav className="account-menu" aria-label={tr("账号工作区")}>
    <button type="button" className="account-toggle" aria-expanded={expanded} aria-controls="account-links" onClick={()=>setExpanded(!expanded)}>
      <Menu size={17}/>{accountSections[current]}<UnreadCount count={(unread.messages??0)+(unread.support??0)}/><ChevronDown size={15}/>
    </button>
    <div id="account-links" data-open={expanded} onClick={event=>{if((event.target as Element).closest("a"))setExpanded(false)}}>
      {groups.map(({id,title,icon:GroupIcon,items})=>{
        const open=navigation.open.has(id)
        const count=items.reduce((total,item)=>total+countFor(item),0)
        return <div className="account-section" key={id} data-current={active===id}>
          <button type="button" aria-expanded={open} aria-controls={"account-nav-"+id} onClick={()=>navigation.toggle(id)}>
            <GroupIcon size={16}/><span>{title}</span>{!open&&<UnreadCount count={count}/>}<ChevronDown size={15}/>
          </button>
          <div hidden={!open} id={"account-nav-"+id}>
            {items.map(k=>{
              const Icon=sectionIcons[k]
              return <Link key={k} to={k==="overview"?"account":"account/"+k} aria-current={current===k?"page":undefined}>
                <Icon size={15}/>{accountSections[k]}<UnreadCount count={countFor(k)}/>
              </Link>
            })}
          </div>
        </div>
      })}
      {logout&&<button disabled={busy} className="exit-link" onClick={logout}><LogOut size={16}/>{tr("退出登录")}</button>}
    </div>
  </nav>
}
function MerchantActivation({data}:{data:AccountData}){
  const {r}=useApp()
  const site=r.group?byId(r.group):undefined
  const target=site&&!site.verifiedOwner?site:undefined
  const {send,busy,alert,fail}=useMemberAction("toast")
  const [website,setWebsite]=useState(data.business.mainDomain??target?.domain??"")
  const [customName,setCustomName]=useState<string|undefined>(data.business.businessName??undefined)
  const domain=merchantDomain(website)
  const matched=domain?providers.find(p=>p.domain===domain||p.domain==="www."+domain):undefined
  const suggested=domain?merchantName("",domain,matched?.name):""
  return <MemberBlock title={tr("填写站长资料")} note={tr("填写主域名后即可申请认领。通过域名验证后，即可编辑网站资料、发布福利和授权探测。")}>
    {target&&<p className="probe-advice">{tr("正在认领")} <b>{target.name}</b>{tr("，开通后可验证")} {target.domain} {tr("的归属。")}</p>}
    <form className="member-form small-form" onSubmit={async e=>{
      e.preventDefault()
      if(!domain){fail(tr("请填写有效的主域名或官网地址，例如 example.com。"));return}
      const businessName=merchantName(customName??"",domain,suggested)
      if(!validMerchantName(businessName)){fail(tr("请填写 2 至 80 个字符的站点名称。"));return}
      const environment=await environmentDigest()
      await send("account/merchant/open",{mainDomain:domain,businessName,environment},tr("站长资料已保存"))
    }}>
      <label>{tr("主域名")}<Input name="mainDomain" readOnly={!!data.owned.length&&!!data.business.mainDomain} required maxLength={2048} placeholder={location.origin} value={website} autoComplete="url" spellCheck={false} inputMode="url" dir="ltr"
        onChange={e=>setWebsite(e.target.value)} onBlur={()=>{if(domain)setWebsite(domain)}}/></label>
      <label>{tr("站点名称")}<Input name="businessName" maxLength={80} placeholder={tr("可选，默认使用站点名称或域名")} value={customName??suggested}
        onFocus={e=>{if(customName===undefined)e.target.select()}} onChange={e=>setCustomName(e.target.value)}
        onBlur={()=>{if(!customName?.trim()||domain&&merchantDomain(customName)===domain)setCustomName(undefined)}}/></label>
      {alert}<Button type="submit" disabled={busy}><Globe2 size={16}/>{busy?tr("正在保存…"):tr("保存并继续")}</Button>
    </form>
  </MemberBlock>
}
export function AccountPage(){
  const {r,go}=useApp()
  const {account,accountError}=useCommunity()
  const {send,alert,busy}=useMemberAction()
  const user=account?.member
  const merchant=business.includes(r.account)
  const next=currentRoute()
  useAccountFocus(user?.id)
  if(!account)return <section className="wrap page">{accountError?<SignIn next={next}/>:<div className="account-wait"><h1>{tr("用户中心")}</h1><p>{tr("正在读取账号…")}</p></div>}</section>
  if(!user)return <section className="wrap page"><SignIn next={next}/></section>
  const verified=account.owned.length>0
  const profile=account.profile
  const display=profile?.nickname||profile?.id||tr("用户")
  const station=merchant&&(!verified||r.account==="merchant")
  return <section className="wrap page account-page">
    <AccountMenu key={user.id} busy={busy} verified={verified} webmaster={account.business.enabled} merchant={!!profile?.card.merchant} logout={async()=>{if(await send("account/logout",{},tr("已退出登录")))go("#/")}}/>
    <div className="account-content">
      <>
        {alert}
        <header className="account-identity">
          <Avatar card={{...profile?.card,nickname:display,avatarSeed:profile?.avatarSeed,avatar:profile?.avatar}}/>
          <div><h1>{station?tr("站长中心"):accountSections[r.account]}</h1>
            <p><bdi>{display}</bdi> · {merchant&&account.business.enabled?<bdi>{account.business.mainDomain}</bdi>:tr("加入于 ")+dateLabel(user.joinedAt)}</p>
          </div>
          {merchant?<span className="merchant-badge">{verified?<ShieldCheck size={14}/>:<Globe2 size={14}/>}{verified?tr("认证站长"):tr("待认证")}</span>:<CheckIn user={user}/>}

        </header>
        <div className="member-body" key={user.id+"/"+r.account}>
          <SectionMessages data={account} section={r.account}/>
          {!verified&&r.account==="merchant"&&<SectionMessages data={account} section="publish"/>}
          {r.account==="verifications"&&<div className="member-reports"><MyReports/></div>}
          {r.account==="overview"&&<Home data={account}/>}
          {r.account==="favorites"&&<SavedProviders/>}
          {r.account==="profile"&&profile&&<ProfileEditor profile={profile} joinedAt={user.joinedAt}/>}
          {r.account==="company"&&<CompanyPage data={account}/>}
          {r.account==="business"&&<BusinessPage data={account}/>}
          {r.account==="wallet"&&<Balance data={account}/>}
          {r.account==="listings"&&<Applications data={account}/>}
          {r.account==="reviews"&&<PersonalReviews data={account}/>}
          {r.account==="messages"&&<Inbox data={account}/>}
          {r.account==="support"&&<ContactSupport member={user.id} key={currentRoute()}/>}
          {r.account==="benefits"&&<Redemptions data={account}/>}
          {r.account==="security"&&<EmailSecurity><Security/></EmailSecurity>}
          {station&&<>
            {!verified&&<div className="station-console">
              <Link to="submit"><FileCheck2 size={19}/><span><b>{tr("提交收录")}</b><small>{tr("添加尚未收录的网站")}</small></span><ChevronRight size={15}/></Link>
              <Link to="account/listings"><ClipboardCheck size={19}/><span><b>{tr("收录申请")}</b><small>{tr("查看提交与审核进度")}</small></span><ChevronRight size={15}/></Link>
              <Link to="account/company"><Building2 size={19}/><span><b>{tr("企业认证")}</b><small>{tr("独立核验企业身份")}</small></span><ChevronRight size={15}/></Link>
            </div>}
            {account.business.enabled?<ClaimPage key={r.group} data={account}/>:<MerchantActivation key={r.group} data={account}/>}
            {verified?<AppealRecords scope="submitted"/>:<p className="profile-help"><ShieldCheck size={15}/>{tr("认证后将开放站点资料、分组展示、福利、探测授权和评价申诉。")}</p>}
          </>}
          {r.account==="publish"&&verified&&<OfferPublisher data={account}/>}
          {r.account==="probe"&&verified&&<MerchantProbe data={account}/>}

        </div>
      </>
    </div>
  </section>
}
