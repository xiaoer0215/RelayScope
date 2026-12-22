import {useEffect,useRef,useState,type ReactNode} from "react"
import {CheckCircle2,ChevronDown,ChevronLeft,ChevronRight,Clock3,Inbox,LifeBuoy,Plus,RefreshCw,Send,ShieldCheck,UserRound} from "lucide-react"
import {messageFor,post,sessionEvents,timestamp} from "./api"
import {tr} from "./i18n"
import {stringField,useMemberAction} from "./member-forms"
import {currentRoute,useApp} from "./state"
import {useCommunity} from "./community-context"
import type {SupportTicket,TicketPage} from "./support-types"
import {Button} from "./ui/button"
import {Input} from "./ui/input"
import {useResource} from "./verify"

type Status="pending"|"answered"|"all"

export function TicketList({revision,replyForm,ticket,onOpen,disabled,clearTicket}:{
  revision:number|string,replyForm?:(ticket:SupportTicket)=>ReactNode,
  ticket?:string,onOpen?:(row:SupportTicket)=>void,disabled?:boolean,clearTicket?:()=>void
}){
  const staff=!!replyForm
  const [status,setStatus]=useState<Status>(staff?"pending":"all")
  const [page,move]=useState(1)
  const [retry,refresh]=useState(0)
  const path=(staff?"ops":"account")+"/support?status="+status+"&page="+page+(ticket?"&ticket="+encodeURIComponent(ticket):"")
  const {item,error}=useResource<TicketPage>(path,revision+"/"+retry)
  const focus=useRef<HTMLDetailsElement>(null)
  useEffect(()=>{
    if(!ticket||!focus.current)return
    focus.current.open=true
    focus.current.querySelector("summary")?.focus({preventScroll:true})
    focus.current.scrollIntoView({block:"center"})
  },[ticket,item?.page])
  const filters:Status[]=staff?["pending","answered","all"]:["all","pending","answered"]
  const labels={pending:tr("待回复"),answered:tr("已回复"),all:tr("全部")}
  return <>
    <div className="mail-toolbar">
      <div className="mail-tabs" role="group" aria-label={tr("工单")}>
        {filters.map(key=><button key={key} type="button" aria-pressed={status===key} disabled={disabled} onClick={()=>{
          clearTicket?.();setStatus(key);move(1)
        }}>{labels[key]}{status===key&&item&&<bdi>{item.total}</bdi>}</button>)}
      </div>
      {!staff&&<Button variant="ghost" size="icon" disabled={disabled} aria-label={tr("刷新")} title={tr("刷新")} onClick={()=>refresh(n=>n+1)}><RefreshCw/></Button>}
    </div>
    {error?<div className="mail-empty" role="alert">{error}<Button variant="outline" onClick={()=>refresh(n=>n+1)}>{tr("重试")}</Button></div>:
      !item?<p className="mail-empty" role="status">{tr("正在加载…")}</p>:
      !item.rows.length?<p className="mail-empty"><Inbox size={24}/>{tr("暂无记录")}</p>:
      <div className="ticket-list">
        {item.rows.map(row=>{
          const StatusIcon=row.reply?CheckCircle2:Clock3
          return <details key={row.id} ref={row.id===ticket?focus:undefined} className={"ticket-item"+(row.unread?" unread":"")}
            onToggle={event=>{if(event.currentTarget.open)onOpen?.(row)}}>
            <summary>
              <span className={"ticket-state "+(row.reply?"answered":"pending")}><StatusIcon size={14}/>{row.reply?labels.answered:labels.pending}</span>
              <span className="ticket-heading">
                <strong>{!!row.unread&&<i aria-label={tr("未读")} role="img"/>}<bdi>{row.title}</bdi></strong>
                <small>{row.member&&<bdi>{row.member}</bdi>}<span dir="ltr">#{row.id.slice(0,8).toUpperCase()}</span></small>
              </span>
              <time>{timestamp(row.repliedAt??row.createdAt)}</time>
              <ChevronDown size={16} aria-hidden="true"/>
            </summary>
            <div className="ticket-body">
              <div className="ticket-entry">
                <header><UserRound size={15}/><strong>{row.member?<bdi>{row.member}</bdi>:tr("问题描述")}</strong><time>{timestamp(row.createdAt)}</time></header>
                <p dir="auto">{row.body}</p>
              </div>
              {row.reply&&row.repliedAt?<div className="ticket-entry answer">
                <header><LifeBuoy size={15}/><strong>{tr("平台回复")}</strong><time>{timestamp(row.repliedAt)}</time></header>
                <p dir="auto">{row.reply}</p>
              </div>:replyForm?.(row)}
            </div>
          </details>
        })}
        {item.pages>1&&<div className="mail-pager">
          <Button variant="outline" size="icon" aria-label={tr("上一页")} disabled={disabled||item.page===1} onClick={()=>{clearTicket?.();move(item.page-1)}}><ChevronLeft className="rtl:rotate-180"/></Button>
          <span>{item.page} / {item.pages}</span>
          <Button variant="outline" size="icon" aria-label={tr("下一页")} disabled={disabled||item.page===item.pages} onClick={()=>{clearTicket?.();move(item.page+1)}}><ChevronRight className="rtl:rotate-180"/></Button>
        </div>}
      </div>}
  </>
}

export function ContactSupport({member}:{member:string}){
  const {send,busy,alert}=useMemberAction("inline")
  const {account,refresh:reload}=useCommunity()
  const {notify}=useApp()
  const [ticket,select]=useState(()=>new URLSearchParams(currentRoute().split("?")[1]).get("ticket")??"")
  const unread=account?.messageSummary?.unread.support??0
  const [compose,edit]=useState(false)
  const [revision,refresh]=useState(0)
  const [length,count]=useState(0)
  const subject=useRef<HTMLInputElement>(null)
  const trigger=useRef<HTMLButtonElement>(null)
  useEffect(()=>{if(compose)subject.current?.focus()},[compose])
  return <section className="member-panel mail-panel">
    <header>
      <div><h2>{tr("我的工单")}{unread>0&&<span className="account-unread">{unread}</span>}</h2>
        <p>{tr("在这里查看问题进度和平台回复。")}</p></div>
      <Button ref={trigger} size="sm" disabled={busy} variant={compose?"outline":"default"} aria-expanded={compose} aria-controls="ticket-compose" onClick={()=>edit(!compose)}>
        {!compose&&<Plus/>}{compose?tr("收起"):tr("新建工单")}
      </Button>
    </header>
    <div id="ticket-compose" hidden={!compose}>
      <form className="member-form ticket-compose" onSubmit={async event=>{
        event.preventDefault()
        const form=event.currentTarget
        const data=new FormData(form)
        const result=await send<{id:string}>("account/support",{expectedMember:member,title:stringField(data,"title"),body:stringField(data,"body")},tr("工单已提交"),false)
        if(result){
          form.reset()
          count(0)
          edit(false)
          select(result.id)
          refresh(n=>n+1)
        }
      }}>
        <label>{tr("标题")}<Input ref={subject} name="title" required maxLength={80} disabled={busy}/></label>
        <label>{tr("问题描述")}<textarea name="body" rows={5} required maxLength={2000} disabled={busy} onChange={e=>count(e.target.value.length)}
          placeholder={tr("请说明出现问题的页面、操作步骤和结果。")}/></label>
        {alert}
        <footer><span><ShieldCheck size={15}/>{tr("请勿填写密钥、密码、手机号或邮箱。")}</span><small dir="ltr">{length} / 2000</small>
          <Button size="sm" variant="outline" type="button" disabled={busy} onClick={e=>{e.currentTarget.form?.reset();count(0);edit(false);trigger.current?.focus()}}>{tr("取消")}</Button>
          <Button size="sm" type="submit" disabled={busy}><Send/>{tr("提交工单")}</Button>
        </footer>
      </form>
    </div>
    <TicketList key={revision} ticket={ticket} clearTicket={()=>select("")} revision={unread}
      onOpen={async row=>{
        if(!row.unread)return
        try{
          await post("account/support/read",{expectedMember:member,id:row.id})
          sessionEvents?.postMessage("messages")
          await reload()
        }catch(error){notify(messageFor(error),"error")}
      }}/>
  </section>
}
