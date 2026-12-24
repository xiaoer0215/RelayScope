import {useEffect,useState} from "react"
import {ArrowRight,ChevronLeft,ChevronRight,Inbox as Tray,Mail,MailOpen,Megaphone} from "lucide-react"
import {get,messageFor,sessionEvents,timestamp} from "./api"
import {settings} from "./config"
import {isPageHidden} from "./page-visibility"
import type {AccountData,Message} from "./community"
import {tr} from "./i18n"
import {useMemberAction} from "./member-forms"
import {accountSections,currentRoute,Link,pageUrl,useApp,type AccountSection} from "./state"
import {Button} from "./ui/button"

// Account notifications point at a specific record. Once filters change, that
// record should no longer override the chosen page or take focus on reload.
export function useAccountQuery(){
  const {go}=useApp()
  const [,sync]=useState(0)
  const route=currentRoute()
  const [path,query]=route.split("?")
  const params=new URLSearchParams(query)
  const requested=params.get("page")??""
  const page=/^[1-9]\d{0,5}$/.test(requested)?Number(requested):1
  function navigate(changes:Record<string,string>,replace=false){
    const [current,search]=currentRoute().split("?")
    if(current!==path)return
    const next=new URLSearchParams(search)
    for(const key of ["listing","review","offer","appeal","site","page"])next.delete(key)
    for(const [key,value] of Object.entries(changes))if(value)next.set(key,value);else next.delete(key)
    const url=path+(next.size?"?"+next.toString():"")
    if(url===currentRoute())return
    if(!replace)return go("#/"+url)
    history.replaceState({...history.state,y:window.scrollY},"",pageUrl(url))
    sync(value=>value+1)
  }
  return {params,page,navigate}
}

export function UnreadCount({count}:{count?:number}){
  return count?<span className="account-unread" aria-label={tr("{{count}} 条未读消息",{count})} dir="ltr">{count}</span>:null
}

export function useAccountFocus(member?:string){
  const route=currentRoute()
  useEffect(()=>{
    if(!member)return
    const query=new URLSearchParams(route.split("?")[1])
    const kind=["listing","appeal","review","offer","site"].find(k=>query.has(k))
    if(!kind)return
    const id=kind+"-"+query.get(kind)
    let release:(()=>void)|undefined
    const focus=()=>{
      const target=document.getElementById(id)
      if(!target)return false
      // A deep link may focus a whole record once. Do not leave a form or row
      // as a click-to-focus target after the user moves to its controls.
      const temporary=!target.hasAttribute("tabindex")
      target.dataset.recordTarget=kind
      if(temporary)target.tabIndex=-1
      const reset=()=>{
        target.removeEventListener("blur",reset)
        if(temporary)target.removeAttribute("tabindex")
        delete target.dataset.recordTarget
      }
      release=reset
      target.addEventListener("blur",reset,{once:true})
      target.focus({preventScroll:true})
      target.scrollIntoView({block:"center"})
      return true
    }
    if(focus())return release
    // Appeal records load separately from the account.
    const observer=new MutationObserver(()=>{if(focus())observer.disconnect()})
    observer.observe(document.querySelector(".member-body")??document.body,{childList:true,subtree:true})
    const timer=window.setTimeout(()=>observer.disconnect(),10000)
    return ()=>{observer.disconnect();window.clearTimeout(timer);release?.()}
  },[member,route])
}

function notificationBody(message:Message){
  if(!message.section)return message.body
  if(message.title==="官网访问已暂停"){
    const domain=message.body.split(" ")[0]
    if(domain&&message.body.startsWith(domain+" 的官网已连续"))return tr("{{domain}} 的官网已连续至少 24 小时未通过在线检测，平台已暂停官网和接入入口。请检查域名解析、HTTPS 证书及网站服务。检测恢复正常后，入口将自动开放。",{domain})
  }
  if(message.title==="站点收到新评价"){
    const rating=/^(.+) 收到一条 ([1-5]) 星评价，可查看详情并回复。$/.exec(message.body)
    if(rating)return tr("{{site}} 收到一条 {{stars}} 星评价，可查看详情并回复。",{site:rating[1],stars:rating[2]})
  }
  if(message.section==="merchant"&&["热度增长待复核","热度复核结果"].includes(message.title)){
    const parts=/^(\S+ · )(?:(\d{4}-\d{2}-\d{2}) )?(.+?)(?: 当前热度为 (-?\d+)。如有异议，请通过“联系我们”提交说明。)?$/.exec(message.body)
    if(parts){
      const [,site,date,notice,heat]=parts
      const text=date?tr("{{date}} "+notice,{date}):tr(notice)
      return site+text+(heat===undefined?"":" "+tr("当前热度为 {{heat}}。如有异议，请通过“联系我们”提交说明。",{heat}))
    }
  }
  if(["站点域名已变更","站长认证已通过","你的回复收到新回应","你的评价收到新回复","评价计分已更新","在线试用已截止","福利活动已下架","评价申诉已关闭"].includes(message.title)){
    // Offer names may themselves contain the separator.
    const split=message.body.lastIndexOf(" · ")
    if(split>=0)return message.body.slice(0,split+3)+tr(message.body.slice(split+3))
  }
  if(message.section==="profile"||message.section==="security"||message.body===message.title||message.title==="认证资料已过期")return tr(message.body)
  return message.body
}

function MessageText({body}:{body:string}){
  const [expanded,setExpanded]=useState(false)
  const lines=body.split("\n")
  const long=body.length>160||lines.length>3
  const preview=long&&!expanded?Array.from(lines.slice(0,3).join("\n")).slice(0,160).join("").trimEnd()+"…":body
  return <div className="personal-message-text">
    <p dir="auto">{preview}</p>
    {long&&<button type="button" aria-expanded={expanded} onClick={()=>setExpanded(!expanded)}>{expanded?tr("收起"):tr("展开全文")}</button>}
  </div>
}

function MessageList({rows,data,section}:{rows:Message[],data:AccountData,section?:string}){
  const {send,busy}=useMemberAction()
  const {go}=useApp()
  async function read(message:Message,follow=false){
    if(!message.read){
      const ok=await send("account/messages/read",{id:message.id,expectedMember:data.member!.id},follow?"":tr("已标为已读"))
      if(!ok)return
      sessionEvents?.postMessage("messages")
    }
    if(follow&&message.href)go(pageUrl(message.href))
  }
  return <div className={section?"section-messages":"inbox-list"}>
    {rows.map(message=>{
      const category=message.kind==="announcement"?tr("平台公告"):message.section&&Object.hasOwn(accountSections,message.section)?
        accountSections[message.section as AccountSection]:tr("账号通知")
      const Icon=message.kind==="announcement"?Megaphone:message.read?MailOpen:Mail
      const title=message.section?tr(message.title):message.title
      const linked=message.href&&!isPageHidden(message.href,settings.branding.hiddenPages)
      return <article className={"inbox-item"+(message.read?" read":" unread")} key={message.id}>
        <span className="mail-icon" aria-hidden="true"><Icon size={18}/></span>
        <div className="mail-content">
          <header>
            <h3>{!message.read&&<i aria-label={tr("未读")} role="img"/>}{linked?<button type="button" disabled={busy} onClick={()=>void read(message,true)}><bdi>{title}</bdi></button>:<bdi>{title}</bdi>}</h3>
            <time dir="ltr" dateTime={new Date(message.createdAt).toISOString()}>{timestamp(message.createdAt)}</time>
          </header>
          <MessageText body={notificationBody(message)}/>
          <footer>
            <span>{category}</span>
            {!message.read&&<button type="button" disabled={busy} onClick={()=>void read(message)}><MailOpen size={14}/>{tr("标为已读")}</button>}
            {linked&&<button type="button" disabled={busy} onClick={()=>void read(message,true)}>{tr("详情")}<ArrowRight size={14} className="rtl:rotate-180"/></button>}
          </footer>
        </div>
      </article>
    })}
  </div>
}

function ReadAll({data,section}:{data:AccountData,section?:string}){
  const {send,busy}=useMemberAction()
  return <Button size="sm" variant="outline" disabled={busy} onClick={async()=>{
    if(await send("account/messages/read",{expectedMember:data.member!.id,...(section?{section}:{all:true})},tr("已标为已读")))
      sessionEvents?.postMessage("messages")
  }}><MailOpen/>{tr("全部标为已读")}</Button>
}

export function SectionMessages({data,section}:{data:AccountData,section:AccountSection}){
  const count=data.messageSummary?.unread[section]??0
  const rows=data.messages.filter(row=>!row.read&&row.section===section).slice(0,3)
  const [open,expand]=useState(false)
  const [earlier,setEarlier]=useState<{source:Message[],rows?:Message[],error?:string}>()
  const incomplete=rows.length<Math.min(3,count)
  useEffect(()=>{
    if(!open||!incomplete||section==="publish")return
    const controller=new AbortController()
    get<Message[]>("account/messages?unreadSection="+section,controller.signal).then(rows=>{
      if(!controller.signal.aborted)setEarlier({source:data.messages,rows})
    }).catch(error=>{if(!controller.signal.aborted)setEarlier({source:data.messages,error:messageFor(error)})})
    return ()=>controller.abort()
  },[open,incomplete,section,data.messages])
  if(!count||section==="messages"||section==="support")return null
  if(section==="publish")return <Link className="publish-inbox-link" to="account/messages?unread=1">
    <Mail size={15}/>{count}{tr(" 条未读消息")}<ArrowRight size={14}/>
  </Link>
  const preview=incomplete&&earlier?.source===data.messages?earlier:undefined
  return <details key={currentRoute()} className="section-notices personal-notices" onToggle={event=>expand(event.currentTarget.open)}>
    <summary><Mail size={16}/>{accountSections[section]} · {count}{tr(" 条未读消息")}</summary>
    {preview?.error?<p className="p-3" role="alert">{preview.error}</p>:
      incomplete&&!preview?<p className="p-3" role="status">{tr("正在加载…")}</p>:
        <MessageList rows={preview?.rows??rows} data={data} section={section}/>}
    <footer><Link className="read-link" to="account/messages">{tr("站内信")}<ArrowRight size={14}/></Link>
      <ReadAll data={data} section={section}/></footer>
  </details>
}

export function Inbox({data}:{data:AccountData}){
  const {params,page,navigate}=useAccountQuery()
  const onlyUnread=params.get("unread")==="1"
  const move=(next:number)=>navigate({page:next>1?String(next):""})
  const [earlier,setEarlier]=useState<{path:string,rows?:Message[],error?:string}>()
  const [retry,refresh]=useState(0)
  const total=data.messageSummary?.total??data.messages.length
  const unread=data.messageSummary?.unread.messages??data.messages.filter(message=>!message.read).length
  const pages=Math.max(1,Math.ceil((onlyUnread?unread:total)/100))
  const current=Math.min(page,pages)
  const fetchPage=current>1||onlyUnread&&unread>0&&data.messages.length<total
  const path=fetchPage?"account/messages?page="+current+(onlyUnread?"&unread=1":""):""
  useEffect(()=>{
    if(!path)return
    const controller=new AbortController()
    get<Message[]>(path,controller.signal).then(rows=>{
      if(!controller.signal.aborted)setEarlier({path,rows})
    }).catch(error=>{if(!controller.signal.aborted)setEarlier({path,error:messageFor(error)})})
    return ()=>controller.abort()
  },[path,data.messages,retry])
  const rows=!path?data.messages.filter(row=>!onlyUnread||!row.read):earlier?.path===path?earlier.rows:undefined
  const error=path&&earlier?.path===path?earlier.error:""
  return <section className="member-panel mail-panel personal-mail">
    <div className="mail-toolbar">
      <div className="mail-tabs" role="group" aria-label={tr("站内信")}>
        <button type="button" aria-pressed={!onlyUnread} onClick={()=>navigate({unread:""})}>{tr("全部")}<bdi>{total}</bdi></button>
        <button type="button" aria-pressed={onlyUnread} onClick={()=>navigate({unread:"1"})}>{tr("未读")}<bdi>{unread}</bdi></button>
      </div>
      {unread>0&&<ReadAll data={data}/>}
    </div>
    {error?<p role="alert" className="mail-empty">{error} <Button variant="outline" onClick={()=>refresh(n=>n+1)}>{tr("重试")}</Button></p>:
      !rows?<p className="mail-empty" role="status">{tr("正在加载…")}</p>:!rows.length?<p className="mail-empty"><Tray size={24}/>{onlyUnread?tr("没有未读消息"):tr("暂时没有站内信。")}</p>:<MessageList data={data} rows={rows}/>}
    {pages>1&&<div className="mail-pager">
      <Button variant="outline" size="icon" aria-label={tr("上一页")} disabled={current===1} onClick={()=>move(current-1)}><ChevronLeft className="rtl:rotate-180"/></Button>
      <span dir="ltr">{current} / {pages}</span>
      <Button variant="outline" size="icon" aria-label={tr("下一页")} disabled={current===pages} onClick={()=>move(current+1)}><ChevronRight className="rtl:rotate-180"/></Button>
    </div>}
  </section>
}
