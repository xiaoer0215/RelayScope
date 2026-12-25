import {brandName,tr} from "./i18n"
import {reportDisclaimer,reportIdentity,reportTitle} from "./report-provider"
import {useEffect,useState} from "react"
import {ArrowDown,ArrowRight,ChevronLeft,ChevronRight,Globe,Search,SearchX,FileCheck2} from "lucide-react"
import {get,messageFor,post,timestamp} from "./api"
import {byId,formatCount,models,protocols,publishedGroup,sitePath,type Provider} from "./data"
import {SampleLibrary} from "./reference-library"
import type {ReferenceLibrary} from "./fingerprint-types"
import type {PublicPlan} from "./endpoint"
import {ManualIdentity} from "./manual-identity"
import {CertificateButton,SealResult} from "./certificate"
import {TestLab} from "./test-lab"
import {pageSteps} from "./catalog"
import {reportOutcome} from "./report-rating"
import {displayVerdicts as verdicts,type CheckResult} from "./verification"
import {scoreText,ScoreBreakdown,summaryScore,VerdictTag} from "./score"
import {Link,reportSizes,urlFor,useApp,verificationTabs,type Route} from "./state"
import {useAccountQuery} from "./inbox"
import {settings} from "./config"
import {isPageHidden} from "./page-visibility"
import {SiteMark,ModelIcon} from "./visuals"
import {NativeSelect} from "./ui/native-select"
import {Input} from "./ui/input"
import {Button} from "./ui/button"
import {CopyButton,NoResults} from "./shared"
import {SearchBox} from "./pages"
import {useWebsitePaused} from "./web-status"

type Personal=Omit<ShareRow,"group">&{published?:boolean,group?:string,groupId?:string}
export function verifyLink(service:string,group:string,model:string){
  const site=byId(service)
  const route=site?.groups.some(g=>g.id===group)?publishedGroup(site,group,model):undefined
  return "verify?service="+service+"&group="+(route?.id??group)+"&probe="+model
}
export function useResource<T,>(path:string,revision:string|number=""):{item?:T,error?:string}{
  const [result,setResult]=useState<{path:string,item?:T,error?:string}>({path:""})
  useEffect(()=>{
    if(!path){setResult({path,error:tr("报告编号无效")});return}
    const controller=new AbortController()
    get<T>(path,controller.signal).then(item=>setResult({path,item})).catch(error=>{
      if(!controller.signal.aborted)setResult({path,error:messageFor(error)})
    })
    return ()=>controller.abort()
  },[path,revision])
  return result.path===path?result:{}
}

export function IdentityPanel({p}:{p:Provider}){
  const paused=useWebsitePaused(p)
  if(isPageHidden("verify",settings.branding.hiddenPages))return null
  return <section id="identity" tabIndex={-1} className="identity-block public-report-browser">
    <header className="station-heading">
      <div><h2>{tr("模型验真")}</h2><span>{tr("服务商授权探测")}</span></div>
      {paused===null?null:paused?
        <button type="button" className="cursor-not-allowed text-sm text-[var(--soft)]" disabled title={tr("官网连续异常，暂不可验真")}>{tr("暂停验真")}</button>:
        <Link className="read-link" to={"verify?service="+encodeURIComponent(p.id)}>{tr("发起验真")}<ArrowRight size={15}/></Link>}
    </header>
    {p.groups.length&&!p.simulated?<SupplierReports service={p.id}/>:<p className="listing-empty">{tr("该服务商暂无公开的授权验真报告。")}</p>}
  </section>
}
function SupplierReports({service}:{service:string}){
  const {r,go,patch}=useApp()
  const [revision,refresh]=useState(0)
  const path="verification/public-reports?"+new URLSearchParams({source:"supplier",service,page:String(r.reportsPage),size:"10"})
  const {item,error}=useResource<PublicPage>(path,revision)
  useEffect(()=>{
    const sync=()=>{if(!document.hidden)refresh(value=>value+1)}
    const timer=window.setInterval(sync,60000)
    document.addEventListener("visibilitychange",sync)
    return ()=>{window.clearInterval(timer);document.removeEventListener("visibilitychange",sync)}
  },[])
  useEffect(()=>{
    if(item&&r.reportsPage!==item.page)patch({reportsPage:item.page,num:r.num})
  },[item,r.reportsPage])
  if(error)return <div className="report-status" role="alert">{error}<button className="read-link" type="button" onClick={()=>refresh(value=>value+1)}>{tr("重试")}</button></div>
  if(!item)return <p className="listing-empty" role="status">{tr("正在读取历史报告…")}</p>
  if(!item.total)return <p className="listing-empty" role="status">{tr("该服务商暂无公开的授权验真报告。")}</p>
  return <>
    <SharedRows embedded service={service} records={item.rows}/>
    {item.pages>1&&<ReportPager fixedSize info={item} onChange={reportsPage=>go(urlFor({...r,reportsPage,section:"identity"}))}/>}
  </>
}
type ShareRow=Pick<CheckResult,"group"|"kind"|"outcome"|"id"|"model"|"service"|"score"|"scoreKind"|"ability"|"verdict"|"testedAt"|"expiresAt"|"providerName"|"domain"|"modelAlias"|"custom">
function useSharedReports(service?:string){
  const {item,error}=useResource<ShareRow[]>("verification/shared"+(service?"?service="+encodeURIComponent(service):""))
  const [now,tick]=useState(Date.now)
  useEffect(()=>{
    if(!item?.length)return
    const timeout=setTimeout(()=>tick(Date.now()),Math.max(1,Math.min(...item.map(row=>row.expiresAt!).filter(t=>t>now),now+60000)-Date.now()))
    return ()=>clearTimeout(timeout)
  },[now,item])
  const records=item?.filter(row=>(row.expiresAt===undefined||row.expiresAt===0||row.expiresAt>now))
  return {records,error}
}
export function SharedReports({service,exclude}:{service?:string,exclude?:string}){
  const {records}=useSharedReports(service)
  return <SharedRows records={records?.filter(row=>row.id!==exclude)} service={service}/>
}
type ReportSource=Route["reportSource"]
type PublicPage={page:number,pages:number,size:number,total:number,rows:ShareRow[]}
function ReportSummary({row,service}:{row:ShareRow,service?:string}){
  const provider=byId(row.service)
  const group=provider?.groups.find(group=>group.id===row.group)
  const model=models.find(m=>m.id===row.model)
  const label=provider?.name||row.providerName||row.domain||tr("未收录服务商")
  const name=model?.name||row.modelAlias||tr("自定义模型")
  const domain=provider?.domain||row.domain
  return <Link className="public-report-entry" to={"check/"+encodeURIComponent(row.id)}>
    {!service&&<span className="report-provider">
      {provider?<SiteMark p={provider} size={30}/>:<span className="report-unknown"><Globe size={16}/></span>}
      <span><bdi>{label}</bdi>{domain&&label!==domain?<small dir="ltr">{domain}</small>:!provider&&label!==tr("未收录服务商")&&<small>{tr("未收录服务商")}</small>}</span>
    </span>}
    <span className="report-model">
      <ModelIcon model={model??{brand:"other"}} size={18}/>
      <span><bdi>{name}</bdi>{group?<small data-group>{group.name}{row.custom&&" · "+tr("用户自选")}</small>:model?.alias&&model.alias!==name&&<small dir="ltr">{model.alias}</small>}</span>
    </span>
    <span className="report-outcome">
      <VerdictTag verdict={reportOutcome(row)}/>
      <small>{summaryScore(row)}{row.ability!=null&&row.scoreKind!=="ability"&&row.kind!=="quick"&&" · "+tr("能力")+" "+scoreText(row.ability)}</small>
    </span>
    <time dateTime={new Date(row.testedAt).toISOString()}>{timestamp(row.testedAt)}</time>
    <span className="report-open">{tr("查看报告")}<ChevronRight size={15}/></span>
  </Link>
}
function SharedRows({service,records,embedded=false}:{service?:string,records?:ShareRow[],embedded?:boolean}){
  if(!records?.length)return null
  return <section className="report-stream" data-site={!!service}>
    {!embedded&&<header><h2>{tr("用户实测")}</h2><Link className="read-link" to="verify?tab=reports">{tr("公开报告")}<ChevronRight size={14}/></Link></header>}
    <div className="report-stream-head" aria-hidden="true">
      {!service&&<span>{tr("服务商")}</span>}<span>{tr("型号")}</span><span>{tr("验真结论")}</span><span>{tr("检测时间")} · UTC+8</span><span/>
    </div>
    {records.map(row=><ReportSummary key={row.id} row={row} service={service}/>)}
  </section>
}
function ReportPager({info,onChange,fixedSize=false}:{info:PublicPage,onChange:(page:number,size:number)=>void,fixedSize?:boolean}){
  const {page,pages,size,total}=info
  const step=(next:number)=>onChange(next,size)
  return <nav className="public-report-pages" aria-label={tr("结果分页")}>
    <div>
      <span>{tr("{{from}}–{{to}} 条，共 {{total}} 条",{from:formatCount((page-1)*size+1),to:formatCount(Math.min(total,page*size)),total:formatCount(total)})}</span>
      {!fixedSize&&<NativeSelect aria-label={tr("每页条数")} value={size} onChange={e=>onChange(1,Number(e.target.value))}>
        {reportSizes.map(n=><option key={n} value={n}>{n} {tr("条 / 页")}</option>)}
      </NativeSelect>}
    </div>
    {pages>1&&<div className="report-page-buttons">
      <button type="button" disabled={page<=1} aria-label={tr("上一页")} onClick={()=>step(page-1)}><ChevronLeft size={16}/></button>
      {pageSteps(page,pages).map((n,i)=>n?<button type="button" aria-current={n===page?"page":undefined} key={n} onClick={()=>step(n)}>{n}</button>:<span key={"gap"+i}>…</span>)}
      <button type="button" disabled={page>=pages} aria-label={tr("下一页")} onClick={()=>step(page+1)}><ChevronRight size={16}/></button>
    </div>}
  </nav>
}
function PublicReports(){
  const {r,patch}=useApp()
  const [revision,refresh]=useState(0)
  const {reportSource:source,verdict:filter}=r
  const [query,setQuery]=useState(()=>r.q.trim())
  const [previous,remember]=useState<{source:ReportSource,query:string,filter:string,page:number,size:number}>()
  const filtering=query!==r.q.trim()
  useEffect(()=>{
    if(!filtering)return
    const timer=window.setTimeout(()=>setQuery(r.q.trim()),250)
    return ()=>window.clearTimeout(timer)
  },[filtering,r.q])
  const position=(key:ReportSource)=>key===source?{page:r.num,size:r.size}:
    previous?.source===key&&previous.query===r.q.trim()&&previous.filter===filter?previous:{page:1,size:10}
  const choose=(key:ReportSource)=>{
    if(key===source)return
    const {page,size}=position(key)
    remember({source,query:r.q.trim(),filter,page:r.num,size:r.size})
    patch({reportSource:key,num:page,size})
  }
  const update=(verdict:Route["verdict"],q=r.q)=>{
    setQuery(q.trim())
    remember(undefined)
    patch({q,verdict,num:1})
  }
  const request=(key:ReportSource)=>{
    const {page,size}=position(key)
    return "verification/public-reports?"+new URLSearchParams({source:key,page:String(page),size:String(size),q:query,verdict:filter})
  }
  const personal=useResource<PublicPage>(request("personal"),revision)
  const platform=useResource<PublicPage>(request("platform"),revision)
  const reports={personal,platform}
  const {item,error}=reports[source]
  useEffect(()=>{
    if(!filtering&&item&&r.num!==item.page)patch({num:Math.max(1,item.page)})
  },[filtering,item,r.num])
  const move=(page:number,size:number)=>{
    patch({num:page,size})
    document.getElementById("public-report-browser")?.scrollIntoView({block:"start"})
  }
  const sections={personal:tr("用户实测"),platform:tr("平台检查")}
  return <section className="public-report-browser" id="public-report-browser" aria-label={tr("公开报告")}>
    <div className="public-report-toolbar">
      <div className="report-sources" role="group" aria-label={tr("报告来源")}>
        {(["personal","platform"] as const).map(key=><button key={key} type="button" aria-pressed={source===key} onClick={()=>choose(key)}>
          {sections[key]}<span>{filtering?"…":reports[key].error?"!":reports[key].item?formatCount(reports[key].item!.total):"…"}</span>
        </button>)}
      </div>
      <div className="public-report-filters">
        <SearchBox placeholder={tr("搜索服务商、模型或报告编号")}/>
        <NativeSelect aria-label={tr("按验真结论筛选")} value={filter} onChange={e=>update(e.target.value as Route["verdict"])}>
          <option value="all">{tr("全部结论")}</option>
          {Object.entries(verdicts).map(([id,name])=><option key={id} value={id}>{tr(name)}</option>)}
        </NativeSelect>
        {(r.q||filter!=="all")&&<button className="read-link" type="button" onClick={()=>update("all","")}>{tr("重置")}</button>}
      </div>
    </div>
    <div aria-busy={filtering||!item&&!error} aria-label={sections[source]}>
      {filtering||!item&&!error?<p className="report-status" role="status">{tr("正在读取历史报告…")}</p>:
        error?<div className="report-status" role="alert">{error}<button className="read-link" type="button" onClick={()=>refresh(value=>value+1)}>{tr("重试")}</button></div>:
        item?.total?<><SharedRows embedded records={item.rows}/><ReportPager info={item} onChange={move}/></>:
        <div className="report-status" role="status">{tr("暂无符合条件的公开报告")}
          {!!reports[source==="personal"?"platform":"personal"].item?.total&&<button type="button" className="read-link" onClick={()=>choose(source==="personal"?"platform":"personal")}>
            {sections[source==="personal"?"platform":"personal"]}<ChevronRight size={14}/>
          </button>}
        </div>}
    </div>
  </section>
}
export function MyReports({accountView=false}:{accountView?:boolean}){
  const {params,page:requested,navigate}=useAccountQuery()
  const {go,notify,r,patch}=useApp()
  const page=accountView?Math.min(requested,10000):Math.min(r.num,10000)
  const selected=accountView?params.get("scope"):null
  const scope=selected==="public"||selected==="private"?selected:"all"
  const change=(num:number,replace=false)=>{
    if(accountView)navigate({page:num>1?String(num):""},replace)
    else patch({num})
  }
  const [revision,refresh]=useState(0)
  const [busy,setBusy]=useState(false)
  const [search,setSearch]=useState("")
  const [query,setQuery]=useState("")
  useEffect(()=>{
    const value=search.trim()
    if(value===query)return
    const timer=setTimeout(()=>{setQuery(value);change(1,true)},250)
    return ()=>clearTimeout(timer)
  },[search,query])
  const filters=scope!=="all"||!!query
  const path="my-checks?page="+page+(filters?"&"+new URLSearchParams({scope,q:query}):"")
  const {item,error}=useResource<{entries:Personal[],more:boolean}>(path,revision)
  async function unshare(id:string){
    if(busy)return
    setBusy(true)
    try{await post("verification/unshare",{id});refresh(n=>n+1);notify(tr("已停止分享"))}
    catch(error){notify(messageFor(error),"error")}
    finally{setBusy(false)}
  }
  useEffect(()=>{
    if(item&&!item.entries.length&&page>1)change(1,true)
  },[item,page])
  return <>
    {accountView&&<div className="records-toolbar">
      <label className="records-search"><Search size={15}/><Input type="search" value={search} maxLength={100} aria-label={tr("搜索服务商、模型或报告编号")}
        placeholder={tr("搜索服务商、模型或报告编号")} onChange={e=>setSearch(e.target.value)}/></label>
      <NativeSelect aria-label={tr("可见范围")} value={scope} onChange={e=>navigate({scope:e.target.value==="all"?"":e.target.value})}>
        <option value="all">{tr("全部范围")}</option><option value="public">{tr("已公开")}</option><option value="private">{tr("私密")}</option>
      </NativeSelect>
    </div>}
    {!accountView&&<p className="lab-help">{tr("个人检测报告默认永久保存，管理员可按条件清理。提前结束的报告不公开。")}</p>}
    {error?<div className="report-status" role="alert">{error}<button className="read-link" type="button" onClick={()=>refresh(n=>n+1)}>{tr("重试")}</button></div>:
      !item||!item.entries.length&&page>1?<p className="p-5 text-sm" role="status">{tr("正在读取个人检测…")}</p>:<>
    {item.entries.length?<section className="report-stream my-report-stream">
      {accountView&&<div className="report-stream-head" aria-hidden="true"><span>{tr("服务商")}</span><span>{tr("型号")}</span><span>{tr("验真结论")}</span><span>{tr("检测时间")}</span><span>{tr("操作")}</span></div>}
      {item.entries.map(c=>
      <div key={c.id} className="report-owner-row">
        <ReportSummary row={{...c,group:c.group||c.groupId||""}}/>
        {c.published?<button type="button" className="read-link" disabled={busy} onClick={()=>void unshare(c.id)}>{tr("停止分享")}</button>:<span>{tr("私密")}</span>}
      </div>
    )}</section>:filters?<div className="records-empty"><SearchX size={24}/>{tr("暂无记录")}
      <Button variant="outline" size="sm" onClick={()=>{setSearch("");setQuery("");navigate({scope:""})}}>{tr("重置")}</Button>
    </div>:accountView?<div className="records-empty"><FileCheck2 size={24}/><strong>{tr("还没有发起过验真")}</strong><p>{tr("填写自己的 API 地址和模型，完成后可回看本次证据。")}</p></div>:<NoResults title={tr("还没有发起过验真")} description={tr("填写自己的 API 地址和模型，完成后可回看本次证据。")} action={tr("发起验真")} reset={()=>go("#/verify")}/>}
    {(page>1||item.more)&&<nav className="personal-pages" aria-label={tr("结果分页")}>
      <button type="button" disabled={page<=1||busy} onClick={()=>change(page-1)}>{tr("上一页")}</button><span>{page}</span>
      <button type="button" disabled={!item.more||busy} onClick={()=>change(page+1)}>{tr("下一页")}</button>
    </nav>}
    </>}
  </>
}
function Library(){
  const {item,error}=useResource<ReferenceLibrary>("verification/library")
  const plans=useResource<PublicPlan[]>("verification/plans")
  if(error||plans.error)return <p role="alert">{error||plans.error}</p>
  return item&&plans.item?<SampleLibrary library={item} plans={plans.item}/>:<p role="status">{tr("正在读取样本库…")}</p>
}
export function Verification(){
  const {r,patch}=useApp()
  return <section className="wrap page lab-page">
    <div className="simple-head"><div><h1>{tr("模型验真")}</h1><p>{tr(r.tab==="pelican"?"让模型生成二维 SVG 骑行动画，观察车轮、踏板和鹈鹕双脚的配合。":r.tab==="manual"?"每条提示词都用同一模型开启新对话，粘贴完整回复。可自动识别，也可核对服务商标注的型号或系列。":"填写自己的 API 地址和模型，未收录的网站也可以检测。")}</p></div>
      <Link newTab className="read-link" to="about?section=identity">{tr("如何评分")}<ArrowRight size={15}/></Link></div>
    <nav className="lab-tabs" aria-label={tr("模型验真功能")}>
      {(Object.keys(verificationTabs) as (keyof typeof verificationTabs)[]).filter(tab=>!isPageHidden("verify?tab="+tab,settings.branding.hiddenPages)).map(tab=><button key={tab} aria-current={r.tab===tab?"page":undefined}
        onClick={()=>{if(r.tab!==tab)patch({tab,q:"",bank:""})}}>{tr(verificationTabs[tab])}</button>)}
    </nav>
    {r.tab==="library"?<Library/>:r.tab==="manual"?<ManualIdentity/>:r.tab==="mine"?<MyReports/>:r.tab==="reports"?<PublicReports/>:<TestLab key={[r.tab,r.site?.id,r.group,r.probe].join("/")}/>}
  </section>
}
function ReportHistory({id}:{id:string}){
  const [page,change]=useState(1)
  const {item,error}=useResource<{entries:{id:string,testedAt:number,score:number|null,verdict:CheckResult["verdict"],outcome?:CheckResult["outcome"],kind?:CheckResult["kind"]}[],more:boolean}>("verification/"+encodeURIComponent(id)+"/history?page="+page)
  return <section className="history-list">
    <header><h2>{tr("历史检测报告")}</h2><span>{tr("同一分组和型号")}</span></header>
    {!item?<p>{error||tr("正在读取历史报告…")}</p>:<>
      {!item.entries.length?<p>{tr("本次之前暂无公开检测报告。")}</p>:
        item.entries.map((row,i)=><Link key={row.id} to={"check/"+row.id}>
          <time>{timestamp(row.testedAt)}{!i&&page===1&&<em>{tr("上一次")}</em>}</time>
          <strong>{tr(verdicts[reportOutcome(row)])}</strong>
          <span>{tr("查看报告")}<ChevronRight size={14}/></span>
        </Link>)}
      {(page>1||item.more)&&<nav><button disabled={page===1} onClick={()=>change(page-1)}>{tr("上一页")}</button><span>{page}</span><button disabled={!item.more} onClick={()=>change(page+1)}>{tr("下一页")}</button></nav>}
    </>}
  </section>
}
export function VerificationReport(){
  const {r,go}=useApp()
  const [revision,refresh]=useState(0)
  const verify=new URLSearchParams(location.search).get("verify")
  const query=verify===null?"":"?verify="+encodeURIComponent(verify.length>64?"invalid":verify)
  const {item,error}=useResource<CheckResult>(r.check?"verification/"+encodeURIComponent(r.check)+query:"",revision)
  useEffect(()=>{
    if(!item||item.private||!item.published||document.querySelector('meta[property="og:type"][content="article"]'))return
    const provider=byId(item.service)
    const model=models.find(model=>model.id===item.model)
    document.title=[provider?.name??reportIdentity(item).providerName??tr("自定义接口"),model?.name??tr("自定义模型"),tr(reportTitle),brandName()].join(" · ")
  },[item])
  useEffect(()=>{
    const recheck=()=>{if(!document.hidden)refresh(n=>n+1)}
    document.addEventListener("visibilitychange",recheck)
    return ()=>document.removeEventListener("visibilitychange",recheck)
  },[])
  useEffect(()=>{
    if(!item?.expiresAt)return
    const expiry=item.expiresAt
    let timer:number
    const schedule=()=>{
      const delay=expiry-Date.now()+30
      if(delay<=0){
        window.dispatchEvent(new Event("report-visibility"))
        refresh(n=>n+1)
        return
      }
      // A 30-day delay exceeds the browser's signed 32-bit timer range.
      timer=window.setTimeout(schedule,Math.min(delay,86400000))
    }
    schedule()
    return ()=>clearTimeout(timer)
  },[item])
  const showLab=!isPageHidden("verify",settings.branding.hiddenPages)
  if(!item)return <div className="wrap page"><h1>{tr("验真报告")}</h1>{error?<NoResults title={error} description={tr("报告可能已撤下，或不属于此次会话。")} action={showLab?tr("返回模型验真"):tr("返回首页")} reset={()=>go(showLab?"#/verify":"#/")}/>:<p>{tr("正在加载评分证据…")}</p>}</div>
  const p=byId(item.service)
  const g=p?.groups.find(group=>group.id===item.group)
  const model=models.find(m=>m.id===item.model)
  return <section className="wrap page report-lab">
    <nav className="crumbs" aria-label={tr("当前位置")}>
      {showLab?<Link to="verify">{tr("模型验真")}</Link>:<Link to="">{tr("首页")}</Link>}<ChevronRight size={13}/>
      {item.private?!isPageHidden("account/verifications",settings.branding.hiddenPages)&&<>
        <Link to={showLab?"verify?tab=mine":"account/verifications"}>{tr("我的检测")}</Link><ChevronRight size={13}/>
      </>:showLab&&<><Link to="verify?tab=reports">{tr("公开报告")}</Link><ChevronRight size={13}/></>}
      <span aria-current="page">{tr("验真报告")}</span>
    </nav>
    {verify!==null&&<SealResult report={item}/>}
    <div className="report-heading">
      <div className="report-title">
        {model&&<div className="report-mark"><ModelIcon model={model} size={30}/></div>}
        <div><h1>{model?.name??item.modelAlias??tr("自定义模型")} {tr("检测报告")}</h1>
        <p className="report-context">{p?<Link className="read-link" to={sitePath(p)}>{p.name}<ChevronRight size={13}/></Link>:<span className="report-unlisted-identity"><bdi>{item.providerName??item.domain??tr(item.custom?"自定义接口":item.service)}</bdi>{item.domain&&item.domain!==item.providerName&&<small dir="ltr">{item.domain}</small>}</span>}
          {g&&<span>{g.name}{item.custom&&" · "+tr("用户自选")}</span>}<time>{timestamp(item.testedAt)}</time>
          {item.evidence.protocolEvidence?.total?<button className="report-protocol-link" type="button" onClick={()=>{
            const panel=document.getElementById("protocol-evidence")
            panel?.focus({preventScroll:true})
            panel?.scrollIntoView({block:"start"})
          }}><bdi>{tr(protocols[item.evidence.protocol].title)}</bdi><ArrowDown size={13}/></button>:<bdi>{tr(protocols[item.evidence.protocol].title)}</bdi>}
        </p></div>
      </div>
      <div className="report-command"><div className="monitor-actions">{item.certificate&&<CertificateButton key={item.id} report={item}/>}{item.published&&!item.private&&<CopyButton text={location.origin+location.pathname} label={tr("复制链接")}/>}
        <Link className="primary-link" to={item.custom&&!g?"verify"+(item.model?"?probe="+item.model:""):verifyLink(item.service,item.group,item.model)}>{tr("再次验真")}<ArrowRight size={14}/></Link></div>
      </div>
    </div>
    <aside className="report-disclosure" aria-label={tr("检测说明")}><p>{tr(reportDisclaimer)}</p></aside>
    <ScoreBreakdown report={item}/>
    {!item.private&&!item.custom&&<ReportHistory key={item.id} id={item.id}/>}
    <div className="station-end">{p&&g&&model&&<Link to={sitePath(p,g,model)}>{tr("查看服务商与分组")}<ChevronRight size={14}/></Link>}
      <Link newTab to="about?section=identity" className="read-link">{tr("了解评测方法")}<ArrowRight size={14}/></Link></div>
  </section>
}
