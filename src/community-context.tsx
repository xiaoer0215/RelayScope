import {contactLink,type ContactKind} from "./contact"
import {tr,language} from "./i18n"
import {Popover,PopoverContent,PopoverDescription,PopoverTitle,PopoverTrigger} from "./ui/popover"
import {createContext,useCallback,useContext,useEffect,useMemo,useRef,useState,useSyncExternalStore,type ReactNode} from "react"
import {Button} from "./ui/button"
import {createPortal} from "react-dom"
import {ArrowUpRight,Star,Globe2,PauseCircle,Power,ShieldAlert,X} from "lucide-react"
import {onWebChange,webAccessStatus} from "./health"
import {get,hasSiteMeasurements,messageFor,post,RequestError,sessionEvents,sessionInfo} from "./api"
import {emptyEngagement,type AccountData,type DirectoryStats,type MessageSummary} from "./community"
import {byId,formatCount,providers,type Provider} from "./data"
import {currentRoute,useApp} from "./state"
import {checkRevision as catalogRevision} from "./verification"
import {siteTieBreak} from "./ranking"

export async function environmentDigest(){
  if(!window.crypto?.subtle)return undefined
  const values=[location.origin,navigator.language,navigator.userAgent,navigator.hardwareConcurrency,navigator.maxTouchPoints,
    screen.width,screen.height,devicePixelRatio,screen.colorDepth,Intl.DateTimeFormat().resolvedOptions().timeZone]
  const bytes=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(JSON.stringify(values)))
  return Array.from(new Uint8Array(bytes),n=>n.toString(16).padStart(2,"0")).join("")
}

let queue=Promise.resolve()
const seen=new Set<string>()
const pendingStats:DirectoryStats={}
export const authPath=(next=currentRoute(),register=false)=>(register?"register":"login")+"?next="+encodeURIComponent(next||"account")
function useCommunityState(){
  const {r}=useApp()
  const [account,setAccount]=useState<AccountData>()
  const [stats,setStats]=useState<DirectoryStats>(pendingStats)
  const [accountError,setError]=useState("")
  const [statsError,setStatsError]=useState("")
  const sequence=useRef(0)
  const refresh=useCallback(async()=>{
    const key=++sequence.current
    try{
      const result=await get<AccountData>("account")
      if(key===sequence.current){setAccount(result);setError("")}
      return result
    }catch(e){
      if(key===sequence.current){
        setAccount(undefined)
        setError(e instanceof RequestError&&e.status===401?tr("登录已过期，请重新登录。"):messageFor(e))
      }
    }
  },[])
  const statsKey=useRef(0)
  const member=account?.member?.id
  useEffect(()=>{
    if(!member)return
    const controller=new AbortController()
    let checking=false
    async function checkAccount(){
      if(checking||document.hidden)return
      checking=true
      const key=sequence.current
      try{
        const latest=await get<MessageSummary&{member:string,favorites:AccountData["favorites"]}>("account/summary",controller.signal)
        if(controller.signal.aborted||key!==sequence.current)return
        const last=account?.messageSummary
        const saved=account?.favorites
        const favoritesChanged=latest.favorites.length!==saved?.length||latest.favorites.some((item,index)=>
          item.service!==saved[index].service||item.domain!==saved[index].domain||item.savedAt!==saved[index].savedAt)
        if(latest.member!==member||favoritesChanged||latest.total!==last?.total||latest.unread.messages!==last.unread.messages||latest.unread.support!==last.unread.support)await refresh()
      }catch(error){
        if(!controller.signal.aborted&&error instanceof RequestError&&error.status===401)await refresh()
      }finally{checking=false}
    }
    const timer=window.setInterval(()=>void checkAccount(),30000)
    return ()=>{controller.abort();window.clearInterval(timer)}
  },[member,account?.messageSummary,account?.favorites,refresh])
  const refreshStats=useCallback(async()=>{
    const key=++statsKey.current
    try{
      const result=await get<DirectoryStats>("directory-stats")
      if(key===statsKey.current){setStats(result);setStatsError("")}
    }catch(e){if(key===statsKey.current)setStatsError(messageFor(e))}
  },[])
  const visit=useCallback((service?:string,action:"view"|"outbound"="view")=>{
    const key=[Math.floor((Date.now()+28800000)/86400000),account?.member?.id||"visitor",service,action].join("/")
    if(seen.has(key))return
    seen.add(key)
    queue=queue.then(async()=>{
      await sessionInfo()
      const environment=await environmentDigest()
      await post("visits",{service,action,environment})
      if(service)await refreshStats()
    }).catch(()=>{seen.delete(key)})
  },[refreshStats,account?.member?.id])
  useEffect(()=>{
    void refresh()
    void refreshStats()
    const update=()=>{
      if(document.hidden)return
      void sessionInfo(true).catch(error=>setError(messageFor(error)))
      void refresh()
      void refreshStats()
    }
    const timer=window.setInterval(()=>{if(!document.hidden)void refreshStats()},90000)
    const changed=(event:MessageEvent)=>{
      if(event.data==="changed")setAccount(undefined)
      void refresh()
    }
    const restored=(event:PageTransitionEvent)=>{if(event.persisted)update()}
    sessionEvents?.addEventListener("message",changed)
    window.addEventListener("pageshow",restored)
    document.addEventListener("visibilitychange",update)
    return ()=>{
      sessionEvents?.removeEventListener("message",changed)
      window.removeEventListener("pageshow",restored)
      document.removeEventListener("visibilitychange",update)
      window.clearInterval(timer)
    }
  },[refresh,refreshStats])
  const site=r.page==="site"?r.site?.id:undefined
  useEffect(()=>{
    visit(site)
    const repeat=()=>{if(!document.hidden)visit(site)}
    const daily=window.setInterval(repeat,60000)
    document.addEventListener("visibilitychange",repeat)
    return ()=>{window.clearInterval(daily);document.removeEventListener("visibilitychange",repeat)}
  },[site,r.page,visit])
  const heatRanks=useMemo(()=>new Map(providers.filter(p=>(stats[p.id]?.heat??0)>0&&!stats[p.id]?.dishonest)
    .sort((a,b)=>stats[b.id].heat-stats[a.id].heat||siteTieBreak(a,b))
    .slice(0,5).map((p,i)=>[p.id,i+1])),[stats,catalogRevision])
  const favorites=useMemo(()=>account?.favorites?.flatMap(item=>{
    const provider=byId(item.service)
    return provider?.domain===item.domain?[provider]:[]
  })??[],[account?.favorites,catalogRevision])
  return {account,accountError,favorites,refresh,stats,heatRanks,refreshStats,statsReady:stats!==pendingStats,statsError,visit}
}
const Community=createContext<ReturnType<typeof useCommunityState>|null>(null)
export function CommunityProvider({children}:{children:ReactNode}){
  const state=useCommunityState()
  return <Community.Provider value={state}>{children}</Community.Provider>
}
export function useCommunity(){
  const ctx=useContext(Community)
  if(!ctx)throw Error(tr("缺少社区上下文"))
  return ctx
}
export function useStats(id:string){
  const {stats}=useCommunity()
  return stats[id]??emptyEngagement
}
function OfficialSealIcon(){
  return <svg className="shrink-0" viewBox="0 0 24 24" aria-hidden="true" width="18" height="18" fill="currentColor">
    <path d="M12 0 15.5 3.5H20.5V8.5L24 12 20.5 15.5V20.5H15.5L12 24 8.5 20.5H3.5V15.5L0 12 3.5 8.5V3.5H8.5Z"/>
    <path d="m6.4 11.7 3.8 3.8 7.5-7.4" fill="none" stroke="var(--seal-check,#202e42)" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round"/>
  </svg>
}

export function ProviderBadge({p,kind}:{p:Provider,kind:"warning"|"official"}){
  const {dishonest}=useStats(p.id)
  const official=kind==="official"
  const stopped=useSyncExternalStore(onWebChange,()=>official&&webAccessStatus(p)==="stopped")
  if(stopped)return <Popover>
    <PopoverTrigger type="button" className="stopped-seal">
      <Power size={16} aria-hidden="true"/>{tr("停止运营")}
    </PopoverTrigger>
    <PopoverContent side="bottom" align="start" sideOffset={8} collisionPadding={12} className="identity-card">
      <PopoverTitle><bdi>{p.name}</bdi></PopoverTitle>
      <PopoverDescription>{tr("该服务商官网的连通性检测已连续超过 7 天未通过，平台据此标记为「停止运营」。此标记仅依据官网检测结果，恢复连通后将自动解除。")}</PopoverDescription>
    </PopoverContent>
  </Popover>
  if(official?!p.verifiedOwner:!dishonest)return null
  const label=tr(official?"官方入驻":"不诚信服务商")
  return <Popover>
    <PopoverTrigger type="button" openOnHover delay={120} closeDelay={180} aria-label={label}
      className={official?"official-seal":"dishonest-mark integrity-seal"}>
      {official?<OfficialSealIcon/>:<ShieldAlert size={16} aria-hidden="true"/>}{label}
    </PopoverTrigger>
    <PopoverContent side="bottom" align="start" sideOffset={8} collisionPadding={12} className="identity-card" data-official={official}>
      {!official&&<span className="integrity-stamp" aria-hidden="true">
        <ShieldAlert size={30}/>
        <span>{language.startsWith("zh")?label:"RelayScope"}</span>
        <Star size={12} fill="currentColor"/>
      </span>}
      <div>
        <PopoverTitle>{official&&<OfficialSealIcon/>}<bdi>{p.name}</bdi></PopoverTitle>
        <PopoverDescription>{tr(official?"当前服务商已入驻平台，已通过站点归属验证。":"该服务商涉嫌刷取热度影响排名，已被标记为不诚信服务商。")}</PopoverDescription>
      </div>
    </PopoverContent>
  </Popover>
}
export function DishonestMark({p}:{p:Provider}){
  return <ProviderBadge p={p} kind="warning"/>
}

function HeatFlame(){
  return <svg className="heat-flame" width="18" height="22" viewBox="0 0 24 30" aria-hidden="true">
    <path className="fire-edge" fill="currentColor" d="M12 29C5 29 1 24 2 18C2 14 6 11 5 9C8 9 9 12 9 13C12 10 14 7 12 3C18 6 20 11 19 16C21 15 21 14 21 13C25 22 21 29 12 29Z"/>
    <path className="fire-core" d="M12 28C8 28 5 25 6 21C7 19 8 18 8 16C10 17 10 19 11 19C13 17 15 14 14 11C18 15 18 18 17 20C21 23 17 28 12 28Z"/>
    <path fill="#fff6c3" d="M12 28C9 28 8 26 9 24C11 22 12 22 12 20C16 23 16 27 12 28Z"/>
    <g fill="currentColor" className="embers"><circle cx="6" cy="7" r="1.3"/><circle cx="18" cy="5" r="1"/></g>
  </svg>
}
export function Heat({p,label=false}:{p:Provider,label?:boolean}){
  const {heat,dishonest}=useStats(p.id)
  const {statsReady,heatRanks}=useCommunity()
  const rank=heatRanks.get(p.id)
  const hint=tr("热度由独立访问、主动探测、公开验真与星级评价共同计算。")
  return <span data-dishonest={dishonest} data-heat-rank={rank} className="heat-count" title={dishonest?tr("不诚信服务商"):hint}>
    <HeatFlame/>{label&&<span className="heat-label">{dishonest?tr("黑热度"):tr("热度 ")}</span>}<bdi dir="ltr">{statsReady?formatCount(heat):"—"}</bdi>
  </span>
}
export function StarsSummary({p,label=false}:{p:Provider,label?:boolean}){
  const {rating,reviews}=useStats(p.id)
  const {statsReady,statsError}=useCommunity()
  if(!statsReady||statsError)return <span className="stars-summary none"><Star size={14}/>—</span>
  return <span className={"stars-summary"+(rating===null?" none":"")} title={reviews?reviews+tr(" 条评价，满分 5 星"):tr("还没有用户评价")}>
    <Star size={14} fill={rating===null?"none":"currentColor"}/>{rating===null?tr("暂无"):rating.toFixed(1)}{label&&<span className="rating-count">· {reviews}{tr(" 条评价")}</span>}</span>
}
export function Official({p,children,primary=false,contact}:{p:Provider,children?:ReactNode,primary?:boolean,contact?:ContactKind}){
  const {visit}=useCommunity(),{notify}=useApp()
  const modal=useRef<HTMLDialogElement>(null)
  const status=useSyncExternalStore(onWebChange,()=>contact?"open":hasSiteMeasurements(p.id)?webAccessStatus(p):null)
  if(status===null)return null
  if(status!=="open"){
    const stopped=status==="stopped"
    return <Popover>
      <PopoverTrigger render={<Button type="button" variant={primary?"secondary":"ghost"} className="official-paused"/>}>
        <PauseCircle aria-hidden="true"/>{tr("暂停访问")}
      </PopoverTrigger>
      <PopoverContent side="bottom" align="end" sideOffset={8} collisionPadding={12} className="identity-card">
        <PopoverTitle><bdi>{p.name}</bdi> · {stopped?tr("停止运营"):tr("暂停访问")}</PopoverTitle>
        <PopoverDescription>{stopped?
          tr("该服务商官网的连通性检测已连续超过 7 天未通过，平台据此标记为「停止运营」。此标记仅依据官网检测结果，恢复连通后将自动解除。"):
          tr("该站官网已连续至少 24 小时未通过在线检测，平台暂时关闭官网入口。检测恢复正常后，入口将自动开放。")}</PopoverDescription>
      </PopoverContent>
    </Popover>
  }
  const target=contact?contactLink(contact,p.contacts?.[contact]??"")??"":p.listing?.website??"https://"+p.domain
  const url=URL.canParse(target)?new URL(target):undefined
  const allowed=url&&url.protocol==="https:"&&!url.password&&!url.username&&
    (contact||url.hostname.replace(/^www\./,"")===p.domain.replace(/^www\./,""))&&!p.simulated&&!p.domain.endsWith(".example")
  const proceed=()=>{
    if(!allowed)return
    window.open(url.href,"_blank","noopener,noreferrer")
    if(!contact)visit(p.id,"outbound")
    modal.current?.close()
  }
  const ask=()=>{
    if(!allowed)return notify(tr("官网地址暂不可用。"),"error")
    modal.current?.showModal()
  }
  const content=<>{children??tr("访问官网")}<ArrowUpRight size={primary?16:13}/></>
  return <>
    {primary?<Button onClick={ask} aria-haspopup="dialog">{content}</Button>:<button className="official" type="button" onClick={ask} aria-haspopup="dialog">{content}</button>}
    {allowed&&createPortal(<dialog ref={modal} className="outbound-dialog" aria-label={tr("前往第三方网站")}>
      <header><ShieldAlert size={21}/><h2>{tr("前往第三方网站")}</h2><Button variant="ghost" size="icon-sm" aria-label={tr("关闭")} onClick={()=>modal.current?.close()}><X size={18}/></Button></header>
      <div className="exit-target"><Globe2 size={20}/><div><b>{p.name}</b><bdi>{contact?url.href:url.origin}</bdi></div></div>
      <p>{tr("你即将访问由第三方独立运营的网站。本站仅提供信息展示和检测服务，不对交易、资金安全或服务可用性提供任何担保。")}</p>
      <p>{tr("请核对域名、退款规则和密钥权限。首次使用建议小额充值，避免提交敏感资料。")}</p>
      {url.searchParams.has("aff")&&<p>{tr("此链接包含推荐码。")}</p>}
      <footer><Button variant="outline" onClick={()=>modal.current?.close()}>{tr("返回")}</Button>
        <Button onClick={proceed} title={tr("在新标签页打开")} aria-description={tr("在新标签页打开")}>{tr("继续前往")}<ArrowUpRight size={15}/></Button></footer>
    </dialog>,document.body)}
  </>
}
