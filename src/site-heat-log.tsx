import {useState} from "react"
import {ChevronLeft,ChevronRight,RefreshCw} from "lucide-react"
import {localISO} from "./api"
import {formatCount} from "./data"
import {heatSources,type HeatLog,type HeatSource} from "./heat-entries"
import {tr} from "./i18n"
import {Button} from "./ui/button"
import {Input} from "./ui/input"
import {NativeSelect} from "./ui/native-select"
import {useResource} from "./verify"

const label:Record<HeatSource,string>={
  visit:"独立访问",ratings:"星级评价",personal:"个人验真",probe_score:"站点验真",grants:"授权探测",
  monthly:"月初扣减",revoke:"撤销访问热度",freeze:"冻结热度",restore:"撤销处置",settlement:"结算调整"
}
const signed=(amount:number)=>(amount>0?"+":"")+formatCount(amount)
const tone=(amount:number)=>amount===0?"text-slate-500":amount>0?"text-emerald-700":"text-red-700"

export function SiteHeatLog({service,ops=false}:{service:string,ops?:boolean}){
  const today=localISO(Date.now()).slice(0,10)
  const [filter,apply]=useState({from:localISO(Date.now()-29*86400000).slice(0,10),to:today,source:"",page:1,size:10})
  const [revision,reload]=useState(0)
  const {from,to,source,page,size}=filter
  const query=new URLSearchParams({service,from,to,page:String(page),size:String(size)})
  if(source)query.set("source",source)
  const {item,error}=useResource<HeatLog>((ops?"ops/traffic/heat?":"account/site-heat?")+query,revision)
  return <section className="@container min-w-0 text-[13px] [overflow-wrap:anywhere]" aria-label={tr("热度明细")}>
    <form className="flex min-w-0 flex-wrap items-end gap-2.5" onSubmit={event=>{
      event.preventDefault()
      const fields=new FormData(event.currentTarget)
      apply({...filter,from:String(fields.get("from")),to:String(fields.get("to")),source:String(fields.get("source")),page:1})
      reload(n=>n+1)
    }}>
      <label className="grid min-w-0 flex-[1_1_8rem] gap-1 text-xs text-slate-600 @2xl:max-w-44">{tr("开始日期")}
        <Input type="date" className="w-full min-w-0" name="from" defaultValue={from} max={today} required/></label>
      <label className="grid min-w-0 flex-[1_1_8rem] gap-1 text-xs text-slate-600 @2xl:max-w-44">{tr("结束日期")}
        <Input type="date" className="w-full min-w-0" name="to" defaultValue={to} max={today} required/></label>
      <label className="grid min-w-0 flex-[1_1_9rem] gap-1 text-xs text-slate-600 @2xl:max-w-52">{tr("来源")}
        <NativeSelect className="w-full min-w-0" name="source" defaultValue={source}>
          <option value="">{tr("全部来源")}</option>
          {heatSources.map(key=><option key={key} value={key}>{tr(label[key])}</option>)}
        </NativeSelect></label>
      <Button type="submit" variant="outline"><RefreshCw/>{tr("查询")}</Button>
    </form>
    {!item?<p className="py-5 text-slate-600" role={error?"alert":"status"}>{error||tr("正在读取统计数据…")}</p>:<>
      <dl className="my-4 grid grid-cols-2 gap-3 rounded-[.3rem] bg-slate-50 px-3.5 py-3 tabular-nums @md:grid-cols-3">
        <div className="col-span-2 @md:col-span-1"><dt className="text-xs text-slate-600">{tr("当前热度")}{item.frozen&&<span className="ms-2 rounded-sm bg-slate-800 px-1.5 py-0.5 text-white">{tr("已冻结")}</span>}</dt>
          <dd className="mt-1 text-xl font-semibold"><bdi dir="ltr">{formatCount(item.heat)}</bdi></dd></div>
        <div><dt className="text-xs text-slate-600">{tr("区间原始访问热度")}</dt>
          <dd className="mt-1 text-xl font-semibold"><bdi dir="ltr">{formatCount(item.rawVisitHeat)}</bdi></dd></div>
        <div><dt className="text-xs text-slate-600">{tr("筛选结果净入账")}</dt>
          <dd className={"mt-1 text-xl font-semibold "+tone(item.credited)}><bdi dir="ltr">{signed(item.credited)}</bdi></dd></div>
      </dl>
      <p className="mb-2 text-xs leading-5 text-slate-500">{tr("按 UTC+8 统计。日汇总没有逐笔时间，原始访问热度未扣除风控调整。")}</p>
      <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 tabular-nums @xl:grid-cols-[1.2fr_1fr_1fr_1fr]">
        <div className="col-span-full hidden grid-cols-subgrid border-y border-slate-200 py-2 text-xs text-slate-500 @xl:grid">
          <span>{tr("时间")}</span><span>{tr("来源")}</span><span className="text-end">{tr("原始值")}</span><span className="text-end">{tr("实际入账")}</span>
        </div>
        {item.rows.map((row,i)=><div key={i} className="col-span-full grid grid-cols-subgrid items-center gap-y-0.5 border-b border-slate-100 py-2.5">
          <div className="row-start-2 text-xs text-slate-500 @xl:row-start-auto">
            <bdi dir="ltr">{row.day}{row.at!==null&&" "+new Date(row.at+28800000).toISOString().slice(11,19)}</bdi>
            {row.at===null&&<span className="ms-1.5">{tr("日汇总")}</span>}
          </div>
          <div className="font-medium text-slate-800">{tr(label[row.source])}
            {row.effectiveDay!==row.day&&<small className="block text-xs font-normal text-slate-500">{tr("计分日")} <bdi>{row.effectiveDay}</bdi></small>}
          </div>
          <div className="col-start-2 row-start-2 text-end text-xs text-slate-500 @xl:col-start-auto @xl:row-start-auto @xl:text-[13px]">
            <span className="@xl:hidden">{tr("原始值")} </span><bdi dir="ltr">{signed(row.amount)}</bdi></div>
          <div className={"col-start-2 row-start-1 text-end font-semibold @xl:col-start-auto @xl:row-start-auto "+tone(row.credited)}>
            <bdi dir="ltr">{signed(row.credited)}</bdi>{!row.credited&&!!row.amount&&<span className="ms-1.5 text-xs font-normal">{tr("未计入")}</span>}</div>
        </div>)}
      </div>
      {!item.total?<p className="py-5 text-center text-slate-500" role="status">{tr("暂无记录")}</p>:
        <div className="mt-3 flex flex-wrap items-center gap-2 text-xs text-slate-600">
          <span className="me-auto" role="status">{tr("{{from}}–{{to}} 条，共 {{total}} 条",{from:formatCount((item.page-1)*size+1),to:formatCount(Math.min(item.page*size,item.total)),total:formatCount(item.total)})}</span>
          <NativeSelect aria-label={tr("每页条数")} size="sm" value={size} onChange={e=>apply({...filter,size:Number(e.target.value),page:1})}>
            {[10,25,50,100].map(value=><option key={value} value={value}>{value} {tr("条 / 页")}</option>)}
          </NativeSelect>
          <div className="flex items-center gap-2">
            <Button type="button" variant="outline" size="icon-sm" aria-label={tr("上一页")} disabled={item.page===1} onClick={()=>apply({...filter,page:item.page-1})}><ChevronLeft className="rtl:rotate-180"/></Button>
            <bdi dir="ltr">{item.page} / {item.pages}</bdi>
            <Button type="button" variant="outline" size="icon-sm" aria-label={tr("下一页")} disabled={item.page===item.pages} onClick={()=>apply({...filter,page:item.page+1})}><ChevronRight className="rtl:rotate-180"/></Button>
          </div>
        </div>}
    </>}
  </section>
}
