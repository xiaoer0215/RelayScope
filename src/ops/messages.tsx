import {tr} from "../i18n"
import {useEffect,useState} from "react"
import {ChevronDown,ChevronLeft,ChevronRight,Mail,Megaphone,Send} from "lucide-react"
import {get,messageFor,timestamp} from "../api"
import {Button} from "../ui/button"
import {Input} from "../ui/input"
import {NativeSelect} from "../ui/native-select"
import {paginate} from "../catalog"
import {Block,useOps} from "./context"

type ManagedMessage={id:string,member:string|null,kind:"announcement"|"direct",title:string,body:string,createdAt:number,publishedAt:number|null,recipient:string|null,topBar:number,popup:number}

export function MessagesPanel(){
  const {busy,save}=useOps()
  const [rows,setRows]=useState<ManagedMessage[]>()
  const [error,show]=useState("")
  const [kind,setKind]=useState<"announcement"|"direct">("announcement")
  const [revision,bump]=useState(0)
  const [filter,setFilter]=useState("")
  const [page,move]=useState(1)
  const [drafts,edit]=useState({announcement:{title:"",body:"",topBar:false,popup:false},direct:{title:"",body:"",memberHandle:""}})
  const announcement=kind==="announcement"
  const draft=drafts[kind]
  const update=(patch:Partial<typeof drafts.announcement&typeof drafts.direct>)=>edit(current=>({...current,[kind]:{...current[kind],...patch}}))
  const results=paginate((rows??[]).filter(row=>!filter||row.kind===filter),page,8)
  useEffect(()=>{
    const controller=new AbortController()
    show("")
    get<ManagedMessage[]>("ops/messages",controller.signal).then(data=>{if(!controller.signal.aborted)setRows(data)}).catch(e=>{if(!controller.signal.aborted)show(messageFor(e))})
    return ()=>controller.abort()
  },[revision])
  return <div className="ops-messages">
    <Block title={tr("发布公告或站内信")} action={<div className="message-types flex flex-wrap gap-1" role="group" aria-label={tr("消息类型")}>
      {(["announcement","direct"] as const).map(type=><Button key={type} type="button" variant="ghost" disabled={busy} aria-pressed={kind===type} onClick={()=>setKind(type)}>
        {type==="announcement"?<Megaphone/>:<Mail/>}{tr(type==="announcement"?"平台公告":"指定账号站内信")}
      </Button>)}
    </div>}>
      <form className="ops-message-form" onSubmit={async event=>{
        event.preventDefault()
        if(busy)return
        const target=announcement?{topBar:drafts.announcement.topBar,popup:drafts.announcement.popup}:{memberHandle:drafts.direct.memberHandle.trim()}
        const result=await save("messages",{kind,...target,title:draft.title.trim(),body:draft.body.trim()},tr(announcement?"公告已发布":"站内信已发送"))
        if(result){
          update(announcement?{title:"",body:"",topBar:false,popup:false}:{title:"",body:"",memberHandle:""})
          move(1);setFilter("");bump(v=>v+1)
        }
      }}>
        <fieldset disabled={busy} className="form-grid">
          {announcement?<div className="announcement-options full flex flex-wrap items-center gap-x-5 gap-y-2" role="group" aria-label={tr("展示位置")}>
            <b>{tr("展示位置")}</b>
            <label><input type="checkbox" checked disabled/>{tr("公告页")}</label>
            <label><input type="checkbox" name="topBar" checked={drafts.announcement.topBar} onChange={e=>update({topBar:e.target.checked})}/>{tr("网站顶部")}</label>
            <label><input type="checkbox" name="popup" checked={drafts.announcement.popup} onChange={e=>update({popup:e.target.checked})}/>{tr("弹窗公告")}</label>
          </div>:<label>{tr("收件人账号")}<Input name="memberHandle" required maxLength={40} autoComplete="off" value={drafts.direct.memberHandle}
            onChange={e=>update({memberHandle:e.target.value})} placeholder={tr("填写用户中心用户名")}/></label>}
          <label className={announcement?"full":""}><span>{tr("标题")}<small>{draft.title.length} / 100</small></span><Input name="title" required minLength={2} maxLength={100} value={draft.title}
            onChange={e=>update({title:e.target.value})} placeholder={tr("简明描述本次通知")}/></label>
          <label className="full"><span>{tr("正文")}<small>{draft.body.length} / 4000</small></span><textarea name="body" required maxLength={4000} rows={6} value={draft.body}
            onChange={e=>update({body:e.target.value})} placeholder={tr("写清楚公告内容或联系用户的原因")}/></label>
        </fieldset>
        <div className="ops-foot">
          <p className="me-auto min-w-0 basis-64 grow text-xs leading-relaxed text-slate-500">
            {tr(announcement?"公告会显示在前台公告页并进入所有账号的站内信。站内信只发送给指定账号。":"站内信仅限指定收件人阅读")}
          </p>
          <Button type="submit" disabled={busy||draft.title.trim().length<2||!draft.body.trim()||!announcement&&!drafts.direct.memberHandle.trim()}>
            {announcement?<Megaphone/>:<Send/>}{tr(busy?"正在发布…":announcement?"发布公告":"发送站内信")}
          </Button>
        </div>
      </form>
    </Block>
    <Block title={tr("最近消息")} action={<NativeSelect aria-label={tr("消息类型")} value={filter} onChange={event=>{setFilter(event.target.value);move(1)}}>
      <option value="">{tr("全部")}</option><option value="announcement">{tr("平台公告")}</option><option value="direct">{tr("站内信")}</option>
    </NativeSelect>}>
      {error?<div className="ops-empty" role="alert">{error} <Button variant="outline" onClick={()=>bump(v=>v+1)}>{tr("重试")}</Button></div>:
        !rows?<div className="ops-empty" role="status">{tr("读取中…")}</div>:
        !results.total?<div className="ops-empty">{tr("目前没有消息记录。")}</div>:<div className="ops-message-list">{results.rows.map(row=><article key={row.id}>
        <details>
          <summary>
            <span className={"message-kind "+row.kind}>{row.kind==="announcement"?<Megaphone size={14}/>:<Mail size={14}/>}{tr(row.kind==="announcement"?"公告":"站内信")}</span>
            <span className="grid min-w-0 gap-0.5"><b>{row.title}</b><small>{row.kind==="direct"?tr("收件人 · ")+(row.recipient??row.member??tr("未知")):row.publishedAt?[tr("公告页"),row.topBar?tr("网站顶部"):"",row.popup?tr("弹窗公告"):""].filter(Boolean).join(" · "):tr("已撤回")}</small></span>
            <time dateTime={new Date(row.createdAt).toISOString()}>{timestamp(row.createdAt)}</time><ChevronDown size={15}/>
          </summary>
          <p>{row.body}</p>
        </details>
        {row.kind==="announcement"&&row.publishedAt!=null&&<Button variant="outline" size="sm" disabled={busy} onClick={async()=>{
          if(!confirm(tr("确认撤回这条公告？")))return
          if(await save("messages/withdraw",{id:row.id},tr("已撤回")))bump(v=>v+1)
        }}>{tr("撤回公告")}</Button>}
      </article>)}</div>}
      {!error&&results.pages>1&&<footer className="ops-pager">
        <Button variant="outline" size="icon" aria-label={tr("上一页")} disabled={results.page<=1} onClick={()=>move(results.page-1)}><ChevronLeft className="rtl:rotate-180"/></Button>
        <bdi dir="ltr">{results.page} / {results.pages}</bdi>
        <Button variant="outline" size="icon" aria-label={tr("下一页")} disabled={results.page>=results.pages} onClick={()=>move(results.page+1)}><ChevronRight className="rtl:rotate-180"/></Button>
      </footer>}
    </Block>
  </div>
}
