import {tr} from "./i18n"
import {useEffect,useState} from "react"
import {Megaphone} from "lucide-react"
import {get,messageFor,timestamp} from "./api"
import {EmptyList} from "./member-forms"

export type PublicAnnouncement={id:string,title:string,body:string,createdAt:number,topBar:number,popup:number}

export function Announcements(){
  const [rows,setRows]=useState<PublicAnnouncement[]>([])
  const [error,show]=useState("")
  useEffect(()=>{
    const controller=new AbortController()
    get<PublicAnnouncement[]>("announcements",controller.signal).then(setRows).catch(e=>{if(!controller.signal.aborted)show(messageFor(e))})
    return ()=>controller.abort()
  },[])
  return <section className="wrap page notices-page">
    <header><span className="notice-icon"><Megaphone size={20}/></span><div><h1>{tr("公告")}</h1><p>{tr("查看平台规则、服务调整与重要通知。")}</p></div></header>
    {error&&<p role="alert">{error}</p>}
    {!error&&!rows.length?<EmptyList>{tr("目前没有公告。")}</EmptyList>:<div className="notice-list">{rows.map(row=><article className="notice-card" key={row.id}>
      <time>{timestamp(row.createdAt)}</time><h2>{row.title}</h2><p>{row.body}</p>
    </article>)}</div>}
  </section>
}

