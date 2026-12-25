import {createContext,useContext,useEffect,useLayoutEffect,useState,type AnchorHTMLAttributes} from "react"
import {bootCatalog,catalogEvents,loadPageCatalog,messageFor,pageCatalogReady} from "./api"
import {toolCategories,toolsDescription,type ToolCategory} from "./tool-catalog"
import {byId,defaults,families,models,orders,protocols,topics,type Query,type Protocol} from "./data"

import {activeLine,settings,mode} from "./config"
import {isPageHidden} from "./page-visibility"
import {displayVerdicts as verdicts,type DisplayVerdict as Verdict} from "./verification"
import {languages,pathParts,publicPath,providerPageName,siteRoute,rulePages,ruleRedirect,ruleSection,type RuleSection,supplierReportPage,reviewLocation,writeReviewLocation,type ReviewLocation,type Language} from "./public-paths"
import {href,newTabProps,subtitle,tr} from "./i18n"
import {boards,normalizeRankingPeriod,type Board} from "./ranking"
import {pageSizes,type MetricOrder} from "./catalog"
import {defaultPeriod,periods,type Status,type Target,type Period} from "./health"
export const accountSections={overview:tr("账号概览"),favorites:tr("我的收藏"),verifications:tr("我的验真"),wallet:tr("余额与积分"),listings:tr("收录申请"),reviews:tr("我的评价"),messages:tr("站内信"),support:tr("联系我们"),benefits:tr("领取记录"),security:tr("账号安全"),profile:tr("个人资料"),company:tr("企业认证"),business:tr("商家中心"),merchant:tr("站长中心"),publish:tr("发布福利"),probe:tr("探测授权"),replies:tr("评论回复")}
export type AccountSection=keyof typeof accountSections
export const verificationTabs={run:"发起验真",manual:"免令牌自测",pelican:"鹈鹕测试",library:"样本库",reports:"公开报告",mine:"我的检测"} as const
export const pages={account:tr("用户中心"),login:tr("登录"),register:tr("注册"),offers:tr("免费羊毛"),announcements:tr("公告"),home:tr("首页"),ranking:tr("排行榜"),verify:tr("模型验真"),check:tr("验真报告"),providers:tr("服务商库"),models:tr("模型库"),status:tr("可用性"),reports:tr("检测报告"),report:tr("单次检测报告"),guide:tr("接入指南"),tools:tr("工具导航"),saved:tr("我的收藏"),submit:tr("提交收录"),...rulePages,site:tr("服务商详情"),model:"模型详情",missing:tr("页面不存在")}
export type Page=keyof typeof pages
const monitorPages=new Set<Page>(["home","providers","saved","status"])
const missingPath=typeof document!=="undefined"&&document.querySelector(".not-found-server")?location.pathname:null
export const siteSections={performance:tr("运行概览"),groups:tr("分组与倍率"),identity:tr("模型验真"),checks:tr("检测记录"),access:tr("接入说明"),reviews:tr("用户评价")}
export type SiteSection=keyof typeof siteSections
export const reportSizes=[10,20,50,100]
export type Route=Query&ReviewLocation&{page:Page,announcement?:string,reportSource:"personal"|"platform",verdict:Verdict|"all",toolCategory:ToolCategory|"",account:AccountSection,next:string,line:string,board:Board,excluded:boolean,check:string,tab:"run"|"pelican"|"reports"|"mine"|"manual"|"library",bank:""|"manual",site?:ReturnType<typeof byId>,model?:typeof models[number],group:string,groupPage:number,reportsPage:number,probe:string,num:number,size:number,metric:MetricOrder,reverse:boolean,guide:Protocol|"basics"|"ratio",section:SiteSection|RuleSection|"",period:Period,fixedPeriod:boolean,target:Target,health:Status|"",bucket:number,sample:number}
export const currentRoute=()=>location.hash.startsWith("#/")?location.hash.slice(2):pathParts(location.pathname).path+location.search
export function pageUrl(to:string){
  const raw=to.replace(/^#?\//,"")
  const match=/^site\/([a-z0-9_-]+)(?:\/[^?]*)?(\?.*)?$/.exec(raw)
  const site=match&&byId(match[1])
  return href(site?siteRoute(site)+(match?.[2]??""):raw)
}
function readLocation():Route {
  const url=currentRoute(),[path,query]=(ruleRedirect(url.split("?")[0])??url).split("?")
  const [key,slug,part]=path.split("/")
  const params=new URLSearchParams(query)
  const read=(k:string)=>params.get(k)??""
  let page:Page=!key||key==="home"?"home":Object.hasOwn(pages,key)?key as Page:"missing"
  if(missingPath===location.pathname&&!location.hash.startsWith("#/"))page="missing"
  if(isPageHidden(url,settings.branding.hiddenPages)||page==="account"&&slug&&!Object.hasOwn(accountSections,slug))page="missing"
  if(page==="announcements"&&slug&&(!/^[a-zA-Z0-9_-]{1,70}$/.test(slug)||part!==undefined))page="missing"
  const site=byId(key==="verify"?read("service"):slug)
  const model=models.find(m=>m.id===slug)
  if(((page==="site"||page==="report")&&!site)||(page==="model"&&!model))page="missing"
  if(page==="report"&&site&&!site.groups.length)page="site"
  const guide=Object.hasOwn(protocols,slug)?slug as Protocol:slug==="ratio"?"ratio":"basics"
  const health=(["normal","degraded","down","unknown"] as const).find(v=>v===read("health"))??""
  const requestedTarget=read("target")
  const target=page==="site"&&!site?.groups.length?"web":requestedTarget==="api"||requestedTarget==="web"?requestedTarget:
    monitorPages.has(page)&&settings.branding.defaultTarget==="web"?"web":"api"
  const fixedPeriod=Object.hasOwn(periods,read("period"))
  const requestedPeriod=fixedPeriod?read("period") as Period:defaultPeriod[target]
  const period=page==="ranking"?normalizeRankingPeriod(requestedPeriod):requestedPeriod
  const bucket=/^\d{1,2}$/.test(read("hour"))?Number(read("hour")):-1
  const num=page!=="home"&&/^[1-9]\d{0,5}$/.test(read("page"))?Number(read("page")):1
  const reports=page==="verify"&&read("tab")==="reports"
  const reportSource=reports&&read("source")==="platform"?"platform":"personal"
  const verdict=reports&&Object.hasOwn(verdicts,read("verdict"))?read("verdict") as Verdict:"all"
  const size=page==="home"?30:(reports?reportSizes:pageSizes).includes(Number(read("size")))?Number(read("size")):reports?10:50
  const metric=(["rate","heat","rating","verification"] as const).find(v=>v===read("sort")&&(target==="api"||v!=="verification"))??""
  const sample=/^\d{1,3}$/.test(read("sample"))?Number(read("sample")):-1
  const family=families.some(m=>m.brand===read("family"))?read("family"):""
  const section:Route["section"]=page==="about"&&read("section")==="heat"?"heat":
    page!=="site"?ruleSection(page,read("section")):Object.hasOwn(siteSections,read("section"))?read("section") as SiteSection:part==="status"&&bucket>=0?"checks":""
  const line=activeLine
  const board=Object.hasOwn(boards,read("board"))?read("board") as Board:"total"
  const tab=read("tab")==="pelican"?"pelican":read("tab")==="library"?"library":read("tab")==="manual"?"manual":read("tab")==="reports"?"reports":read("tab")==="mine"?"mine":"run"
  const account=Object.hasOwn(accountSections,slug)?slug as AccountSection:"overview"
  const next=/^(?:account|site|submit|offers|verify)(?:[\/?][a-zA-Z0-9_.=&?/-]*)?$/.test(read("next"))?read("next"):"account"
  const toolCategory=page==="tools"&&Object.hasOwn(toolCategories,read("category"))?read("category") as ToolCategory:""
  return {page,reportSource,verdict,toolCategory,account,next,line,board,tab,announcement:page==="announcements"?slug:undefined,bank:page==="verify"&&tab==="library"&&read("bank")==="manual"?"manual":"",check:page==="check"&&/^[a-z0-9_-]{1,70}$/.test(slug)?slug:"",excluded:read("excluded")==="1",site,model,guide,sample,num,size,metric,reverse:read("reverse")==="1",section,group:read("group"),groupPage:page==="site"&&/^[1-9]\d{0,4}$/.test(read("groupsPage"))?Number(read("groupsPage")):0,
    reportsPage:page==="site"?supplierReportPage(params):1,probe:models.find(m=>m.id===read("probe"))?.id??"",q:read("q").slice(0,70),topic:topics.includes(read("topic"))?read("topic"):"",period,health,target,bucket,
    fixedPeriod,...reviewLocation(params,section==="reviews"),
    family,variant:models.find(m=>m.id===read("variant")&&m.brand===family)?.id??"",
    protocol:Object.hasOwn(protocols,read("protocol"))?read("protocol"):"",
    order:Object.hasOwn(orders,read("order"))?read("order") as keyof typeof orders:"default"}
}
export function urlFor(r:Route) {
  const path=r.page==="account"?"account/"+r.account:r.page==="home"?"":r.page==="announcements"&&r.announcement?"announcements/"+r.announcement:r.page==="check"?"check/"+r.check:r.page==="site"?"site/"+r.site?.id:r.page==="report"?"report/"+r.site?.id:r.page==="model"?"model/"+r.model?.id:r.page==="guide"?"guide/"+r.guide:r.page
  const params=new URLSearchParams()
  for(const k of ["q","topic","family","variant","protocol","order"] as const)if(r[k]!==defaults[k]) params.set(k,r[k])
  if((r.page==="login"||r.page==="register")&&r.next!=="account")params.set("next",r.next)
  if(r.page!=="home"&&r.num>1)params.set("page",String(r.num))
  const reports=r.page==="verify"&&r.tab==="reports"
  if(r.page!=="home"&&r.size!==(reports?10:50))params.set("size",String(r.size))
  if(reports&&r.reportSource==="platform")params.set("source",r.reportSource)
  if(reports&&r.verdict!=="all")params.set("verdict",r.verdict)
  if(r.metric)params.set("sort",r.metric)
  if(r.metric&&r.reverse)params.set("reverse","1")
  if(r.page==="ranking"?r.period!=="week":r.fixedPeriod)params.set("period",r.period)
  // Keep both selections shareable, including an explicit API view when the site defaults to web.
  if(r.target==="web"||monitorPages.has(r.page))params.set("target",r.target)
  if(r.health)params.set("health",r.health)
  if(r.bucket!==-1)params.set("hour",String(r.bucket))
  if(r.sample>=0)params.set("sample",String(r.sample))
  if(r.group)params.set("group",r.group)
  if(r.page==="site"&&r.groupPage>0)params.set("groupsPage",String(r.groupPage))
  if(r.page==="site"&&r.reportsPage>1)params.set("reportsPage",String(r.reportsPage))
  if(r.section&&(r.page==="site"||r.page==="about"&&r.section==="heat"||ruleSection(r.page,r.section)))params.set("section",r.section)
  if(r.page==="site"&&r.section==="reviews")writeReviewLocation(params,r)
  if(r.probe)params.set("probe",r.probe)
  if(r.page==="tools"&&r.toolCategory)params.set("category",r.toolCategory)
  if(r.page==="verify"&&r.site)params.set("service",r.site.id)
  if(r.page==="verify"&&r.tab!=="run")params.set("tab",r.tab)
  if(r.page==="verify"&&r.tab==="library"&&r.bank)params.set("bank",r.bank)
  if(r.page==="ranking"&&r.board!=="total")params.set("board",r.board)
  if(r.page==="ranking"&&r.excluded)params.set("excluded","1")
  return "#/"+path+(params.size?"?"+params.toString():"")
}
export function useNavigation(){
  const [r,setRoute]=useState(readLocation)
  const [notice,setNotice]=useState<{message:string,kind:"success"|"error"}>()
  function notify(message:string,kind:"success"|"error"="success"){
    setNotice(message?{message,kind}:undefined)
  }
  const [scroll,setScroll]=useState<number|null>(r.section?0:null)
  const [stale,setStale]=useState(false)
  const [catalogCycle,nextCycle]=useState(0)
  const refreshRoute=()=>setRoute(readLocation())
  useEffect(()=>{
    let pending:AbortController|undefined
    const changed=()=>{
      refreshRoute()
      nextCycle(value=>value+1)
    }
    async function sync(){
      if(document.hidden||pending)return
      const control=pending=new AbortController()
      const timeout=window.setTimeout(()=>control.abort(),15000)
      try{
        const updated=await bootCatalog(control.signal)
        if(control.signal.aborted)return
        setStale(false)
        // An unchanged directory can still have a failed history request.
        if(!updated)catalogEvents.dispatchEvent(new Event("retry"))
      }catch{
        if(pending===control)setStale(true)
      }finally{
        window.clearTimeout(timeout)
        pending=undefined
      }
    }
    const timer=window.setInterval(sync,60000)
    catalogEvents.addEventListener("change",changed)
    document.addEventListener("visibilitychange",sync)
    window.addEventListener("online",sync)
    return ()=>{
      pending?.abort()
      pending=undefined
      window.clearInterval(timer)
      catalogEvents.removeEventListener("change",changed)
      document.removeEventListener("visibilitychange",sync)
      window.removeEventListener("online",sync)
    }
  },[])
  useEffect(()=>{
    history.scrollRestoration="manual"
    const restore=()=>{
      setRoute(readLocation())
      setScroll(Number(history.state?.y??0))
    }
    window.addEventListener("popstate",restore)
    window.addEventListener("hashchange",restore)
    return ()=>{window.removeEventListener("popstate",restore);window.removeEventListener("hashchange",restore)}
  },[])
  useLayoutEffect(()=>{
    if(location.hash.startsWith("#/")||r.page==="site"&&r.site&&pathParts(location.pathname).path!==siteRoute(r.site)){
      history.replaceState(history.state,"",pageUrl(r.page==="account"?currentRoute():urlFor(r)))
    }
  },[r])
  useEffect(()=>{
    const b=settings.branding
    const origin=document.querySelector<HTMLMetaElement>('meta[name="public-origin"]')?.content
    const canonical=(origin??"")+(r.page==="about"&&r.section==="heat"?publicPath("positions",pathParts(location.pathname).lang):location.pathname)
    // Only the server can decide whether this particular report may be indexed.
    const serverReport=r.page==="check"&&mode==="live"&&b.indexable&&!!origin&&
      document.querySelector<HTMLLinkElement>('link[rel="canonical"]')?.href===canonical&&
      document.querySelector('meta[property="og:type"][content="article"]')
    const label=r.page==="account"?document.querySelector<HTMLElement>(".account-heading")?.dataset.title??accountSections[r.account]:
      r.page==="verify"&&r.tab!=="run"?[r.tab==="reports"?tr(r.reportSource==="platform"?"平台检查":"用户实测"):"",tr(verificationTabs[r.tab]),pages.verify].filter(Boolean).join(" · "):
      r.page==="about"&&r.section==="heat"?tr(rulePages.positions):r.page==="site"&&r.site?providerPageName(r.site.name,tr):r.page==="model"?r.model?.name:r.page==="home"?subtitle():tr(pages[r.page])
    const visible=!!origin&&mode==="live"&&b.indexable&&!r.site?.simulated&&!["login","register","account","saved","report","check","missing"].includes(r.page)&&!(r.page==="verify"&&new URLSearchParams(location.search).has("tab"))
    const meta=(attr:"name"|"property",key:string,value:string)=>{
      let element=document.querySelector<HTMLMetaElement>("meta["+attr+'="'+key+'"]')
      if(!element){
        element=document.createElement("meta")
        element.setAttribute(attr,key)
        document.head.append(element)
      }
      element.content=value
    }
    const site=r.page==="site"?r.site:undefined
    const description=r.page==="tools"?tr(toolsDescription):site?site.name+" ("+site.domain+") · "+(site.summary||b.description):r.page==="home"?tr(b.description):label+" · "+tr(b.description)
    function resetMetadata(){
      document.title=label+(site&&document.documentElement.lang.startsWith("zh")?"丨":" · ")+b.name
      meta("name","robots",visible?"index,follow":"noindex,nofollow")
      meta("name","application-name",b.name)
      meta("property","og:type","website")
      meta("property","og:site_name",b.name)
      meta("property","og:title",document.title)
      meta("name","description",description)
      meta("name","keywords",[site?.name,site?.domain,r.page==="model"?r.model?.name:"",tr(b.keywords)].filter(Boolean).join(", "))
      meta("property","og:description",description)
      for(const el of document.head.querySelectorAll('link[rel="canonical"],link[hreflang],meta[property="og:url"],script[type="application/ld+json"]'))el.remove()
    }
    function addLinks(report?:Record<string,unknown>){
      meta("property","og:url",canonical)
      const link=(url:string,code="")=>{
        const tag=document.createElement("link")
        tag.rel=code?"alternate":"canonical"
        if(code)tag.hreflang=code
        tag.href=url
        document.head.append(tag)
      }
      link(canonical)
      const {path,lang}=pathParts(new URL(canonical,location.href).pathname)
      for(const code of Object.keys(languages) as Language[])link(origin+publicPath(path,code),code)
      link(origin+publicPath(path),"x-default")
      const json=document.createElement("script")
      json.type="application/ld+json"
      json.textContent=JSON.stringify(report??{"@context":"https://schema.org","@type":r.page==="home"?"WebSite":["models","providers","tools"].includes(r.page)?"CollectionPage":"WebPage",
        name:r.page==="home"?b.name:label,url:canonical,description,inLanguage:lang,
        ...(site?{about:{"@type":"Organization",name:site.name,url:"https://"+site.domain}}:{})})
      document.head.append(json)
    }
    if(r.page==="announcements"&&r.announcement&&document.querySelector('meta[property="og:type"][content="article"]')&&document.querySelector<HTMLLinkElement>('link[rel="canonical"]')?.href===canonical)return
    if(!serverReport)resetMetadata()
    if(r.page==="check"&&r.check&&origin&&mode==="live"&&b.indexable){
      let controller:AbortController|undefined
      const path=location.pathname
      const refresh=async()=>{
        if(document.hidden)return
        controller?.abort()
        controller=new AbortController()
        const {signal}=controller
        try{
          const response=await fetch(path,{signal,credentials:"omit",cache:"no-store",redirect:"error",headers:{Accept:"application/json"}})
          const report=response.ok&&response.headers.get("content-type")?.startsWith("application/json")?await response.json():null
          if(signal.aborted)return
          resetMetadata()
          if(!report||report.url!==canonical||report["@type"]!=="Report")return
          document.title=report.name+" · "+b.name
          meta("property","og:type","article")
          meta("property","og:title",document.title)
          meta("property","og:description",report.description)
          meta("name","description",report.description)
          meta("name","robots","index,follow")
          addLinks(report)
        }catch{if(!signal.aborted)resetMetadata()}
      }
      if(!serverReport)void refresh()
      document.addEventListener("visibilitychange",refresh)
      window.addEventListener("report-visibility",refresh)
      return ()=>{
        controller?.abort()
        document.removeEventListener("visibilitychange",refresh)
        window.removeEventListener("report-visibility",refresh)
      }
    }
    if(visible)addLinks()
  },[r])
  useEffect(()=>{
    if(!notice)return
    const id=setTimeout(()=>setNotice(undefined),notice.kind==="error"?6500:3200)
    return ()=>clearTimeout(id)
  },[notice])
  function go(url:string){
    const dest=url.startsWith("#/")?pageUrl(url):url
    if(dest!==location.pathname+location.search){
      history.replaceState({...history.state,y:window.scrollY},"",location.href)
      history.pushState({y:0,previous:location.pathname+location.search},"",dest)
    }
    setRoute(readLocation())
    setScroll(0)
  }
  function patch(fields:Partial<Route>){
    const next={...r,...fields}
    if(fields.period!==undefined)next.fixedPeriod=true
    if(!next.fixedPeriod&&r.page!=="ranking")next.period=defaultPeriod[next.target]
    if(fields.bucket===undefined&&next.period!==r.period)next.bucket=-1
    if(fields.family!==undefined&&fields.variant===undefined)next.variant=""
    if(fields.num===undefined)next.num=1
    if(r.page==="verify"&&next.tab!==r.tab){
      next.reportSource="personal"
      next.verdict="all"
      next.size=next.tab==="reports"?10:50
    }
    if(fields.group!==undefined&&fields.groupPage===undefined)next.groupPage=0
    if(fields.section!==undefined&&fields.review===undefined&&fields.reviewsPage===undefined){
      next.review="";next.reply="";next.reviewsPage=0
    }
    if(next.target==="web"&&next.metric==="verification")next.metric=""
    if(fields.order!==undefined&&fields.metric===undefined)next.metric=""
    if(fields.sample===undefined&&(fields.bucket!==undefined||fields.period||fields.fixedPeriod!==undefined||fields.target||fields.group||fields.probe))next.sample=-1
    const destination=pageUrl(urlFor(next))
    if(r.target!==next.target||r.period!==next.period||r.fixedPeriod!==next.fixedPeriod||r.tab!==next.tab||r.reportSource!==next.reportSource||r.bank!==next.bank||r.board!==next.board||r.guide!==next.guide){
      history.replaceState({...history.state,y:window.scrollY},"",location.href)
      history.pushState({y:window.scrollY,previous:location.pathname+location.search},"",destination)
    }else history.replaceState({...history.state,y:window.scrollY},"",destination)
    setRoute(isPageHidden(destination,settings.branding.hiddenPages)?readLocation():next)
  }
  return {r,go,patch,notice,notify,stale,catalogCycle,refreshRoute,scroll,setScroll}
}
export const Scope=createContext<ReturnType<typeof useNavigation>|null>(null)
export function useApp(){
  const context=useContext(Scope)
  if(!context) throw Error(tr("缺少导航上下文"))
  return context
}

// Wait for the lazy page and its first data set before resolving section
// anchors or restoring the scroll offset of the previous history entry.
export function RoutePosition(){
  const {r,scroll,setScroll}=useApp()
  useLayoutEffect(()=>{
    if(scroll===null)return
    const target=!scroll&&r.section?document.getElementById(r.section):null
    if(target){
      target.focus({preventScroll:true})
      target.scrollIntoView({block:"start"})
    }else{
      window.scrollTo(0,scroll)
      if(!scroll)document.querySelector<HTMLElement>("main")?.focus({preventScroll:true})
    }
    setScroll(null)
  },[scroll,r,setScroll])
  return null
}

export function usePageCatalog(owned:string[]=[]){
  const {r,catalogCycle,refreshRoute}=useApp()
  const sites=r.page==="account"&&r.account==="merchant"?owned.join(","):""
  const key=[r.page,r.site?.id,r.account,sites].join("/")
  const [attempt,retry]=useState(0)
  const [result,setResult]=useState<{key:string,error:string}>()
  const ready=pageCatalogReady(r,owned)
  const current=result?.key===key?result:undefined
  useEffect(()=>{
    if(!current?.error)return
    const repeat=()=>retry(value=>value+1)
    catalogEvents.addEventListener("retry",repeat)
    return ()=>catalogEvents.removeEventListener("retry",repeat)
  },[current?.error])
  useEffect(()=>{
    if(ready){
      setResult({key,error:""})
      return
    }
    const controller=new AbortController()
    const timeout=window.setTimeout(()=>controller.abort(),15000)
    let active=true
    loadPageCatalog(r,owned,controller.signal).then(()=>{
      if(!active)return
      setResult({key,error:""})
      refreshRoute()
    }).catch(error=>{
      if(!active)return
      setResult({key,error:controller.signal.aborted?tr("评测目录加载超时。请检查服务进程和数据库状态后重试。"):messageFor(error)})
    }).finally(()=>window.clearTimeout(timeout))
    return ()=>{
      active=false
      window.clearTimeout(timeout)
      controller.abort()
    }
  },[key,catalogCycle,attempt])
  // A merchant can still edit a site while its official link is withheld
  // until the monitoring status is known.
  return {pending:!ready&&!current&&r.page!=="account",error:current?.error,retry:()=>retry(value=>value+1)}
}
export function Link({to,children,newTab=false,...props}:Omit<AnchorHTMLAttributes<HTMLAnchorElement>,"href">&{to:string,newTab?:boolean}){
  const {go}=useApp()
  if(isPageHidden(to,settings.branding.hiddenPages))return null
  if(newTab||props.target==="_blank")return <a {...props} {...newTabProps(props.title)} href={pageUrl(to)}>{children}</a>
  return <a {...props} href={pageUrl(to)} onClick={event=>{
    props.onClick?.(event)
    if(event.defaultPrevented)return
    if(event.ctrlKey||event.metaKey||event.shiftKey||event.altKey||event.button!==0)return
    event.preventDefault()
    go(pageUrl(to))
  }}>{children}</a>
}
