import {tr} from "./i18n"
import {useEffect,useState} from "react"
import {ArrowDown,ArrowRight,ChevronLeft,ChevronRight,Globe} from "lucide-react"
import {get,messageFor,post,timestamp} from "./api"
import {byId,formatCount,models,protocols,publishedGroup,sitePath} from "./data"
import {SampleLibrary} from "./reference-library"
import type {ReferenceLibrary} from "./fingerprint-types"
import type {PublicPlan} from "./endpoint"
import {ManualIdentity} from "./manual-identity"
import {CertificateButton,SealResult} from "./certificate"
import {TestLab} from "./test-lab"
import {pageSteps} from "./catalog"
import {checkFor,verdicts,type CheckResult} from "./verification"
import {Rating,scoreText,ScoreBreakdown,summaryScore,VerdictTag} from "./score"
import {Link,useApp} from "./state"
import {SiteMark,ModelIcon} from "./visuals"
import {NativeSelect} from "./ui/native-select"
import {CopyButton,NoResults} from "./shared"
import {SearchBox} from "./pages"
import type {FocusedService} from "./performance"

type Personal=Omit<ShareRow,"group">&{published?:boolean,group?:string,groupId?:string}
export function verifyLink(service:string,group:string,model:string){
  const site=byId(service)
  const route=site?.groups.some(g=>g.id===group)?publishedGroup(site,group,model):undefined
  return "verify?service="+service+"&group="+(route?.id??group)+"&probe="+model
}
const tabs={run:tr("发起验真"),manual:tr("免令牌自测"),pelican:tr("鹈鹕测试"),library:tr("样本库"),reports:tr("公开报告"),mine:tr("我的检测")}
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

export function IdentityPanel({p,g,model}:FocusedService){
  const {r}=useApp()
  const report=checkFor(p.id,g.id,model.id,r.line)
  return <section id="identity" tabIndex={-1} className="identity-block">
    <header className="station-heading">
      <div><h2>{tr("模型验真")}</h2><span>{g.name} · {model.name}</span></div>
      <Link className="read-link" to={verifyLink(p.id,g.id,model.id)}>{tr("发起验真")}<ArrowRight size={15}/></Link>
    </header>
    <div className="identity-review">
      <span className="identity-model"><ModelIcon model={model} size={22}/><b>{model.name}</b></span>
      {report?<><div><small>{tr("模型验真")}</small><Rating report={report}/></div>
        <div><small>{tr("任务能力")}</small><b>{scoreText(report.ability)} {tr("分")}</b></div>
        <div><small>{tr("最近检测")}</small>{timestamp(report.testedAt)}</div>
        <Link className="read-link" to={"check/"+report.id}>{tr("查看证据")}<ChevronRight size={15}/></Link></>:
        <p>{tr("这个分组还没有该型号的公开验真报告。")}</p>}
    </div>
  </section>
}
type ShareRow=Pick<CheckResult,"group"|"kind"|"id"|"model"|"service"|"score"|"scoreKind"|"ability"|"verdict"|"testedAt"|"expiresAt"|"providerName"|"domain"|"modelAlias"|"custom">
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
type ReportSource="personal"|"platform"
type PublicPage={page:number,pages:number,size:number,total:number,rows:ShareRow[]}
type ReportView={query:string,filter:string,source:ReportSource,personal:{page:number,size:number},platform:{page:number,size:number}}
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
      {row.kind==="quick"?<span className="report-quick">{tr("快测")}</span>:<VerdictTag verdict={row.verdict}/>}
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
function ReportPager({info,onChange}:{info:PublicPage,onChange:(page:number,size:number)=>void}){
  const {page,pages,size,total}=info
  const step=(next:number)=>onChange(next,size)
  return <nav className="public-report-pages" aria-label={tr("结果分页")}>
    <div>
      <span>{tr("{{from}}–{{to}} 条，共 {{total}} 条",{from:formatCount((page-1)*size+1),to:formatCount(Math.min(total,page*size)),total:formatCount(total)})}</span>
      <NativeSelect aria-label={tr("每页条数")} value={size} onChange={e=>onChange(1,Number(e.target.value))}>
        {[10,20,50,100].map(n=><option key={n} value={n}>{n} {tr("条 / 页")}</option>)}
      </NativeSelect>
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
  const [view,setView]=useState<ReportView>(()=>{
    const saved=history.state?.reports as ReportView|undefined
    if(saved?.query===r.q.trim()&&saved.personal?.page===r.num&&saved.platform&&["personal","platform"].includes(saved.source))return saved
    return {query:r.q.trim(),filter:"all",source:"personal",personal:{page:r.num,size:10},platform:{page:1,size:10}}
  })
  const {query,filter,source}=view
  const choose=(source:ReportSource)=>setView(previous=>({...previous,source}))
  useEffect(()=>{
    history.replaceState({...history.state,reports:view},"",location.href)
  },[view])
  useEffect(()=>{
    if(query===r.q.trim())return
    const timer=window.setTimeout(()=>setView(previous=>({...previous,query:r.q.trim(),personal:{...previous.personal,page:1},platform:{...previous.platform,page:1}})),250)
    return ()=>window.clearTimeout(timer)
  },[query,r.q])
  const update=(filter:string,q=r.q)=>{
    setView({...view,query:q.trim(),filter,personal:{...view.personal,page:1},platform:{...view.platform,page:1}})
    patch({q,num:1})
  }
  const request=(key:ReportSource)=>{
    const {page,size}=view[key]
    return "verification/public-reports?"+new URLSearchParams({source:key,page:String(page),size:String(size),q:query,verdict:filter})
  }
  const personal=useResource<PublicPage>(request("personal"),revision)
  const platform=useResource<PublicPage>(request("platform"),revision)
  const reports={personal,platform}
  const {item,error}=reports[source]
  const filtering=query!==r.q.trim()
  const move=(page:number,size:number)=>{
    setView(previous=>({...previous,[source]:{page,size}}))
    if(source==="personal")patch({num:page})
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
        <NativeSelect aria-label={tr("按验真结论筛选")} value={filter} onChange={e=>update(e.target.value)}>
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
export function MyReports(){
  const [page,change]=useState(1)
  const [revision,refresh]=useState(0)
  const [busy,setBusy]=useState(false)
  const {item,error}=useResource<{entries:Personal[],more:boolean}>("my-checks?page="+page,revision)
  const {go,notify}=useApp()
  async function unshare(id:string){
    if(busy)return
    setBusy(true)
    try{await post("verification/unshare",{id});refresh(n=>n+1);notify(tr("已停止分享"))}
    catch(error){notify(messageFor(error),"error")}
    finally{setBusy(false)}
  }
  useEffect(()=>{
    if(item&&!item.entries.length&&page>1)change(page-1)
  },[item,page])
  if(error)return <div className="report-status" role="alert">{error}<button className="read-link" type="button" onClick={()=>refresh(n=>n+1)}>{tr("重试")}</button></div>
  if(!item||!item.entries.length&&page>1)return <p role="status">{tr("正在读取个人检测…")}</p>
  return <>
    <p className="lab-help">{tr("个人检测报告默认永久保存，管理员可按条件清理。提前结束的报告不公开。")}</p>
    {item.entries.length?<section className="report-stream my-report-stream">{item.entries.map(c=>
      <div key={c.id} className="report-owner-row">
        <ReportSummary row={{...c,group:c.group||c.groupId||""}}/>
        {c.published?<button type="button" className="read-link" disabled={busy} onClick={()=>void unshare(c.id)}>{tr("停止分享")}</button>:<span>{tr("私密")}</span>}
      </div>
    )}</section>:<NoResults title={tr("还没有发起过验真")} description={tr("填写自己的 API 地址和模型，完成后可回看本次证据。")} action={tr("发起验真")} reset={()=>go("#/verify")}/>}
    {(page>1||item.more)&&<nav className="personal-pages" aria-label={tr("结果分页")}>
      <button type="button" disabled={page<=1||busy} onClick={()=>change(page-1)}>{tr("上一页")}</button><span>{page}</span>
      <button type="button" disabled={!item.more||busy} onClick={()=>change(page+1)}>{tr("下一页")}</button>
    </nav>}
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
      <Link className="read-link" to="about?section=identity">{tr("如何评分")}<ArrowRight size={15}/></Link></div>
    <nav className="lab-tabs" aria-label={tr("模型验真功能")}>
      {(Object.keys(tabs) as (keyof typeof tabs)[]).map(tab=><button key={tab} aria-current={r.tab===tab?"page":undefined}
        onClick={()=>{if(r.tab!==tab)patch({tab,q:"",bank:""})}}>{tabs[tab]}</button>)}
    </nav>
    {r.tab==="library"?<Library/>:r.tab==="manual"?<ManualIdentity/>:r.tab==="mine"?<MyReports/>:r.tab==="reports"?<PublicReports/>:<TestLab key={[r.tab,r.site?.id,r.group,r.probe].join("/")}/>}
  </section>
}
function ReportHistory({id}:{id:string}){
  const [page,change]=useState(1)
  const {item,error}=useResource<{entries:{id:string,testedAt:number,score:number|null,verdict:CheckResult["verdict"]}[],more:boolean}>("verification/"+encodeURIComponent(id)+"/history?page="+page)
  return <section className="history-list">
    <header><h2>{tr("历史检测报告")}</h2><span>{tr("同一分组和型号")}</span></header>
    {!item?<p>{error||tr("正在读取历史报告…")}</p>:<>
      {!item.entries.length?<p>{tr("本次之前暂无公开检测报告。")}</p>:
        item.entries.map((row,i)=><Link key={row.id} to={"check/"+row.id}>
          <time>{timestamp(row.testedAt)}{!i&&page===1&&<em>{tr("上一次")}</em>}</time>
          <strong>{tr(verdicts[row.verdict])}</strong>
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
  if(!item)return <div className="wrap page"><h1>{tr("验真报告")}</h1>{error?<NoResults title={error} description={tr("报告可能已撤下，或不属于此次会话。")} action={tr("返回模型验真")} reset={()=>go("#/verify")}/>:<p>{tr("正在加载评分证据…")}</p>}</div>
  const p=byId(item.service)
  const g=p?.groups.find(group=>group.id===item.group)
  const model=models.find(m=>m.id===item.model)
  return <section className="wrap page report-lab">
    <nav className="crumbs" aria-label={tr("当前位置")}><Link to="verify">{tr("模型验真")}</Link><ChevronRight size={13}/>
      <Link to={"verify?tab="+(item.private?"mine":"reports")}>{item.private?tr("我的检测"):tr("公开报告")}</Link><ChevronRight size={13}/>{tr("验真报告")}</nav>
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
    <ScoreBreakdown report={item}/>
    {item.custom&&p&&<SharedReports service={p.id} exclude={item.id}/>}
    {!item.private&&!item.custom&&<ReportHistory key={item.id} id={item.id}/>}
    <div className="station-end">{p&&g&&model&&<Link to={sitePath(p,g,model)}>{tr("查看服务商与分组")}<ChevronRight size={14}/></Link>}
      <Link to="about?section=identity" className="read-link">{tr("了解评测方法")}<ArrowRight size={14}/></Link></div>
  </section>
}
