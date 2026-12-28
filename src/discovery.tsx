import {RankNumber} from "./rank-number"
import {DirectoryPayments,PaymentIcon,paymentLabel} from "./payment-icon"
import {afterSalesSupport,supportText,type Commerce} from "./commerce"
import {PelicanGallery} from "./pelicans"
import {tr} from "./i18n"
import {useMemo,useSyncExternalStore} from "react"
import {checkRevision as catalogRevision} from "./verification"
import {ArrowDown,ArrowUp,ArrowUpRight,ArrowUpDown,BookOpen,ChevronDown,ChevronRight,Clock3,Ellipsis,Layers3,ScanSearch,SlidersHorizontal,Check,X} from "lucide-react"
import {byId,defaults,families,familiesAt,formatCount,groupCount,models,orders,protocols,providers,sitePath,topics,type Query} from "./data"
import {catalogResults,monitorPath,paginate,reportResults,reportPath,type ReportRow,type MetricOrder,type SiteMatch} from "./catalog"
import {hoursPerBucket,monitorRevision,onWebChange,descriptions,overviewFor,percent,snapshot,type Target} from "./health"
import {subtitle} from "./i18n"
import {activeLine,settings} from "./config"
import {isPageHidden} from "./page-visibility"
import {reportOutcome,outcomeTone} from "./report-rating"
import {checkFor,recentChecks,displayVerdicts as verdicts} from "./verification"
import {CompactScore,summaryScore} from "./score"
import {verifyLink} from "./verify"
import {DishonestMark,Heat,StarsSummary,useCommunity,useStats} from "./community-context"
import {stampLabel,shortDateTime} from "./api"
import {Legend,Timeline,WebsiteLegend,websiteBreakdown,websiteRateNote} from "./monitor"
import {Link,urlFor,useApp} from "./state"
import {SearchBox} from "./pages"
import {HomeVerification,useHomePlans} from "./home-verification"
import {Pager,PerPage} from "./pagination"
import {NoResults} from "./shared"
import {SignIn} from "./sign-in"
import {ModelIcon,SiteMark} from "./visuals"
import {Button} from "./ui/button"
import {NativeSelect} from "./ui/native-select"
import {Popover,PopoverContent,PopoverTitle,PopoverTrigger} from "./ui/popover"

const reset={...defaults,health:"" as const,metric:"" as const,reverse:false}

function ModelRoutes({right=false}:{right?:boolean}){
  return <div className={"home-verify-routes"+(right?" right":"")} aria-hidden="true">
    <svg viewBox="0 0 470 240" fill="none" preserveAspectRatio="none">
      <g stroke="currentColor" strokeWidth="1.1">
        <path d="M-12 74H118C192 74 184 142 266 142H480"/>
        <path d="M-10 191H62C142 191 144 106 213 106H489"/>
        <path d="M20 219H151C206 219 240 59 332 59H477"/>
        <path d="M-15 98H47C118 98 118 192 191 192H477" strokeDasharray="4 5"/>
        <path d="M-5 124H83C136 124 132 41 238 41H470" strokeDasharray="4 5"/>
      </g>
      <g fill="var(--field-paper)" stroke="currentColor"><circle cx="110" cy="74" r="3.6"/><circle cx="189" cy="192" r="3.6"/><circle cx="82" cy="124" r="3.6"/></g>
      <g fill="currentColor"><circle cx="238" cy="41" r="3.5"/><circle cx="292" cy="142" r="3.5"/></g>
    </svg>
    {(right?[2,3,6]:[1,0,5]).map(i=><span key={i}><ModelIcon model={models[i]} size={26}/></span>)}
  </div>
}

function HomeVerificationBand(){
  const {branding}=settings
  const enabled=!!branding.homeVerificationModels?.length&&!isPageHidden("verify",branding.hiddenPages)
  const state=useHomePlans(enabled,branding.revision)
  if(!enabled||state.plans?.length===0)return <h1 className="sr-only">{subtitle()}</h1>
  return <section className="home-verify-band" aria-labelledby="home-verify-title">
    <ModelRoutes/><ModelRoutes right/>
    <HomeVerification {...state}/>
  </section>
}

export function FamilyFilter(){
  const {r,patch}=useApp()
  return <div className="family-filter" role="group" aria-label={tr("按模型系列筛选")}>
    <button aria-pressed={!r.family} onClick={()=>patch({family:""})}>{tr("全部模型")}</button>
    {families.map(m=><button key={m.brand} aria-pressed={r.family===m.brand} onClick={()=>patch({family:r.family===m.brand?"":m.brand})}>
      <ModelIcon model={m} size={16}/>{m.family}
    </button>)}
  </div>
}

function ModelOptions(){
  const {r,patch}=useApp()
  const options=models.filter(m=>m.brand===r.family)
  if(options.length<2)return null
  return <div role="group" aria-label={tr("按具体型号筛选")} className="model-options">
    <div className="compact-variant">
      <NativeSelect aria-label={tr("按具体型号筛选")} value={r.variant} onChange={event=>patch({variant:event.target.value})}>
        <option value="">{tr("全部型号")}</option>
        {options.map(m=><option key={m.id} value={m.id}>{m.name}</option>)}
      </NativeSelect>
    </div>
    <span>{tr("型号")}</span>
    <button aria-pressed={!r.variant} onClick={()=>patch({variant:""})}>{tr("全部")}</button>
    {options.map(m=><button key={m.id} aria-pressed={r.variant===m.id} onClick={()=>patch({variant:r.variant===m.id?"":m.id})}>{m.name}</button>)}
  </div>
}

function Filters(){
  const {r,patch}=useApp()
  const count=[r.protocol,r.topic,r.health].filter(Boolean).length
  const fields=[
    ["topic",tr("使用场景"),topics.map(t=>[t,t])],
    ["protocol",tr("接口协议"),Object.entries(protocols).map(([k,p])=>[k,p.name])],
    ["health",r.target==="api"?tr("最近一次调用"):tr("最近一次访问"),Object.entries(descriptions)],
  ] as const
  return <Popover>
    <PopoverTrigger render={<Button className="filter-trigger" variant="outline" aria-label={tr("筛选服务商")}/>}>
      <SlidersHorizontal size={15}/>{tr("筛选")}{count>0&&<b>{count}</b>}
    </PopoverTrigger>
    <PopoverContent className="more-filters" align="end" sideOffset={7} collisionPadding={12}>
      <header><strong>{tr("筛选服务商")}</strong><Button size="sm" variant="ghost" onClick={()=>patch({topic:"",protocol:"",health:""})}>{tr("重置")}</Button></header>
      {fields.map(([name,label,options])=><section key={name}>
        <h3>{label}</h3>
        <div className="filter-grid">{options.map(([k,v])=><button key={k} aria-pressed={r[name]===k} onClick={()=>patch({[name]:r[name]===k?"":k})}>{tr(v)}{r[name]===k&&<Check size={12}/>}</button>)}</div>
      </section>)}
      <p>{tr("模型和接口协议需在同一分组内同时可用。")}</p>
    </PopoverContent>
  </Popover>
}

function ActiveFilters(){
  const {r,patch}=useApp()
  if(!r.q&&!r.topic&&!r.protocol&&!r.health)return null
  const protocol=Object.entries(protocols).find(([k])=>k===r.protocol)?.[1]
  return <div className="active-filters">
    {r.q&&<button onClick={()=>patch({q:""})}>“{r.q}” <X/></button>}
    {r.topic&&<button onClick={()=>patch({topic:""})}>{tr(r.topic)}<X/></button>}
    {protocol&&<button onClick={()=>patch({protocol:""})}>{tr(protocol.title)}<X/></button>}
    {r.health&&<button onClick={()=>patch({health:""})}>{tr(descriptions[r.health])}<X/></button>}
    <Button variant="ghost" size="sm" onClick={()=>patch(reset)}>{tr("清空筛选")}</Button>
  </div>
}

function SortHeader({metric,label}:{metric:MetricOrder,label:string}){
  const {r,patch}=useApp()
  const active=r.metric===metric
  const up=r.reverse
  const Icon=active?(up?ArrowUp:ArrowDown):ArrowUpDown
  return <button role="columnheader" aria-sort={active?(up?"ascending":"descending"):"none"} className={"sort-col "+metric}
    onClick={()=>patch({metric:active&&r.reverse?"":metric,reverse:active&&!r.reverse,order:"default"})}>
    <span>{label}</span><Icon size={13}/>
  </button>
}
function OverviewHeader(){
  const {r}=useApp()
  const web=r.target==="web"
  return <div role="row" className="bench-line bench-labels">
    <span role="columnheader">{tr("服务商")}</span>
    <span role="columnheader" className="models-brief">{tr("支持模型")}</span>
    <SortHeader metric="rate" label={tr(web?"在线率":"可用率")}/>
    {!web&&<SortHeader metric="verification" label={tr("模型验真")}/>}
    <span role="columnheader" className="after-sales">{tr("售后")}</span>
    <span role="columnheader" className="pay-col">{tr("支付方式")}</span>
    <SortHeader metric="rating" label={tr("口碑")}/>
    <SortHeader metric="heat" label={tr("热度")}/>
  </div>
}

function ModelStack({item,path}:{item:SiteMatch,path:string}){
  const all=familiesAt(item.p)
  const count=item.p.models.length
  const label=count?tr("支持 {{n}} 款模型",{n:count}):tr("待补充")
  return <Link role="cell" className="models-brief" to={path} aria-label={label} title={all.map(m=>m.family).join(" · ")}>
    <span className="model-total">{label}</span>
    <span className="model-count" aria-hidden="true"><Layers3 size={14}/>{count||"—"}</span>
    {!!all.length&&<span className="model-families">
      {all.slice(0,3).map(m=><span key={m.brand} title={m.family}><ModelIcon model={m} size={15}/></span>)}
      {all.length>3&&<small>+{all.length-3}</small>}
    </span>}
  </Link>
}

function AfterSales({terms,inPopup=false}:{terms?:Commerce,inPopup?:boolean}){
  return <div className="after-sales" role={inPopup?undefined:"cell"}>
    {(["refunds","invoices"] as const).map(key=>{
      const level=afterSalesSupport(terms?.[key])
      const label=tr(key==="refunds"?"退款":"开票")
      const description=label+" · "+tr(supportText[level])
      return <span key={key} title={description} data-level={level}>
        {label}<span className="sr-only">{tr(supportText[level])}</span>
        <b aria-hidden="true">{level==="no"?<X size={14}/>:<Check size={14}/>}</b>
      </span>
    })}
  </div>
}

function MobileCommerce({item,methods}:{item:SiteMatch,methods:Commerce["methods"]}){
  const {p}=item
  return <Popover>
    <PopoverTrigger type="button" className="directory-commerce-trigger" aria-label={p.name+" · "+tr("支付与售后")}>
      {methods.length?<>{methods.slice(0,2).map(m=><PaymentIcon key={m} method={m}/>)}<ChevronDown size={14}/></>:<Ellipsis size={18}/>}
    </PopoverTrigger>
    <PopoverContent className="payment-details directory-commerce" align="end" sideOffset={6} collisionPadding={12}>
      <PopoverTitle><bdi>{p.name}</bdi> · {tr("支付与售后")}</PopoverTitle>
      {methods.length?<ul>{methods.map(m=><li key={m}><PaymentIcon method={m}/><bdi>{paymentLabel(m)}</bdi></li>)}</ul>
        :<p>{tr("支付方式")} · {tr("未提供")}</p>}
      <AfterSales terms={p.commerce} inPopup/>
    </PopoverContent>
  </Popover>
}

function BenchLine({item,position}:{item:SiteMatch,position?:number}){
  const {p,group:g,model}=item
  const {dishonest}=useStats(p.id)
  const {r,go}=useApp()
  const web=r.target==="web"
  const generation=useSyncExternalStore(onWebChange,()=>monitorRevision)
  const h=useMemo(()=>overviewFor(p,g,r.target,r.period,model),[p,g,r.target,r.period,model,r.line,generation])
  const check=g&&model?checkFor(p.id,g.id,model.id,activeLine):undefined
  const range=r.fixedPeriod?r.period:undefined
  const path=sitePath(p,g,model)+(g&&web?"&target=web":"")+(range?"&period="+range:"")
  const report=monitorPath(p,g,r.target,range,-1,model)
  const methods=p.commerce?.methods.length?p.commerce.methods:p.publicPaymentMethods??[]
  return <div role="row" className="bench-line bench-item">
    <div className="directory-head contents">
      <div role="cell" className="entry-provider">
        <div className="provider-emblem flex shrink-0 items-center gap-[inherit]">
          {position&&<RankNumber rank={position}/>}
          <Link to={path} aria-label={p.name+tr(" 详情")}><SiteMark p={p} size={33}/></Link>
        </div>
        <div className="provider-heading"><Link to={path} title={p.name}><b>{p.name}</b></Link>
          {dishonest?<DishonestMark p={p}/>:item.placement==="ad"&&<em className="placement-label ad">{tr("广告")}</em>}</div>
      </div>
      <div role="cell" className="trend">
        <Link to={report} className="rate" data-rate={h.uptime===null?"unknown":h.uptime===100?"complete":h.uptime===0?"none":"partial"}
          title={web?websiteBreakdown(h):h.successful+" / "+h.coverage+tr(" 次成功")}><small>{tr(web?"在线率":"可用率")}</small><bdi dir="ltr">{percent(h.uptime)}</bdi></Link>
        <Timeline key={p.id+r.target+r.period+g?.id+model?.id} name={p.name+" "+(web?tr("官网"):g&&model?g.name+" "+model.name:"API")} history={h} onSelect={i=>go("#/"+monitorPath(p,g,r.target,range,i,model))}/>
      </div>
    </div>
    <ModelStack item={item} path={path}/>
    {!web&&(!check&&isPageHidden("verify",settings.branding.hiddenPages)?<span role="cell" className="verification check-jump empty">—</span>:<Link role="cell" to={check?"check/"+check.id:g&&model?verifyLink(p.id,g.id,model.id):"verify?service="+p.id}
      className={"verification check-jump "+(check?outcomeTone(reportOutcome(check)):"empty")} title={check?tr(verdicts[reportOutcome(check)])+" · "+summaryScore(check)+tr(" · 查看验真报告"):g?tr("使用此地址和模型发起个人验真"):tr("填写接入地址和令牌，发起个人验真")}>
      {check?<CompactScore report={check}/>:<><ScanSearch className="verify-icon" size={16} aria-hidden="true"/><span>{tr("去验真")}</span></>}<ChevronRight size={12}/>
    </Link>)}
    <div className="bench-meta contents">
      <AfterSales terms={p.commerce}/>
      <DirectoryPayments methods={methods}/>
      <Link role="cell" className="user-stars" data-label={tr("口碑")} to={path+"&section=reviews"}><StarsSummary p={p}/></Link>
      <div role="cell" className="site-heat"><Heat p={p}/></div>
    </div>
    <MobileCommerce item={item} methods={methods}/>
  </div>
}

function NewArrivals(){
  const latest=useMemo(()=>[...providers].sort((a,b)=>(b.listedAt??0)-(a.listedAt??0)||b.index-a.index).slice(0,6),[catalogRevision])
  const seen=new Set<string>()
  const reports=recentChecks().sort((a,b)=>b.testedAt-a.testedAt).filter(report=>{
    if(seen.has(report.service)||!byId(report.service))return false
    seen.add(report.service)
    return true
  }).slice(0,6)
  if(!latest.length)return null
  return <section className="further home-feeds" id="new-arrivals">
    <article>
      <header><h2>{tr("新上架")}</h2><Link to="providers?order=newest">{tr("查看全部")}<ChevronRight/></Link></header>
      {latest.map(p=><Link key={p.id} to={"site/"+p.id}>
        <SiteMark p={p} size={25}/><b>{p.name}</b><span>{p.models.length?tr("支持 {{n}} 款模型",{n:p.models.length}):tr("待补充")}</span>
        <time>{p.listedAt?shortDateTime(p.listedAt):p.updated}</time><ChevronRight/>
      </Link>)}
    </article>
    <article>
      <header><h2>{tr("最新验真")}</h2><Link to="verify?tab=reports">{tr("全部报告")}<ChevronRight/></Link></header>
      {reports.map(c=>{
        const p=byId(c.service)!
        return <Link key={c.id} to={"check/"+c.id}>
          <SiteMark p={p} size={25}/><b>{p.name}</b><span>{models.find(m=>m.id===c.model)?.name}</span>
          <strong className={outcomeTone(reportOutcome(c))}><CompactScore report={c}/></strong><ChevronRight/>
        </Link>
      })}
      {!reports.length&&<p className="no-incident">{tr("暂无公开验真报告。")}</p>}
    </article>
  </section>
}

function FurtherReading({generation}:{generation:number}){
  const {r}=useApp()
  const alerts=useMemo(()=>{
    const rows:ReportRow[]=[]
    for(const row of reportResults({...defaults,health:"down"})){
      if(rows.some(r=>r.p===row.p||r.record.note===row.record.note))continue
      rows.push(row)
      if(rows.length===3)break
    }
    return rows
  },[r.line,catalogRevision,generation])
  const reportsVisible=!isPageHidden("reports",settings.branding.hiddenPages)
  return <section className="further">
    {reportsVisible&&<article>
      <header><h2>{tr("最新 API 异常")}</h2><Link to="reports?health=down">{tr("全部异常")}<ChevronRight/></Link></header>
      {!alerts.length&&<p className="no-incident">{tr("最近一轮没有异常记录。")}</p>}
      {alerts.map(row=>
        <Link key={row.p.id} to={reportPath(row)} title={row.group.name+" · "+row.model.name}>
          <SiteMark p={row.p} size={24}/><b>{row.p.name}</b><span>{row.model.name}</span><span className="status-text down"><i/>{tr(row.record.note)}</span><ChevronRight/>
        </Link>
      )}
    </article>}
    <article className={reportsVisible?undefined:"col-span-full"}>
      <header><h2>{tr("接入前须知")}</h2><Link newTab to="guide">{tr("接入指南")}<ChevronRight/></Link></header>
      {[
        ["about",tr("官网在线，为什么 API 仍会调用失败？")],
        ["guide/ratio",tr("同一模型有多个分组，倍率怎么看？")],
        ["guide/basics",tr("Claude Code 和 Codex 分别需要什么协议？")]
      ].map(([to,title])=><Link newTab key={to} to={to}><BookOpen size={16}/>{title}<ChevronRight/></Link>)}
    </article>
  </section>
}

export function Directory(){
  const {r,patch,go}=useApp()
  const home=r.page==="home"
  const saved=r.page==="saved"
  const showProviders=!isPageHidden("providers",settings.branding.hiddenPages)
  const {stats,account,accountError,favorites}=useCommunity()
  const generation=useSyncExternalStore(onWebChange,()=>monitorRevision)
  const matches=useMemo(()=>catalogResults(r,saved?favorites:providers,stats,Date.now(),home||r.page==="providers"),[r,saved,favorites,stats,home,generation,catalogRevision])
  const info=home?paginate(matches,1,30):paginate(matches,r.num,r.size)
  const more=urlFor({...r,page:"providers",num:1,size:50}).slice(2)
  if(saved&&!account&&!accountError)return <section className="wrap page" role="status">{tr("正在读取账号…")}</section>
  if(saved&&!account?.member)return <SignIn next="account/favorites"/>
  if(saved&&!favorites.length)return <section className="wrap page">
    <h1>{tr("我的收藏")}</h1>
    <NoResults title={tr("还没有收藏服务商")} description={tr("在服务商详情页点击收藏，即可在登录同一账号的设备上查看。")} action={showProviders?tr("浏览服务商"):tr("返回首页")} reset={()=>go(showProviders?"#/providers":"#/")}/>
  </section>
  return <>
    {home?<HomeVerificationBand/>:<div className="wrap">
      <div className="simple-head library-heading directory-search-head">
        <div><h1>{saved?tr("我的收藏"):tr("服务商库")}</h1><p>{saved?tr("查看收藏服务商的最新状态与分组。"):tr("收录 {{sites}} 家服务商、{{groups}} 个分组，查看模型覆盖与接入条件。",{sites:formatCount(providers.length),groups:formatCount(groupCount)})}</p></div>
        <SearchBox large placeholder={saved?tr("在收藏中搜索"):tr("搜索服务商、域名、模型或工具")}/>
      </div>
    </div>}
    <section className={"wrap evaluation"+(!home?" library":"")} id="catalog">
      <header className="bench-title">
        <div><h2>{home?tr("服务商表现"):saved?tr("已收藏"):tr("全部服务商")}</h2><span className="total-badge" aria-live="polite">{formatCount(info.total)}</span></div>
        <div className="bench-actions">
          <span className="as-of"><Clock3 size={14}/>{tr(stampLabel())} {snapshot.slice(5).replace("-","/")}</span>
          
          <div className="source-switch" role="group" aria-label={tr("监测对象")}>
            {(["api","web"] as Target[]).map(k=><button key={k} aria-pressed={r.target===k} onClick={()=>patch({target:k,health:"",metric:"",reverse:false})}>{k==="api"?tr("API 调用"):tr("在线率")}</button>)}
          </div>
          {home?showProviders&&<Link className="to-library" to={more}>{tr("查看全部")}<ArrowUpRight size={15}/></Link>:<PerPage/>}
        </div>
      </header>
      <div className="bench-tools">
        <FamilyFilter/>
        <div className="compact-family">
          <NativeSelect className="family-select" pickerStyle="family" aria-label={tr("按模型系列筛选")} value={r.family} onChange={e=>patch({family:e.target.value as Query["family"],variant:""})}
            renderValue={value=>{
              const item=families.find(candidate=>candidate.brand===value)
              return item?<><ModelIcon model={item} size={16}/><bdi>{item.family}</bdi></>:tr("全部模型")
            }}
            renderOption={option=>{
              const item=families.find(candidate=>candidate.brand===option.value)
              return item?<><ModelIcon model={item} size={16}/><bdi>{item.family}</bdi></>:option.label
            }}>
            <option value="">{tr("全部模型")}</option>
            {families.map(m=><option key={m.brand} value={m.brand}>{m.family}</option>)}
          </NativeSelect>
        </div>
        <div className="view-controls">
          <Filters/>
          <NativeSelect aria-label={tr("服务商排序")} value={r.metric||r.order} onChange={e=>{
            const value=e.target.value
            if(value!=="heat"&&value in orders)patch({order:value as Query["order"],metric:"",reverse:false})
            else patch({metric:value as MetricOrder,reverse:false,order:"default"})
          }}>
            <option value="default">{tr("综合排名")}</option>
            <option value="newest">{tr("最新上架")}</option>
            <option value="rate">{r.metric==="rate"&&r.reverse?tr(r.target==="web"?"在线率从低到高":"可用率从低到高"):tr(r.target==="web"?"在线率优先":"可用率优先")}</option>
            <option value="heat">{r.metric==="heat"&&r.reverse?tr("热度从低到高"):tr("热度优先")}</option>
            <option value="rating">{r.metric==="rating"&&r.reverse?tr("口碑从低到高"):tr("口碑优先")}</option>
            {r.target!=="web"&&<option value="verification">{r.metric==="verification"&&r.reverse?tr("验真分从低到高"):tr("验真分优先")}</option>}
            <option value="recent">{tr("最近更新")}</option>
            <option value="name">{tr("按名称排序")}</option>
          </NativeSelect>
        </div>
      </div>
      <ModelOptions/>
      <ActiveFilters/>
      <span className="mobile-period">{tr("每格 {{hours}} 小时",{hours:hoursPerBucket(r.period)})}</span>
      {info.total>0?<><div data-directory="services" className={"bench-table "+r.target} role="table" aria-label={tr("服务商表现")}>
        <OverviewHeader/>
        {info.rows.map((item,i)=><BenchLine key={item.p.id} item={item} position={!saved&&!r.reverse&&(r.metric||r.order==="default"||r.order==="heat")?info.first+i+1:undefined}/>)}
      </div>
      <div className="bench-tip">
        {r.target==="web"?<WebsiteLegend/>:<Legend/>}
        <p>{tr("每格 {{hours}} 小时",{hours:hoursPerBucket(r.period)})} · {r.target==="web"?tr(websiteRateNote):tr("结果仅对应当前采样的分组和模型，点击时间格查看详情。")} <Link newTab to="about">{tr("评测方法")}</Link></p>
      </div>
      {home?<div className="directory-limit"><span>{tr("首页仅展示近期 30 条记录")}</span>
        {showProviders&&<Link to={more}>{tr("查看全部")}<ArrowUpRight size={14}/></Link>}
      </div>:<Pager info={info}/>}
      </>:<NoResults reset={()=>patch(reset)}/>}
      {home&&<><NewArrivals/><PelicanGallery/><FurtherReading generation={generation}/></>}
    </section>
  </>
}
