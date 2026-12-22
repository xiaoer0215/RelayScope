import {useEffect,useId,useRef,useState} from "react"
import {CalendarDays,ChevronDown,ChevronUp,Megaphone,X} from "lucide-react"
import {createPortal} from "react-dom"
import {language,tr} from "./i18n"
import {get,messageFor,timestamp} from "./api"
import {Button} from "./ui/button"
import type {SiteNotice} from "./community"
import type {Provider} from "./data"

const placeholders=new Set(["未提供","具体接入要求与可用范围请向服务商确认。","接入地址和可用分组请以官网说明为准。","无公告","暂无公告"])
type NoticeResult={items:SiteNotice[],issue?:"restricted"|"incomplete"}

function NoticeEntry({text,publishedAt}:SiteNotice){
  const [expanded,change]=useState(false)
  const id=useId()
  const lines=text.split("\n")
  const preview=Array.from(lines.slice(0,3).join("\n")).slice(0,162).join("").trimEnd()
  const Icon=expanded?ChevronUp:ChevronDown
  return <li>
    {publishedAt!==undefined?<time dateTime={new Date(publishedAt).toISOString()}>
      <CalendarDays aria-hidden="true" size={13}/>{tr("发布时间")} <bdi>{timestamp(publishedAt)} · UTC+8</bdi>
    </time>:<time><CalendarDays aria-hidden="true" size={13}/>{tr("官网未标注发布时间")}</time>}
    <p id={id} dir="auto">{expanded||preview===text?text:preview+"…"}</p>
    {preview!==text&&<Button variant="link" size="xs" type="button" aria-expanded={expanded} aria-controls={id} onClick={()=>change(!expanded)}>
      {expanded?tr("收起"):tr("阅读全文")}<Icon aria-hidden="true" size={13}/>
    </Button>}
  </li>
}

export function ServiceNotices({site}:{site:Provider}){
  const modal=useRef<HTMLDialogElement>(null)
  const title=useId()
  const [request,reload]=useState(0)
  const [feed,setFeed]=useState<NoticeResult>()
  const [error,fail]=useState("")
  const count=site.publicNoticeCount
  useEffect(()=>{
    if(!request)return
    const abort=new AbortController()
    const signal=AbortSignal.any([abort.signal,AbortSignal.timeout(12000)])
    setFeed(undefined)
    fail("")
    get<NoticeResult|SiteNotice[]>("services/"+encodeURIComponent(site.id)+"/notices?detail=1",signal)
      .then(result=>{if(!abort.signal.aborted)setFeed(Array.isArray(result)?{items:result}:result)})
      .catch(reason=>{if(!abort.signal.aborted)fail(messageFor(reason))})
    return ()=>abort.abort()
  },[request,site.id,site.domain,count,site.profileRevision])
  const entries=feed?.items??(site.announcements??[]).map(text=>({text}))
  const texts=entries.map(e=>e.text)
  const note=site.notice.trim()
  const legacy=texts.join("\n\n").slice(0,500)===note||texts.join("\n").slice(0,500)===note
  const manual=legacy?[]:note.split(/\n\s*\n/)
  const items=new Map<string,SiteNotice>()
  for(const entry of [...entries,...manual.map(text=>({text:text.trim()}))]){
    if(entry.text&&!placeholders.has(entry.text)&&!items.has(entry.text))items.set(entry.text,entry)
  }
  const total=feed===undefined&&count?count+items.size:items.size
  const loading=!!request&&!feed&&!error
  if(!total&&!request&&count===undefined&&site.platform!=="Sub2API"&&site.platform!=="New API")return null
  return <>
    <button type="button" className="notice-entry" aria-haspopup="dialog" onClick={()=>{
      fail("")
      reload(n=>n+1)
      modal.current?.showModal()
    }}>
      <Megaphone size={14} aria-hidden="true"/>{tr("公告")}{total>0&&<b>{total.toLocaleString(language)}</b>}
    </button>
    {createPortal(<dialog ref={modal} className="service-notices" aria-labelledby={title} onClose={()=>{reload(0);setFeed(undefined)}} onClick={e=>{
      if(e.target===e.currentTarget)modal.current?.close()
    }}>
    <header><h3 id={title}><Megaphone size={16} aria-hidden="true"/>{tr("官网公告与须知")}</h3>
      <span>{total.toLocaleString(language)} {tr("条")}</span><Button variant="ghost" size="icon-xs" type="button" onClick={()=>modal.current?.close()} aria-label={tr("关闭")}><X size={18}/></Button>
    </header>
    {loading&&<p className="notice-status" role="status">{tr("正在读取…")}</p>}
    {error&&<p className="notice-status" role="alert">{error}<Button variant="outline" type="button" size="xs" onClick={()=>reload(n=>n+1)}>{tr("重试")}</Button></p>}
    {feed?.issue&&<p className="notice-status" role="status">{feed.issue==="restricted"?tr("该站限制了公告访问，请前往官网查看。"):tr("最近一次公告同步未完成，内容可能不完整。")}</p>}
    {!loading&&!error&&!items.size&&!feed?.issue&&<p className="notice-status">{tr("目前没有公告。")}</p>}
    {!!request&&!loading&&!error&&!!items.size&&<ol tabIndex={0} aria-labelledby={title}>{[...items.values()].map(item=><NoticeEntry key={item.text} {...item}/>)}</ol>}
  </dialog>,document.body)}
  </>
}
