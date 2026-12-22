import {useCallback,useEffect,useState} from "react"
import {ArrowUpRight,CheckCircle2,FileCheck2,Fingerprint,Layers3,LogOut,RefreshCw,ShieldCheck,X} from "lucide-react"
import {LayoutDashboard,BarChart3,Users,Store,Ticket,MessageSquareText,Wallet,Settings,History,Menu,ChevronDown,Megaphone} from "lucide-react"
import {TrafficPanel} from "./traffic"
import {Members,Orders,Claims,OfferReview} from "./community"
import {Reviews} from "./reviews"
import {RiskCenter} from "./risk"
import {AccessManagement,Companies} from "./access"
import {hasPermission,roleNames} from "../access"
import {Building2,ShieldAlert,UserCog} from "lucide-react"
import {brandName,href,tr} from "../i18n"
import {LanguageMenu} from "../language-menu"
import {Brand} from "../visuals"
import {get,post,sessionEvents,sessionInfo,messageFor,RequestError} from "../api"
import type {SessionStatus,ManagementIndex} from "../contracts"
import {formatCount,planCount} from "../data"
import {Button} from "../ui/button"
import {useNavGroups} from "../ui/use-nav-groups"
import {Block,WorkspaceContext,useOps} from "./context"
import {AccessScreen} from "./session"
import {Services,Applications} from "./services"
import {Configuration,Audit,ReviewChecks} from "./control"
import {ModelPlans} from "./models"
import {Grants} from "./grants"
import {Globe2} from "lucide-react"
import {MonitoringSource,SeoSettings} from "./seo"
import {MessagesPanel} from "./messages"
import {LifeBuoy} from "lucide-react"
import {SupportPanel} from "./support"

import {AuthSettingsPage} from "./auth"
import {LockKeyhole} from "lucide-react"

const titles={overview:tr("概览"),traffic:tr("访问统计"),services:tr("服务商"),applications:tr("收录审核"),models:tr("型号与方案"),checks:tr("验真记录"),grants:tr("探测与授权"),settings:tr("排名规则"),members:tr("用户管理"),claims:tr("站长认证"),companies:tr("企业认证"),risk:tr("风控中心"),access:tr("管理权限"),offers:tr("福利审核"),reviews:tr("用户评价"),orders:tr("充值订单"),auth:tr("登录与安全"),branding:tr("网站与 SEO"),messages:tr("公告与站内信"),support:tr("工单管理"),audit:tr("操作日志")}
const pages={overview:Overview,traffic:TrafficPanel,services:Services,applications:Applications,models:ModelPlans,checks:ReviewChecks,grants:Grants,settings:Configuration,members:Members,claims:Claims,companies:Companies,risk:RiskCenter,access:AccessManagement,offers:OfferReview,reviews:Reviews,orders:Orders,auth:AuthSettingsPage,branding:SeoSettings,messages:MessagesPanel,support:SupportPanel,audit:Audit}
const icons={overview:LayoutDashboard,traffic:BarChart3,services:Layers3,applications:FileCheck2,models:Fingerprint,checks:CheckCircle2,grants:ShieldCheck,settings:Settings,members:Users,claims:Store,companies:Building2,risk:ShieldAlert,access:UserCog,offers:Ticket,reviews:MessageSquareText,orders:Wallet,auth:LockKeyhole,branding:Globe2,messages:Megaphone,support:LifeBuoy,audit:History}
const groupIcons=[LayoutDashboard,Fingerprint,Users,ShieldAlert,Settings]
const navGroups:[string,Section[]][]=[[tr("运营"),["overview","traffic","services","applications","support"]],[tr("模型评测"),["models","checks","grants","settings"]],[tr("用户与认证"),["members","claims","companies","offers","orders"]],[tr("评价与风控"),["reviews","risk"]],[tr("系统"),["branding","auth","messages","access","audit"]]]
type Section=keyof typeof pages
const section=():Section=>{const k=location.hash.slice(1);return Object.hasOwn(pages,k)?k as Section:"overview"}
function Overview(){
 const {data}=useOps()
 const visible=data.services.filter(p=>p.active&&(!p.simulated||!data.archive.records))
 const can=(key:string)=>hasPermission(data.access,key)
 const metrics=[
  {path:"services",label:tr("展示中服务商"),n:visible.length,sub:formatCount(visible.reduce((n,p)=>n+planCount(p),0))+tr(" 个分组"),icon:Layers3},
  {path:"applications",label:tr("待审核申请"),n:data.applications.filter(a=>a.stage==="pending").length,sub:tr("查看收录申请"),icon:FileCheck2},
  {path:"checks",label:tr("验真记录"),n:data.checkTotals.all,sub:formatCount(data.checkTotals.private)+tr(" 份个人检测"),icon:Fingerprint},
  {path:"grants",label:tr("有效探测授权"),n:data.grants.filter(row=>row.consentedAt&&!row.revokedAt).length,sub:tr("管理邀请与托管"),icon:ShieldCheck}
 ].filter(m=>can(m.path))
 const pending=(["companies","reviews","risk","support"] as const).filter(key=>can(key)&&data.pending[key])
 return <>
  {data.access.role==="admin"&&<Block title={tr("我的管理版块")} hint={tr("只显示当前账号获授权的管理功能。")}>
    <div className="govern-sections">{data.access.permissions.map(key=>{
      const Icon=icons[key]
      return <a key={key} href={"#"+key}><Icon size={16}/>{titles[key]}</a>
    })}</div>
  </Block>}
  {!!metrics.length&&<div className="ops-metrics">{metrics.map(m=><a key={m.path} href={"#"+m.path}>
    <span><m.icon size={16}/>{m.label}</span><b>{formatCount(m.n)}</b><small>{m.sub}<ArrowUpRight size={14}/></small>
  </a>)}</div>}
  {!!pending.length&&<Block title={tr("待处理事项")}>
   <div className="govern-sections">{pending.map(key=>{
     const Icon=icons[key]
     return <a href={"#"+key} key={key}><Icon size={16}/>{key==="reviews"?tr("评价申诉"):titles[key]} <b>{formatCount(data.pending[key]!)}</b></a>
   })}</div>
  </Block>}
  {can("traffic")&&<TrafficPanel compact/>}
  {(can("branding")||can("grants"))&&<MonitoringSource value={data.settings.branding.defaultTarget??"api"}/>}
  {data.access.role!=="admin"&&<Block title={tr("采样与规则")} hint={data.mode==="demo"?tr("历史曲线来自样例快照。主动探测只会访问部署方明确授权的真实接口。"):tr("只展示实际采样，未采样不参与可用率计算。")}>
   <dl className="ops-facts">
     <div><dt>{tr("数据库")}</dt><dd>{data.driver==="sqlite"?"SQLite":"MySQL"}</dd></div>
     <div><dt>{tr("已写入采样")}</dt><dd>{formatCount(data.sampleCount)}</dd></div>
     <div><dt>{tr("启用验真方案")}</dt><dd>{data.suites.filter(s=>s.enabled).length} / {data.models.length}</dd></div>
     <div><dt>{tr("公开验真")}</dt><dd>{formatCount(data.checkTotals.public)} {tr("份")}</dd></div>
   </dl>
  </Block>}
  {data.access.role==="admin"&&<Block title={tr("Version and updates")} hint={tr("The current version is shown for deployment checks. Online updates must be reviewed by an operator before publishing. Sketches and local data are excluded from source packages.")}>
    <dl className="ops-facts"><div><dt>{tr("Current version")}</dt><dd>v{data.version}</dd></div><div><dt>{tr("Update method")}</dt><dd>{tr("Reviewed manual release")}</dd></div></dl>
  </Block>}
  {can("audit")&&<Audit compact/>}
 </>
}
export function Operations(){
 const [session,setSession]=useState<SessionStatus>()
 const [data,setData]=useState<ManagementIndex>()
 const [requested,change]=useState(section)
 const current=data&&!hasPermission(data.access,requested)?"overview":requested
 const [navOpen,toggleNav]=useState(false)
 const navigation=useNavGroups(String(navGroups.findIndex(([,keys])=>keys.includes(current))),current)
 const [busy,pending]=useState(false)
 const [error,show]=useState("")
 const [notice,notify]=useState("")
 const [revision,reset]=useState(0)
 const observing=data?.worker&&hasPermission(data.access,"grants")&&(current==="services"||current==="grants")&&data.grants.some(g=>g.consentedAt&&!g.revokedAt)
 useEffect(()=>{
   if(!observing||!data||busy)return
   const controller=new AbortController()
   const soon=data.grants.some(g=>!g.revokedAt&&g.nextRun&&(g.summary==="检测中"||g.nextRun<=Date.now()+10000&&g.nextRun>Date.now()-180000))
   const timer=setTimeout(async()=>{
     try{
       const grants=await get<ManagementIndex["grants"]>("ops/probe-results",controller.signal)
       if(!controller.signal.aborted)setData(prev=>prev===data?{...prev,grants}:prev)
     }catch(e){
       if(controller.signal.aborted)return
       if(e instanceof RequestError&&e.status===401){setData(undefined);setSession(undefined);location.reload();return}
       show(tr("探测结果刷新失败，请点击刷新重试。"))
     }
   },soon?3000:30000)
   return ()=>{controller.abort();clearTimeout(timer)}
 },[data,observing,busy,current])
 const load=useCallback(async()=>{
   try{setData(await get<ManagementIndex>("ops/dashboard"))}
   catch(e){
     if(e instanceof RequestError&&e.status===401){setData(undefined);setSession(await sessionInfo(true))}
     throw e
   }
 },[])
 const connect=useCallback(async()=>{
   show("")
   try{
    const status=await sessionInfo(true)
    setSession(status)
    if(status.loggedIn)await load()
    else setData(undefined)
   }catch(e){show(messageFor(e))}
 },[load])
 useEffect(()=>{
   void connect()
   const changed=()=>{void connect()}
   sessionEvents?.addEventListener("message",changed)
   return ()=>sessionEvents?.removeEventListener("message",changed)
 },[connect])
 useEffect(()=>{
   const read=()=>{change(section());toggleNav(false);show("");notify("");window.scrollTo(0,0)}
   window.addEventListener("hashchange",read)
   return ()=>window.removeEventListener("hashchange",read)
 },[])
 useEffect(()=>{
   document.title=titles[current]+" · "+tr("管理工作台")+" · "+(data?.settings.branding.name??brandName())
   if(!notice&&!error)return
   if(error&&(!session||session.loggedIn&&!data))return
   const timer=setTimeout(()=>{notify("");show("")},error?6500:3500)
   return ()=>clearTimeout(timer)
 },[current,notice,error,!!session,!!data,data?.settings.branding.revision])
 async function save<T>(path:string,input:unknown,message:string):Promise<T|undefined>{
   if(busy)return
   pending(true);show("");notify("")
   try{
     const result=await post<T>("ops/"+path,input)
     notify(message)
     try{await load()}catch{show(tr("操作已完成，列表未能刷新，请重新读取。"))}
     return result
   }catch(e){
     if(e instanceof RequestError&&(e.status===401||e.status===403))await connect()
     show(messageFor(e))
   }finally{pending(false)}
 }
 const logout=async()=>{
   try{await post("session/logout",{});setData(undefined);setSession(undefined);location.hash="";await connect()}
   catch(e){show(messageFor(e))}
 }
 const alerts:Partial<Record<Section,number>>=data?{
   ...data.pending,
   applications:data.applications.filter(a=>a.stage==="pending").length,claims:data.community.claims.filter(a=>a.stage==="pending").length,
   offers:data.community.offers.filter(a=>a.stage==="pending").length
 }:{}
 const groups=navGroups.map(([title,keys],index)=>({title,index,items:keys.filter(key=>hasPermission(data?.access,key))})).filter(({items})=>items.length)
 const Page=pages[current]
 const loggedIn=session?.loggedIn
  const sidebar=<nav className="ops-nav" aria-label={tr("工作台模块")}>
    <button type="button" className="ops-menu" aria-expanded={navOpen} onClick={()=>toggleNav(!navOpen)}><Menu size={17}/>{titles[current]}<ChevronDown size={16}/></button>
    <div className="wrap" data-open={navOpen}>{groups.map(({title,index,items})=>{
      const Icon=groupIcons[index]
      const active=items.includes(current)
      const open=navigation.open.has(String(index))
      const count=items.reduce((sum,k)=>sum+(alerts[k]??0),0)
      return <div className="ops-nav-group" key={index} data-current={active}>
        <button type="button" aria-expanded={open} aria-controls={"ops-section-"+index} onClick={()=>navigation.toggle(String(index))}>
          <Icon size={16}/><span>{title}</span>
          {!open&&count>0&&<small>{count}</small>}<ChevronDown size={15}/>
        </button>
        <div id={"ops-section-"+index} hidden={!open}>
          {items.map(k=>{
            const Child=icons[k]
            return <a href={"#"+k} key={k} onClick={()=>toggleNav(false)} aria-current={k===current?"page":undefined}><Child size={15}/>{titles[k]}
              {!!alerts[k]&&<small>{alerts[k]}</small>}</a>
          })}
        </div>
      </div>
    })}</div>
  </nav>
 return <div className="ops">
   <header className="ops-mast"><div className="wrap"><a href={href("")}><Brand name={data?.settings.branding.name}/></a><span>{tr("管理工作台")}</span>
    {data&&<span className="ops-stage">{data.mode==="demo"?tr("样例数据"):tr("正式数据")}</span>}
    <a href={href("")} className="ops-return">{tr("查看前台")}<ArrowUpRight size={14}/></a>
    <LanguageMenu/>
    {data&&<span className="ops-role">{tr(roleNames[data.access.role])}</span>}
    {loggedIn&&<button onClick={logout} aria-label={tr("退出登录")}><LogOut size={15}/><span>{session.login}</span></button>}
   </div></header>
    <div className={loggedIn?"ops-layout":"ops-login-layout"}>
      {loggedIn&&sidebar}
      <main className="wrap ops-main">
       {!session||loggedIn&&!data?<div className="ops-auth-loading" role={error?"alert":"status"}>
         {error?<><p>{error}</p><Button onClick={connect}>{tr("重试")}</Button></>:tr("正在读取工作台…")}
       </div>:!loggedIn?<section className="ops-auth-gate">
         <AccessScreen state={session} enter={async next=>{setSession(next);try{await load()}catch(e){show(messageFor(e))}}}/>
       </section>:data&&<WorkspaceContext.Provider value={{data,busy,save,fail:show,reload:load}}>
        <div className="ops-heading"><h1>{titles[current]}</h1>
         <Button variant="outline" disabled={busy} onClick={async()=>{
            if(document.querySelector(".ops-main form")&&!confirm(tr("重新读取会放弃当前未提交的编辑，确认刷新？")))return
            pending(true)
            try{await load();show("");reset(n=>n+1);notify(tr("已重新读取数据库"))}
            catch(e){show(messageFor(e))}finally{pending(false)}
         }}><RefreshCw size={14}/>{tr("刷新")}</Button>
        </div>
        <Page key={current+revision}/>
       </WorkspaceContext.Provider>}
      </main>
    </div>
    {(error||notice)&&<div className={"ops-toast"+(error?" error":"")} role={error?"alert":"status"}>{!error&&<CheckCircle2 size={16}/>}{error||notice}
      <button aria-label={tr("关闭提示")} onClick={()=>{notify("");show("")}}><X size={15}/></button>
    </div>}
 </div>
}
