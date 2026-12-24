import {tr} from "./i18n"
import {useEffect,useId,useRef,useState} from "react"
import {ArrowRight,ChevronDown,ChevronLeft,ChevronRight,ChevronUp,Ellipsis,MessageSquareText,PenLine,Scale,Star} from "lucide-react"
import {get,messageFor,timestamp} from "./api"
import {Link,urlFor,useApp} from "./state"
import {pageSteps} from "./catalog"
import {type Provider} from "./data"
import type {ReviewReply} from "./access"
import type {Review} from "./community"
import {hasReviewContent,reviewContentMessage} from "./review-policy"
import {environmentDigest,StarsSummary,useCommunity,useStats} from "./community-context"
import {LoginPrompt,useMemberAction} from "./member-forms"
import {Button} from "./ui/button"
import {PhotoField,ReviewPhotos} from "./member-media"
import {Author} from "./profile-card"
import {CountingLabel,ReviewActions,ReplyHeading,type ViewerActions} from "./review-actions"

export function StarRow({value}:{value:number}){
  return <span className="five-stars" role="img" aria-label={value+tr(" 星，共 5 星")}>{[1,2,3,4,5].map(i=><Star key={i} size={15} fill={i<=value?"currentColor":"none"} data-active={i<=value}/>)}</span>
}
function ReviewBody({body}:{body:string}){
  const id=useId()
  const paragraph=useRef<HTMLParagraphElement>(null)
  const [expanded,setExpanded]=useState(false)
  const [overflow,setOverflow]=useState(false)
  useEffect(()=>{
    const element=paragraph.current
    if(!element||expanded)return
    const measure=()=>setOverflow(element.scrollHeight>element.clientHeight+1)
    const observer=new ResizeObserver(measure)
    observer.observe(element)
    measure()
    return ()=>observer.disconnect()
  },[body,expanded])
  const Icon=expanded?ChevronUp:ChevronDown
  return <>
    <p id={id} ref={paragraph} dir="auto" className={expanded?undefined:"line-clamp-5"}>{body}</p>
    {overflow&&<Button variant="link" size="xs" type="button" className="mt-1 px-0" aria-controls={id}
      aria-expanded={expanded} onClick={()=>setExpanded(!expanded)}>
      {expanded?tr("收起"):tr("展开全文")}<Icon aria-hidden="true"/>
    </Button>}
  </>
}
function Editor({service,done}:{service:string,done:()=>void}){
  const [stars,rate]=useState(0)
  const [text,write]=useState("")
  const [hover,preview]=useState(0)
  const {account}=useCommunity()
  const {send,busy,fail}=useMemberAction()
  const [images,setImages]=useState<string[]>([])
  const [reading,wait]=useState(false)
  return <form id="review-editor" className="review-editor" onSubmit={async e=>{
    e.preventDefault()
    if(!stars||!text.trim()){fail(tr("请同时选择星级并填写评价内容。"));return}
    if(!hasReviewContent(text)){
      fail(tr(reviewContentMessage))
      return
    }
    const environment=await environmentDigest()
    if(await send("reviews",{service,stars,images,body:text.trim(),environment,expectedMember:account?.member?.id},tr("评价已发布"))){
      rate(0);write("");setImages([]);preview(0);done()
    }
  }}>
    <fieldset className="star-picker" onMouseLeave={()=>preview(0)}>
      <legend>{tr("体验评分")}</legend>
      {[1,2,3,4,5].map(i=><label key={i} data-active={i<=(hover||stars)} onMouseEnter={()=>preview(i)}>
        <input type="radio" required name="stars" value={i} aria-label={i+tr(" 星")} checked={stars===i} onChange={()=>rate(i)}/>
        <Star size={23} fill="currentColor"/>
      </label>)}
      <span>{[tr("请选择星级"),tr("很不满意"),tr("不满意"),tr("一般"),tr("满意"),tr("非常满意")][hover||stars]}</span>
    </fieldset>
    <label><span>{tr("评价内容")}</span><textarea required name="body" value={text} maxLength={480} rows={3} onChange={e=>write(e.target.value)}
      placeholder={tr("说说使用过的模型、分组、遇到的问题和处理体验。请勿填写密钥或个人信息。")}/></label>
    <PhotoField images={images} change={setImages} reading={reading} wait={wait} fail={fail}/>
    <footer><small>{tr("评价发布后不能修改，可通过回复补充说明。")}</small><span>{text.length} / 480</span>
      <Button type="submit" disabled={!stars||!text.trim()||busy||reading}>{busy?tr("正在提交…"):tr("发布评价")}</Button>
    </footer>
  </form>
}

const reviewSize=8
type ReviewPage={items:Review[],total:number,page:number,unavailable?:"review"|"reply",viewer?:Record<string,ViewerActions>}

export function ServiceReviews({p}:{p:Provider}){
  const {account}=useCommunity()
  const {r,go}=useApp()
  const [revision,bump]=useState(0)
  const [writing,setWriting]=useState(false)
  const path=(reviewsPage:number)=>urlFor({...r,section:"reviews",review:"",reply:"",reviewsPage})
  const location=[p.id,r.reviewsPage,r.review,r.reply,account?.member?.id].join("/")
  const refreshReviews=()=>{
    setWriting(false)
    if(r.review||r.reviewsPage>1)go(path(1))
    else bump(n=>n+1)
  }
  const next=urlFor({...r,section:"reviews"}).slice(2)
  return <section id="reviews" tabIndex={-1} className="service-reviews">
    <header className="station-heading"><div><h2>{tr("用户评价")}</h2><StarsSummary p={p} label/></div>
      <div className="review-links">
        <Link className="read-link" to="account-rules?section=reviews"><Scale size={14}/>{tr("社区守则")}</Link>
        {account?.member&&<Link className="read-link" to="account/reviews">{tr("我的评价")}<ArrowRight size={14}/></Link>}
        {account?.member&&<Button type="button" size="sm" variant={writing?"outline":"default"} aria-expanded={writing}
          aria-controls={writing?"review-editor":undefined} onClick={()=>setWriting(!writing)}>
          <PenLine aria-hidden="true"/>{writing?tr("收起"):tr("写评价")}
        </Button>}
      </div>
    </header>
    {account?.member?writing&&<Editor key={account.member.id+"/"+p.id} service={p.id} done={refreshReviews}/>:
      <LoginPrompt compact text={tr("登录后可打分并撰写评价")} next={next}/>}
    <ReviewList key={location} p={p} revision={revision} path={path}/>
  </section>
}

function ReviewList({p,revision,path}:{p:Provider,revision:number,path:(page:number)=>string}){
  const {reviews}=useStats(p.id)
  const {r:{review,reply,reviewsPage}}=useApp()
  const [data,setData]=useState<ReviewPage>()
  const [attempt,retry]=useState(0)
  const [error,show]=useState("")
  const list=useRef<HTMLDivElement>(null)
  const located=useRef(false)
  const appendReply=(id:string,saved:ReviewReply)=>setData(current=>current&&{...current,items:current.items.map(item=>
    item.id!==id||item.replies?.some(r=>r.id===saved.id)?item:{...item,replies:[...item.replies??[],saved]})})
  useEffect(()=>{
    const controller=new AbortController()
    show("")
    const params=new URLSearchParams({detail:"1",size:String(reviewSize),page:String(reviewsPage||1)})
    if(review)params.set("review",review)
    if(reply)params.set("reply",reply)
    get<ReviewPage>("reviews/"+encodeURIComponent(p.id)+"?"+params,controller.signal)
      .then(result=>{if(!controller.signal.aborted)setData(result)})
      .catch(e=>{if(!controller.signal.aborted)show(messageFor(e))})
    return ()=>controller.abort()
  },[p.id,revision,reviews,reviewsPage,review,reply,attempt])
  useEffect(()=>{
    if(!data||error||located.current||!review&&!reviewsPage)return
    const frame=requestAnimationFrame(()=>{
      const element=list.current?.querySelector<HTMLElement>("[data-review-target]")??list.current
      if(!element)return
      element.focus({preventScroll:true})
      element.scrollIntoView({block:"start"})
      located.current=true
    })
    return ()=>cancelAnimationFrame(frame)
  },[data,error,review,reviewsPage])
  if(error)return <p role="alert">{error} <button type="button" className="read-link" onClick={()=>retry(n=>n+1)}>{tr("重新加载")}</button></p>
  if(!data)return <p className="review-empty" role="status"><MessageSquareText size={18}/>{tr("正在读取评价…")}</p>
  const {items,total,page,unavailable}=data
  const pages=Math.ceil(total/reviewSize)
  const link=(n:number)=>path(n).slice(2)
  return <div className="review-list" ref={list} tabIndex={-1}>
    {unavailable==="review"&&<p className="review-missing" role="status" tabIndex={-1} data-review-target="missing">{tr("原评价已更新或不再公开，请刷新后核对。")}</p>}
    {!items.length&&!unavailable&&<p className="review-empty"><MessageSquareText size={18}/>{tr("还没有评价，欢迎分享使用体验。")}</p>}
    {items.map(row=><article className="review-item" id={"review-"+row.id} key={row.id+"/"+row.updatedAt}
      tabIndex={-1} data-review-target={row.id===review&&!reply?"review":undefined}>
      <ReviewActions row={row} viewer={data.viewer?.[row.id]} done={saved=>appendReply(row.id,saved)}
        heading={<header className="review-byline">
          <div className="review-attribution">
            <Author card={row.card??{nickname:row.author}} domain={p.domain}/>
            <time dateTime={new Date(row.updatedAt).toISOString()}>{timestamp(row.updatedAt)}</time>
          </div>
          <div className="review-rating" data-excluded={row.action==="excluded"||!!row.conflict}>
            <StarRow value={row.stars}/>
            <CountingLabel action={row.action} conflict={row.conflict}/>
          </div>
        </header>}>
        {unavailable==="reply"&&row.id===review&&<p className="review-missing" role="status" tabIndex={-1} data-review-target="missing">{tr("找不到所回复的内容，请刷新后重试。")}</p>}
        <ReviewBody body={row.body}/>
        <ReviewPhotos images={row.images}/>
        {row.card?.signature&&<small className="review-signature" dir="auto">{row.card.signature}</small>}
      </ReviewActions>
      {!!row.replies?.length&&<div className="review-replies">{row.replies.map(item=><div className="review-thread" key={item.id} id={"reply-"+item.id}
        tabIndex={-1} data-review-target={row.id===review&&item.id===reply?"reply":undefined}>
        <ReviewActions row={row} target={item} done={saved=>appendReply(row.id,saved)}
          heading={<ReplyHeading row={row} reply={item} domain={p.domain}/>}>
          <ReviewBody body={item.body}/>
        </ReviewActions>
      </div>)}</div>}
    </article>)}
    {pages>1&&<nav className="results-pager review-pager" aria-label={tr("用户评价")+" · "+tr("结果分页")}>
      <span>{tr("{{from}}–{{to}} 条，共 {{total}} 条",{from:(page-1)*reviewSize+1,to:Math.min(total,page*reviewSize),total})}</span>
      <div className="page-steps" dir="ltr">
        {page>1?<Link aria-label={tr("上一页")} to={link(page-1)}><ChevronLeft/></Link>:<span aria-disabled="true"><ChevronLeft/></span>}
        {pageSteps(page,pages).map((n,i)=>n===0?<span key={"dots"+i}><Ellipsis/></span>:n===page?
          <span key={n} aria-current="page">{n}</span>:<Link key={n} to={link(n)} aria-label={tr("第 ")+n+tr(" 页")}>{n}</Link>)}
        {page<pages?<Link aria-label={tr("下一页")} to={link(page+1)}><ChevronRight/></Link>:<span aria-disabled="true"><ChevronRight/></span>}
      </div>
    </nav>}
  </div>
}
