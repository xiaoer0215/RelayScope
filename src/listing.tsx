import {BrandPrices} from "./brand-prices"
import {RecordedRates} from "./commerce-ui"
import {PriceControls} from "./price-view"
import {tr} from "./i18n"
import {WebsiteStatus,useWebsitePaused} from "./web-status"
import {settings} from "./config"
import {isPageHidden} from "./page-visibility"
import {useState} from "react"
import {ArrowRight,ChevronLeft,ChevronRight,Globe2,Layers3,Search,ShieldCheck} from "lucide-react"
import {familiesAt,planCount,ratioText,type Provider} from "./data"
import {dateLabel} from "./api"
import {paginate} from "./catalog"
import {dateTime,percent,periods,rangeLabel,type History} from "./health"
import {PeriodPicker,StatusDot,Timeline,WebsiteLegend,websiteBreakdown,bucketDetail} from "./monitor"
import {Link,useApp} from "./state"
import {ModelIcon} from "./visuals"
import {Input} from "./ui/input"
import {Button} from "./ui/button"

function PublishedPlans({p}:{p:Provider}){
  const [filter,search]=useState("")
  const [page,move]=useState(1)
  const plans=p.listing?.plans??[]
  const query=filter.trim().toLowerCase()
  const filtered=plans.filter(plan=>!query||[plan.name,...plan.models].some(v=>v.toLowerCase().includes(query)))
  const info=paginate(filtered,page,8)
  if(!plans.length)return <p className="listing-empty">{tr("尚未公布分组及倍率。")}</p>
  return <div className="published-plans">
    <div className="listing-tools">
      <span><Layers3 size={15}/>{plans.length} {tr("个公开分组")}{p.listing?.asOf?" · "+dateLabel(p.listing.asOf)+tr(" 更新"):""}</span>
      <label><Search size={14}/><Input type="search" aria-label={tr("搜索分组或型号")} placeholder={tr("搜索分组或型号")} value={filter} onChange={e=>{search(e.target.value);move(1)}}/></label>
    </div>
    <div className="listing-table" role="table" aria-label={tr("已收录分组与倍率")}>
      <div className="listing-row listing-th" role="row"><span role="columnheader">{tr("分组名称")}</span><span role="columnheader">{tr("分组倍率")}</span><span role="columnheader">{tr("已收录型号")}</span></div>
      {info.rows.map(plan=><div className="listing-row" role="row" key={plan.name}>
        <b role="cell">{plan.name}</b>
        <span role="cell" className="listing-rate"><strong>{tr(ratioText(plan.ratio))}</strong>
          <span className="plan-ratio-bar"><i data-empty={plan.ratio===null} style={{width:Math.min(100,(plan.ratio??0)*50)+"%"}}/></span>
        </span>
        <span role="cell"><RecordedRates plan={plan}/></span>
      </div>)}
    </div>
    {!info.total&&<p className="listing-empty">{tr("没有匹配的分组或型号")}</p>}
    {(info.pages>1||query)&&<footer><span>{tr("共")} {info.total} {tr("个分组")}</span>
      <Button size="icon" variant="outline" disabled={info.page===1} aria-label={tr("上一页分组")} onClick={()=>move(info.page-1)}><ChevronLeft/></Button>
      <span>{info.page} / {info.pages}</span>
      <Button size="icon" variant="outline" disabled={info.page===info.pages} aria-label={tr("下一页分组")} onClick={()=>move(info.page+1)}><ChevronRight/></Button>
    </footer>}
  </div>
}
export function ListingContent({p,web}:{p:Provider,web:History}){
  const {r,patch}=useApp()
  const paused=useWebsitePaused(p)
  const canVerify=!isPageHidden("verify",settings.branding.hiddenPages)
  const families=familiesAt(p)
  const billing=[p.listing?.billing,p.listing?.quota?tr("免费额度 ")+p.listing.quota:""].filter(Boolean).join(" · ")
  const bucket=web.buckets[r.bucket]??web.buckets.at(-1)!
  const details=[[tr("平台"),p.platform],[tr("计费方式"),billing],[tr("服务特点"),p.listing?.features?.join(" · ")]].filter(([,v])=>v)
  const check="verify?service="+p.id+(p.models[0]?"&probe="+p.models[0].id:"")
  return <>
    <section id="performance" className="listing-overview" tabIndex={-1}>
      <div className="listing-coverage">
        <h2>{tr("模型覆盖")}</h2>
        <div className="listing-models">
          {p.models.map(m=><Link key={m.id} to={"model/"+m.id}><ModelIcon model={m} size={16}/>{m.name}</Link>)}
          {families.filter(f=>!p.models.some(m=>m.brand===f.brand)).map(f=><Link key={f.brand} to={"providers?family="+f.brand}><ModelIcon model={f} size={16}/>{f.family} {tr("系列")}</Link>)}
          {!families.length&&<span>{tr("型号信息待补充")}</span>}
        </div>
        {details.length>0&&<dl>{details.map(([label,value])=><div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>}
      </div>
      <div className="listing-uptime">
        <header><h2><Globe2 size={17}/>{tr("在线率")}</h2><PeriodPicker/></header>
        <WebsiteStatus site={p} h={web}/>
        {web.coverage>0&&<p><span>{tr(periods[r.period])} · {websiteBreakdown(web)}</span><b>{tr("在线率")} {percent(web.uptime)}</b></p>}
        <Timeline large name={p.name+tr(" 官网")} history={web} onSelect={bucket=>patch({bucket,section:"checks",target:"web"})} active={r.bucket}/>
        <div className="channel-axis"><span>{dateTime(web.buckets[0].start)}</span><span>{dateTime(web.buckets.at(-1)!.end)}</span></div>
        <WebsiteLegend/>
      </div>
    </section>
    <section id="groups" className="plan-block" tabIndex={-1}>
      <header className="station-heading"><div><h2>{tr("分组与倍率")}</h2><span>{planCount(p)} {tr("个分组")}</span></div><Link newTab to="guide/ratio" className="read-link">{tr("倍率说明")}<ArrowRight size={14}/></Link></header>
      {!!p.listing?.plans.length&&<PriceControls/>}
      <PublishedPlans p={p}/>
      <BrandPrices key={p.id} p={p}/>
    </section>
    <section id="identity" className="listing-check" tabIndex={-1}>
      <div><h2><ShieldCheck size={18}/>{tr("模型验真")}</h2><p>{paused?tr("官网已连续至少 24 小时未通过在线检测，暂时无法接入或发起验真。检测恢复后将自动开放。"):canVerify?tr("暂无公开验真报告。可使用自己的接口地址和令牌发起个人验真。"):tr("暂无公开验真报告。")}</p></div>
      {canVerify&&(paused?<Button type="button" variant="outline" disabled>{tr("暂停验真")}</Button>:<Link className="primary-link" to={check}>{tr("发起验真")}<ArrowRight size={15}/></Link>)}
    </section>
    <section id="checks" className="listing-record" tabIndex={-1}>
      <header className="station-heading"><div><h2>{tr("检测记录")}</h2><span>{tr("官网 ·")} {rangeLabel(bucket.start,bucket.end)}</span></div></header>
      {bucket.coverage>0&&<p>{bucketDetail(bucket,true)} · {tr("在线率")} {percent(bucket.uptime)}</p>}
      {bucket.coverage?<div className="listing-samples">{bucket.slices.filter(s=>s.status!=="unknown").map(s=><p key={s.time}>
        <time>{dateTime(s.time)}</time><StatusDot status={s.status}/><span>{tr(s.note)}{s.latencyMs?" · "+s.latencyMs+" ms":""}</span></p>)}</div>:<p>{tr("该时段还没有在线率记录。")}</p>}
    </section>
    <section id="access" className="listing-record" tabIndex={-1}>
      <header className="station-heading"><h2>{tr("接入说明")}</h2><Link newTab to="guide" className="read-link">{tr("接入指南")}<ArrowRight size={14}/></Link></header>
      <p>{tr("使用前请向服务商核对接口域名和分组权限。")}</p>
    </section>
  </>
}
