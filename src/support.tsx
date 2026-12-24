import {useEffect,useLayoutEffect,useRef,useState} from "react"
import {CheckCircle2,ChevronLeft,ChevronRight,Clock3,Inbox,LifeBuoy,MessageSquare,Plus,RefreshCw,Send,ShieldCheck,UserRound} from "lucide-react"
import {get,messageFor,post,sessionEvents,timestamp} from "./api"
import {tr} from "./i18n"
import {stringField,useMemberAction} from "./member-forms"
import {useAccountQuery} from "./inbox"
import {useCommunity} from "./community-context"
import type {SupportTicket,TicketEntry,TicketPage,TicketStatus,TicketThread} from "./support-types"
import {Button} from "./ui/button"
import {Input} from "./ui/input"
import {useResource} from "./verify"

export function accountTicket(params:URLSearchParams){
  const id=params.get("ticket")??""
  return params.get("new")!=="1"&&/^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(id)?id.toLowerCase():""
}

function TicketState({row}:{row:SupportTicket}){
  return row.reply?<span className="ticket-state answered"><CheckCircle2 size={14}/>{tr("已回复")}</span>:
    <span className="ticket-state pending"><Clock3 size={14}/>{tr("待回复")}</span>
}

export function TicketList({staff=false,revision=0,page,status,move,open,disabled}:{
  staff?:boolean,revision?:number,page:number,status:TicketStatus,move:(page:number,status:TicketStatus)=>void,
  open:(row:SupportTicket,page:number)=>void,disabled?:boolean
}){
  const [retry,refresh]=useState(0)
  const path=(staff?"ops":"account")+"/support?status="+status+"&page="+page
  const {item,error}=useResource<TicketPage>(path,revision+"/"+retry)
  const filters:TicketStatus[]=staff?["pending","answered","all"]:["all","pending","answered"]
  const labels={pending:tr("待回复"),answered:tr("已回复"),all:tr("全部")}
  return <>
    <div className="mail-toolbar">
      <div className="mail-tabs" role="group" aria-label={tr("工单")}>
        {filters.map(key=><button key={key} type="button" aria-pressed={status===key} disabled={disabled} onClick={()=>move(1,key)}>{labels[key]}{status===key&&item&&<bdi>{item.total}</bdi>}</button>)}
      </div>
      {!staff&&<Button variant="ghost" size="icon" disabled={disabled} aria-label={tr("刷新")} title={tr("刷新")} onClick={()=>refresh(n=>n+1)}><RefreshCw/></Button>}
    </div>
    {error?<div className="mail-empty" role="alert">{error}<Button variant="outline" onClick={()=>refresh(n=>n+1)}>{tr("重试")}</Button></div>:
      !item?<p className="mail-empty" role="status">{tr("正在加载…")}</p>:
      !item.rows.length?<p className="mail-empty"><Inbox size={24}/>{tr("暂无记录")}</p>:
      <div className="support-list">
        {item.rows.map(row=><button key={row.id} type="button" className="support-row" data-unread={!!row.unread} disabled={disabled} onClick={()=>open(row,item.page)}>
          <span className="support-summary">
            <strong>{!!row.unread&&<i aria-label={tr("未读")} role="img"/>}<bdi>{row.title}</bdi></strong>
            <span dir="auto">{row.latestBody}</span>
            <small>{row.member&&<bdi>{row.member}</bdi>}<bdi dir="ltr">#{row.id.slice(0,8).toUpperCase()}</bdi><MessageSquare size={13} aria-label={tr("回复")}/>{row.revision}</small>
          </span>
          <TicketState row={row}/>
          <time dir="ltr">{timestamp(row.updatedAt)}</time>
          <ChevronRight size={16} aria-hidden="true" className="rtl:rotate-180"/>
        </button>)}
        {item.pages>1&&<div className="mail-pager">
          <Button variant="outline" size="icon" aria-label={tr("上一页")} disabled={disabled||item.page===1} onClick={()=>move(item.page-1,status)}><ChevronLeft className="rtl:rotate-180"/></Button>
          <span>{item.page} / {item.pages}</span>
          <Button variant="outline" size="icon" aria-label={tr("下一页")} disabled={disabled||item.page===item.pages} onClick={()=>move(item.page+1,status)}><ChevronRight className="rtl:rotate-180"/></Button>
        </div>}
      </div>}
  </>
}

type ResponseDraft={id:string,revision:number,body:string}
export function TicketConversation({id,staff=false,back,busy,onReply,onRead,revision=0}:{
  id:string,staff?:boolean,back:()=>void,busy:boolean,onReply:(input:ResponseDraft)=>Promise<boolean>,
  onRead?:(row:TicketThread)=>Promise<boolean>,revision?:number
}){
  const [retry,refresh]=useState(0)
  const [draft,edit]=useState("")
  const [history,prepend]=useState<TicketEntry[]>([])
  const [loading,wait]=useState(false)
  const [failure,report]=useState("")
  const box=useRef<HTMLDivElement>(null)
  const previousHeight=useRef(0)
  const path=(staff?"ops":"account")+"/support/"+id
  const {item,error}=useResource<TicketThread>(path,revision+"/"+retry)
  const latest=item?.entries??[]
  const start=latest[0]?.seq??1
  const entries=[...history.filter(entry=>entry.seq<start),...latest]
  const first=entries[0]?.seq??1
  const reload=()=>refresh(n=>n+1)
  useEffect(()=>{
    if(!item?.unread||!onRead)return
    void onRead(item).then(ok=>{if(!ok)reload()}).catch(reason=>report(messageFor(reason)))
  },[item])
  useLayoutEffect(()=>{
    const el=box.current
    if(!el)return
    if(previousHeight.current){
      el.scrollTop+=el.scrollHeight-previousHeight.current
      previousHeight.current=0
    }else el.scrollTop=el.scrollHeight
  },[item?.revision,first])
  async function earlier(){
    if(loading||!item)return
    wait(true)
    report("")
    try{
      const prior=await get<TicketThread>(path+"?before="+first)
      previousHeight.current=box.current?.scrollHeight??0
      prepend([...prior.entries,...entries])
    }catch(reason){report(messageFor(reason))}
    finally{wait(false)}
  }
  const author=item?.member??tr("我")
  return <div className="support-thread">
    <div className="support-nav">
      <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={back}><ChevronLeft className="rtl:rotate-180"/>{tr("返回列表")}</Button>
      <Button type="button" size="icon" variant="ghost" disabled={busy||loading} onClick={()=>{report("");reload()}} aria-label={tr("刷新对话")} title={tr("刷新对话")}><RefreshCw/></Button>
    </div>
    {error?<div className="mail-empty" role="alert">{error}<Button variant="outline" onClick={reload}>{tr("重试")}</Button></div>:
      !item?<p className="mail-empty" role="status">{tr("正在加载…")}</p>:
      <>
        <div className="support-heading">
          <h2><bdi>{item.title}</bdi></h2>
          <TicketState row={item}/>
          <small><bdi dir="ltr">#{item.id.slice(0,8).toUpperCase()}</bdi><time dir="ltr">{timestamp(item.createdAt)}</time></small>
        </div>
        <div className="support-log" ref={box} role="region" aria-label={tr("工单对话")} tabIndex={0}>
          {first>1?<div className="support-history"><Button type="button" size="sm" variant="outline" disabled={loading||busy} onClick={earlier}>{loading?tr("正在加载…"):tr("查看更早的消息")}</Button></div>:
            <article className="support-entry" data-mine={!staff}>
              <header><UserRound size={15}/><bdi>{author}</bdi><time dir="ltr">{timestamp(item.createdAt)}</time></header>
              <p dir="auto">{item.body}</p>
            </article>}
          {entries.map(entry=><article key={entry.seq} className="support-entry" data-mine={!!entry.staff===staff}>
            <header>{entry.staff?<><LifeBuoy size={15}/>{tr("平台回复")}</>:<><UserRound size={15}/><bdi>{author}</bdi></>}<time dir="ltr">{timestamp(entry.createdAt)}</time></header>
            <p dir="auto">{entry.body}</p>
          </article>)}
        </div>
        {failure&&<p role="alert" className="support-failure">{failure}</p>}
        <form className="member-form support-response" onSubmit={async event=>{
          event.preventDefault()
          if(busy||!draft.trim())return
          report("")
          if(await onReply({id,revision:item.revision,body:draft.trim()}))edit("")
          // Refresh on conflict as well, keeping the unsent draft in the editor.
          reload()
        }}>
          <label>
            <span className="personal-field-label">{staff?tr("平台回复"):item.reply?tr("回复工单"):tr("补充问题")}<small dir="ltr">{draft.length} / 2000</small></span>
            <textarea name="body" required maxLength={2000} rows={3} disabled={busy} value={draft} onChange={event=>edit(event.target.value)}
              placeholder={staff?tr("填写处理进度或解决方法。"):tr("继续追问或补充问题细节。")}/>
          </label>
          <footer><span><ShieldCheck size={15}/>{tr("请勿填写密钥、密码、手机号或邮箱。")}</span>
            <Button type="submit" size="sm" disabled={busy||loading||!draft.trim()}><Send/>{tr("发送回复")}</Button>
          </footer>
        </form>
      </>}
  </div>
}

export function ContactSupport({member}:{member:string}){
  const {send,busy}=useMemberAction()
  const {account,refresh:reload}=useCommunity()
  const query=useAccountQuery()
  const unread=account?.messageSummary?.unread.support??0
  const compose=query.params.get("new")==="1"
  const id=accountTicket(query.params)
  const filter=query.params.get("status")
  const status=filter==="pending"||filter==="answered"?filter:"all"
  const move=(page=query.page,scope:TicketStatus=status,ticket="",create=false)=>query.navigate({
    new:create?"1":"",ticket,status:scope==="all"?"":scope,page:page>1?String(page):""
  })
  const [length,count]=useState(0)
  const subject=useRef<HTMLInputElement>(null)
  useEffect(()=>{if(compose){count(0);subject.current?.focus()}},[compose])
  return <section className="member-panel mail-panel personal-mail personal-support">
    {id?<TicketConversation key={member+id} id={id} revision={unread} busy={busy} back={()=>move()}
      onRead={async row=>{
        const result=await post<{ok:boolean}>("account/support/read",{expectedMember:member,id:row.id,revision:row.revision})
        if(result.ok){
          sessionEvents?.postMessage("messages")
          await reload()
        }
        return result.ok
      }}
      onReply={async input=>{
        const saved=await send("account/support/reply",{...input,expectedMember:member},tr("回复已发送"),false)
        if(saved){sessionEvents?.postMessage("messages");void reload()}
        return !!saved
      }}/>:
      compose?<form className="member-form support-compose" onSubmit={async event=>{
        event.preventDefault()
        const data=new FormData(event.currentTarget)
        const result=await send<{id:string}>("account/support",{expectedMember:member,title:stringField(data,"title"),body:stringField(data,"body")},tr("工单已提交"),false)
        if(result)move(1,"all",result.id)
      }}>
        <label>{tr("标题")}<Input ref={subject} name="title" required maxLength={80} disabled={busy}/></label>
        <label><span className="personal-field-label">{tr("问题描述")}<small dir="ltr" aria-hidden="true">{length} / 2000</small></span>
          <textarea name="body" rows={6} required maxLength={2000} disabled={busy} onChange={e=>count(e.target.value.length)}
            placeholder={tr("请说明出现问题的页面、操作步骤和结果。")}/></label>
        <footer><span><ShieldCheck size={15}/>{tr("请勿填写密钥、密码、手机号或邮箱。")}</span>
          <Button size="sm" variant="outline" type="button" disabled={busy} onClick={()=>move()}>{tr("取消")}</Button>
          <Button size="sm" type="submit" disabled={busy}><Send/>{tr("提交工单")}</Button>
        </footer>
      </form>:<>
        <header>
          <div><h2><LifeBuoy size={17} aria-hidden="true"/>{tr("我的工单")}{unread>0&&<span className="account-unread" aria-label={unread+tr(" 条未读消息")}>{unread}</span>}</h2>
            <p>{tr("打开工单查看回复，也可以继续补充问题。")}</p></div>
          <Button size="sm" disabled={busy} onClick={()=>move(query.page,status,"",true)}><Plus/>{tr("新建工单")}</Button>
        </header>
        <TicketList revision={unread} page={query.page} status={status} move={move} open={(row,page)=>move(page,status,row.id)}/>
      </>}
  </section>
}
