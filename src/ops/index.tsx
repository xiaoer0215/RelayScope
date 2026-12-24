import {cn} from "../ui/utils"
import {useConfirm} from "../ui/confirm"
import {useCallback,useEffect,useRef,useState} from "react"
import {ArrowUpRight,CheckCircle2,FileCheck2,Fingerprint,Layers3,LogOut,RefreshCw,ShieldCheck,X} from "lucide-react"
import {LayoutDashboard,BarChart3,Users,Store,Ticket,MessageSquareText,Wallet,Settings,History,ChevronDown,Megaphone,PanelLeft} from "lucide-react"
import {TrafficPanel} from "./traffic"
import {Members,Orders,Claims,OfferReview} from "./community"
import {Reviews} from "./reviews"
import {RiskCenter} from "./risk"
import {AccessManagement,Companies} from "./access"
import {hasPermission,roleNames} from "../access"
import {Building2,ShieldAlert,UserCog} from "lucide-react"
import {newTabProps,brandName,href,tr} from "../i18n"
import {LanguageMenu} from "../language-menu"
import {Brand} from "../visuals"
import {ChallengeCancelled,get,post,sessionEvents,sessionInfo,messageFor,RequestError} from "../api"
import type {SessionStatus,ManagementIndex} from "../contracts"
import {formatCount,planCount} from "../data"
import {Button} from "../ui/button"
import {useNavGroups} from "../ui/use-nav-groups"
import {WorkspaceDrawer} from "../ui/workspace-drawer"
import {readOpsLocation} from "./location"
import {useOpsLocation} from "./use-location"
import {Block,WorkspaceContext,useOps} from "./context"
import {AccessScreen} from "./session"
import {Services,Applications} from "./services"
import {Configuration,Audit,ReviewChecks} from "./control"
import {ModelPlans} from "./models"
import {Grants} from "./grants"
import {Globe2} from "lucide-react"
import {MonitoringSource,NavigationSettings,NavigationShortcut,SeoSettings} from "./seo"
import {MessagesPanel} from "./messages"
import {LifeBuoy} from "lucide-react"
import {SupportPanel} from "./support"

import {AuthSettingsPage} from "./auth"
import {CloudDownload,LockKeyhole} from "lucide-react"
import {ApplicationUpdates} from "./updates"

const titles={overview:tr("概览"),traffic:tr("访问统计"),services:tr("服务商"),applications:tr("收录审核"),models:tr("型号与方案"),checks:tr("验真记录"),grants:tr("探测与授权"),settings:tr("排名规则"),members:tr("用户管理"),claims:tr("站长认证"),companies:tr("企业认证"),risk:tr("风控中心"),access:tr("管理权限"),offers:tr("福利审核"),reviews:tr("用户评价"),orders:tr("充值订单"),auth:tr("登录与安全"),navigation:tr("导航与侧栏"),branding:tr("网站与 SEO"),messages:tr("公告与站内信"),support:tr("工单管理"),updates:tr("版本与更新"),audit:tr("操作日志")}
const pages={overview:Overview,traffic:TrafficPanel,services:Services,applications:Applications,models:ModelPlans,checks:ReviewChecks,grants:Grants,settings:Configuration,members:Members,claims:Claims,companies:Companies,risk:RiskCenter,access:AccessManagement,offers:OfferReview,reviews:Reviews,orders:Orders,auth:AuthSettingsPage,navigation:NavigationSettings,branding:SeoSettings,messages:MessagesPanel,support:SupportPanel,updates:ApplicationUpdates,audit:Audit}
const icons={overview:LayoutDashboard,traffic:BarChart3,services:Layers3,applications:FileCheck2,models:Fingerprint,checks:CheckCircle2,grants:ShieldCheck,settings:Settings,members:Users,claims:Store,companies:Building2,risk:ShieldAlert,access:UserCog,offers:Ticket,reviews:MessageSquareText,orders:Wallet,auth:LockKeyhole,navigation:PanelLeft,branding:Globe2,messages:Megaphone,support:LifeBuoy,updates:CloudDownload,audit:History}
const navGroups:[string,Section[]][]=[[tr("运营"),["overview","traffic","services","applications","support"]],[tr("模型评测"),["models","checks","grants","settings"]],[tr("用户与认证"),["members","claims","companies","offers","orders"]],[tr("评价与风控"),["reviews","risk"]],[tr("系统"),["navigation","branding","auth","messages","access","updates","audit"]]]
type Section=keyof typeof pages
const section=(hash:string):Section=>{
  const key=readOpsLocation(hash).section
  if(key==="seo")return "branding"
  return Object.hasOwn(pages,key)?key as Section:"overview"
}
const permissionFor=(section:Section)=>section==="navigation"?"branding":section
const viewTitles=new Map([
 ["support/ticket",tr("工单")+" · "+tr("详情")],
 ["messages/direct",tr("发送站内信")],
 ["models/edit",tr("编辑型号")],["models/new",tr("新增型号")],["models/plan",tr("编辑方案")],["models/official-price",tr("官方价格")],
 ["models/price",tr("编辑模型价格")],["models/library",tr("数值参考库")],["models/capture",tr("自主采样")],["models/repository",tr("在线报价与仓库")],
 ["models/gpt-rules",tr("GPT 指纹规则")],
 ["services/edit",tr("编辑服务商")],["services/new",tr("新增服务商")],["applications/review",tr("审核资料")],["checks/report",tr("验真报告")],
 ["access/edit",tr("设置管理权限")],["reviews/edit",tr("回复与复核")],["reviews/appeal",tr("申诉详情")],["risk/review",tr("复核")]
])
const memberTitles=new Map([
 ["reviews",tr("用户评价")],["checks",tr("验真记录")],["wallet",tr("余额与积分")],["password",tr("重置密码")],["publicId",tr("公开 ID")],["status",tr("状态")]
])
function Overview(){
 const {data}=useOps()
 const visible=data.services.filter(p=>p.active&&(!p.simulated||!data.archive.records))
 const can=(key:string)=>hasPermission(data.access,key)
 const metrics=[
  {path:"services",label:tr("展示中服务商"),n:visible.length,sub:tr("分组")+" · "+formatCount(visible.reduce((n,p)=>n+planCount(p),0)),icon:Layers3},
  {path:"applications",label:tr("待审核申请"),n:data.applications.filter(a=>a.stage==="pending").length,sub:tr("查看收录申请"),icon:FileCheck2},
  {path:"checks",label:tr("验真记录"),n:data.checkTotals.all,sub:tr("个人检测")+" · "+formatCount(data.checkTotals.private),icon:Fingerprint},
  {path:"grants",label:tr("有效探测授权"),n:data.grants.filter(row=>row.consentedAt&&!row.revokedAt).length,sub:tr("授权与探测"),icon:ShieldCheck}
 ].filter(m=>can(m.path))
 const counts={...data.pending,claims:data.community.claims.filter(c=>c.stage==="pending").length,offers:data.community.offers.filter(o=>o.stage==="pending").length,applications:data.applications.filter(a=>a.stage==="pending").length}
 const pending=(["applications","claims","companies","offers","reviews","risk","support"] as const).filter(key=>can(key)&&counts[key])
 return <div className="ops-overview grid min-w-0 gap-(--work-gap) [&_.ops-block]:mb-0">
  {!!metrics.length&&<div className="ops-metrics grid grid-cols-2 gap-(--work-gap) @min-[761px]/admin:grid-cols-[repeat(auto-fit,minmax(min(100%,180px),1fr))]">
   {metrics.map(m=><a className="group/metric grid min-w-0 content-start gap-2 rounded-md border border-ops-line bg-card px-(--work-pad) py-[17px] wrap-anywhere hover:border-orange-300 @max-[496px]/admin:gap-1.5 @max-[496px]/admin:p-[13px]" key={m.path} href={"#"+m.path}>
    <span className="flex items-center gap-1.5 text-ops-body text-ops-muted max-[671px]:gap-1 max-[671px]:text-[12px]">
      <m.icon className="text-[#486480] group-hover/metric:text-ops-active" size={16}/>{m.label}
    </span>
    <b className="text-[28px] leading-[1.15] tracking-[-0.65px] tabular-nums @max-[496px]/admin:text-2xl">{formatCount(m.n)}</b>
    <small className="flex items-center justify-between gap-1.5 text-[12px] text-ops-muted max-[671px]:text-[11px]">{m.sub}<ArrowUpRight className="group-hover/metric:text-ops-active max-[386px]:hidden" size={14}/></small>
  </a>)}</div>}
  <div className="ops-overview-body grid min-w-0 grid-cols-1 items-start gap-(--work-gap) @min-[1000px]/admin:grid-cols-[minmax(0,1fr)_minmax(300px,29%)] has-[>div:empty]:grid-cols-1">
   {can("branding")&&<NavigationShortcut/>}
   <div className="ops-overview-primary grid min-w-0 content-start gap-(--work-gap) empty:hidden">
    {!!pending.length&&<Block title={tr("待处理事项")}>
      <div className="ops-tasks grid grid-cols-[repeat(auto-fit,minmax(min(100%,220px),1fr))] gap-2 px-(--work-pad) py-3.5">{pending.map(key=>{
        const Icon=icons[key]
        return <a href={"#"+key} key={key} className="flex items-center gap-2 rounded-md bg-ops-wash px-3 py-2.5 text-ops-body leading-normal hover:bg-orange-50 [&_svg]:text-slate-500 hover:[&_svg]:text-ops-active">
          <Icon size={16}/><span>{key==="reviews"?tr("评价申诉"):titles[key]}</span><b className="ms-auto text-[#bc451c]">{formatCount(counts[key]!)}</b><ArrowUpRight size={14}/>
        </a>
      })}</div>
    </Block>}
    {can("traffic")&&<TrafficPanel compact/>}
    {data.access.role==="admin"&&<Block title={tr("我的管理版块")} help={tr("只显示当前账号获授权的管理功能。")}>
      <div className="govern-sections">{data.access.permissions.map(key=>{
        const Icon=icons[key]
        return <a key={key} href={"#"+key}><Icon size={16}/>{titles[key]}</a>
      })}</div>
    </Block>}
    {can("audit")&&<Audit compact/>}
   </div>
   <div className="ops-overview-side grid min-w-0 content-start gap-(--work-gap) empty:hidden @min-[761px]/admin:@max-[1000px]/admin:grid-cols-2 [&>.ops-block:last-child]:col-span-full">
    {(can("branding")||can("grants"))&&<MonitoringSource value={data.settings.branding.defaultTarget??"api"}/>}
  {data.access.role!=="admin"&&<Block title={tr("采样与规则")} hint={data.mode==="demo"?tr("历史曲线来自样例快照。主动探测只会访问部署方明确授权的真实接口。"):tr("只展示实际采样，未采样不参与可用率计算。")}>
   <dl className="ops-facts">
     <div><dt>{tr("数据库")}</dt><dd>{data.driver==="sqlite"?"SQLite":"MySQL"}</dd></div>
     <div><dt>{tr("已写入采样")}</dt><dd>{formatCount(data.sampleCount)}</dd></div>
     <div><dt>{tr("启用验真方案")}</dt><dd>{formatCount(data.suites.filter(s=>s.enabled).length)} / {formatCount(data.models.length)}</dd></div>
     <div><dt>{tr("公开验真")}</dt><dd>{formatCount(data.checkTotals.public)} {tr("份")}</dd></div>
   </dl>
  </Block>}
  <Block title={tr("当前版本")} action={can("updates")&&<a href="#updates" className="read-link">{tr("版本与更新")}<ArrowUpRight size={14}/></a>}>
    <div className="ops-inline"><strong>RelayScope v{data.version}</strong></div>
  </Block>
   </div>
  </div>
 </div>
}
export function Operations(){
 const confirmAction=useConfirm()
 const [session,setSession]=useState<SessionStatus>()
 const [data,setData]=useState<ManagementIndex>()
 const route=useOpsLocation()
 const requested=section(route.hash)
 const current=data&&!hasPermission(data.access,permissionFor(requested))?"overview":requested
 const navigation=useNavGroups(String(navGroups.findIndex(([,keys])=>keys.includes(current))),current,navGroups.map((_,index)=>String(index)))
 const [compact,setCompact]=useState(()=>window.matchMedia("(max-width:1100px)").matches)
 const [busy,pending]=useState(false)
 const [error,show]=useState("")
 const [notice,notify]=useState("")
 const [revision,reset]=useState(0)
 const editedForms=useRef(new WeakMap<HTMLFormElement,number>())
 const submitting=useRef<HTMLFormElement|null>(null)
 const routeModel=current==="models"?data?.models.find(item=>item.id===route.id):undefined
 const routeService=current==="services"?data?.services.find(item=>item.id===route.id):undefined
 const detailTitle=current==="members"&&route.view==="edit"?memberTitles.get(route.params.get("tab")??"")??tr("编辑资料"):viewTitles.get(current+"/"+route.view)
 const overlayTitle=route.view==="review"&&["claims","companies","offers"].includes(current)?tr("复核"):
   current==="risk"&&route.view==="heat"?route.id==="normal"?tr("正常站点"):route.id==="sanctions"&&(data?.access.role==="owner"||data?.access.role==="superadmin")?tr("处置记录"):"":""
 const pageTitle=detailTitle?[detailTitle,routeModel?.name??routeService?.name].filter(Boolean).join(" · "):titles[current]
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
   try{setData(await get<ManagementIndex>("ops/dashboard?history=0"))}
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
   const read=(event:HashChangeEvent)=>{
     const before=readOpsLocation(new URL(event.oldURL).hash)
     const after=readOpsLocation(new URL(event.newURL).hash)
     if(before.section===after.section){
       if(["claims","companies","offers"].includes(after.section))return
       if(after.section==="risk"&&before.view!=="review"&&after.view!=="review")return
     }
     show("");notify("");window.scrollTo(0,0)
   }
   window.addEventListener("hashchange",read)
   return ()=>window.removeEventListener("hashchange",read)
 },[])
 useEffect(()=>{
   const media=window.matchMedia("(max-width:1100px)")
   const read=()=>setCompact(media.matches)
   media.addEventListener("change",read)
   return ()=>media.removeEventListener("change",read)
 },[])
 useEffect(()=>{
   document.title=(overlayTitle?overlayTitle+" · ":"")+pageTitle+" · "+tr("管理工作台")+" · "+(data?.settings.branding.name??brandName())
   if(!notice&&!error)return
   if(error&&(!session||session.loggedIn&&!data))return
   const timer=setTimeout(()=>{notify("");show("")},error?6500:3500)
   return ()=>clearTimeout(timer)
 },[current,pageTitle,overlayTitle,notice,error,!!session,!!data,data?.settings.branding.revision])
 async function save<T>(path:string,input:unknown,message:string):Promise<T|undefined>{
   if(busy)return
   const form=submitting.current
   const version=form&&editedForms.current.get(form)
   pending(true);show("");notify("")
   try{
     const result=await post<T>("ops/"+path,input)
     if(form&&editedForms.current.get(form)===version)editedForms.current.delete(form)
     notify(message)
     try{await load()}catch{show(tr("操作已完成，列表未能刷新，请重新读取。"))}
     return result
   }catch(e){
     if(e instanceof ChallengeCancelled)return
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
 const groups=navGroups.map(([title,keys],index)=>({title,index,items:keys.filter(key=>hasPermission(data?.access,permissionFor(key)))})).filter(({items})=>items.length)
 const Page=pages[current]
 const loggedIn=session?.loggedIn
  const navigationItems=groups.map(({title,index,items})=>{
      const active=items.includes(current)
      const open=navigation.open.has(String(index))
      const count=items.reduce((sum,k)=>sum+(alerts[k]??0),0)
      return <div className="ops-nav-group workspace-group" key={index} data-current={active}>
        <button type="button" aria-expanded={open} aria-controls={"ops-section-"+index} onClick={()=>navigation.toggle(String(index))}>
          <span>{title}</span>
          {!open&&count>0&&<small>{formatCount(count)}</small>}<ChevronDown size={15}/>
        </button>
        <div id={"ops-section-"+index} hidden={!open}>
          {items.map(k=>{
            const Child=icons[k]
            return <a href={"#"+k} key={k} aria-current={k===current?"page":undefined}><Child size={17}/><span>{titles[k]}</span>
              {!!alerts[k]&&<small>{formatCount(alerts[k]!)}</small>}</a>
          })}
        </div>
      </div>
    })
  const sidebar=<nav className="ops-nav min-w-0 border-e border-border bg-card" aria-label={tr("工作台模块")}><div className="workspace-links workspace-scroll sticky top-0 max-h-[max(120px,100dvh-63px)]">{navigationItems}</div></nav>
  return <div className="ops flex min-h-dvh flex-col bg-ops-page text-foreground">
   <header className="ops-mast"><div className="wrap">
    {loggedIn&&compact?<WorkspaceDrawer area="ops" label={tr("工作台模块")} name={data?.settings.branding.name??brandName()}>{navigationItems}</WorkspaceDrawer>:<a href={href("")}><Brand name={data?.settings.branding.name}/></a>}
    <span className="ops-mast-title min-w-0 truncate text-[15px] font-semibold min-[1101px]:border-s min-[1101px]:ps-4 min-[1101px]:text-sm">{tr("管理工作台")}</span>
    {data&&<span className="ops-stage rounded bg-amber-50 px-1.5 py-px text-[12px] font-medium whitespace-nowrap text-amber-800 max-[671px]:hidden">{data.mode==="demo"?tr("样例数据"):tr("正式数据")}</span>}
    <a {...newTabProps()} href={href("")} className="ops-return" aria-label={tr("查看前台")}><span className="max-[541px]:sr-only">{tr("查看前台")}</span><ArrowUpRight size={14}/></a>
    <LanguageMenu/>
    {data&&<span className="ops-role text-xs whitespace-nowrap text-slate-500 max-[781px]:hidden">{tr(roleNames[data.access.role])}</span>}
    {loggedIn&&<button className="inline-flex min-h-9 min-w-8 items-center justify-center gap-1.5 text-ops-body text-ops-muted hover:text-ops-active" onClick={logout} aria-label={tr("退出登录")}><LogOut size={15}/><span className="max-w-41 truncate max-[671px]:hidden">{session.login}</span></button>}
   </div></header>
    <div className={loggedIn?"ops-layout w-full flex-1 min-[1101px]:grid min-[1101px]:grid-cols-[clamp(194px,15vw,232px)_minmax(0,1fr)]":"ops-login-layout flex min-w-0 flex-1"}>
      {loggedIn&&!compact&&sidebar}
      <main className={cn("ops-main min-w-0 wrap-anywhere",loggedIn
        ?"@container/admin max-w-[1720px] px-3 pt-4 pb-9 [--work-gap:12px] [--work-pad:14px] min-[641px]:px-5 min-[641px]:pt-[22px] min-[641px]:pb-15 min-[641px]:[--work-gap:16px] min-[641px]:[--work-pad:clamp(15px,2vw,22px)] min-[1211px]:px-[clamp(20px,2.6vw,44px)]"
        :"grid flex-1 place-items-center px-4 pt-6 pb-[clamp(24px,9dvh,100px)]")} data-section={current} onChangeCapture={event=>{
        const field=event.target
        if((field instanceof HTMLInputElement||field instanceof HTMLTextAreaElement||field instanceof HTMLSelectElement)&&field.form&&field.type!=="search"){
          const forms=editedForms.current
          forms.set(field.form,(forms.get(field.form)??0)+1)
        }
      }} onSubmitCapture={event=>{
        if(!(event.target instanceof HTMLFormElement))return
        submitting.current=event.target
        queueMicrotask(()=>{submitting.current=null})
      }}>
       {!session||loggedIn&&!data?<div className="ops-auth-loading grid min-h-[58vh] place-content-center justify-items-center gap-3.5 text-sm text-ops-muted" role={error?"alert":"status"}>
         {error?<><p>{error}</p><Button onClick={connect}>{tr("重试")}</Button></>:tr("正在读取工作台…")}
       </div>:!loggedIn?<section className="ops-auth-gate w-full max-w-[418px] min-w-0">
         <AccessScreen state={session} enter={async next=>{setSession(next);try{await load()}catch(e){show(messageFor(e))}}}/>
       </section>:data&&<WorkspaceContext.Provider value={{data,pageTitle,busy,save,fail:show,reload:load}}>
        <div className="ops-heading mb-4 @max-[761px]/admin:mb-3 flex min-w-0 flex-wrap items-center justify-between gap-3"><div className="min-w-0">
          {detailTitle&&<a className="ops-parent mb-1 inline-flex items-center gap-1 text-ops-body text-ops-muted hover:text-ops-active" href={"#"+current}><ChevronDown size={14} className="rotate-90 rtl:-rotate-90"/>{titles[current]}</a>}
          <div className="flex min-w-0 items-center gap-1"><h1 className="min-w-0 text-[22px] leading-[1.4] tracking-[-0.3px] wrap-anywhere @max-[761px]/admin:text-[19px]">{pageTitle}</h1><span id="ops-heading-help"/></div>
        </div>
         <Button variant="outline" disabled={busy} onClick={async()=>{
            const changed=Array.from(document.forms).some(form=>form.dataset.opsDirty===undefined?editedForms.current.has(form):form.dataset.opsDirty==="true")
            if(changed&&!await confirmAction(tr("重新读取会放弃当前未提交的编辑，确认刷新？")))return
            pending(true)
            try{await load();editedForms.current=new WeakMap();show("");reset(n=>n+1);notify(tr("已重新读取数据库"))}
            catch(e){show(messageFor(e))}finally{pending(false)}
         }}><RefreshCw size={14}/>{tr("刷新")}</Button>
        </div>
        <Page key={current+revision}/>
       </WorkspaceContext.Provider>}
      </main>
    </div>
    {(error||notice)&&<div className={`ops-toast fixed bottom-6 left-1/2 z-60 flex w-max max-w-[calc(100vw-24px)] -translate-x-1/2 items-center gap-3 rounded-md px-4 py-3 text-ops-body wrap-anywhere text-white shadow-lg ${error?"error bg-[#a6382c]":"bg-[#273447]"}`} role={error?"alert":"status"}>{!error&&<CheckCircle2 size={16}/>}{error||notice}
      <button className="grid size-6 shrink-0 place-items-center rounded-sm" aria-label={tr("关闭提示")} onClick={()=>{notify("");show("")}}><X size={15}/></button>
    </div>}
 </div>
}
