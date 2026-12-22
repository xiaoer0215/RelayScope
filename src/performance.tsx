import {tr} from "./i18n"
import {WebsiteStatus} from "./web-status"
import {useId,useState,type PointerEvent} from "react"
import {Activity,ArrowDownRight,Globe2,Layers3} from "lucide-react"
import {groupModel,protocols,ratioText,type Group,type Model,type Provider} from "./data"
import {dateTime,percent,rangeLabel,type History,type Target} from "./health"
import {Legend,PeriodPicker,StatusDot,Timeline,WebsiteLegend,websiteBreakdown} from "./monitor"
import {useApp} from "./state"
import {shortStamp,stampLabel} from "./api"
import {NativeSelect} from "./ui/native-select"
import {ModelIcon} from "./visuals"

export type FocusedService={p:Provider,g:Group,model:Model}
type ChannelProps={h:History,subject:string,onOpen:(target:Target,bucket:number)=>void}

function AvailabilityPlot({h,onOpen}:ChannelProps){
  const id=useId()
  const [hot,setHot]=useState(-1)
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
  return <div className="availability-chart" aria-hidden="true" onPointerMove={e=>setHot(index(e))} onPointerLeave={()=>setHot(-1)} onClick={e=>{setHot(-1);onOpen(h.target,index(e))}}>
    {!observed.length?<span className="chart-unavailable">{tr("暂无有效样本")}</span>:<>
      <span className="chart-key">{label} · {bottom}% – 100%</span>
      <svg viewBox="0 0 1000 68" preserveAspectRatio="none" fill="none">
        <defs><linearGradient id={id} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="currentColor" stopOpacity=".19"/>
          <stop offset="1" stopColor="currentColor" stopOpacity=".015"/>
        </linearGradient></defs>
        {[10,36,62].map(y=><path key={y} d={"M0 "+y+"H1000"} stroke="#e5eaf0" strokeDasharray="5 5" vectorEffect="non-scaling-stroke"/>)}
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
      {hovered&&<><i style={{left:(hot+.5)/n*100+"%"}}/>
        <div className="chart-callout" style={{left:"clamp(98px, "+(hot+.5)/n*100+"%, 100% - 98px)"}}>
          <strong>{rangeLabel(hovered.start,hovered.end)}</strong>
          <span>{label} {percent(hovered.uptime)} · {h.target==="web"?tr("达标"):tr("成功")} {hovered.qualified}/{hovered.coverage}</span>
        </div>
      </>}
    </>}
  </div>
}

function ChannelCard({h,subject,onOpen,site}:ChannelProps&{site?:Provider}){
  const {r}=useApp()
  const api=h.target==="api"
  const Icon=api?Activity:Globe2
  const coverage=percent(h.expected?100*h.coverage/h.expected:null)
  const metrics=api?
    [[tr("可用率"),percent(h.uptime)],[tr("失败次数"),h.failed+tr(" 次")],[tr("采样覆盖"),coverage]]:
    [[tr("在线率"),percent(h.uptime)],[tr("达标 / 采样"),h.qualified+" / "+h.coverage],[tr("慢响应"),String(h.slow)],[tr("失败"),String(h.failed)]]
  const latest=h.buckets.length-1
  const active=r.target===h.target&&h.buckets[r.bucket]?r.bucket:-1
  return <article className={"channel-card "+h.target}>
    <header>
      <h3><Icon size={17}/>{api?tr("API 调用"):tr("官网连通性")}</h3>
      {!site&&<StatusDot status={h.latest.status}/>}
      <button onClick={()=>onOpen(h.target,active>=0?active:h.buckets.findLastIndex(b=>b.slices.length>0))} title={api?tr("查看")+subject+tr("检测记录"):websiteBreakdown(h)}>{h.coverage?<>{h.successful} / {h.coverage} {api?tr("次成功"):tr("次连通")}</>:tr("检测记录")} <ArrowDownRight size={14}/></button>
    </header>
    {site&&<WebsiteStatus site={site} h={h}/>}
    <dl>{metrics.map(([label,value])=><div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
    <AvailabilityPlot h={h} subject={subject} onOpen={onOpen}/>
    <Timeline active={active} history={h} name={subject} onSelect={i=>onOpen(h.target,i)}/>
    <div className="channel-axis"><span>{dateTime(h.buckets[0].start)}</span>
      {!api&&h.expected>0?<span>{tr("采样覆盖")} {coverage}</span>:h.coverage<h.expected&&<span>{h.expected-h.coverage} {tr("次缺测")}</span>}
      <span>{dateTime(h.buckets[latest].end)}</span>
    </div>
    {site&&<WebsiteLegend/>}
  </article>
}

export function Performance({p,g,model,api,web,open}:{api:History,web:History,open:ChannelProps["onOpen"]}&FocusedService){
  const {r,patch}=useApp()
  return <section className="performance-block" id="performance" tabIndex={-1} aria-label={tr("服务运行概览")}>
    <div className="performance-tools" data-snapshot={shortStamp()+" "+stampLabel()}>
      <div className="service-selectors">
        <div className="pick-service">
          <Layers3 size={15}/>
          <NativeSelect aria-label={tr("监测分组")} value={g.id} onChange={e=>{
            const next=p.groups.find(group=>group.id===e.target.value)!
            patch({group:next.id,probe:groupModel(next,model.id).id,target:"api",section:"performance"})
          }}>{p.groups.map(group=><option key={group.id} value={group.id}>{group.name} · {tr(ratioText(group.ratio))}</option>)}</NativeSelect>
        </div>
        <div className="pick-service">
          <ModelIcon model={model} size={16}/>
          <NativeSelect aria-label={tr("监测模型")} value={model.id} onChange={e=>patch({probe:e.target.value,target:"api",section:"performance"})}>
            {g.models.map(m=><option key={m.id} value={m.id}>{m.name}</option>)}
          </NativeSelect>
        </div>
        <span>{tr(protocols[g.protocol].title)}</span>
      </div>
      <div className="monitor-actions"><PeriodPicker/></div>
    </div>
    <div className="channel-comparison">
      <ChannelCard key={api.period+model.id+g.id} h={api} subject={p.name+" "+g.name+" "+model.name} onOpen={open}/>
      <ChannelCard site={p} key={p.domain} h={web} subject={p.name+tr(" 官网")} onOpen={open}/>
    </div>
    <div className="channel-note">
      <span>{tr("每格")} {r.period==="day"?1:r.period==="week"?6:24} {tr("小时 · 点选时间柱查看记录")}</span>
      <Legend/>
    </div>
  </section>
}
