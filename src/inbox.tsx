import {useEffect,useState} from "react"
import {ArrowRight,ChevronLeft,ChevronRight,Inbox as Tray,Mail,MailOpen,Megaphone} from "lucide-react"
import {get,messageFor,sessionEvents,timestamp} from "./api"
import type {AccountData,Message} from "./community"
import {tr} from "./i18n"
import {useMemberAction} from "./member-forms"
import {accountSections,currentRoute,Link,pageUrl,useApp,type AccountSection} from "./state"
import {Button} from "./ui/button"

export function UnreadCount({count}:{count?:number}){
  return count?<span className="account-unread" aria-label={count+tr(" 条未读消息")} dir="ltr">{count}</span>:null
}

export function useAccountFocus(member?:string){
  const route=currentRoute()
  useEffect(()=>{
    if(!member)return
    const query=new URLSearchParams(route.split("?")[1])
    const kind=["listing","appeal","review","offer","site"].find(k=>query.has(k))
    if(!kind)return
    const id=kind+"-"+query.get(kind)
    const focus=()=>{
      const target=document.getElementById(id)
      if(!target)return false
      target.tabIndex=-1
      target.focus({preventScroll:true})
      target.scrollIntoView({block:"center"})
      return true
    }
    if(focus())return
    // Appeal records load separately from the account.
    const observer=new MutationObserver(()=>{if(focus())observer.disconnect()})
    observer.observe(document.querySelector(".member-body")??document.body,{childList:true,subtree:true})
    const timer=window.setTimeout(()=>observer.disconnect(),10000)
    return ()=>{observer.disconnect();window.clearTimeout(timer)}
  },[member,route])
}

function notificationBody(message:Message){
  if(!message.section)return message.body
  if(message.title==="站点收到新评价"){
    const rating=/^(.+) 收到一条 ([1-5]) 星评价，可查看详情并回复。$/.exec(message.body)
    if(rating)return tr("{{site}} 收到一条 {{stars}} 星评价，可查看详情并回复。",{site:rating[1],stars:rating[2]})
  }
  if(["站点域名已变更","站长认证已通过","你的回复收到新回应","你的评价收到新回复","评价计分已更新"].includes(message.title)){
    const split=message.body.indexOf(" · ")
    if(split>=0)return message.body.slice(0,split+3)+tr(message.body.slice(split+3))
  }
  if(message.section==="profile"||message.body===message.title||message.title==="认证资料已过期")return tr(message.body)
  return message.body
}

function MessageList({rows,data,section}:{rows:Message[],data:AccountData,section?:string}){
  const {send,busy}=useMemberAction()
  const {go}=useApp()
  async function read(message:Message){
    if(!message.read){
      const ok=await send("account/messages/read",{id:message.id,expectedMember:data.member!.id},message.href?"":tr("已标为已读"))
      if(!ok)return
      sessionEvents?.postMessage("messages")
    }
    if(message.href)go(pageUrl(message.href))
  }
  return <div className={section?"section-messages":"inbox-list"}>
    {rows.map(message=>{
      const category=message.kind==="announcement"?tr("平台公告"):message.section&&Object.hasOwn(accountSections,message.section)?
        accountSections[message.section as AccountSection]:tr("账号通知")
      const Icon=message.kind==="announcement"?Megaphone:message.read?MailOpen:Mail
      const title=message.section?tr(message.title):message.title
      return <article className={"inbox-item"+(message.read?" read":" unread")} key={message.id}>
        <span className="mail-icon" aria-hidden="true"><Icon size={18}/></span>
        <div className="mail-content">
          <header><span>{!message.read&&<i aria-label={tr("未读")} role="img"/>}{category}</span><time>{timestamp(message.createdAt)}</time></header>
          <h3 dir="auto">{message.href?<button type="button" disabled={busy} onClick={()=>void read(message)}>{title}</button>:title}</h3>
          <p dir="auto">{notificationBody(message)}</p>
          {(message.href||!message.read)&&<footer>
            {message.href&&<button type="button" disabled={busy} onClick={()=>void read(message)}>{tr("详情")}<ArrowRight size={14} className="rtl:rotate-180"/></button>}
            {!message.read&&<button type="button" disabled={busy} onClick={()=>void read({...message,href:null})}><MailOpen size={14}/>{tr("标为已读")}</button>}
          </footer>}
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
    if(!open||!incomplete)return
    const controller=new AbortController()
    get<Message[]>("account/messages?unreadSection="+section,controller.signal).then(rows=>{
      if(!controller.signal.aborted)setEarlier({source:data.messages,rows})
    }).catch(error=>{if(!controller.signal.aborted)setEarlier({source:data.messages,error:messageFor(error)})})
    return ()=>controller.abort()
  },[open,incomplete,section,data.messages])
  if(!count||section==="messages"||section==="support")return null
  const preview=incomplete&&earlier?.source===data.messages?earlier:undefined
  return <details className="section-notices" onToggle={event=>expand(event.currentTarget.open)}>
    <summary><Mail size={16}/>{accountSections[section]} · {count}{tr(" 条未读消息")}</summary>
    {preview?.error?<p className="p-3" role="alert">{preview.error}</p>:
      incomplete&&!preview?<p className="p-3" role="status">{tr("正在加载…")}</p>:
        <MessageList rows={preview?.rows??rows} data={data} section={section}/>}
    <footer><Link className="read-link" to="account/messages">{tr("站内信")}<ArrowRight size={14}/></Link>
      <ReadAll data={data} section={section}/></footer>
  </details>
}

export function Inbox({data}:{data:AccountData}){
  const [page,move]=useState(1)
  const [onlyUnread,filter]=useState(false)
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
  return <section className="member-panel mail-panel">
    <div className="mail-toolbar">
      <div className="mail-tabs" role="group" aria-label={tr("站内信")}>
        <button type="button" aria-pressed={!onlyUnread} onClick={()=>{filter(false);move(1)}}>{tr("全部")}<bdi>{total}</bdi></button>
        <button type="button" aria-pressed={onlyUnread} onClick={()=>{filter(true);move(1)}}>{tr("未读")}<bdi>{unread}</bdi></button>
      </div>
      {unread>0&&<ReadAll data={data}/>}
    </div>
    {error?<p role="alert" className="mail-empty">{error} <Button variant="outline" onClick={()=>refresh(n=>n+1)}>{tr("重试")}</Button></p>:
      !rows?<p className="mail-empty" role="status">{tr("正在加载…")}</p>:!rows.length?<p className="mail-empty"><Tray size={24}/>{onlyUnread?tr("没有未读消息"):tr("暂时没有站内信。")}</p>:<MessageList data={data} rows={rows}/>}
    {pages>1&&<div className="mail-pager">
      <Button variant="outline" size="icon" aria-label={tr("上一页")} disabled={current===1} onClick={()=>move(current-1)}><ChevronLeft className="rtl:rotate-180"/></Button>
      <span>{current} / {pages}</span>
      <Button variant="outline" size="icon" aria-label={tr("下一页")} disabled={current===pages} onClick={()=>move(current+1)}><ChevronRight className="rtl:rotate-180"/></Button>
    </div>}
  </section>
}
