import {BrandPrices,PriceDifference} from "./brand-prices"
import {CommerceSummary,GroupQuote} from "./commerce-ui"
import {SitePricing,PriceControls} from "./price-view"
import {PelicanGallery} from "./pelicans"
import {IdentityPanel,SharedReports} from "./verify"
import {paginate,pageSteps} from "./catalog"
import {ServiceNotices} from "./service-notices"
import {tr} from "./i18n"
import {useEffect,useRef,useState} from "react"
import {Activity,Layers3,Fingerprint,ClipboardList,Plug,MessagesSquare,ShieldCheck,ArrowDown,ArrowRight,ArrowUp,ArrowUpRight,BookOpen,Check,ChevronLeft,ChevronRight,CircleHelp,Clock3,Info,Mail,UserRound} from "lucide-react"
import {Evidence,useHistory,useSiteApiOverview,StatusDot} from "./monitor"
import {Performance,type FocusedService} from "./performance"
import {ServiceReviews} from "./reviews"
import {ListingContent} from "./listing"
import {useWebsitePaused} from "./web-status"
import {RelatedProviders} from "./related"
import {OfferList,StationOfferLink} from "./benefits"
import {DishonestMark,Heat,Official,StarsSummary,ProviderBadge} from "./community-context"
import {loadCatalogMeasurements,loadCatalogService,stampLabel} from "./api"
import {isCatalogSummary} from "./data"
import {mode,settings} from "./config"
import {isPageHidden} from "./page-visibility"
import {address,apiRoot,groupModel,planCount,publishedGroup,publishedGroups,protocols,ratioText,requestPath,type Group,type Model,type Provider} from "./data"
import {newestModels,planModels} from "./market-prices"
import {defaultPeriod,overviewFor,percent,periods,snapshot,type Target} from "./health"
import {Link,siteSections,useApp,type SiteSection} from "./state"
import {ModelIcon,SiteMark} from "./visuals"
import {CopyButton,StarButton} from "./shared"
import {Button} from "./ui/button"

type Jump=(section:SiteSection)=>void
type SelectGroup=(g:Group,model:Model,section?:SiteSection)=>void

const sectionIcons={performance:Activity,groups:Layers3,identity:Fingerprint,checks:ClipboardList,access:Plug,reviews:MessagesSquare}
function SectionLinks({p,jump}:{p:Provider,jump:Jump}){
  const ref=useRef<HTMLElement>(null)
  const [current,setCurrent]=useState<SiteSection>("performance")
  const [pinned,setPinned]=useState(false)
  useEffect(()=>{
    const update=()=>{
      const bar=ref.current?.getBoundingClientRect()
      if(!bar)return
      const side=window.matchMedia("(min-width: 1100px)").matches
      setPinned(bar.top<(side?21:2))
      const bottom=window.scrollY+window.innerHeight>=document.documentElement.scrollHeight-3
      let next:SiteSection="performance"
      for(const id of Object.keys(siteSections) as SiteSection[]){
        const section=document.getElementById(id)
        if(section&&(id!=="groups"||planCount(p))&&section.getBoundingClientRect().top<=(side?48:bar.height+30))next=id
      }
      setCurrent(bottom?"reviews":next)
    }
    update()
    window.addEventListener("scroll",update,{passive:true})
    window.addEventListener("resize",update)
    return ()=>{window.removeEventListener("scroll",update);window.removeEventListener("resize",update)}
  },[p])
  return <nav className={"station-nav"+(pinned?" pinned":"")} ref={ref} aria-label={tr("服务商页内导航")}>
    <div className="wrap">
      <button className="return-identity" onClick={()=>window.scrollTo(0,0)}><SiteMark p={p} size={24}/><bdi>{p.name}</bdi><ArrowUp size={13}/></button>
      {(Object.entries(siteSections) as [SiteSection,string][]).map(([key,title])=>{
        if(key==="groups"&&!planCount(p))return null
        if(key==="identity"&&isPageHidden("verify",settings.branding.hiddenPages))return null
        const Icon=sectionIcons[key]
        return <button className="station-tab" key={key} onClick={()=>jump(key)} aria-current={key===current?"location":undefined}>
          <Icon className="station-tab-icon" aria-hidden="true" size={16}/>{title}{key==="groups"&&<small>{planCount(p)}</small>}
        </button>})}
      <span className="station-date"><Clock3 size={13}/>{tr(stampLabel())} {snapshot.slice(5).replace("-","/")}</span>
    </div>
  </nav>
}

function Identity({p,jump,tested,offerCount}:{p:Provider,jump:Jump,tested:boolean,offerCount:number}){
  const [expanded,show]=useState(false)
  const [longIntro,setLongIntro]=useState(false)
  const intro=useRef<HTMLParagraphElement>(null)
  useEffect(()=>{
    const element=intro.current
    if(!element||expanded)return
    const measure=()=>setLongIntro(element.scrollHeight>element.clientHeight+1)
    const resize=new ResizeObserver(measure)
    resize.observe(element)
    measure()
    return ()=>resize.disconnect()
  },[expanded,p.intro])
  return <header className="wrap identity">
    <nav className="crumbs" aria-label={tr("当前位置")}><Link to="">{tr("首页")}</Link>
      {!isPageHidden("providers",settings.branding.hiddenPages)&&<><ChevronRight/><Link to="providers">{tr("服务商库")}</Link></>}
      <ChevronRight/><span aria-current="page">{p.name}</span></nav>
    <div className="identity-main">
      <SiteMark p={p} size={54}/>
      <div className="identity-name">
        <div className="identity-title-line"><h1>{p.name}</h1><DishonestMark p={p}/>
          {tested&&<small className="identity-fact confirmed"><ShieldCheck/>{tr("已实测")}</small>}
          <ProviderBadge p={p} kind="official"/>
        </div>
        <ServiceNotices key={p.id} site={p}/>
        <div className="identity-meta identity-facts">
          <Heat p={p} label/><button type="button" className="identity-reviews" aria-label={tr("用户评价")} onClick={()=>jump("reviews")}><StarsSummary p={p} label/></button>
          {!p.listing&&p.registration?.trim()&&p.registration.trim()!=="请查看官网"&&<span className="identity-registration"><Mail/>{tr(p.registration)}</span>}
          {!p.verifiedOwner&&<span className="submission-origin"><UserRound aria-label={tr("游客提交标识")}/>{tr("游客提交")}</span>}
          {!p.verifiedOwner&&(!p.simulated||mode==="demo")&&<Link className="claim-site" to={"account/merchant?group="+p.id}>{tr("认领站点")}<ChevronRight/></Link>}
          <span className="identity-updated">{tr("资料更新于")} {p.updated}</span>
        </div>
      </div>
      <div className="identity-actions"><StationOfferLink count={offerCount}/><StarButton p={p} label/><CopyButton text={location.href} label={tr("复制链接")}/>
        <Official p={p} primary>{tr("官网")}</Official>
      </div>
    </div>
    <CommerceSummary value={p.commerce} site={p}/>
    {(p.intro||p.topics.length>0)&&<p id="station-intro" ref={intro} className={"identity-intro "+(!expanded?"intro-preview":"")}>{p.topics.map(t=><span className="station-topic" key={t}>{tr(t)}</span>)}{p.intro}</p>}
    {p.intro&&longIntro&&<button className="intro-toggle" aria-controls="station-intro" aria-expanded={expanded} onClick={()=>show(!expanded)}>
      {expanded?tr("收起介绍"):tr("展开完整介绍")}{expanded?<ArrowUp size={12}/>:<ArrowDown size={12}/>}
    </button>}
  </header>
}

function GroupLine({p,routes,group,model,active,paused,choose,inspect}:{p:Provider,routes:Group[],group:Group,model:Model,active:boolean,paused:boolean,choose:SelectGroup,inspect:()=>void}){
  const {r}=useApp()
  const [opened,open]=useState(false)
  const expanded=active&&opened
  const toggle=()=>{
    open(!expanded)
    if(!active)choose(group,model)
  }
  const h=overviewFor(p,group,"api",r.fixedPeriod?r.period:defaultPeriod.api,model)
  const name=routes[0].name
  const offers=planModels(routes)
  const models=offers.map(offer=>offer.model)
  const families=[...new Map(models.map(m=>[m.brand,m])).values()]
  return <div className={"plan-item"+(active?" current":"")}>
    <div className="plan-row">
      <button className="plan-title" onClick={toggle} aria-expanded={expanded} aria-label={tr("选择分组 ")+name}>
        <ChevronRight size={14}/><span className="min-w-0 [overflow-wrap:anywhere]"><b>{name}</b>{group.use!==name&&<small>{group.use}</small>}</span>
      </button>
      <b className={"plan-ratio"+(group.ratio===null?" unpublished":"")}><small>{tr("倍率")}</small>{tr(ratioText(group.ratio))}</b>
      <button className="plan-models" onClick={toggle} aria-expanded={expanded} aria-label={tr("查看 ")+name+tr(" 支持的型号")} title={models.map(m=>m.name).join(" · ")}>
        {families.slice(0,3).map(m=><ModelIcon key={m.brand} model={m} size={15}/>)}<span>{tr("{{count}} 个型号",{count:models.length})}</span>
      </button>
      <span className="plan-protocol" title={tr(protocols[group.protocol].title)}>{protocols[group.protocol].name}</span>
      <PriceDifference model={model} ratio={group.ratio}/>
      <button className="plan-health" onClick={inspect} title={model.name+tr(" · 可用率 ")+percent(h.uptime)}>
        <span><StatusDot status={h.latest.status}/>{percent(h.uptime)}</span>
        <small>{model.name}</small>
      </button>
      <button className="plan-setup disabled:cursor-not-allowed disabled:text-[var(--soft)]!" disabled={paused}
        title={paused?tr("官网连续异常，暂不可接入"):undefined} onClick={()=>choose(group,model,"access")}
        aria-label={paused?name+" · "+tr("暂停接入"):tr("查看 ")+name+tr(" 接入说明")}>
        {paused?tr("暂停"):tr("接入")}{!paused&&<ArrowDown size={13}/>}
      </button>
    </div>
    {expanded&&<div className="plan-choices">
      <span className="plan-mobile-protocol">{tr("接口协议")} · {[...new Set(routes.map(route=>tr(protocols[route.protocol].title)))].join(" / ")}</span>
      <span>{tr("选择型号")}</span>
      {newestModels(offers,offer=>offer.model).map(({model:m,group:route})=><button key={m.id} aria-pressed={model===m}
        title={tr(protocols[route.protocol].title)} onClick={()=>choose(route,m)}>
        <ModelIcon model={m} size={14}/>{m.name}{model===m&&<Check size={12}/>}
      </button>)}
    </div>}
  </div>
}

function Plans({p,g,model,choose}:{choose:SelectGroup}&FocusedService){
  const {r,patch}=useApp()
  const paused=useWebsitePaused(p)
  const table=useRef<HTMLDivElement>(null)
  const pageSize=8
  const plans=publishedGroups(p.groups)
  const selected=plans.find(routes=>routes.includes(g))!
  const options=newestModels(planModels(selected),offer=>offer.model)
  const activePage=1+Math.floor(plans.indexOf(selected)/pageSize)
  const info=paginate(plans,r.groupPage||activePage,pageSize)
  const move=(page:number)=>{
    patch({section:"groups",groupPage:page===activePage?0:page})
    requestAnimationFrame(()=>{
      table.current?.focus({preventScroll:true})
      table.current?.scrollIntoView({block:"start"})
    })
  }
  return <section id="groups" className="plan-block" tabIndex={-1}>
    <header className="station-heading">
      <div><h2>{tr("分组与倍率")}</h2><span>{tr("{{groups}} 个分组 · {{models}} 款模型",{groups:planCount(p),models:p.models.length})}</span></div>
      <Link newTab to="guide/ratio" className="read-link"><CircleHelp size={14}/>{tr("倍率说明")}</Link>
    </header>
    <PriceControls/>
    <GroupQuote model={model} group={{...g,name:selected[0].name,models:options.map(o=>o.model)}}
      choose={m=>choose(options.find(o=>o.model===m)!.group,m)}/>
    <div className="plan-table" ref={table} tabIndex={-1}>
      <div className="plan-row plan-header">
        <span>{tr("分组 / 用途")}</span><span>{tr("分组倍率")}</span><span>{tr("支持模型")}</span><span>{tr("接口协议")}</span>
        <span>{tr("对比官方价")}</span><span>{tr("近")} {tr(periods[r.fixedPeriod?r.period:defaultPeriod.api])} {tr("可用率")}</span><span/>
      </div>
      {info.rows.map(routes=>{
        const group=routes===selected?g:routes.find(route=>route.models.includes(model))??routes[0]
        const local=groupModel(group,model.id)
        return <GroupLine key={routes[0].id} p={p} routes={routes} group={group} active={g===group} paused={paused} model={local} choose={choose} inspect={()=>choose(group,local,"checks")}/>
      })}
    </div>
    {info.pages>1&&<div className="group-pages">
      <span role="status">{tr("{{from}}–{{to}} 条，共 {{total}} 条",{from:info.first+1,to:info.first+info.rows.length,total:info.total})}</span>
      <nav aria-label={tr("分组与倍率")}>
        <Button size="icon" variant="outline" disabled={info.page===1} aria-label={tr("上一页分组")} onClick={()=>move(info.page-1)}><ChevronLeft/></Button>
        {pageSteps(info.page,info.pages).map((n,i)=>n?<button type="button" key={n} aria-current={n===info.page?"page":undefined} onClick={()=>move(n)}>{n}</button>:<span key={"gap"+i}>…</span>)}
        <Button size="icon" variant="outline" disabled={info.page===info.pages} aria-label={tr("下一页分组")} onClick={()=>move(info.page+1)}><ChevronRight/></Button>
      </nav>
    </div>}
    <BrandPrices key={p.id} p={p}/>
    <p className="plan-hint"><Info size={14}/>{tr("分组倍率是站点在自身计费基准上使用的乘数。先找到这个站对相同模型、同类请求的基础消耗，再看使用哪个分组。")}</p>
  </section>
}

function Access({p,g,model,choose}:FocusedService&{choose:SelectGroup}){
  const paused=useWebsitePaused(p)
  const protocol=protocols[g.protocol]
  const routes=publishedGroups(p.groups).find(rows=>rows.includes(g))!
  const planName=routes[0].name
  const offers=newestModels(planModels(routes),offer=>offer.model)
  const fields=[
    ["Base URL", address(p,g)],[tr("模型标识"),model.alias],[tr("完整请求地址"),apiRoot(p.access)+requestPath(g,model)]
  ]
  return <section className="onboarding" id="access" tabIndex={-1}>
    <header className="station-heading">
      <div><h2>{tr("接入说明")}</h2><span>{planName} · {tr(ratioText(g.ratio))}</span></div>
      <Link newTab className="read-link" to={"guide/"+g.protocol}><BookOpen size={15}/>{protocol.tool} {tr("指南")}<ArrowUpRight size={14}/></Link>
    </header>
    {paused?<p className="plan-hint"><Info size={14}/>{tr("官网已连续至少 24 小时未通过在线检测，暂时无法接入或发起验真。检测恢复后将自动开放。")}</p>:<div className="setup-box">
      <div className="connection-info">
        <h3><ModelIcon model={model} size={19}/>{model.name}<span>{tr(protocol.title)}</span></h3>
        <p>{tr("在客户端选择 {{protocol}} 协议，使用「{{group}}」对应的密钥。客户端自动拼接路径时只填写 Base URL。",{protocol:tr(protocol.title),group:planName})}</p>
        <dl>{fields.map(([label,value])=><div key={label}><dt>{label}</dt><dd><code>{value}</code><CopyButton label={tr("复制")+" "+label} compact text={value}/></dd></div>)}</dl>
        <small>{mode==="demo"?tr("演示地址仅供配置参考，请勿填写真实密钥。"):tr("使用前请向服务商核对接口域名和分组权限。")}</small>
      </div>
      <div className="connection-models"><h3>{tr("分组内可选型号")} <small>{offers.length}</small></h3>
        <div>{offers.map(({model:m,group})=><button key={m.id} aria-pressed={m===model} onClick={()=>choose(group,m,"access")}>
          <ModelIcon model={m} size={15}/>{m.name}{m===model&&<Check size={13}/>}</button>)}</div>
      </div>
    </div>}
  </section>
}

export function Station({p}:{p:Provider}){
  const {r,patch,go}=useApp()
  const [loaded,setLoaded]=useState<Provider>()
  useEffect(()=>{
    if(!isCatalogSummary(p.id)){setLoaded(p);return}
    const controller=new AbortController()
    setLoaded(undefined)
    Promise.all([loadCatalogService(p.id,controller.signal),loadCatalogMeasurements(controller.signal)]).then(([value])=>{
      if(value) setLoaded(value)
    }).catch(()=>{/* Keep the compact record usable when detail is unavailable. */})
    return ()=>controller.abort()
  },[p.id,p])
  const site=loaded??p
  const [offers,setOffers]=useState<{service:string,count:number}>()
  const showOffers=!isPageHidden("offers",settings.branding.hiddenPages)
  const showProviders=!isPageHidden("providers",settings.branding.hiddenPages)
  const raw=site.groups.find(group=>group.id===r.group)
  const g=publishedGroup(site,r.group,r.probe)
  const model=g?groupModel(g,r.probe||raw?.models[0]?.id):undefined
  useEffect(()=>{
    if(raw&&g&&model&&raw.id!==g.id&&r.section!=="checks")patch({group:g.id,probe:model.id})
  },[raw,g,model,r.section,patch])
  const api=useSiteApiOverview(site,r.fixedPeriod?r.period:defaultPeriod.api)
  const measured=r.section==="checks"&&raw&&(!r.probe||raw.models.some(m=>m.id===r.probe))?raw:g
  const measuredModel=measured?groupModel(measured,r.probe||model?.id):undefined
  const selectedApi=useHistory(site,measured,"api",api.period,measuredModel)
  const web=useHistory(site,site.groups[0],"web",r.fixedPeriod?r.period:defaultPeriod.web)
  const details=g&&model?{p:site,g,model}:null
  const focus=(id:SiteSection)=>requestAnimationFrame(()=>{
    const section=document.getElementById(id)
    section?.focus({preventScroll:true})
    section?.scrollIntoView({block:"start"})
  })
  const jump:Jump=section=>{
    patch({section})
    focus(section)
  }
  const inspect=(target:Target,bucket:number)=>{
    patch({target,bucket,section:"checks",...(target==="api"?{group:"",probe:""}:{})})
    focus("checks")
  }
  const choose:SelectGroup=(group,selected,section)=>{
    patch({group:group.id,probe:selected.id,target:"api",section:section??"groups"})
    if(section)focus(section)
  }
  return <SitePricing key={site.id} site={site}><div className="station">
    <Identity p={site} jump={jump} offerCount={showOffers&&offers?.service===site.id?offers.count:0} tested={!!details&&mode==="live"&&!site.simulated&&api.successful>0}/>
    <div className="station-body">
    <SectionLinks p={site} jump={jump}/>
    <div className="wrap station-content">
      {details?<><Performance p={site} api={api} web={web} open={inspect}/>
      <Plans {...details} choose={choose}/>
      <IdentityPanel p={site}/>
      <Evidence p={site} g={measured} model={measuredModel!} h={r.target==="web"?web:r.group||r.probe?selectedApi:api}/>
      <Access {...details} choose={choose}/></>:<ListingContent p={site} web={web}/>}
      <PelicanGallery key={"pelican-"+site.id} service={site.id}/>
      {showOffers&&<OfferList service={site.id} onAvailable={setOffers}/>}
      {!isPageHidden("verify",settings.branding.hiddenPages)&&<SharedReports key={"shared-"+site.id} service={site.id}/>}
      <ServiceReviews key={site.id} p={site}/>
      <RelatedProviders p={site} model={model}/>
      <div className="station-end">
        <Button variant="outline" onClick={()=>{
          if(history.state?.previous)history.back()
          else go(showProviders?"#/providers":"#/")
        }}>{history.state?.previous?tr("返回上一页"):showProviders?tr("返回服务商库"):tr("返回首页")}</Button>
        <Link newTab to="about">{tr("评测方法与资料来源")}<ArrowRight size={14}/></Link>
      </div>
    </div>
    </div>
  </div></SitePricing>
}
