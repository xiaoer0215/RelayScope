import {language,tr} from "./i18n"
import {Fragment,useSyncExternalStore,useMemo,useState,useRef,type KeyboardEvent} from "react"
import { ArrowRight,ArrowUpRight,ChevronLeft,ChevronRight,Clock3,Info,Search } from "lucide-react"
import { protocols,requestPath,sitePath,type Group,type Model,type Provider } from "./data"
import {defaultPeriod,hoursPerBucket,monitorRevision,onWebChange,siteApiOverview,historyFor,overviewFor,latestFor,descriptions,periods,dateTime,rangeLabel,clock,snapshot,percent,interval,type Overview,type OverviewBucket,type Period,type Target,type Bucket,type History,type SiteApiOverview} from "./health"
import {criticalSlowWebsiteMs,slowWebsiteMs,verySlowWebsiteMs,websiteTone,type WebsiteTone} from "./sample-series"
import {stampLabel} from "./api"
import {Link,useApp} from "./state"
import {catalogResults,monitorPath,paginate} from "./catalog"
import {Pager} from "./pagination"
import {NoResults} from "./shared"
import {SiteMark} from "./visuals"
import {Button} from "./ui/button"
import {Input} from "./ui/input"
import {NativeSelect} from "./ui/native-select"
import {Table,TableHead,TableHeader,TableRow,TableCell,TableBody} from "./ui/table"

const seconds=new Intl.NumberFormat(language,{maximumFractionDigits:3})
export const websiteSeconds={
  limit:seconds.format(slowWebsiteMs/1000),
  red:seconds.format(criticalSlowWebsiteMs/1000),
  timeout:seconds.format(verySlowWebsiteMs/1000)
}
export const websiteRateNote="官网在线率为达标次数除以实际采样次数。慢响应仍算连通，但与失败一样会降低在线率。未采样的时段不计入。"
export function slowResponseNote(){
  return tr("官网已连通，但响应时间超过 {{limit}} 秒，本次未达标。",{limit:websiteSeconds.limit})
}
export function StatusDot({status,prefix=""}:{status:WebsiteTone,prefix?:string}){
  return <span className={"status-text "+status}><i/>{prefix}{tr(status==="severe"?"慢响应":descriptions[status])}</span>
}
export function Legend(){
  return <div className="history-legend">
    <StatusDot status="normal"/><StatusDot status="degraded"/><StatusDot status="down"/>
    <span className="status-text unscheduled"><i/>{tr("未采样")}</span>
  </div>
}
export function useHistory(p:Provider,g:Group|undefined,target:Target,period:Period=defaultPeriod[target],model:Model|undefined=g?.models[0]){
  const {r}=useApp()
  const generation=useSyncExternalStore(onWebChange,()=>monitorRevision)
  return useMemo(()=>historyFor(p,g,target,period,model),[p,g,target,period,model,r.line,generation])
}
export function useSiteApiOverview(p:Provider,period:Period){
  const {r}=useApp()
  const generation=useSyncExternalStore(onWebChange,()=>monitorRevision)
  return useMemo(()=>siteApiOverview(p,period),[p,period,r.line,generation])
}
export function WebsiteLegend(){
  return <div className="web-legend" aria-label={tr("官网响应时间")}>
    <span>{tr("每小时检测")}</span>
    <span className="normal"><i/>≤ {websiteSeconds.limit} s</span>
    <span className="degraded"><i/>{websiteSeconds.limit} s &lt; t &lt; {websiteSeconds.red} s</span>
    <span className="severe"><i/>{websiteSeconds.red} s ≤ t &lt; {websiteSeconds.timeout} s</span>
    <span className="down"><i/>≥ {websiteSeconds.timeout} s / {tr("异常")}</span>
    <span className="unscheduled"><i/>{tr("未采样")}</span>
  </div>
}
export function websiteBreakdown(s:Pick<Overview,"successful"|"coverage"|"qualified"|"slow"|"failed">){
  if(!s.coverage)return tr("暂无有效样本")
  return tr("连通 {{connected}}/{{total}} · 达标 {{qualified}} · 慢响应 {{slow}} · 失败 {{failed}}",{connected:s.successful,total:s.coverage,qualified:s.qualified,slow:s.slow,failed:s.failed})
}
export function bucketDetail(b:OverviewBucket,web=false){
  if(!b.expected)return tr("该时段没有安排探测")
  if(!b.coverage)return tr("该时段没有采样记录")
  const detail=web?websiteBreakdown(b):tr("成功 / 采样")+" "+b.successful+"/"+b.coverage+(b.failed?" · "+tr("失败")+" "+b.failed:"")
  return detail+(b.coverage<b.expected?" · "+tr("缺测 {{count}} 次",{count:b.expected-b.coverage}):"")+(b.latencyMs?" · "+(b.coverage>1?tr("最慢")+" ":"")+b.latencyMs+" ms":"")
}
function bucketLabel(bucket:OverviewBucket){
  if(!bucket.coverage)return bucket.expected?tr("缺测"):tr("未安排")
  if(!bucket.failed&&bucket.slow)return tr("官网响应较慢")
  return tr(descriptions[bucket.status])
}
export function Timeline({history,onSelect,name,active=-1,highlighted=-1,onHighlight}:{history:Pick<Overview,"buckets"|"target">,onSelect:(index:number)=>void,name:string,active?:number,highlighted?:number,onHighlight?:(index:number)=>void}){
  const [hover,setHover]=useState(-1)
  const [align,setAlign]=useState(50)
  const [below,setBelow]=useState(false)
  const bar=useRef<HTMLDivElement>(null)
  const {buckets}=history
  const web=history.target==="web"
  const b=buckets[hover]
  function highlight(index:number){
    setHover(index)
    onHighlight?.(index)
  }
  function focus(i:number){
    const bounds=bar.current?.getBoundingClientRect()
    if(!bounds)return
    const offset=(i+.5)/buckets.length*bounds.width
    const x=Math.min(window.innerWidth-128,Math.max(128,bounds.left+offset))
    setBelow(bounds.top<(web?146:85))
    setAlign((x-bounds.left)/bounds.width*100)
    highlight(i)
  }
  function keydown(e:KeyboardEvent<HTMLDivElement>){
    if(e.key==="Escape"){highlight(-1);return}
    if(!["ArrowLeft","ArrowRight","ArrowUp","ArrowDown","Home","End"," ","Enter"].includes(e.key))return
    e.preventDefault()
    const current=hover>=0?hover:active>=0?active:buckets.length-1
    if(e.key==="Enter"||e.key===" "){highlight(-1);onSelect(current);return}
    focus(e.key==="Home"?0:e.key==="End"?buckets.length-1:Math.max(0,Math.min(buckets.length-1,current+(e.key==="ArrowRight"||e.key==="ArrowUp"?1:-1))))
  }
  const preview=hover>=0?hover:highlighted
  const position=b?hover:active>=0?active:buckets.length-1
  const current=buckets[position]??buckets.at(-1)!
  return <div className="timeline" ref={bar}
    role="slider" aria-label={name+tr(" 历史，按方向键浏览，回车查看记录")}
    aria-valuenow={position+1} aria-valuemin={1} aria-valuemax={buckets.length}
    aria-valuetext={rangeLabel(current.start,current.end)+" "+bucketLabel(current)+" "+bucketDetail(current,web)}
    tabIndex={0} onPointerLeave={()=>highlight(-1)} onKeyDown={keydown}
    onFocus={e=>{if(e.currentTarget.matches(":focus-visible"))focus(position)}} onBlur={()=>highlight(-1)}>
    {buckets.map((t,i)=><span key={t.start} className={(web?websiteTone(t):t.status)+(i===active?" active":"")+(i===preview?" hovered":"")}
      data-schedule={t.coverage?undefined:t.expected?"missed":"unscheduled"}
      data-segment={i} onPointerEnter={e=>{if(e.pointerType!=="touch")focus(i)}} onClick={()=>{highlight(-1);onSelect(i)}}><i/></span>)}
    {buckets.some(t=>t.coverage>0)&&<span aria-hidden="true" className="timeline-sheen" style={{maskSize:100/buckets.length+"% 100%"}}/>}
    {b&&<div className={"segment-tip"+(below?" below":"")} style={{left:align+"%"}} role="tooltip">
      <strong>{rangeLabel(b.start,b.end)} · {bucketLabel(b)}</strong><span>{bucketDetail(b,web)}</span>
      {web&&b.coverage>0&&<div>{tr("在线率")} {percent(b.uptime)} · {tr("达标 / 采样")} {b.qualified}/{b.coverage}</div>}
    </div>}
  </div>
}
export function PeriodPicker({includeDay=true,paired=false}:{includeDay?:boolean,paired?:boolean}){
  const {r,patch}=useApp()
  const automatic=paired&&!r.fixedPeriod
  return <div role="group" className="period-picker" aria-label={tr("时间范围")}>
    {paired&&<button aria-pressed={automatic} onClick={()=>patch({fixedPeriod:false,bucket:-1})}>{tr("默认")}</button>}
    {(Object.entries(periods) as [Period,string][]).filter(([key])=>includeDay||key!=="day").map(([k,v])=><button key={k} aria-pressed={!automatic&&r.period===k} onClick={()=>patch({period:k,bucket:-1})}>{tr(v)}</button>)}
  </div>
}
export function Monitor(){
  const {r,patch,go}=useApp()
  const generation=useSyncExternalStore(onWebChange,()=>monitorRevision)
  const results=useMemo(()=>catalogResults({...r,health:"",metric:""}).map(item=>({
    ...item,status:latestFor(item.p,item.group,r.target,item.model).status
  })),[r,generation])
  const shown=results.filter(item=>!r.health||item.status===r.health)
  const info=paginate(shown,r.num,r.size)
  const visible=useMemo(()=>info.rows.map(item=>({...item,h:overviewFor(item.p,item.group,r.target,r.period,item.model)})),[r,results])
  const isApi=r.target==="api"
  const countLabel=isApi?tr("成功 / 采样"):tr("达标 / 采样")
  const rateLabel=tr(isApi?"可用率":"在线率")
  return <section className="wrap page monitor">
    <div className="simple-head">
      <div><h1>{tr("可用性监测")}</h1><p>{tr("区分官网访问与 API 调用，查看最近一次结果和历史波动。")}</p></div>
      <div className="monitor-actions shrink-0"><PeriodPicker/></div>
    </div>
    <div className="monitor-filters">
      <div className="target-picker">{(["api","web"] as const).map(k=><button key={k} aria-pressed={k===r.target} onClick={()=>patch({target:k,health:""})}>{k==="api"?tr("API 调用"):tr("在线率")}</button>)}</div>
      <div className="search-box"><Search size={16}/><Input type="search" value={r.q} maxLength={70} aria-label={tr("搜索服务商或监测模型")} placeholder={tr("搜索服务商或模型")} onChange={e=>patch({q:e.target.value})}/></div>
    </div>
    <div className="monitor-hints">
      <div className="health-filters">
        {(["","normal","degraded","down","unknown"] as const).map(k=> <button key={k} aria-pressed={r.health===k} onClick={()=>patch({health:k})}>{k?<StatusDot status={k}/>:tr("全部")} <b>{results.filter(x=>!k||x.status===k).length}</b></button>)}
      </div>
      <span className="as-of"><Clock3 size={14}/>{tr(stampLabel())} {snapshot}</span>
    </div>
    {isApi?<Legend/>:<WebsiteLegend/>}
    {shown.length?<div className="monitor-table">
      <div className="monitor-head"><span>{tr("服务商")}</span><span>{isApi?tr("监测分组 / 模型"):tr("官网状态")}</span><span>{tr("最近一次")}</span><span>{tr("检测记录")} · {tr(periods[r.period])}</span><span>{rateLabel}</span><span>{countLabel}</span></div>
      {visible.map(item=>{
        const {p,group:g,model,h}=item,range=r.fixedPeriod?r.period:undefined,path=monitorPath(p,g,r.target,range,-1,model)
        return <div key={p.id} className="monitor-line">
          <Link to={sitePath(p,g,model)+(g&&!isApi?"&target=web":"")+(range?"&period="+range:"")} className="provider-name"><SiteMark p={p}/>{p.name}</Link>
          <span className="subject">{isApi?g&&model?<>{g.name}<small>{model.name}</small></>:tr("暂无监测分组"):p.simulated?tr("样例官网未配置"):tr("在线率")}</span>
          <Link className="last" to={path}><StatusDot status={isApi?h.latest.status:websiteTone(h.latest)}/></Link>
          <Timeline key={r.period+r.target+model?.id+g?.id} history={h} name={p.name+" "+(isApi?"API":tr("官网"))} onSelect={i=>go("#/"+monitorPath(p,g,r.target,range,i,model))}/>
          <span className="rate" title={isApi?undefined:websiteBreakdown(h)}><small>{rateLabel} </small>{percent(h.uptime)}</span>
          <span className="coverage" title={isApi?undefined:websiteBreakdown(h)}><small>{countLabel} </small>{h.qualified} / {h.coverage}</span>
          <Link className="channel-more" to={path} aria-label={tr("打开 ")+p.name+tr(" 监测记录")}><ChevronRight/></Link>
        </div>
      })}
    </div>:<NoResults title={tr("没有匹配的监测记录")} reset={()=>patch({q:"",health:""})}/>}
    <Pager info={info}/>
    <div className="monitor-foot"><Info size={16}/><p>
      {tr("每格 {{hours}} 小时，从左到右依次为较早至最近的记录。",{hours:hoursPerBucket(r.period)})}{" "}
      {isApi?tr("默认显示各站首个分组的首个模型。搜索可切换匹配的模型，其他分组可在服务商页查看。"):tr(websiteRateNote)}{" "}
      <Link newTab to="about">{tr("监测说明")}</Link>
    </p></div>
  </section>
}
function SampleList({bucket,p,g,model,index}: {bucket:Bucket,p:Provider,g:Group,model:Model,index:number}){
  const {r,patch}=useApp()
  const web=r.target==="web"
  const [offset,setOffset]=useState(0)
  const selected=r.sample>=0&&r.sample<bucket.slices.length?r.sample:-1
  const page=selected===-1?offset:Math.floor(selected/12)
  const slice=[...bucket.slices].reverse().slice(page*12,(page+1)*12)
  const total=Math.ceil(bucket.slices.length/12)
  function changePage(next:number){
    setOffset(next)
    patch({sample:-1,num:r.num})
  }
  return <div className="records">
    <div className="section-head"><h2>{tr("探测明细")}</h2>
      {total>1&&<div className="pagination"><Button aria-label={tr("上一页")} variant="outline" size="icon-sm" disabled={!page} onClick={()=>changePage(page-1)}><ChevronLeft/></Button>
        <span>{page+1} / {total}</span><Button aria-label={tr("下一页")} variant="outline" size="icon-sm" disabled={page+1===total} onClick={()=>changePage(page+1)}><ChevronRight/></Button></div>}
    </div>
    {!slice.length&&<p className="empty-line">{tr("当前时段没有安排探测。")}</p>}
    <Table aria-label={tr("探测明细")}>
      <TableHeader><TableRow><TableHead>{tr("时间")}</TableHead><TableHead>{tr("结果")}</TableHead><TableHead>HTTP</TableHead></TableRow></TableHeader>
      <TableBody>{slice.map((s,i)=>{
        const id=page*12+i
        const open=selected===id
        const missing=s.status==="unknown"
        const failed=s.status==="down"
        const result=missing?tr(web?"这一时刻没有采样，已从在线率的分母中排除。":"这一时刻没有采样，已从可用率的分母中排除。"):
          !/^\d{3}$/.test(s.code)&&s.code!=="超时"?tr(s.note):
          s.code==="超时"||web&&Number(s.latencyMs)>=verySlowWebsiteMs?tr("没有在规定时间内收到响应。"):
          web&&s.status==="degraded"?slowResponseNote():
          web&&failed&&Number(s.code)>=300?tr("官网返回 HTTP {{code}}，未获取到页面内容。",{code:s.code}):
          s.code==="503"?tr("服务暂时不可用，本次请求失败。"):
          s.code==="429"?tr("请求受到限流，本次调用没有返回模型回复。"):
          failed?(s.code==="200"?tr("没有收到有效内容，计为失败。"):tr("接口返回 HTTP {{code}}，计为失败。",{code:s.code})):
          web?tr("收到页面内容，官网可以访问。"):tr("收到符合协议的非空回复。")
        return <Fragment key={s.time}>
          <TableRow className="sample-row" data-state={open?"selected":undefined}>
            <TableCell><button type="button" aria-expanded={open} aria-label={dateTime(s.time)+tr(" 采样详情")}
              onClick={()=>{setOffset(page);patch({sample:open?-1:id,section:"checks",num:r.num})}}>
              <ChevronRight size={13}/>{r.period==="day"?clock(s.time):dateTime(s.time)}
            </button></TableCell>
            <TableCell><span className={"status-text "+(web?websiteTone(s):s.status)}><i/>{tr(s.note)}{web&&s.latencyMs?" · "+s.latencyMs+" ms":""}</span></TableCell>
            <TableCell>{/^\d{3}$/.test(s.code)?s.code:"—"}</TableCell>
          </TableRow>
          {open&&<TableRow className="sample-detail"><TableCell colSpan={3}>
            <strong>{dateTime(s.time)} · {web?(p.simulated?tr("样例官网未配置"):tr("在线率")):tr(protocols[g.protocol].title)+" · "+model.alias}</strong>
            {!web&&<Link className="read-link evidence-link" to={"report/"+p.id+"?group="+g.id+"&probe="+model.id+"&period="+r.period+"&hour="+index+"&sample="+id}>{tr("查看检测报告")}<ArrowUpRight size={13}/></Link>}
            {!web&&<code className="probe-endpoint">{requestPath(g,model)}</code>}<p>{result}</p>
          </TableCell></TableRow>}
        </Fragment>
      })}</TableBody>
    </Table>
  </div>
}
function RouteRecords({api,index}:{api:SiteApiOverview,index:number}){
  const {r,patch}=useApp()
  const routes=api.routes.filter(row=>row.buckets[index].expected>0)
    .sort((a,b)=>b.buckets[index].failed-a.buckets[index].failed||b.buckets[index].coverage-a.buckets[index].coverage)
  const info=paginate(routes,r.num,12)
  if(!routes.length)return <p className="empty-line">{tr("当前时段没有安排探测。")}</p>
  return <div className="records rounded-b-md border border-t-0 border-[var(--line)] p-3 sm:p-5">
    <Table aria-label={tr("监测分组 / 模型")}>
      <TableHeader><TableRow>
        <TableHead>{tr("监测分组 / 模型")}</TableHead><TableHead>{tr("成功 / 采样")}</TableHead>
        <TableHead>{tr("可用率")}</TableHead><TableHead>{tr("探测明细")}</TableHead>
      </TableRow></TableHeader>
      <TableBody>{info.rows.map(({group,model,buckets})=>{
        const b=buckets[index]
        return <TableRow className="sample-row" key={group.id+"/"+model.id}>
          <TableCell className="min-w-32 whitespace-normal [overflow-wrap:anywhere]">{group.name}<small className="block text-[var(--soft)]">{model.name}</small></TableCell>
          <TableCell title={bucketDetail(b)}>{b.successful} / {b.coverage}</TableCell>
          <TableCell><span className={"status-text "+b.status}><i/>{percent(b.uptime)}</span></TableCell>
          <TableCell><button type="button" className="ms-auto" aria-label={group.name+" · "+model.name+" · "+tr("探测明细")}
            onClick={()=>patch({group:group.id,probe:model.id,bucket:index,section:"checks"})}>{tr("查看")}<ChevronRight size={13}/></button></TableCell>
        </TableRow>
      })}</TableBody>
    </Table>
    {info.pages>1&&<div className="pagination mt-3 flex items-center justify-end gap-2">
      <Button variant="outline" size="icon-sm" aria-label={tr("上一页")} disabled={info.page===1} onClick={()=>patch({num:info.page-1})}><ChevronLeft/></Button>
      <span>{info.page} / {info.pages}</span>
      <Button variant="outline" size="icon-sm" aria-label={tr("下一页")} disabled={info.page===info.pages} onClick={()=>patch({num:info.page+1})}><ChevronRight/></Button>
    </div>}
  </div>
}
export function Evidence({p,g,model,h}:{p:Provider,g:Group,model:Model,h:History|SiteApiOverview}){
  const {r,patch}=useApp()
  const web=r.target==="web"
  const active=h.buckets[r.bucket]?r.bucket:Math.max(0,h.buckets.findLastIndex(b=>b.expected>0))
  const selected=h.buckets[active]
  const incidents=useRef<HTMLDivElement>(null)
  const events=paginate("events" in h?h.events:[],r.num,6)
  const move=(num:number)=>{
    patch({num,section:"checks"})
    requestAnimationFrame(()=>{
      incidents.current?.focus({preventScroll:true})
      incidents.current?.scrollIntoView({block:"nearest"})
    })
  }
  return <section id="checks" className="evidence-block" tabIndex={-1}>
    <header className="station-heading">
      <div><h2>{tr("检测记录")}</h2><span>{web?(p.simulated?tr("样例官网未配置"):tr("在线率")):"routes" in h?tr("全部分组")+" · "+tr("全部模型"):g.name+" · "+model.name} · {tr("近")} {tr(periods[r.period])}</span></div>
      <div className="source-switch" role="group" aria-label={tr("检测记录类型")}>
        {!web&&"events" in h&&<button type="button" onClick={()=>patch({group:"",probe:"",section:"checks",bucket:active})}>{tr("全部分组")}</button>}
        {(["api","web"] as const).map(k=><button key={k} aria-pressed={k===r.target} onClick={()=>patch({target:k,section:"checks"})}>{k==="api"?tr("API 调用"):tr("在线率")}</button>)}
      </div>
    </header>
    <div className="chosen-time" aria-live="polite">
      <div>
        <div className="time-picker">
          <Button variant="outline" size="icon-sm" aria-label={tr("上一时段")} disabled={active===0} onClick={()=>patch({bucket:active-1,section:"checks"})}><ChevronLeft/></Button>
          <NativeSelect aria-label={tr("查看时段")} value={active} onChange={e=>patch({bucket:Number(e.target.value),section:"checks"})}>
            {h.buckets.map((b,i)=><option key={i} value={i}>{rangeLabel(b.start,b.end)}</option>)}
          </NativeSelect>
          <Button variant="outline" size="icon-sm" aria-label={tr("下一时段")} disabled={active===h.buckets.length-1} onClick={()=>patch({bucket:active+1,section:"checks"})}><ChevronRight/></Button>
        </div>
        {selected.coverage?<StatusDot status={web?websiteTone(selected):selected.status}/>:<span className={"status-text "+(selected.expected?"missed":"unscheduled")}><i/>{bucketLabel(selected)}</span>}
      </div>
      <span>{bucketDetail(selected,web)}{web&&selected.coverage>0&&<> · {tr("在线率")} {percent(selected.uptime)}</>}</span>
    </div>
    {"routes" in h?<RouteRecords api={h} index={active}/>:<div className="report-grid">
      <SampleList bucket={h.buckets[active]} index={active} p={p} g={g} model={model} key={selected.start+"-"+r.period+"-"+g.id+"-"+r.target+"-"+model.id}/>
      <div className="incidents" ref={incidents} tabIndex={-1}>
        <div className="section-head"><h2>{tr("异常与缺测")} <span>{h.events.length}</span></h2></div>
        {h.events.length===0?<p>{tr("此时间段未记录异常。")}</p>:events.rows.map(list=>{
          const start=list[0],finish=list.at(-1)!.time+60000*interval
          const i=h.buckets.findIndex(b=>start.time>=b.start&&start.time<b.end)
          const steps=h.buckets[i].slices
          const sample=steps.length-steps.indexOf(start)-1
          return <button key={start.time} onClick={()=>{
            patch({bucket:i,sample,section:"checks",num:events.page})
            requestAnimationFrame(()=>{
              const event=document.querySelector<HTMLButtonElement>(".sample-row button[aria-expanded=true]")
              event?.focus({preventScroll:true})
              event?.scrollIntoView({block:"center"})
            })
          }}>
            <div><span className={"status-text "+(web?websiteTone(start):start.status)}><i/>{tr(start.note)}</span><span>{list.length} {tr("次")}</span></div>
            <div>{rangeLabel(start.time,finish)}<ArrowRight size={15}/></div>
          </button>
        })}
        {events.pages>1&&<nav className="incident-pages mt-3 flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--soft)]" aria-label={tr("异常与缺测")+" · "+tr("结果分页")}>
          <span role="status">{tr("{{from}}–{{to}} 条，共 {{total}} 条",{from:events.first+1,to:events.first+events.rows.length,total:events.total})}</span>
          <div className="flex items-center gap-2">
            <Button variant="outline" size="icon-sm" aria-label={tr("上一页")} disabled={events.page===1} onClick={()=>move(events.page-1)}><ChevronLeft/></Button>
            <span>{events.page} / {events.pages}</span>
            <Button variant="outline" size="icon-sm" aria-label={tr("下一页")} disabled={events.page===events.pages} onClick={()=>move(events.page+1)}><ChevronRight/></Button>
          </div>
        </nav>}
        <div className="monitor-foot"><Info size={15}/><p>{web?tr(websiteRateNote):<>{tr("有效采样只计算有结果的请求。")} {tr("检测限于以上模型和分组，接口回复为空计为失败。")}</>} <Link newTab className="inline-block max-w-full" to="about">{tr("如何统计")}</Link></p></div>
      </div>
    </div>}
  </section>
}
