import {DefaultAvatar} from "./default-avatar"
import {useEffect,useLayoutEffect,useRef,useState} from "react"
import {Boxes,ChevronDown,ChevronRight,Ellipsis,Globe2,IdCard,LifeBuoy,LogOut,ShieldCheck,Mail,Megaphone,Store,UserRound,X} from "lucide-react"
import {href,tr} from "./i18n"
import {get,post,timestamp} from "./api"
import {useCommunity} from "./community-context"
import {useMemberAction} from "./member-forms"
import {Link,useApp} from "./state"
import {Button} from "./ui/button"
import {Popover,PopoverContent,PopoverTrigger} from "./ui/popover"
import type {PublicAnnouncement} from "./messages"
import {settings} from "./config"
import {isPageHidden} from "./page-visibility"

type NavigationLink={to:string,label:string,active:boolean,Icon?:typeof Store}

function NavigationPopover({label,links,overflow=false,hidden=false}:{label:string,links:NavigationLink[],overflow?:boolean,hidden?:boolean}){
  const {r}=useApp()
  const [open,toggle]=useState(false)
  useEffect(()=>toggle(false),[r,hidden,links.length])
  const current=links.some(link=>link.active)
  return <Popover open={open} onOpenChange={toggle}>
    <PopoverTrigger aria-label={label} aria-current={current?"true":undefined} aria-hidden={hidden||undefined} tabIndex={hidden?-1:undefined}
      data-main-link={overflow?undefined:""} onKeyDown={event=>{if(event.key==="ArrowDown"){event.preventDefault();toggle(true)}}}
      className={overflow?"nav-more":"nav-directory flex shrink-0 items-center gap-1 self-stretch whitespace-nowrap"+(hidden?" nav-measure":"")}>
      {overflow?<Ellipsis size={19}/>:<>{label}<ChevronDown size={14} aria-hidden="true"/></>}
    </PopoverTrigger>
    <PopoverContent aria-label={label} className={"profile-panel nav-options"+(overflow?"":" nav-directory-options")}
      align={overflow?"end":"start"} sideOffset={4} collisionPadding={12} onKeyDown={event=>{
        const {key,currentTarget,target}=event
        if(!["ArrowDown","ArrowUp","Home","End"].includes(key))return
        event.preventDefault()
        const items=Array.from(currentTarget.querySelectorAll("a"))
        const index=items.findIndex(item=>item===target)
        if(key==="Home")items[0]?.focus()
        else if(key==="End")items.at(-1)?.focus()
        else if(key==="ArrowDown")(items[index+1]??items[0])?.focus()
        else (items[index-1]??items.at(-1))?.focus()
      }}>
      {links.map(({to,label,active,Icon})=><Link key={to} to={to} aria-current={active?"page":undefined}>{Icon&&<Icon aria-hidden="true"/>}{label}</Link>)}
    </PopoverContent>
  </Popover>
}

export function MainNavigation(){
  const {r}=useApp()
  const directory=[
    {to:"providers",label:tr("服务商"),active:r.page==="providers"||r.page==="site",Icon:Store},
    {to:"models",label:tr("模型库"),active:r.page==="models"||r.page==="model",Icon:Boxes}
  ].filter(row=>!isPageHidden(row.to,settings.branding.hiddenPages))
  const entries=[
    {to:"",label:tr("首页"),active:r.page==="home"},
    {to:"directory",label:tr("服务目录"),links:directory},
    {to:"ranking",label:tr("排行榜"),active:r.page==="ranking"},
    {to:"verify",label:tr("模型验真"),active:r.page==="verify"||r.page==="check"},
    {to:"tools",label:tr("工具"),active:r.page==="tools"},
    {to:"status",label:tr("可用性"),active:r.page==="status"},
    {to:"reports",label:tr("检测报告"),active:r.page==="reports"||r.page==="report"},
    {to:"offers",label:tr("免费羊毛"),active:r.page==="offers"}
  ].filter(row=>row.links?row.links.length>0:!isPageHidden(row.to,settings.branding.hiddenPages))
  const nav=useRef<HTMLElement>(null)
  const [visible,show]=useState(entries.length)
  useLayoutEffect(()=>{
    const bar=nav.current!
    const links=Array.from(bar.querySelectorAll<HTMLElement>("[data-main-link]"))
    function measure(){
      const gap=parseFloat(getComputedStyle(bar).columnGap)||0
      const sizes=links.map(link=>link.getBoundingClientRect().width)
      let count=sizes.length
      let used=sizes.reduce((sum,w)=>sum+w,0)+gap*(count-1)
      if(used>bar.clientWidth){
        used+=gap+32
        while(count&&used>bar.clientWidth)used-=gap+sizes[--count]
      }
      show(count)
    }
    const resize=new ResizeObserver(measure)
    resize.observe(bar)
    links.forEach(el=>resize.observe(el))
    measure()
    return ()=>resize.disconnect()
  },[settings.branding.revision])
  const more=entries.slice(visible).flatMap<NavigationLink>(row=>row.links??[row])
  return <nav className="public-nav" ref={nav} aria-label={tr("主导航")}>
    {entries.map((row,i)=>row.links?<NavigationPopover key={row.to} label={row.label} links={row.links} hidden={i>=visible}/>:
      <Link key={row.to} to={row.to} data-main-link="" className={i>=visible?"nav-measure":undefined}
      aria-hidden={i>=visible||undefined} tabIndex={i>=visible?-1:undefined} aria-current={row.active?"page":undefined}>{row.label}</Link>)}
    {!!more.length&&<NavigationPopover label={tr("更多导航")} links={more} overflow/>}
  </nav>
}

export function AccountButton(){
  const {account}=useCommunity()
  const {go}=useApp()
  const {busy,send}=useMemberAction()
  const [open,setOpen]=useState(false)
  if(!account?.member)return <Link to="login" className="user-link login-action" aria-label={tr("登录或注册")}><UserRound size={15}/><span>{tr("登录")}</span></Link>
  const display=account.profile?.nickname||account.profile?.id||tr("用户")
  const avatar=account.profile?.avatar?<img alt="" src={"/api/v1/avatars/"+account.profile.avatar}/>:account.profile?.avatarSeed!==undefined?<DefaultAvatar seed={account.profile.avatarSeed}/>:<UserRound size={17}/>
  const unread=isPageHidden("account/messages",settings.branding.hiddenPages)?0:account.messageSummary?.unread.messages??account.messages.filter(row=>!row.read).length
  const support=isPageHidden("account/support",settings.branding.hiddenPages)?0:account.messageSummary?.unread.support??0
  return <Popover open={open} onOpenChange={setOpen}>
    <PopoverTrigger className="profile-trigger" aria-label={tr("用户中心")} title={tr("用户中心")}>
      <span className="profile-avatar">{avatar}{unread+support>0&&<i/>}</span><ChevronDown size={13}/>
    </PopoverTrigger>
    <PopoverContent className="profile-panel" align="end" sideOffset={11} collisionPadding={10} aria-label={tr("用户中心")}>
      <header><span className="profile-avatar">{avatar}</span><bdi>{display}</bdi></header>
      <div onClick={e=>{if((e.target as Element).closest("a"))setOpen(false)}}>
        <Link to="account"><UserRound/>{tr("用户中心")}</Link>
        <Link to="account/messages"><Mail/>{tr("站内信")}{unread>0&&<small>{unread}</small>}</Link>
        <Link to="account/support"><LifeBuoy/>{tr("联系我们")}{support>0&&<small>{support}</small>}</Link>
        <Link to="account/profile"><IdCard/>{tr("个人资料")}</Link>
        <Link to="account/merchant"><Globe2/>{tr("站长中心")}</Link>
        <Link to="account/business"><Store/>{tr("商家中心")}</Link>
        {account.profile?.access&&<button disabled={busy} onClick={async()=>{if(await send("account/operator",{},"",false))location.assign(href("ops"))}}><ShieldCheck/>{tr("管理工作台")}</button>}
        <Link to="announcements"><Megaphone/>{tr("平台公告")}</Link>
      </div>
      <button disabled={busy} onClick={async()=>{
        if(await send("account/logout",{},tr("已退出登录"))){setOpen(false);go("#/")}
      }}><LogOut/>{tr("退出登录")}</button>
    </PopoverContent>
  </Popover>
}

const hidden=new Set<string>()
function dismissed(key:string){
  if(hidden.has(key))return true
  try{return localStorage.getItem(key)==="1"}catch{return false}
}
function dismiss(key:string){
  hidden.add(key)
  try{localStorage.setItem(key,"1")}catch{/* Keep the session fallback when storage is disabled. */}
}
export function SiteNotices(){
  const {r}=useApp()
  const {account,refresh}=useCommunity()
  const [rows,setRows]=useState<PublicAnnouncement[]>([])
  const [closed,closePopup]=useState("")
  const [hiddenBar,hideBar]=useState("")
  const dialog=useRef<HTMLDialogElement>(null)
  const member=account?.member?.id??"guest"
  useEffect(()=>{
    const controller=new AbortController()
    async function check(){
      if(document.hidden)return
      try{setRows(await get<PublicAnnouncement[]>("announcements",controller.signal))}
      catch{if(!controller.signal.aborted)setRows([])}
    }
    void check()
    const timer=window.setInterval(check,180000)
    document.addEventListener("visibilitychange",check)
    return ()=>{controller.abort();clearInterval(timer);document.removeEventListener("visibilitychange",check)}
  },[])
  const bar=rows.find(row=>row.topBar)
  const popup=rows.find(row=>row.popup)
  const barKey="rs.bar."+bar?.id
  const popupKey="rs.notice."+member+"."+popup?.id
  const read=account?.messages.some(m=>m.id===popup?.id&&m.read)
  const allow=account&&!["login","register","account","announcements"].includes(r.page)
  const current=allow&&!read&&closed!==popupKey&&!dismissed(popupKey)?popup:undefined
  useEffect(()=>{
    if(current&&!dialog.current?.open)dialog.current?.showModal()
    if(!current&&dialog.current?.open)dialog.current.close()
  },[current?.id])
  function finish(){
    if(!current)return
    const key="rs.notice."+member+"."+current.id
    dismiss(key)
    closePopup(key)
    if(account?.member&&!isPageHidden("account/messages",settings.branding.hiddenPages)&&!account.messages.some(m=>m.id===current.id&&m.read)){
      void post("account/messages/read",{id:current.id}).then(refresh).catch(()=>console.warn("Announcement receipt unavailable"))
    }
  }
  return <>
    {bar&&r.page!=="announcements"&&hiddenBar!==barKey&&!dismissed(barKey)&&<aside className="platform-strip" aria-label={tr("平台公告")}>
      <div className="wrap"><Link to={"announcements/"+bar.id}><Megaphone size={15}/><b>{bar.title}</b><ChevronRight size={14}/></Link>
      <button aria-label={tr("关闭提示")} onClick={()=>{dismiss(barKey);hideBar(barKey)}}><X size={14}/></button></div>
    </aside>}
    <dialog className="notice-modal" ref={dialog} aria-labelledby="notice-title" onCancel={e=>{e.preventDefault();finish()}}>
      {current&&<>
        <header><Megaphone size={16}/>{tr("平台公告")}<button onClick={finish} aria-label={tr("关闭提示")}><X size={17}/></button></header>
        <h2 id="notice-title">{current.title}</h2><time>{timestamp(current.createdAt)}</time>
        <p>{current.body}</p>
        <footer><div onClick={finish}><Link to={"announcements/"+current.id}>{tr("详情")}<ChevronRight size={14}/></Link></div>
        <Button onClick={finish}>{tr("知道了")}</Button></footer>
      </>}
    </dialog>
  </>
}
