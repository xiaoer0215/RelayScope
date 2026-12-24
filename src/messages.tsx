import {tr,brandName} from "./i18n"
import {useEffect,useState} from "react"
import {ChevronLeft,ChevronRight,Megaphone} from "lucide-react"
import {get,messageFor,RequestError,timestamp} from "./api"
import {EmptyList} from "./member-forms"
import {Link} from "./state"
import {NotFound} from "./not-found"

export type PublicAnnouncement={id:string,title:string,body:string,createdAt:number,topBar:number,popup:number}

export function Announcements({id}:{id?:string}){
  const [rows,setRows]=useState<PublicAnnouncement[]>()
  const [error,show]=useState("")
  const [missing,setMissing]=useState(false)
  const [attempt,retry]=useState(0)
  useEffect(()=>{
    const controller=new AbortController()
    show("")
    const {signal}=controller
    const load=id?get<PublicAnnouncement>("announcements/"+encodeURIComponent(id),signal).then(row=>[row]):get<PublicAnnouncement[]>("announcements",signal)
    load.then(items=>{if(!signal.aborted)setRows(items)}).catch(e=>{
      if(signal.aborted)return
      if(e instanceof RequestError&&e.status===404)setMissing(true)
      else show(messageFor(e))
    })
    return ()=>controller.abort()
  },[attempt,id])
  const article=id?rows?.[0]:undefined
  useEffect(()=>{
    if(!article&&!missing)return
    document.title=(article?article.title+" · "+tr("公告"):tr("页面不存在"))+" · "+brandName()
    const title=document.querySelector<HTMLMetaElement>('meta[property="og:title"]')
    if(title)title.content=document.title
    const type=document.querySelector<HTMLMetaElement>('meta[property="og:type"]')
    if(type)type.content=article?"article":"website"
    if(missing){
      const robots=document.querySelector<HTMLMetaElement>('meta[name=robots]')
      if(robots)robots.content="noindex,nofollow"
      return
    }
    if(article){
      const description=article.body.replace(/\s+/g," ").trim().slice(0,200)
      for(const el of document.querySelectorAll<HTMLMetaElement>('meta[name="description"],meta[property="og:description"]'))el.content=description
      const schema=document.querySelector<HTMLScriptElement>('script[type="application/ld+json"]')
      if(schema)schema.textContent=JSON.stringify({...JSON.parse(schema.textContent||"{}"),"@type":"Article",name:article.title+" · "+tr("公告"),headline:article.title,description,datePublished:new Date(article.createdAt).toISOString()})
    }
  },[article,missing])
  if(missing)return <NotFound/>
  return <section className="wrap page notices-page">
    {id?<Link className="notice-back" to="announcements"><ChevronLeft size={16} className="rtl:rotate-180"/>{tr("全部公告")}</Link>:
      <header><span className="notice-icon"><Megaphone size={20} aria-hidden="true"/></span>
        <div><h1>{tr("公告")}</h1><p>{tr("查看平台规则、服务调整与重要通知。")}</p></div>
      </header>}
    {error?<p role="alert">{error} <button type="button" className="read-link" onClick={()=>retry(n=>n+1)}>{tr("重新加载")}</button></p>:
      !rows?<p role="status">{tr("正在加载…")}</p>:
      article?<article className="notice-article">
        <header><h1 dir="auto">{article.title}</h1>
          <time dateTime={new Date(article.createdAt).toISOString()} dir="ltr">{timestamp(article.createdAt)}</time>
        </header>
        <p dir="auto">{article.body}</p>
      </article>:
      !rows.length?<EmptyList>{tr("目前没有公告。")}</EmptyList>:
      <div className="notice-list">{rows.map(row=><Link className="notice-card" key={row.id} to={"announcements/"+row.id}>
        <strong dir="auto">{row.title}</strong>
        <time dateTime={new Date(row.createdAt).toISOString()} dir="ltr">{timestamp(row.createdAt)}</time>
        <ChevronRight className="rtl:rotate-180" size={17} aria-hidden="true"/>
      </Link>)}</div>}
  </section>
}

