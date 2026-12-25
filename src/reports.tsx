import {tr} from "./i18n"
import {useMemo,useState,useSyncExternalStore} from "react"
import {ArrowRight,ArrowUpRight,ChevronRight,Clock3,Fingerprint,Info} from "lucide-react"
import {protocols,requestPath,sitePath,formatCount,defaults,type Provider,type Group,type Model} from "./data"
import {lastApiRecord,snapshot,dateTime,end,lengths,interval,rangeLabel,onWebChange,monitorRevision} from "./health"
import {inBeijing,slotMs} from "./sample-series"
import {monitorPath,paginate,reportPath,reportResults} from "./catalog"
import {SearchBox} from "./pages"
import {Pager} from "./pagination"
import {CopyButton,NoResults} from "./shared"
import {StatusDot,useHistory} from "./monitor"
import {activeLine,mode,settings} from "./config"
import {useResource} from "./verify"
import {checkRevision} from "./verification"
import {monitorPoint} from "./grant-summary"
import type {RelatedProbeReport} from "./probe-report"
import {buttonVariants} from "./ui/button"
import {isPageHidden} from "./page-visibility"
import {stampLabel,timestamp} from "./api"
import {Link,useApp} from "./state"
import {ModelIcon,SiteMark} from "./visuals"

export function Reports(){
  const {r,patch,go}=useApp()
  const showLab=!isPageHidden("verify",settings.branding.hiddenPages)
  const filtered=!!(r.q.trim()||r.topic||r.family||r.variant||r.protocol||r.health&&r.health!=="unknown")
  const generation=useSyncExternalStore(onWebChange,()=>monitorRevision)
  const records=useMemo(()=>Array.from(reportResults(r.health==="unknown"?{...r,health:""}:r)).sort((a,b)=>b.record.time-a.record.time),[r,generation])
  const info=paginate(records,r.num,r.size)
  return <section className="wrap page reports">
    <div className="simple-head">
      <div><h1>{tr("检测报告")}</h1>
        <p>{tr("按分组和型号查看最近一次 API 检测，核对协议、模型回复和状态码。")}</p></div>
      <div className="monitor-actions"><SearchBox placeholder={tr("搜索服务商、分组、模型或工具")}/></div>
    </div>
    <div className="monitor-hints">
      <div className="health-filters" aria-label={tr("按检测结果筛选")}>
        {(["","normal","degraded","down"] as const).map(k=><button key={k} aria-pressed={(r.health==="unknown"?"":r.health)===k} onClick={()=>patch({health:k})}>{k?<StatusDot status={k}/>:tr("全部")}</button>)}
      </div>
      <span className="as-of"><Clock3 size={14}/>{formatCount(records.length)} {tr("条 ·")} {tr(stampLabel())} {snapshot}</span>
    </div>
    {info.total?<><div className="report-feed">
      <div className="report-entry feed-header"><span>{tr("服务商")}</span><span>{tr("模型")}</span><span>{tr("监测分组")}</span><span>{tr("检测结果")}</span><span>{tr("HTTP 状态")}</span><span>{tr("检测时间")}</span><span/></div>
      {info.rows.map(({p,group:g,model,record})=>
        <Link key={p.id+g.id+model.id} className="report-entry" to={reportPath({p,group:g,model})}>
          <div className="provider-name"><SiteMark p={p} size={29}/>{p.name}</div>
          <div className="report-model"><ModelIcon model={model} size={16}/>{model.name}</div>
          <span className="report-group">{g.name}</span>
          <span className={"status-text "+record.status}><i/>{tr(record.note)}</span>
          <span className="report-code">{/^\d{3}$/.test(record.code)?record.code:"—"}</span>
          <span className="report-date">{dateTime(record.time)}</span><ChevronRight size={15}/>
        </Link>)}
    </div><Pager info={info}/></>:filtered?
      <NoResults title={tr("没有匹配的检测报告")} reset={()=>patch({...defaults,health:""})}/>:
      <NoResults title={tr("近 30 天暂无分组 API 检测记录")} description={showLab?tr("这里展示服务商各分组的 API 监测结果。个人验真请前往公开报告查看。"):""}
        action={showLab?tr("公开验真报告"):tr("返回首页")} reset={()=>go(showLab?"#/verify?tab=reports":"#/")}/>}
    {!isPageHidden("status",settings.branding.hiddenPages)&&<div className="monitor-foot"><Info size={15}/><p>{tr("同一模型在不同分组中的检测结果会分别列出。打开单次报告可回看对应时段，或前往")}<Link newTab to="status">{tr("可用性监测")}</Link>{tr("查看长期表现。")}</p></div>}
  </section>
}

export function ProbeReport({p}:{p:Provider}){
  const {r,go}=useApp()
  const g=p.groups.find(group=>group.id===r.group)
  const model=g?.models.find(item=>item.id===r.probe)
  if(!g||!model)return <section className="wrap page narrow probe-page">
    <NoResults title={tr("未找到报告")} description={tr("指定的检测对象不可用")} action={tr("检测报告")} reset={()=>go("#/reports")}/>
  </section>
  return <ProbeResult p={p} g={g} model={model}/>
}

function ProbeResult({p,g,model}:{p:Provider,g:Group,model:Model}){
  const {r}=useApp()
  const [retry,refresh]=useState(0)
  const last=r.bucket===-1?lastApiRecord(p,g,model):undefined
  const period=last&&last.time<end-lengths[r.period]*interval*60000?"month":r.period
  const h=useHistory(p,g,"api",period,model)
  const index=h.buckets[r.bucket]?r.bucket:Math.max(0,h.buckets.findLastIndex(b=>b.slices.some(s=>s.status!=="unknown")))
  const samples=h.buckets[index].slices
  const offset=last?Math.max(0,samples.length-1-samples.findIndex(s=>s.time===last.time)):r.sample>=0&&r.sample<samples.length?r.sample:0
  const record=last??samples[samples.length-1-offset]??{time:h.buckets[index].start,status:"unknown" as const,note:tr("该时段无检测记录"),code:"—"}
  const protocol=protocols[g.protocol]
  const valid=record.status!=="unknown"&&(r.bucket===-1||r.bucket===index)&&(r.sample===-1||r.sample===offset)
  const showLab=valid&&!isPageHidden("verify",settings.branding.hiddenPages)
  const path=showLab?"verification/probe-report?"+new URLSearchParams({
    service:p.id,group:g.id,model:model.id,line:activeLine,slot:String(record.time-inBeijing(0))
  }):""
  const {item,error}=useResource<RelatedProbeReport>(path,checkRevision+"/"+retry)
  const report=item?.identity??item?.quick
  const sources={merchant:tr("站长授权"),operator:tr("平台探测"),supplier:tr("供应商授权"),collector:tr("采样端上报")}
  const received=valid&&/^\d{3}$/.test(record.code)
  const ok=record.status==="normal"||record.status==="degraded"
  const reason=!valid?tr("本次未采样，无法判断能否调用。"):ok?
    tr("调用成功，收到了符合协议的非空回复。"):
    !received?record.code==="超时"?tr("请求超时，未收到有效响应。"):tr(record.note):
    record.code==="200"?tr("接口返回 HTTP 200，但模型回复为空，本次调用计为失败。"):
    record.code==="429"?tr("请求被限流，没有收到模型回复。"):
    record.code==="503"?tr("服务暂时不可用，本次调用失败。"):tr("接口返回 HTTP ")+record.code+tr("，本次调用失败。")
  const details=[
    [tr("请求协议"),protocol.title],[tr("请求模型"),<bdi dir="ltr">{model.alias}</bdi>],[tr("请求路径"),<bdi dir="ltr">{requestPath(g,model)}</bdi>],
    [tr("HTTP 状态"),!received?"—":record.code],[tr("模型回复"),!valid?tr("未采样"):ok?tr("非空"):record.code==="200"?tr("内容为空"):tr("未收到")],
    [tr("采样时段"),valid?<bdi dir="ltr">{rangeLabel(record.time,record.time+slotMs)} UTC+8</bdi>:"—"]
  ] as const
  return <section className="wrap page narrow probe-page">
    <nav className="crumbs" aria-label={tr("当前位置")}><Link to="reports">{tr("检测报告")}</Link><ChevronRight/><span>{p.name} · {g.name}</span></nav>
    <div className="site-primary">
      <SiteMark p={p} size={50}/><div className="site-heading"><h1>{p.name}</h1><p>{g.name} · {model.name}</p></div>
      <div className="site-actions">
        <div className="probe-buttons">
          <CopyButton text={location.href} label={tr("复制报告链接")}/>
          {showLab&&report&&<Link data-slot="button" className={buttonVariants({className:"primary-link"})} newTab to={"check/"+report.id}>
            <Fingerprint/>{item?.identity?tr("验真报告"):tr("能力快测")}<ArrowUpRight/>
          </Link>}
        </div>
        {showLab&&<div className="related-report" role="status">
          {error?<>{error}<button type="button" className="read-link" onClick={()=>refresh(n=>n+1)}>{tr("重试")}</button></>:
            report?<><span>{report.sameRun?tr("同轮报告"):tr("最新公开报告")}</span>
              <time dateTime={new Date(report.testedAt).toISOString()}>{timestamp(report.testedAt)} <bdi dir="ltr">UTC+8</bdi></time></>:
            item?tr("暂无公开验真报告。"):tr("正在读取…")}
        </div>}
      </div>
    </div>
    <section className={"test-outcome "+(valid?record.status:"unknown")}>
      <div><StatusDot status={valid?record.status:"unknown"} prefix={tr("API 连通探测")+" · "}/>
        <span>{mode==="demo"?tr("模拟报告")+" · ":item?.source?sources[item.source]+" · ":""}{monitorPoint(activeLine)}</span></div>
      <h2>{reason}</h2>
      <p>{tr("连通探测仅检查 API 能否返回有效回复，无法判断模型身份或回答质量。")}</p>
    </section>
    <h2>{tr("请求与响应")}</h2>
    <dl>{details.map(([label,value])=><div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
    <div className="station-end">
      <Link to={sitePath(p,g,model)}>{tr("服务商与分组倍率")}<ChevronRight size={15}/></Link>
      <Link className="read-link" to={monitorPath(p,g,"api",period,index,model)+"&sample="+offset}>{tr("查看同一时段的稳定性")}<ArrowRight size={15}/></Link>
    </div>
  </section>
}
