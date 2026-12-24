import {useEffect,useRef,useState} from "react"
import {ShieldAlert} from "lucide-react"
import {tr} from "../i18n"
import type {HeatReview} from "../access"
import {useResource} from "../verify"
import {formatCount} from "../data"
import {timestamp} from "../api"
import {Button} from "../ui/button"
import {Block,Grid,useOps} from "./context"
import {opsLocation} from "./location"

const views={alerts:"待人工复核",normal:"正常站点",sanctions:"处置记录"} as const
type View=keyof typeof views
type Choice={item:HeatReview,action:"confirm"|"dismiss"|"restore"}

function Decision({choice,close,changed}:{choice:Choice,close:()=>void,changed:()=>void}){
  const {busy,save}=useOps()
  const {item,action}=choice
  const [note,write]=useState("")
  const [confirmed,setConfirmed]=useState(false)
  const heading=useRef<HTMLHeadingElement>(null)
  useEffect(()=>{heading.current?.focus()},[])
  const label=tr(action==="restore"?"撤销处置":action==="dismiss"?"排除预警":"确认刷热度")
  const effect=action==="dismiss"?tr("排除后保留原有热度，并通知站长。"):
    action==="restore"?tr("撤销最近一次处置，按有效记录重新计算热度。"):
    item.offenses?tr("确认后热度将从 {{current}} 变为 {{next}}，并公开标记为不诚信服务商。",{current:formatCount(item.heat),next:formatCount(-Math.abs(item.heat)||0)}):
    tr("首次查实仅撤销异常当日的访问热度，保留其他来源的热度。")
  return <form className="govern-form heat-decision mt-3 border-y bg-[#fafbfd]" onSubmit={async e=>{
    e.preventDefault()
    if(!confirmed||note.trim().length<8||busy)return
    const result=await save("risk/heat",{service:item.service,domain:item.domain,action,
      expectedHeat:item.heat,imposedAt:item.imposedAt,alertId:item.alertId,reason:note.trim(),confirmed:true},
      tr(action==="dismiss"?"已排除热度预警":"热度处置已更新"))
    if(result)changed()
  }}>
    <h3 className="scroll-mt-[90px] wrap-anywhere" ref={heading} tabIndex={-1}>{label} · <bdi>{item.name}</bdi> · <bdi>{item.domain}</bdi></h3>
    <p>{item.dayLabel&&<><bdi>{item.dayLabel}</bdi> · </>}{effect}</p>
    {item.imposedAt&&<p>{timestamp(item.imposedAt)} · <bdi>{item.reason}</bdi></p>}
    <label>{tr("核查依据")}<textarea required minLength={8} maxLength={450} rows={3} value={note} onChange={e=>write(e.target.value)}/></label>
    <label className="govern-toggle flex-nowrap! font-[550]"><input type="checkbox" checked={confirmed} onChange={e=>setConfirmed(e.target.checked)}/>{tr("已人工核对证据与站点归属")}</label>
    <footer className="justify-start!">
      <Button type="button" variant="outline" disabled={busy} onClick={close}>{tr("取消")}</Button>
      <Button type="submit" disabled={!confirmed||note.trim().length<8||busy}><ShieldAlert size={15}/>{label}</Button>
    </footer>
  </form>
}

export function HeatSanctions({view}:{view:View}){
  const {data,busy}=useOps()
  const [revision,reload]=useState(0)
  const [selected,select]=useState<Choice>()
  const switchView=(next:View)=>{location.hash=next==="alerts"?opsLocation("risk"):opsLocation("risk","heat",next)}
  const canRestore=data.access.role==="owner"||data.access.role==="superadmin"
  const active=view==="sanctions"&&!canRestore?"alerts":view
  const {item,error}=useResource<HeatReview[]>("ops/risk/heat?view="+active,revision)
  const refresh=()=>{select(undefined);reload(n=>n+1)}
  const alerts=active==="alerts",sanctions=active==="sanctions"
  const headers=[tr("服务商"),tr("域名"),tr("当前热度")]
  if(alerts)headers.push(tr("预警日期"),tr("三日访客"),tr("状态"),tr("操作"))
  if(sanctions)headers.push(tr("处理时间"),tr("状态"),tr("操作"))
  return <Block title={tr("热度风控")} hint={tr("访问量异常增长时提醒站长并转交人工复核，预警期间不扣热度。")} action={<Button variant="outline" disabled={busy} onClick={refresh}>{tr("刷新")}</Button>}>
    <div className="heat-views flex flex-wrap items-center gap-2 px-5 pt-3.5" role="group" aria-label={tr("热度风控")}>
      {(Object.keys(views) as View[]).filter(v=>v!=="sanctions"||canRestore).map(v=>
        <Button key={v} type="button" disabled={busy} aria-pressed={v===active} variant={v===active?"default":"outline"} onClick={()=>{select(undefined);switchView(v)}}>{tr(views[v])}</Button>)}
    </div>
    {selected&&(selected.action!=="restore"||canRestore)&&<Decision key={selected.action+selected.item.service} choice={selected} close={()=>select(undefined)} changed={refresh}/>}
    {error?<p role="alert" className="ops-inline">{error}</p>:!item?<p className="ops-inline">{tr("正在加载…")}</p>:
    <Grid key={active} items={item} terms={r=>r.name+" "+r.domain+" "+r.service} placeholder={tr("搜索名称、域名或标识")} headers={headers}
      render={r=><tr key={r.service}>
        <td className="ops-wrap"><bdi>{r.name}</bdi></td><td><bdi>{r.domain}</bdi></td><td>{formatCount(r.heat)}</td>
        {alerts&&<><td><bdi>{r.dayLabel}</bdi></td><td><bdi dir="ltr">{r.beforeYesterday} → {r.yesterday} → {r.today}</bdi></td>
          <td>{tr(r.offenses?"曾查实违规":"待人工复核")}</td>
          <td><div className="heat-review-actions flex min-w-0 flex-wrap items-center gap-x-3 gap-y-[5px] [&>button:last-child]:text-[#b63730]!"><button type="button" disabled={busy} onClick={()=>select({item:r,action:"dismiss"})}>{tr("排除预警")}</button>
            <button type="button" disabled={busy} onClick={()=>select({item:r,action:"confirm"})}>{tr("确认刷热度")}</button></div></td></>}
        {sanctions&&<><td>{r.imposedAt&&timestamp(r.imposedAt)}</td><td>{tr(r.penalty==="first"?"已撤销当日访问热度":"不诚信服务商")}</td>
          <td><button type="button" disabled={busy} onClick={()=>select({item:r,action:"restore"})}>{tr("撤销处置")}</button></td></>}
      </tr>}/>}
  </Block>
}
