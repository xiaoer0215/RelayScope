import {tr} from "./i18n"
import {useEffect,useState} from "react"
import {ArrowDown,ArrowRight,ChevronRight,ClipboardCheck} from "lucide-react"
import {get,messageFor,post,shortDateTime,timestamp} from "./api"
import {byId,models,protocols,sitePath} from "./data"
import {SampleLibrary} from "./reference-library"
import type {ReferenceLibrary} from "./fingerprint-types"
import {ManualIdentity} from "./manual-identity"
import {CertificateButton,SealResult} from "./certificate"
import {TestLab} from "./test-lab"
import {paginate} from "./catalog"
import {checkFor,recentChecks,verdicts,type CheckResult} from "./verification"
import {Rating,scoreText,ScoreBreakdown,summaryScore} from "./score"
import {Link,useApp} from "./state"
import {Pager} from "./pagination"
import {SiteMark,ModelIcon} from "./visuals"
import {NativeSelect} from "./ui/native-select"
import {CopyButton,NoResults} from "./shared"
import {SearchBox} from "./pages"
import type {FocusedService} from "./performance"

type Personal={published?:boolean,expiresAt?:number,permanent?:boolean,group?:string,custom?:boolean,kind?:CheckResult["kind"],scoreKind?:CheckResult["scoreKind"],verdict:CheckResult["verdict"],score:number|null,ability:number|null,id:string,service:string,groupId:string,model:string,line:string,testedAt:number}
export const verifyLink=(service:string,group:string,model:string)=>"verify?service="+service+"&group="+group+"&probe="+model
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
type ShareRow=Pick<CheckResult,"group"|"kind"|"id"|"model"|"service"|"score"|"scoreKind"|"ability"|"verdict"|"testedAt"|"expiresAt"|"providerName"|"domain"|"modelAlias">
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
function SharedRows({service,records}:{service?:string,records?:ShareRow[]}){
  if(!records?.length)return null
  return <section className="shared-runs">
    <header><h2>{tr("用户实测")}</h2><span>{tr("永久保存")}</span></header>
    {records.map(row=><Link key={row.id} to={"check/"+row.id}>
      <b>{!service&&(byId(row.service)?.name??row.providerName??row.domain??tr("未收录服务商"))+" · "}{models.find(m=>m.id===row.model)?.name??row.modelAlias??tr("自定义模型")}
        {row.group&&byId(row.service)&&<small> · {byId(row.service)?.groups.find(g=>g.id===row.group)?.name}（{tr("用户自选")}）</small>}</b>
      <time>{timestamp(row.testedAt)}</time>
      <strong>{row.kind==="quick"?summaryScore(row):<>{tr(verdicts[row.verdict])}<small>{summaryScore(row)}</small></>}</strong>
      <span className="read-link">{tr("查看报告")}<ChevronRight size={14}/></span>
    </Link>)}
  </section>
}
function PublicReports(){
  const {r,patch}=useApp()
  const [filter,setFilter]=useState("")
  const query=r.q.toLowerCase().trim()
  const remote=useResource<{rows:ShareRow[],total:number}>("verification/public-reports?size=100&q="+encodeURIComponent(query)+(filter?"&verdict="+filter:""))
  const shared=remote.item?.rows??[]
  const results=recentChecks().filter(c=>{
    if(c.line!==r.line||filter&&c.verdict!==filter)return false
    const p=byId(c.service)!
    const model=models.find(m=>m.id===c.model)!
    return [p.name,p.domain,model.name,model.alias,c.suite].join(" ").toLowerCase().includes(query)
  }).sort((a,b)=>b.testedAt-a.testedAt)
  const info=paginate(results,r.num,r.size)
  return <>
    <div className="lab-toolbar">
      <SearchBox placeholder={tr("搜索服务商、型号或方案")}/>
      <div className="monitor-actions">
        <NativeSelect aria-label={tr("按验真结论筛选")} value={filter} onChange={e=>{setFilter(e.target.value);patch({num:1})}}>
          <option value="">{tr("全部结论")}</option>
          {Object.entries(verdicts).map(([id,name])=><option key={id} value={id}>{tr(name)}</option>)}
        </NativeSelect>
      </div>
    </div>
    <SharedRows records={shared}/>
    {info.total?<><div className="check-list">
      <div className="check-row list-head"><span>{tr("服务商 / 分组")}</span><span>{tr("型号")}</span><span>{tr("模型验真")}</span><span>{tr("任务能力")}</span><span>{tr("检测时间")}</span><span/></div>
      {info.rows.map(c=>{
        const p=byId(c.service)!,model=models.find(m=>m.id===c.model)!
        return <Link className="check-row" key={c.id} to={"check/"+c.id}>
          <span className="list-provider"><SiteMark p={p} size={30}/><span><b>{p.name}</b><small>{p.groups.find(g=>g.id===c.group)?.name}</small></span></span>
          <span className="list-model"><ModelIcon model={model} size={16}/>{model.name}</span>
          <Rating report={c}/><span className="ability-col"><small>{tr("能力")} </small>{scoreText(c.ability)}</span>
          <time>{shortDateTime(c.testedAt)}</time><ChevronRight size={15}/>
        </Link>
      })}
    </div><Pager info={info}/></>:shared.length?null:remote.error?<p role="alert">{remote.error}</p>:!remote.item?<p>{tr("正在读取历史报告…")}</p>:<NoResults title={tr("暂无符合条件的公开报告")} reset={()=>{setFilter("");patch({q:""})}}/>}
    <p className="lab-help">{tr("按服务商、分组和型号保留最新的公开结果。个人验真不参与汇总。")}</p>
  </>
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
  if(!item)return <p>{error||tr("正在读取个人检测…")}</p>
  return <>
    <p className="lab-help">{tr("报告默认永久保存，可随时停止公开；管理员可按日期、型号和类型清理。")}</p>
    {item.entries.length?<section className="check-list mine-list">{item.entries.map(c=>
      <div key={c.id} className="personal-run">
        <Link to={"check/"+c.id}>
          <ClipboardCheck size={16}/><b>{byId(c.service)?.name??tr(c.service)}{(c.group||c.groupId)&&<small> · {byId(c.service)?.groups.find(g=>g.id===(c.group||c.groupId))?.name}</small>}</b><span>{models.find(m=>m.id===c.model)?.name??tr("自定义模型")}</span>
          <span>{c.kind==="quick"?summaryScore(c):<>{tr(verdicts[c.verdict])}<small>{summaryScore(c)}{c.ability!==null&&c.scoreKind!=="ability"&&" · "+tr("能力")+" "+scoreText(c.ability)}</small></>}</span>
          <time>{timestamp(c.testedAt)}</time><ChevronRight size={15}/>
        </Link>
        {c.published?<button className="read-link" disabled={busy} onClick={()=>void unshare(c.id)}>{tr("停止分享")}</button>:<span>{tr("私密")}</span>}
      </div>
    )}</section>:<NoResults title={tr("还没有发起过验真")} description={tr("填写自己的 API 地址和模型，完成后可回看本次证据。")} action={tr("发起验真")} reset={()=>go("#/verify")}/>}
    {(page>1||item.more)&&<nav className="personal-pages">
      <button type="button" disabled={page<=1||busy} onClick={()=>change(page-1)}>{tr("上一页")}</button><span>{page}</span>
      <button type="button" disabled={!item.more||busy} onClick={()=>change(page+1)}>{tr("下一页")}</button>
    </nav>}
  </>
}
function Library(){
  const {item,error}=useResource<ReferenceLibrary>("verification/library")
  if(error)return <p role="alert">{error}</p>
  return item?<SampleLibrary library={item}/>:<p role="status">{tr("正在读取样本库…")}</p>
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
    if(!item?.expiresAt)return
    const expiry=item.expiresAt
    let timer:number
    const schedule=()=>{
      const delay=expiry-Date.now()+30
      if(delay<=0){refresh(n=>n+1);return}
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
        <p className="report-context">{p?<Link className="read-link" to={sitePath(p)}>{p.name}<ChevronRight size={13}/></Link>:item.providerName??item.domain??tr(item.custom?"自定义接口":item.service)}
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
