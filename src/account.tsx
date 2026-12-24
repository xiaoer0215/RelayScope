import {href,tr} from "./i18n"
import {Building2,Globe2,IdCard,Settings2,Fingerprint,ArrowUpRight,Pencil,ListChecks,Megaphone} from "lucide-react"
import {WorkspaceDrawer} from "./ui/workspace-drawer"
import {Card} from "./ui/card"
import {ProfileEditor,BusinessPage,CompanyPage} from "./profile-settings"
import {Avatar} from "./profile-card"
import {AppealRecords} from "./review-actions"
import {Applications,Balance,LedgerAmount,PersonalReviews,SavedProviders} from "./account-records"
import {Activity,ChevronDown,FileCheck2,LayoutGrid,MessageSquareText,Ticket} from "lucide-react"
import {MyReports} from "./verify"
import {useEffect,useState} from "react"
import {useNavGroups} from "./ui/use-nav-groups"
import {ArrowRight,Bookmark,CalendarCheck,ChevronRight,ClipboardCheck,Gift,KeyRound,LogOut,Mail,ShieldCheck,Store,Wallet} from "lucide-react"
import {accountSections,currentRoute,Link,useApp,type AccountSection} from "./state"
import {environmentDigest,useCommunity} from "./community-context"
import {money,type AccountData,type Member} from "./community"
import {byId,providers} from "./data"
import {merchantDomain,merchantName,validMerchantName} from "./merchant-profile"
import {SignIn,EmailSecurity} from "./sign-in"
import {timestamp,dateLabel} from "./api"
import {ClaimFirst,ClaimPage,MerchantProbe} from "./merchant"
import {OfferPublisher,Redemptions} from "./benefits"
import {MemberBlock,useMemberAction} from "./member-forms"
import {Button} from "./ui/button"
import {Input} from "./ui/input"
import {MerchantReviews} from "./merchant-reviews"
import {settings} from "./config"
import {isPageHidden} from "./page-visibility"
import {Inbox,SectionMessages,UnreadCount,useAccountFocus} from "./inbox"
import {LifeBuoy} from "lucide-react"
import {accountTicket,ContactSupport} from "./support"

export {SignIn} from "./sign-in"

function CheckIn({user}:{user:Member}){
  const {send,busy}=useMemberAction()
  return <div><Button variant={user.signed?"outline":"default"} disabled={busy||user.signed} onClick={()=>send("account/checkin",{},tr("签到成功，已增加 10 积分"))}><CalendarCheck/>{user.signed?tr("今天已签到"):tr("签到 +10 积分")}</Button></div>
}
function Home({data}:{data:AccountData}){
  const user=data.member!
  const {favorites}=useCommunity()
  const {send,busy}=useMemberAction()
  const profile=data.profile
  const display=profile?.nickname||profile?.id||tr("用户")
  const visible=(path:string)=>!isPageHidden(path,settings.branding.hiddenPages)
  const metrics=[
    {title:tr("可用余额"),value:money(user.credit),to:"account/wallet",icon:Wallet},
    {title:tr("我的积分"),value:user.points,to:"account/wallet",icon:CalendarCheck},
    {title:tr("我的收藏"),value:favorites.length,to:"account/favorites",icon:Bookmark},
    {title:tr("已领取福利"),value:data.usage.length,to:"account/benefits",icon:Gift}
  ].filter(row=>visible(row.to))
  const actions=[
    {to:"verify",title:tr("发起验真"),icon:Fingerprint,tone:"orange"},
    {to:"account/verifications",title:tr("我的验真"),icon:ClipboardCheck,tone:"blue"},
    {to:"submit",title:tr("提交收录"),icon:FileCheck2,tone:"indigo"},
    {to:"offers",title:tr("免费羊毛"),icon:Gift,tone:"rose"},
    {to:"account/merchant",title:tr("站长中心"),icon:Globe2,tone:"teal"},
    {to:"account/security",title:tr("账号安全"),icon:ShieldCheck,tone:"slate"}
  ].filter(row=>visible(row.to))
  const messages=data.messages.filter(row=>!row.section||visible("account/"+row.section)).slice(0,4)
  const wallet=visible("account/wallet")
  const inbox=visible("account/messages")
  return <div className="account-overview">
    <Card className="account-summary">
      <header>
        <Avatar card={{...profile?.card,nickname:display,avatarSeed:profile?.avatarSeed,avatar:profile?.avatar}}/>
        <div className="min-w-0">
          <div className="summary-name"><bdi>{display}</bdi><Link to="account/profile" aria-label={tr("编辑资料")}><Pencil size={15}/></Link></div>
          <p>{tr("加入于 ")}<time dateTime={new Date(user.joinedAt).toISOString()}>{dateLabel(user.joinedAt)}</time></p>
        </div>
        {wallet&&<CheckIn user={user}/>}
      </header>
      {metrics.length>0&&<div className="overview-stats">{metrics.map(({title,value,to,icon:Icon})=>
        <Link to={to} key={title}><span><Icon size={15}/>{title}</span><bdi>{value}</bdi></Link>)}
      </div>}
    </Card>
    {(actions.length>0||profile?.access)&&<Card className="overview-panel">
      <header><h2>{tr("常用功能")}</h2>
        {profile?.access&&<Button variant="ghost" size="sm" disabled={busy} onClick={async()=>{if(await send("account/operator",{},"",false))location.assign(href("ops"))}}><Settings2/>{tr("进入工作台")}<ArrowUpRight/></Button>}
      </header>
      {!!actions.length&&<div className="overview-shortcuts">{actions.map(({to,title,icon:Icon,tone})=>
        <Link key={to} to={to}><span data-tone={tone}><Icon size={21}/></span>{title}</Link>)}</div>}
    </Card>}
    {(wallet||inbox)&&<div className="overview-feed">
      {wallet&&<Card className="overview-panel">
        <header><h2>{tr("最近动态")}</h2><Link to="account/wallet">{tr("查看明细")}<ChevronRight size={14}/></Link></header>
        {data.ledger.length?<ul>{data.ledger.slice(0,4).map(entry=>
          <li key={entry.entryId}>
            <span className="overview-event"><CalendarCheck size={16}/><bdi>{tr(entry.event)}</bdi></span>
            <time>{timestamp(entry.createdAt)}</time>
            <LedgerAmount entry={entry}/>
          </li>)}</ul>:<div className="overview-empty"><ListChecks size={24}/>{tr("暂无积分或余额变动。每日签到可领取 10 积分。")}</div>}
      </Card>}
      {inbox&&<Card className="overview-panel">
        <header><h2>{tr("站内信")}<UnreadCount count={data.messageSummary?.unread.messages}/></h2><Link to="account/messages">{tr("查看全部")}<ChevronRight size={14}/></Link></header>
        {messages.length?<ul>{messages.map(message=>
          <li key={message.id}>
            <Link to="account/messages" className="overview-event" data-unread={!message.read}>
              {message.kind==="announcement"?<Megaphone size={16}/>:<Mail size={16}/>}
              <bdi>{message.section?tr(message.title):message.title}</bdi>
            </Link>
            <time>{timestamp(message.createdAt)}</time>
          </li>)}</ul>:<div className="overview-empty"><Mail size={24}/>{tr("暂时没有站内信。")}</div>}
      </Card>}
    </div>}
  </div>
}
function Security(){
  const {send,busy,fail}=useMemberAction()
  const {go}=useApp()
  return <MemberBlock title={tr("修改登录密码")} note={tr("修改后需要在所有设备重新登录。")}>
    <form className="member-form small-form security-password" onSubmit={async e=>{
      e.preventDefault()
      const data=new FormData(e.currentTarget)
      const newPassword=String(data.get("newPassword"))
      if(newPassword!==data.get("confirm")){fail(tr("两次输入的新密码不一致"));return}
      if(await send("account/password",{password:String(data.get("password")),newPassword},tr("密码已修改，请重新登录")))go("#/login")
    }}>
      <label>{tr("当前密码")}<Input type="password" autoComplete="current-password" name="password" required minLength={10} maxLength={160}/></label>
      <label>{tr("新密码")}<Input type="password" autoComplete="new-password" name="newPassword" required minLength={10} maxLength={160}/></label>
      <label>{tr("确认新密码")}<Input type="password" autoComplete="new-password" name="confirm" required minLength={10} maxLength={160}/></label>
      <Button type="submit" disabled={busy}><KeyRound/>{tr("确认修改")}</Button>
    </form>
  </MemberBlock>
}
const sectionIcons={overview:LayoutGrid,favorites:Bookmark,profile:IdCard,company:Building2,business:Store,verifications:ClipboardCheck,wallet:Wallet,listings:FileCheck2,reviews:MessageSquareText,messages:Mail,support:LifeBuoy,benefits:Gift,security:KeyRound,merchant:Globe2,publish:Ticket,probe:Activity,replies:MessageSquareText}
const business:AccountSection[]=["merchant","publish","probe","replies"]
const accountVisible=(section:AccountSection)=>!isPageHidden("account/"+section,settings.branding.hiddenPages)
function accountSection(section:AccountSection,verified:boolean){
  return !verified&&business.includes(section)&&accountVisible("merchant")?"merchant":section
}
function accountHeading(section:AccountSection,data:AccountData){
  const params=new URLSearchParams(currentRoute().split("?")[1])
  const view=params.get("view")
  const group=params.get("group")??""
  if(section==="support"){
    if(params.get("new")==="1")return tr("新建工单")
    if(accountTicket(params))return tr("工单")+" · "+tr("详情")
  }
  if(section==="wallet"&&params.get("tab")==="orders")return tr("充值订单")
  if(section==="messages"&&params.get("unread")==="1")return tr("站内信")+" · "+tr("未读")
  if(section==="merchant"&&data.owned.includes(params.get("site")??"")){
    if(view==="edit")return tr("编辑站点资料")
    if(view==="groups")return tr("分组展示")
    if(view==="heat")return tr("热度明细")
  }
  if(section==="probe"&&data.owned.length){
    if(view==="groups")return tr("分组展示")
    if(view==="new")return tr("新增授权")
  }
  if(section==="publish"&&data.owned.length&&!params.has("offer")&&(params.get("new")==="1"||data.owned.includes(group)))return tr("新建活动")
  return accountSections[section]
}
function AccountLinks({data,prefix}:{data:AccountData,prefix:"mobile"|"desktop"}){
  const {r,go}=useApp()
  const {send,busy}=useMemberAction()
  const verified=data.owned.length>0
  const current=accountSection(r.account,verified)
  const unread=data.messageSummary?.unread??{}
  const sectionsByGroup:{id:string,title:string,items:AccountSection[]}[]=[
    {id:"personal",title:tr("用户中心"),items:["overview","profile","wallet","security",...(r.account==="company"?["company" as const]:[])]},
    {id:"activity",title:tr("我的记录"),items:["favorites","verifications","listings","reviews","benefits"]},
    {id:"inbox",title:tr("消息与工单"),items:["messages","support"]},
    {id:"sites",title:tr("站长工具"),items:verified?business:business.includes(current)?[current]:["merchant"]}
  ]
  if(data.profile?.card.merchant||r.account==="business")sectionsByGroup.push({id:"business",title:tr("商家服务"),items:["business"]})
  const groups=sectionsByGroup.map(group=>({...group,items:group.items.filter(accountVisible)})).filter(group=>group.items.length)
  const active=groups.find(group=>group.items.includes(current))?.id??"personal"
  const navigation=useNavGroups(active,current,groups.map(group=>group.id))
  const countFor=(item:AccountSection)=>!accountVisible("messages")&&item!=="support"?0:item==="merchant"&&!verified?
    business.filter(accountVisible).reduce((total,key)=>total+(unread[key]??0),0):unread[item]??0
  return <div className="account-navigation workspace-links">
    {groups.map(({id,title,items})=>{
      const open=navigation.open.has(id)
      const count=items.reduce((total,item)=>total+countFor(item),0)
      return <div className="account-section workspace-group" key={id} data-current={active===id}>
        <button type="button" aria-expanded={open} aria-controls={prefix+"-account-nav-"+id} onClick={()=>navigation.toggle(id)}>
          <span>{title}</span>{!open&&<UnreadCount count={count}/>}<ChevronDown size={14}/>
        </button>
        <div hidden={!open} id={prefix+"-account-nav-"+id}>
          {items.map(k=>{
            const Icon=sectionIcons[k]
            return <Link key={k} to={k==="overview"?"account":"account/"+k} aria-current={current===k?"page":undefined}>
              <Icon size={17}/><span>{accountSections[k]}</span><UnreadCount count={countFor(k)}/>
            </Link>
          })}
        </div>
      </div>
    })}
    <div className="workspace-exit">
      <button type="button" disabled={busy} className="exit-link" onClick={async()=>{
        if(await send("account/logout",{},tr("已退出登录")))go("#/")
      }}><LogOut size={17}/>{tr("退出登录")}</button>
    </div>
  </div>
}
export function AccountMobileMenu({data}:{data:AccountData}){
  const {r}=useApp()
  const current=accountSection(r.account,!!data.owned.length)
  return <div className="account-mobile-heading">
    <WorkspaceDrawer name={settings.branding.name} area="account" label={tr("账号工作区")}>
      <AccountLinks key={data.member?.id} data={data} prefix="mobile"/>
    </WorkspaceDrawer>
    <span>{accountHeading(current,data)}</span>
  </div>
}
function MerchantActivation({data}:{data:AccountData}){
  const {r}=useApp()
  const site=r.group?byId(r.group):undefined
  const target=site&&!site.verifiedOwner?site:undefined
  const {send,busy,fail}=useMemberAction()
  const [website,setWebsite]=useState(data.business.mainDomain??target?.domain??"")
  const [customName,setCustomName]=useState<string|undefined>(data.business.businessName??undefined)
  const domain=merchantDomain(website)
  const matched=domain?providers.find(p=>p.domain===domain||p.domain==="www."+domain):undefined
  const suggested=domain?merchantName("",domain,matched?.name):""
  return <MemberBlock title={tr("填写站长资料")} help={tr("填写主域名后即可申请认领。通过域名验证后，即可编辑网站资料、发布福利和授权探测。")}>
    {target&&<p className="probe-advice">{tr("正在认领")} <b>{target.name}</b>{tr("，开通后可验证")} {target.domain} {tr("的归属。")}</p>}
    <form className="member-form activation-fields" onSubmit={async e=>{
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
      <Button type="submit" disabled={busy}><Globe2 size={16}/>{busy?tr("正在保存…"):tr("保存并继续")}</Button>
    </form>
  </MemberBlock>
}
export function AccountPage(){
  const {r}=useApp()
  const {account,accountError}=useCommunity()
  const user=account?.member
  const merchant=business.includes(r.account)
  const next=currentRoute()
  const verified=!!account?.owned.length
  const current=accountSection(r.account,verified)
  const heading=account&&user?accountHeading(current,account):accountSections[r.account]
  const title=heading===accountSections[current]||heading.startsWith(accountSections[current]+" · ")?heading:heading+" · "+accountSections[current]
  useEffect(()=>{
    document.title=title+" · "+settings.branding.name
    const meta=document.querySelector<HTMLMetaElement>('meta[property="og:title"]')
    if(meta)meta.content=document.title
  },[title,user?.id])
  useAccountFocus(user?.id)
  if(!account)return <section className="wrap page">{accountError?<SignIn next={next}/>:<div className="account-wait"><h1>{tr("用户中心")}</h1><p>{tr("正在读取账号…")}</p></div>}</section>
  if(!user)return <section className="wrap page"><SignIn next={next}/></section>
  const profile=account.profile
  const station=current==="merchant"
  const notices=accountVisible("messages")
  return <section className="wrap page account-page">
    <nav className="account-menu workspace-scroll" aria-label={tr("账号工作区")}>
      <div className="account-desktop"><AccountLinks key={user.id} data={account} prefix="desktop"/></div>
    </nav>
    <div className="account-content">
        <header className="account-heading" data-title={title}>
          <h1>{heading}</h1>
          {merchant&&<span className="merchant-badge">{verified?<ShieldCheck size={14}/>:<Globe2 size={14}/>}{verified?tr("认证站长"):tr("待认证")}</span>}
        </header>
        <div className="member-body" data-account={r.account} key={user.id+"/"+r.account}>
          {notices&&<SectionMessages data={account} section={r.account}/>}
          {notices&&!verified&&r.account==="merchant"&&accountVisible("publish")&&<SectionMessages data={account} section="publish"/>}
          {r.account==="verifications"&&<MemberBlock title={tr("检测记录")} help={tr("个人检测报告默认永久保存，管理员可按条件清理。提前结束的报告不公开。")} action={<Link className="read-link" to="verify">{tr("发起验真")}<ArrowRight size={14}/></Link>}><div className="member-reports"><MyReports accountView/></div></MemberBlock>}
          {r.account==="overview"&&<Home data={account}/>}
          {r.account==="favorites"&&<SavedProviders/>}
          {r.account==="profile"&&profile&&<ProfileEditor profile={profile} joinedAt={user.joinedAt}/>}
          {r.account==="company"&&<CompanyPage data={account}/>}
          {r.account==="business"&&<BusinessPage data={account}/>}
          {r.account==="wallet"&&<Balance data={account}/>}
          {r.account==="listings"&&<Applications data={account}/>}
          {r.account==="reviews"&&<PersonalReviews data={account}/>}
          {r.account==="messages"&&<Inbox data={account}/>}
          {r.account==="support"&&<ContactSupport member={user.id}/>}
          {r.account==="benefits"&&<Redemptions data={account}/>}
          {r.account==="security"&&<div className="account-security"><EmailSecurity><Security/></EmailSecurity></div>}
          {station&&<>
            {!verified&&["submit","account/listings","account/company"].some(path=>!isPageHidden(path,settings.branding.hiddenPages))&&<div className="station-console">
              <Link to="submit"><FileCheck2 size={19}/><span><b>{tr("提交收录")}</b><small>{tr("添加尚未收录的网站")}</small></span><ChevronRight size={15}/></Link>
              <Link to="account/listings"><ClipboardCheck size={19}/><span><b>{tr("收录申请")}</b><small>{tr("查看提交与审核进度")}</small></span><ChevronRight size={15}/></Link>
              <Link to="account/company"><Building2 size={19}/><span><b>{tr("企业认证")}</b><small>{tr("独立核验企业身份")}</small></span><ChevronRight size={15}/></Link>
            </div>}
            {account.business.enabled?<ClaimPage key={r.group} data={account}/>:<MerchantActivation key={r.group} data={account}/>}
            {verified?<AppealRecords scope="submitted"/>:<p className="profile-help"><ShieldCheck size={15}/>{tr("认证后将开放站点资料、分组展示、福利、探测授权和评价申诉。")}</p>}
          </>}
          {merchant&&!verified&&!station&&<ClaimFirst/>}
          {r.account==="publish"&&verified&&<OfferPublisher data={account}/>}
          {r.account==="probe"&&verified&&<MerchantProbe data={account}/>}
          {r.account==="replies"&&verified&&<MerchantReviews data={account}/>}

        </div>
    </div>
  </section>
}
