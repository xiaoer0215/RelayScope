import {tr} from "./i18n"
import {useWebsiteReading,websiteReadingNote} from "./web-status"
import {useEffect,useId,useState,type PointerEvent} from "react"
import {Activity,ChevronDown,Clock3,Globe2,Info} from "lucide-react"
import type {Group,Model,Provider} from "./data"
import {dateTime,hoursPerBucket,periods,percent,rangeLabel,type History,type SiteApiOverview,type Target} from "./health"
import {Legend,PeriodPicker,StatusDot,Timeline,websiteBreakdown,WebsiteLegend,websiteRateNote} from "./monitor"
import {useApp} from "./state"
import {inBeijing,websiteTone,type WebsiteTone} from "./sample-series"
import {activeLine} from "./config"
import {monitorPoint} from "./grant-summary"
import {Card} from "./ui/card"
import {Popover,PopoverContent,PopoverTitle,PopoverTrigger} from "./ui/popover"

export type FocusedService={p:Provider,g:Group,model:Model}
type ChannelProps={h:History|SiteApiOverview,subject:string,onOpen:(target:Target,bucket:number)=>void}

function AvailabilityPlot({h,onOpen,active,highlighted,onHighlight}:ChannelProps&{
  active:number,highlighted:number,onHighlight:(index:number)=>void
}){
  const id=useId()
  const [hot,setHot]=useState(-1)
  const preview=(i:number)=>{
    if(i===hot)return
    setHot(i)
    onHighlight(i)
  }
  const n=h.buckets.length
  const values=h.buckets.map(b=>b.uptime)
  const observed=values.filter((v):v is number=>v!==null)
  const label=tr(h.target==="web"?"在线率":"可用率")
  const top=100
  const bottom=Math.max(0,Math.min(95,Math.floor(Math.min(...observed)/5)*5))
  const series:{x:number,y:number}[][]=[]
  values.forEach((v,i)=>{
    if(v===null)return
    if(i===0||values[i-1]===null)series.push([])
    series.at(-1)!.push({x:(i+.5)*1000/n,y:64-(v-bottom)/(top-bottom)*60})
  })
  const hovered=h.buckets[hot]
  const index=(e:PointerEvent<HTMLDivElement>|React.MouseEvent<HTMLDivElement>)=>{
    const rect=e.currentTarget.getBoundingClientRect()
    return Math.min(n-1,Math.max(0,Math.floor((e.clientX-rect.left)*n/rect.width)))
  }
  return <div className="availability-chart" aria-hidden="true" onPointerMove={e=>preview(index(e))} onPointerLeave={()=>preview(-1)} onClick={e=>{preview(-1);onOpen(h.target,index(e))}}>
    {!observed.length?<span className="chart-unavailable">{tr("暂无有效样本")}</span>:<>
      <span className="chart-key">{label} · {bottom}% – 100%</span>
      <svg viewBox="0 0 1000 68" preserveAspectRatio="none" fill="none">
        <defs><linearGradient id={id} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="currentColor" stopOpacity=".12"/>
          <stop offset="1" stopColor="currentColor" stopOpacity="0"/>
        </linearGradient></defs>
        {[10,36,62].map(y=><path key={y} d={"M0 "+y+"H1000"} stroke="var(--stroke)" strokeDasharray="5 5" vectorEffect="non-scaling-stroke"/>)}
        {series.map((segment,i)=>{
          const first=segment[0],last=segment.at(-1)!
          const points=segment.map(pt=>pt.x+","+pt.y).join(" ")
          const left=first.x-500/n
          const right=last.x+500/n
          const line=left+","+first.y+" "+points+" "+right+","+last.y
          return <g key={i}>
            <polygon points={line+" "+right+",68 "+left+",68"} fill={"url(#"+id+")"}/>
            <polyline points={line} stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke"/>
          </g>
        })}
      </svg>
      {[active,highlighted].map((index,slot)=>{
        const value=values[index]
        if(value==null||slot===1&&index===active)return null
        return <span className="plot-point" key={slot} data-selected={slot===0}
          style={{left:(index+.5)/n*100+"%",bottom:"calc((100% - 12px) * "+(4+(value-bottom)/(top-bottom)*60)/68+")"}}/>
      })}
      {hovered&&<><i style={{left:(hot+.5)/n*100+"%"}}/>
        <div className="chart-callout" dir="auto" style={{left:"clamp(min(50%,102px), "+(hot+.5)/n*100+"%, max(50%,100% - 102px))"}}>
          <strong>{rangeLabel(hovered.start,hovered.end)}</strong>
          <span>{label} {percent(hovered.uptime)} · {h.target==="web"?tr("达标"):tr("成功")} {hovered.qualified}/{hovered.coverage}</span>
        </div>
      </>}
    </>}
  </div>
}

function ChannelCard({h,subject,onOpen,status}:ChannelProps&{
  status:WebsiteTone
}){
  const {r}=useApp()
  const [highlight,preview]=useState(-1)
  const api=h.target==="api"
  const Icon=api?Activity:Globe2
  const title=api?tr("API 调用"):tr("在线率")
  const missed=h.expected-h.coverage
  const coverage=percent(h.expected?100*h.coverage/h.expected:null)
  const metrics=[
    [api?tr("成功 / 采样"):tr("达标 / 采样"),h.coverage?h.qualified+" / "+h.coverage:"—",!api&&h.coverage?tr("慢响应")+" "+h.slow:""],
    [tr("失败"),h.coverage?String(h.failed):"—",""],
    [tr("采样覆盖"),coverage,missed>0?tr("缺测 {{count}} 次",{count:missed}):""]
  ]
  const latest=h.buckets.length-1
  const active=h.buckets[r.bucket]&&r.target===h.target?r.bucket:-1
  return <article className={"channel-card min-w-0 "+h.target}>
    <header className="channel-head flex flex-wrap items-center justify-between">
      <div className="channel-label">
        <span className="channel-icon"><Icon size={17} aria-hidden="true"/></span>
        <h3 title={api?undefined:tr(websiteRateNote)}>{title}</h3>
        <StatusDot status={status}/>
      </div>
      <span className="channel-period">{tr("近")} {tr(periods[h.period])} · {tr("每格 {{hours}} 小时",{hours:hoursPerBucket(h.period)})}</span>
    </header>
    <div className="channel-visual grid min-w-0 items-center">
      <div className="channel-kpi">
        <span>{tr(api?"可用率":"在线率")}</span>
        <strong data-level={h.uptime===null?"empty":h.uptime===100?"complete":h.uptime===0?"none":"partial"}><bdi dir="ltr">{percent(h.uptime)}</bdi></strong>
      </div>
      <div className="channel-signal min-w-0">
        <div className="channel-plot">
          <AvailabilityPlot h={h} subject={subject} onOpen={onOpen} active={active} highlighted={highlight} onHighlight={preview}/>
        </div>
        <div className="channel-history">
          <Timeline active={active} highlighted={highlight} history={h} name={subject}
            onHighlight={preview} onSelect={i=>onOpen(h.target,i)}/>
        </div>
        <div className="channel-axis"><span>{dateTime(h.buckets[0].start)}</span><span>{dateTime(h.buckets[latest].end)}</span></div>
      </div>
    </div>
    <dl className="grid grid-cols-3">{metrics.map(([label,value,note])=><div key={label}><dt>{label}</dt><dd><bdi dir="ltr">{value}</bdi>{note&&<small>{note}</small>}</dd></div>)}</dl>
  </article>
}

export function Performance({p,api,web,open}:{p:Provider,api:SiteApiOverview,web:History,open:ChannelProps["onOpen"]}){
  const [media]=useState(()=>window.matchMedia("(max-width:680px)"))
  const [compact,setCompact]=useState(media.matches)
  useEffect(()=>{
    const resize=()=>setCompact(media.matches)
    media.addEventListener("change",resize)
    return ()=>media.removeEventListener("change",resize)
  },[media])
  const {reading,checkedAt}=useWebsiteReading(p,web)
  const shared={onOpen:open}
  return <section className="performance-block" id="performance" tabIndex={-1} aria-label={tr("服务运行概览")}>
    <div className="performance-tools">
      <h2 className="text-base font-semibold">{tr("运行概览")} <span className="ms-1 text-xs font-normal text-[var(--soft)] max-[480px]:sr-only">{tr("全部分组")} · {tr("全部模型")}</span></h2>
      <div className="monitor-actions"><PeriodPicker paired/></div>
    </div>
    <Card className="channel-comparison overflow-visible rounded-md py-0 ring-0">
      <ChannelCard {...shared} key={api.period+p.id} h={api} status={api.status} subject={p.name+" "+tr("API 调用")+" · "+tr("全部分组")}/>
      <ChannelCard {...shared} key={web.period+p.domain} h={web} status={websiteTone(reading)} subject={p.name+tr(" 官网")}/>
      {compact&&<>
        <div className="channel-note">
          <Legend/>
          <Popover>
            <PopoverTrigger className="grid size-7 shrink-0 place-items-center rounded-sm" aria-label={tr("采样说明")}><Info size={14}/></PopoverTrigger>
            <PopoverContent align="end" collisionPadding={12} className="channel-help max-h-[var(--available-height)] w-80 max-w-[calc(100vw-1.5rem)] overflow-y-auto p-4 text-xs leading-relaxed">
              <PopoverTitle className="text-sm">{tr("采样说明")}</PopoverTitle>
              <p>{tr("API 可用率为成功次数除以有效采样次数。缺测只影响覆盖率，API 返回 HTTP 200 但回复为空也计为失败。")}</p>
              <p>{tr(websiteRateNote)}</p><WebsiteLegend/>
              <p>{tr("采样覆盖是实际采样次数占计划次数的比例。浅蓝柱表示未采样，点选可区分缺测和未安排探测。")}</p>
            </PopoverContent>
          </Popover>
        </div>
        {reading.status!=="unknown"&&<details className="channel-latest">
          <summary className="flex cursor-pointer flex-wrap items-center gap-1.5">
            <Clock3 size={14}/><span>{tr("最近官网检测")}</span><b className={websiteTone(reading)}>{tr(reading.note)}</b>
            <span className="ms-auto inline-flex shrink-0 items-center gap-1">
              <time dateTime={new Date(checkedAt).toISOString()}>{dateTime(inBeijing(checkedAt))}</time><ChevronDown size={14}/>
            </span>
          </summary>
          <div>
            <p><bdi>{monitorPoint(activeLine)}</bdi> · <bdi>UTC+8</bdi>
              {/^[0-9]{3}$/.test(reading.code)&&<> · HTTP {reading.code}</>}
              {reading.latencyMs&&<> · <bdi>{reading.latencyMs} ms</bdi></>}</p>
            <p>{websiteReadingNote(reading)}</p>
            <p>{websiteBreakdown(web)}</p>
          </div>
        </details>}
      </>}
    </Card>
    {!compact&&<div className="channel-note"><Legend/></div>}
  </section>
}
