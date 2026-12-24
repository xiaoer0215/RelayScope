import {tr} from "../i18n"
import {SiteHeatLog} from "../site-heat-log"
import {NativeSelect} from "../ui/native-select"
import {useState} from "react"
import {CalendarRange,ExternalLink,Flame,MousePointerClick,Users} from "lucide-react"
import {formatCount} from "../data"
import {localISO} from "../api"
import type {Traffic} from "../community"
import {useResource} from "../verify"
import {Block,Grid,useOps} from "./context"
import {Button} from "../ui/button"
import {Input} from "../ui/input"

const toDay=(n:number)=>localISO(Date.now()-n*86400000).slice(0,10)
export function TrafficPanel({compact=false}:{compact?:boolean}){
  const {data}=useOps()
  const today=toDay(0)
  const [from,start]=useState(today)
  const [to,end]=useState(today)
  const [window,setWindow]=useState({from:today,to:today})
  const [scope,pick]=useState(tr("今日"))
  const {item,error}=useResource<Traffic>("ops/traffic?from="+window.from+"&to="+window.to)
  const services=new Map(data.services.map(p=>[p.id,p]))
  const [selected,select]=useState("")
  const active=data.services.filter(site=>site.active)
  const site=services.get(selected)?.active?selected:""
  function choose(label:string,date:string){
    pick(label)
    start(date)
    end(today)
    setWindow({from:date,to:today})
  }
  const stats=item?[
    {title:tr("全站访客"),value:item.visitors,icon:Users},
    {title:tr("详情访客"),value:item.details,icon:MousePointerClick},
    {title:tr("前往官网"),value:item.outbound,icon:ExternalLink},
    {title:tr("原始访问热度"),value:item.heat,icon:Flame}
  ]:[]
  const max=Math.max(1,...(item?.days.map(d=>d.visitors)??[]))
  return <>
    <Block title={compact?tr("今日访问"):tr("访问概览")} hint={compact?undefined:(data.mode==="demo"?tr("演示库包含模拟历史访问。")+" ":"")+tr("每天零点重新统计。跨日为每日人数之和，详情与官网按各服务商分别去重。")}
      action={compact?<a className="read-link" href="#traffic">{tr("访问统计")}<ExternalLink size={14}/></a>:undefined}>
      {!compact&&<form className="ops-filter traffic-filter @max-[761px]/admin:grid @max-[761px]/admin:grid-cols-2" onSubmit={e=>{e.preventDefault();pick(tr("自定义"));setWindow({from,to})}}>
        <div className="period-picker">{[[tr("今日"),today],[tr("近 7 天"),toDay(6)],[tr("本月"),today.slice(0,8)+"01"]].map(([name,date])=>
          <button type="button" key={name} aria-pressed={name===scope} onClick={()=>choose(name,date)}>{name}</button>)}</div>
        <label><Input aria-label={tr("开始日期")} type="date" value={from} max={to} onChange={e=>start(e.target.value)} required/></label>
        <span className="traffic-until @max-[761px]/admin:hidden">{tr("至")}</span><label><Input aria-label={tr("结束日期")} type="date" value={to} min={from} max={today} onChange={e=>end(e.target.value)} required/></label>
        <Button type="submit" variant="outline"><CalendarRange/>{tr("查询")}</Button>
      </form>}
      {!item?<p className="ops-inline" role="status">{error||tr("正在读取统计数据…")}</p>:<>
        <div className="traffic-stats grid grid-cols-2 gap-y-4 py-4 @min-[761px]/admin:grid-cols-4 @min-[761px]/admin:py-6">
          {stats.map(t=><div key={t.title} className="group/stat grid min-w-0 gap-1.5 border-e px-[clamp(14px,1.6vw,30px)] last:border-e-0 @max-[761px]/admin:even:border-e-0">
            <span className="flex items-center gap-1.5 text-ops-body text-ops-muted max-[671px]:text-[12px]"><t.icon className="text-slate-500 group-last/stat:text-primary" size={15}/>{t.title}</span>
            <b className="text-[25px] tracking-[-0.5px] max-[671px]:text-[21px]">{formatCount(t.value)}</b>
          </div>)}
        </div>
        {!compact&&<p className="traffic-note mx-(--work-pad) mb-[18px] text-[12px] text-ops-muted">{item.from} {tr("至")} {item.to} {tr("· 每位访客进入同一家服务商详情或访问其官网，当天只增加 50 热度。共用网络、设备或环境可能合并计数。")}</p>}
      </>}
    </Block>
    {!compact&&item&&<>
      <Block title={tr("按服务商统计")} help={tr("只列出区间内发生过访问的站点。")}>
        <Grid items={item.services} terms={o=>[o.service,services.get(o.service)?.name,services.get(o.service)?.domain].join(" ")} placeholder={tr("查找服务商或域名")}
          headers={[tr("服务商 / 域名"),tr("详情访客"),tr("前往官网"),tr("去重访问"),tr("原始访问热度"),tr("热度明细")]} render={o=><tr key={o.service}>
            <td><b>{services.get(o.service)?.name??o.service}</b><small>{services.get(o.service)?.domain}</small></td>
            <td>{formatCount(o.details)}</td><td>{formatCount(o.outbound)}</td><td>{formatCount(o.heat/50)}</td><td>{formatCount(o.heat)}</td>
            <td>{services.get(o.service)?.active?<Button type="button" variant="outline" size="sm" onClick={()=>{
              select(o.service)
              document.getElementById("traffic-heat")?.focus()
            }}>{tr("查看明细")}</Button>:"—"}</td>
          </tr>}/>
      </Block>
      <div id="traffic-heat" tabIndex={-1} className="scroll-mt-24 outline-none">
        <Block title={tr("热度明细")} action={<NativeSelect className="min-w-0 max-w-full sm:max-w-96" aria-label={tr("选择服务商")} value={site} onChange={e=>select(e.target.value)}>
          <option value="">{tr("选择服务商")}</option>
          {active.map(row=><option key={row.id} value={row.id}>{row.name} · {row.domain}</option>)}
        </NativeSelect>}>
          {site&&<div className="p-3.5 sm:p-5"><SiteHeatLog key={site} service={site} ops/></div>}
        </Block>
      </div>
      <Block title={tr("每日明细")} help={tr("每日同一 IP、设备、环境摘要或已登录账号只计算一次。")}>
        <Grid items={[...item.days].reverse()} headers={[tr("日期"),tr("全站访客"),tr("详情访客"),tr("前往官网")]} render={o=><tr key={o.day}>
          <td>{o.day}</td><td><div className="traffic-value flex max-w-full items-center gap-3"><b className="min-w-[3em]">{formatCount(o.visitors)}</b><span className="block h-[5px] w-30 max-w-[55%] overflow-hidden rounded-xs bg-slate-100"><i className="block h-full rounded-[inherit] bg-[#f87b51]" style={{width:o.visitors/max*100+"%"}}/></span></div></td>
          <td>{formatCount(o.details)}</td><td>{formatCount(o.outbound)}</td>
        </tr>}/>
      </Block>
    </>}
  </>
}
