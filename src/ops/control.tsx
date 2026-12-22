import {tr} from "../i18n"
import {useEffect,useRef,useState} from "react"
import {ArrowRight,Search,ShieldCheck} from "lucide-react"
import {get,messageFor,post,timestamp} from "../api"
import {verdicts,type CheckResult,type CheckBrief} from "../verification"
import {Rating,ScoreBreakdown,VerificationEligibility,originLabel,scoreText} from "../score"
import {Block,Grid,EditActions,Flag,useOps,type RemotePage} from "./context"
import {Button} from "../ui/button"
import {Input} from "../ui/input"
import {NativeSelect} from "../ui/native-select"
import type {Weights} from "../config"

export function ReviewChecks(){
 const {data,save,busy}=useOps()
 const [query,setQuery]=useState({scope:"all",verdict:"all",q:"",page:1,size:25})
 const [search,setSearch]=useState("")
 const [results,setResults]=useState<RemotePage&{rows:CheckBrief[]}>()
 const [loading,wait]=useState(true)
 const [revision,refresh]=useState(0)
 const anchor=useRef<HTMLDivElement>(null)
 const [report,open]=useState<CheckResult>()
 const [error,show]=useState("")
 const [cleanup,setCleanup]=useState({model:"",kind:"",from:"",to:"",limit:"100",dedupe:false})
 const [cleanupPreview,setCleanupPreview]=useState<{previewId:string,expiresAt:number,total:number,rows:CheckBrief[]}>()
 const [cleanupBusy,setCleanupBusy]=useState(false)
 const previewCleanup=async()=>{
   setCleanupBusy(true);show("")
   try{const result=await post<typeof cleanupPreview>("ops/checks/cleanup/preview",{model:cleanup.model||undefined,kind:cleanup.kind||undefined,from:cleanup.from||undefined,to:cleanup.to||undefined,limit:Number(cleanup.limit)||100,dedupe:cleanup.dedupe});setCleanupPreview(result)}catch(e){show(messageFor(e))}finally{setCleanupBusy(false)}
 }
 const commitCleanup=async()=>{
   if(!cleanupPreview||!confirm(tr("确认删除预览中的公开个人报告吗？")))return
   setCleanupBusy(true);show("")
   try{await post("ops/checks/cleanup",{previewId:cleanupPreview.previewId});setCleanupPreview(undefined);refresh(n=>n+1)}catch(e){show(messageFor(e))}finally{setCleanupBusy(false)}
 }
 useEffect(()=>{
   if(search.trim()===query.q)return
   const timer=setTimeout(()=>setQuery(current=>({...current,page:1,q:search.trim()})),250)
   return ()=>clearTimeout(timer)
 },[search,query.q])
 useEffect(()=>{
   const controller=new AbortController()
   const params=new URLSearchParams({...query,page:String(query.page),size:String(query.size)})
   wait(true)
   show("")
   get<RemotePage&{rows:CheckBrief[]}>("ops/checks?"+params,controller.signal)
     .then(next=>{if(!controller.signal.aborted)setResults(next)})
     .catch(e=>{if(!controller.signal.aborted){setResults(undefined);show(messageFor(e))}})
     .finally(()=>{if(!controller.signal.aborted)wait(false)})
   return ()=>controller.abort()
 },[query,revision])
 const lookup=async(id:string)=>{
   show("")
   try{open(await get<CheckResult>("ops/checks/"+encodeURIComponent(id)));window.scrollTo(0,0)}
   catch(e){show(messageFor(e))}
 }
 const name=(c:CheckBrief)=>data.services.find(p=>p.id===c.service)?.name??(c.custom?tr("自定义接口"):c.service)
 const model=(c:CheckBrief)=>c.custom&&!c.model?tr("自定义模型"):data.models.find(m=>m.id===c.model)?.name??c.model
 if(report)return <div className="ops-report">
   <Block title={name(report)+" · "+model(report)} hint={report.suite} action={<Button variant="outline" onClick={()=>open(undefined)}>{tr("返回记录")}</Button>}>
   <div className="ops-inline">
    {error&&<div className="ops-error" role="alert">{error}</div>}
    {report.custom||report.private||report.origin==="user"?<p className="private-hint"><ShieldCheck size={16}/>{tr("个人检测")} · {tr(report.published&&!report.private?"公开":"私密")}{report.expiresAt&&<> · {tr("到期时间")} {timestamp(report.expiresAt)}</>}</p>:
     <Button variant="outline" disabled={busy} onClick={async()=>{
       if(await save("publication",{id:report.id,published:!report.published},report.published?tr("报告已撤下"):tr("报告已公开"))){
         refresh(n=>n+1)
         await lookup(report.id)
       }
     }}>{report.published?tr("撤下公开报告"):tr("公开此报告")}</Button>}
    <ScoreBreakdown report={report}/>
   </div>
   </Block>
 </div>
 return <Block title={tr("验真记录")} hint={tr("个人检测报告默认永久保存，管理员可按条件清理。提前结束的报告不公开。") }>
   <div className="ops-filter" ref={anchor}>
     <label className="ops-search"><Search size={15}/><Input type="search" value={search} maxLength={100}
       aria-label={tr("搜索服务商、模型或报告编号")} placeholder={tr("搜索服务商、模型或报告编号")} onChange={e=>setSearch(e.target.value)}/></label>
     <NativeSelect aria-label={tr("可见范围")} value={query.scope} onChange={e=>setQuery({...query,page:1,scope:e.target.value})}>
       <option value="all">{tr("全部范围")}</option><option value="personal">{tr("个人检测")}</option>
       <option value="public">{tr("公开报告")}</option><option value="private">{tr("私密")}</option><option value="hidden">{tr("已撤下")}</option>
     </NativeSelect>
     <NativeSelect aria-label={tr("验真结论")} value={query.verdict} onChange={e=>setQuery({...query,page:1,verdict:e.target.value})}>
       <option value="all">{tr("全部结论")}</option>{Object.entries(verdicts).map(([key,label])=><option key={key} value={key}>{tr(label)}</option>)}
     </NativeSelect>
   </div>
   <div className="ops-cleanup">
    <strong>{tr("清理公开个人报告")}</strong>
    <div className="ops-filter">
      <Input value={cleanup.model} placeholder={tr("型号 ID（可选）")} onChange={e=>setCleanup({...cleanup,model:e.target.value})}/>
      <NativeSelect value={cleanup.kind} onChange={e=>setCleanup({...cleanup,kind:e.target.value})}><option value="">{tr("全部类型")}</option><option value="quick">{tr("能力快测")}</option><option value="full">{tr("完整验真")}</option></NativeSelect>
      <Input type="date" value={cleanup.from} aria-label={tr("起始日期（UTC+8）")} onChange={e=>setCleanup({...cleanup,from:e.target.value})}/>
      <Input type="date" value={cleanup.to} aria-label={tr("结束日期（UTC+8）")} onChange={e=>setCleanup({...cleanup,to:e.target.value})}/>
      <Input type="number" min="1" max="500" value={cleanup.limit} aria-label={tr("最多删除数量")} onChange={e=>setCleanup({...cleanup,limit:e.target.value})}/>
      <label className="test-agree"><input type="checkbox" checked={cleanup.dedupe} onChange={e=>setCleanup({...cleanup,dedupe:e.target.checked})}/>{tr("按服务商、分组、型号和线路去重")}</label>
      <Button type="button" variant="outline" disabled={cleanupBusy} onClick={()=>void previewCleanup()}>{tr("预览清理")}</Button>
    </div>
    {cleanupPreview&&<div className="ops-inline"><span>{tr("预览包含 {{count}} 份报告，10 分钟内有效",{count:cleanupPreview.total})}</span><Button type="button" disabled={cleanupBusy||!cleanupPreview.total} onClick={()=>void commitCleanup()}>{tr("确认清理")}</Button></div>}
   </div>
   {error&&<div className="ops-error" role="alert">{error} <button type="button" onClick={()=>refresh(n=>n+1)}>{tr("重试")}</button></div>}
   {loading?<div className="ops-empty" role="status">{tr("正在加载…")}</div>:results&&<Grid items={results.rows}
    remote={{info:results,change:(page,size)=>{
      setQuery({...query,page,size})
      if(anchor.current&&anchor.current.getBoundingClientRect().top<0)anchor.current.scrollIntoView({block:"start"})
    }}}
    headers={[tr("服务商 / 分组"),tr("检测型号"),tr("验真得分"),tr("能力"),tr("来源"),tr("检测时间"),tr("操作")]} render={c=><tr key={c.id}>
      <td><b>{name(c)}</b><small>{data.services.find(s=>s.id===c.service)?.groups.find(g=>g.id===c.group)?.name}</small></td>
      <td>{model(c)}{c.kind==="quick"&&<small>{tr("能力快测")}</small>}</td><td><Rating report={c}/></td><td>{scoreText(c.ability)}</td>
      <td>{originLabel(c)}<small>{c.private?tr("私有"):c.published?tr("公开"):tr("已撤下")}</small></td>
      <td>{timestamp(c.testedAt)}</td><td><button onClick={()=>lookup(c.id)}>{tr("查看证据")}</button></td></tr>}/>}
 </Block>
}
const labels:Record<keyof Weights,string>={availability:tr("稳定性权重"),verification:tr("验真权重"),coverage:tr("最低采样覆盖率（%）"),minChecks:tr("最低有效验真次数")}
export function Configuration(){
 const {data,save}=useOps()
 const [w,update]=useState(data.settings.weights)
 const total=w.availability+w.verification
 return <form onSubmit={async e=>{
   e.preventDefault()
   await save("config",{weights:w,revision:data.revision},tr("已更新排名规则"))
 }}>
  <Block title={tr("综合排名")} hint={tr("按网站汇总已检测的模型和分组。两项权重合计为 100。个人验真、星级、评价、热度与广告不计分。")}
     action={<Flag on={total===100}>{tr("权重合计")} {total}</Flag>}>
    <div className="form-grid three">{(Object.keys(labels) as (keyof Weights)[]).map(key=><label key={key}>{labels[key]}
     <Input type="number" min={1} required
       max={key==="minChecks"?30:key==="coverage"?100:99} value={w[key]} onChange={e=>update({...w,[key]:Number(e.target.value)})}/>
    </label>)}</div>
   <p className="ops-inline ops-help">{tr("综合分 =")} {w.availability} {tr("× 可用率下限 +")} {w.verification} {tr("× 验真通过率下限。两个下限采用 95% Wilson 置信区间计算。")}</p>
  </Block>
  <Block title={tr("验真入榜条件")} hint={tr("只对比同一个生效方案，历史版本保留在报告中。")}>
    <div className="ops-inline ops-help"><VerificationEligibility minChecks={w.minChecks}/></div>
  </Block>
  <EditActions text={tr("保存配置")}/>
 </form>
}

export function Audit({compact=false}:{compact?:boolean}){
 const {data}=useOps()
 return <Block title={compact?tr("近期操作"):tr("操作日志")} hint={compact?undefined:tr("展示最近 100 条资料、审核、规则与探测操作。")}
   action={compact?<a href="#audit" className="read-link">{tr("全部记录")}<ArrowRight size={14}/></a>:undefined}>
   <Grid items={compact?data.audit.slice(0,7):data.audit} headers={[tr("操作时间"),tr("操作人"),tr("操作"),tr("对象"),tr("摘要")]}
     terms={compact?undefined:row=>[row.actor,row.operation,row.resource,row.summary].join(" ")}
     render={row=><tr key={row.time+row.operation+row.resource+row.summary}><td>{timestamp(row.time)}</td><td>{row.actor}</td><td>{row.operation}</td><td className="ops-wrap">{row.resource}</td><td className="ops-wrap">{row.summary}</td></tr>}/>
 </Block>
}
