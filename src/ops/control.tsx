import {useConfirm} from "../ui/confirm"
import {opsLocation} from "./location"
import {useOpsLocation} from "./use-location"
import {tr} from "../i18n"
import {modelCheckLabel} from "./model-label"
import {auditDisplay} from "./audit-labels"
import {useEffect,useRef,useState} from "react"
import {ArrowRight,Search,ShieldCheck} from "lucide-react"
import {get,messageFor,post,timestamp} from "../api"
import {displayVerdicts as verdicts,type CheckResult,type CheckBrief} from "../verification"
import {Rating,ScoreBreakdown,VerificationEligibility,originLabel,scoreText} from "../score"
import {Block,Grid,EditActions,Flag,useOps,type RemotePage} from "./context"
import {Button} from "../ui/button"
import {Input} from "../ui/input"
import {NativeSelect} from "../ui/native-select"
import type {Weights} from "../config"

type CleanupPreview={previewId:string,expiresAt:number,total:number,byModel:{model:string,count:number}[],rows:CheckBrief[]}
function ReportCleanup({onComplete}:{onComplete:()=>void}){
 const confirmAction=useConfirm()
 const {data}=useOps()
 const [filters,setFilters]=useState({kind:"",from:"",to:"",dedupe:true})
 const [limits,setLimits]=useState([{model:"",limit:"20"}])
 const [preview,setPreview]=useState<CleanupPreview>()
 const [busy,setBusy]=useState<"preview"|"commit">()
 const [error,setError]=useState("")
 const [deleted,setDeleted]=useState<number>()
 const revision=useRef(0)
 const allModels=limits.length===1&&!limits[0].model.trim()
 const models=limits.map(({model,limit})=>({model:model.trim(),limit:Number(limit)}))
 const duplicate=new Set(models.map(m=>m.model.toLowerCase())).size!==models.length
 const total=models.reduce((sum,m)=>sum+m.limit,0)
 const invalid=duplicate||total>500||models.some(m=>!Number.isInteger(m.limit)||m.limit<1||!allModels&&!m.model)
 const invalidate=()=>{
   revision.current++
   setPreview(undefined)
   setDeleted(undefined)
   setError("")
 }
 useEffect(()=>{
   if(!preview)return
   const timer=setTimeout(()=>{
     setPreview(undefined)
     setError(tr("清理预览已失效，请重新预览"))
   },Math.max(0,preview.expiresAt-Date.now()))
   return ()=>clearTimeout(timer)
 },[preview])
 const previewCleanup=async()=>{
   if(busy||invalid)return
   invalidate()
   const current=revision.current
   setBusy("preview")
   try{
     const result=await post<CleanupPreview>("ops/checks/cleanup/preview",{
       ...(allModels?{limit:total}:{models}),kind:filters.kind||undefined,from:filters.from||undefined,to:filters.to||undefined,dedupe:filters.dedupe
     })
     if(current===revision.current)setPreview(result)
   }catch(e){if(current===revision.current)setError(messageFor(e))}
   finally{setBusy(undefined)}
 }
 const commitCleanup=async()=>{
   if(busy||!preview?.total||!await confirmAction(tr("永久删除预览中的 {{count}} 份公开个人报告？此操作无法撤销。",{count:preview.total})))return
   invalidate()
   if(preview.expiresAt<=Date.now()){setError(tr("清理预览已失效，请重新预览"));return}
   setBusy("commit")
   try{
     const result=await post<{deleted:number}>("ops/checks/cleanup",{previewId:preview.previewId})
     setDeleted(result.deleted)
     onComplete()
   }catch(e){setError(messageFor(e))}
   finally{setBusy(undefined)}
 }
 return <details className="ops-cleanup mx-(--work-pad) mb-4 rounded-md border border-ops-line bg-slate-50 text-ops-body text-slate-700">
   <summary>{tr("清理公开个人报告")}</summary>
   <form onSubmit={e=>{e.preventDefault();void previewCleanup()}} onChange={invalidate}>
    <fieldset disabled={busy==="commit"}>
     <div className="cleanup-range grid grid-cols-[repeat(auto-fit,minmax(min(100%,185px),1fr))] gap-3">
      <label>{tr("检测类型")}<NativeSelect value={filters.kind} onChange={e=>setFilters({...filters,kind:e.target.value})}>
        <option value="">{tr("全部")}</option><option value="quick">{tr("能力快测")}</option><option value="full">{tr("完整验真")}</option>
      </NativeSelect></label>
      <label>{tr("起始日期（UTC+8）")}<Input type="date" value={filters.from} max={filters.to||undefined} onChange={e=>setFilters({...filters,from:e.target.value})}/></label>
      <label>{tr("结束日期（UTC+8）")}<Input type="date" value={filters.to} min={filters.from||undefined} onChange={e=>setFilters({...filters,to:e.target.value})}/></label>
     </div>
     <datalist id="cleanup-models">{data.models.map(m=><option key={m.id} value={m.alias||m.id}>{m.name}</option>)}</datalist>
     <div className="cleanup-limits grid grid-cols-[repeat(auto-fill,minmax(min(100%,370px),1fr))] gap-3">
     {limits.map((row,i)=><div className="cleanup-limit" key={i}>
       <label>{tr("模型 ID")}<Input list="cleanup-models" maxLength={80} required={limits.length>1} value={row.model}
        placeholder={tr(limits.length===1?"全部模型":"输入模型 ID")} onChange={e=>setLimits(limits.map((item,j)=>j===i?{...item,model:e.target.value}:item))}/></label>
       <label>{tr("最多删除数量")}<Input type="number" min={1} max={500} step={1} required value={row.limit}
        onChange={e=>setLimits(limits.map((item,j)=>j===i?{...item,limit:e.target.value}:item))}/></label>
       {limits.length>1&&<Button type="button" variant="ghost" size="sm" onClick={()=>{invalidate();setLimits(limits.filter((_,j)=>i!==j))}}>{tr("移除")}</Button>}
     </div>)}
     </div>
     <div className="cleanup-actions flex flex-wrap items-center gap-x-3 gap-y-2">
       <Button type="button" variant="outline" size="sm" disabled={limits.length>=500} onClick={()=>{invalidate();setLimits([...limits,{model:"",limit:"20"}])}}>{tr("添加型号")}</Button>
       <span>{tr("按检测时间从早到晚清理，每次合计最多 500 份。")}</span>
     </div>
     <label className="cleanup-switch flex cursor-pointer items-baseline gap-3"><input type="checkbox" checked={filters.dedupe} onChange={e=>setFilters({...filters,dedupe:e.target.checked})}/>
       {tr("仅清理重复报告，每个站点、分组、型号和线路组合保留最新一份。")}</label>
     <div className="cleanup-actions flex flex-wrap items-center gap-x-3 gap-y-2">
       <Button type="submit" variant="outline" disabled={!!busy||invalid}>{tr("预览清理")}</Button>
       {duplicate&&<span role="alert">{tr("同一型号只能设置一个清理上限")}</span>}
       {total>500&&<span role="alert">{tr("最多删除数量")} · 500</span>}
       {deleted!==undefined&&<span role="status">{tr("已清理 {{count}} 份报告",{count:deleted})}</span>}
       {error&&<span role="alert">{error}</span>}
     </div>
    </fieldset>
   </form>
   {preview&&<section className="cleanup-preview">
     <div className="cleanup-actions flex flex-wrap items-center gap-x-3 gap-y-2">
       <strong role="status">{tr("预览包含 {{count}} 份报告，10 分钟内有效",{count:preview.total})}</strong>
       <Button type="button" variant="destructive" disabled={!!busy||!preview.total} onClick={()=>void commitCleanup()}>{tr("确认清理")}</Button>
     </div>
     <ul>{preview.byModel.map(({model,count})=><li key={model}>{model||tr("自定义模型")} <b>{count}</b></li>)}</ul>
     {preview.total>0&&<details><summary>{tr("查看全部")}</summary>
       <ol>{preview.rows.map(row=><li key={row.id}><time>{timestamp(row.testedAt)}</time>
         <span>{row.domain||row.providerName||tr(row.service)} · {row.modelAlias||row.model||tr("自定义模型")}</span><code>{row.id}</code>
       </li>)}</ol>
     </details>}
   </section>}
 </details>
}

export function ReviewChecks(){
 const {data,save,busy}=useOps()
 const route=useOpsLocation()
 const reportId=route.view==="report"?route.id:""
 const [query,setQuery]=useState({scope:"all",verdict:"all",q:"",page:1,size:25})
 const [search,setSearch]=useState("")
 const [results,setResults]=useState<RemotePage&{rows:CheckBrief[]}>()
 const [loading,wait]=useState(true)
 const [revision,refresh]=useState(0)
 const anchor=useRef<HTMLDivElement>(null)
 const [report,open]=useState<CheckResult>()
 const [error,show]=useState("")

 useEffect(()=>{
   if(search.trim()===query.q)return
   const timer=setTimeout(()=>setQuery(current=>({...current,page:1,q:search.trim()})),250)
   return ()=>clearTimeout(timer)
 },[search,query.q])
 useEffect(()=>{
   if(reportId)return
   const controller=new AbortController()
   const params=new URLSearchParams({...query,page:String(query.page),size:String(query.size)})
   wait(true)
   show("")
   get<RemotePage&{rows:CheckBrief[]}>("ops/checks?"+params,controller.signal)
     .then(next=>{if(!controller.signal.aborted)setResults(next)})
     .catch(e=>{if(!controller.signal.aborted){setResults(undefined);show(messageFor(e))}})
     .finally(()=>{if(!controller.signal.aborted)wait(false)})
   return ()=>controller.abort()
 },[query,revision,reportId])
 useEffect(()=>{
   if(!reportId){open(undefined);show("");return}
   const controller=new AbortController()
   show("")
   get<CheckResult>("ops/checks/"+encodeURIComponent(reportId),controller.signal).then(next=>{
     if(!controller.signal.aborted)open(next)
   }).catch(e=>{if(!controller.signal.aborted)show(messageFor(e))})
   return ()=>controller.abort()
 },[reportId,revision])
 const lookup=(id="")=>{location.hash=opsLocation("checks",id?"report":"",id)}
 const name=(c:CheckBrief)=>data.services.find(p=>p.id===c.service)?.name??(c.custom?c.domain||tr("自定义接口"):c.service)
 const model=(c:CheckBrief)=>c.custom&&!c.model?tr("自定义模型"):data.models.find(m=>m.id===c.model)?.name??c.model
 if(reportId&&(!report||report.id!==reportId))return <Block title={tr("验真报告")} action={<Button variant="outline" onClick={()=>lookup()}>{tr("返回记录")}</Button>}>
   {error?<div className="ops-error" role="alert">{error} <Button variant="outline" onClick={()=>refresh(v=>v+1)}>{tr("重试")}</Button></div>:<div role="status" className="ops-empty">{tr("正在加载…")}</div>}
 </Block>
 if(reportId&&report)return <div className="ops-report">
   <Block title={name(report)+" · "+model(report)} hint={modelCheckLabel(report.suite,model(report))} action={<Button variant="outline" onClick={()=>lookup()}>{tr("返回记录")}</Button>}>
   <div className="ops-inline">
    {error&&<div className="ops-error" role="alert">{error}</div>}
    {report.custom||report.private||report.origin==="user"?<p className="private-hint"><ShieldCheck size={16}/>{tr("个人检测")} · {tr(report.published&&!report.private?"公开":"私密")}{report.expiresAt&&<> · {tr("到期时间")} {timestamp(report.expiresAt)}</>}</p>:
     <Button variant="outline" disabled={busy} onClick={async()=>{
       if(await save("publication",{id:report.id,published:!report.published},report.published?tr("报告已撤下"):tr("报告已公开"))){
         refresh(n=>n+1)
       }
     }}>{report.published?tr("撤下公开报告"):tr("公开此报告")}</Button>}
    <ScoreBreakdown report={report}/>
   </div>
   </Block>
 </div>
 return <Block title={tr("验真记录")} help={tr("个人检测报告默认永久保存，管理员可按条件清理。提前结束的报告不公开。") }>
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
   <ReportCleanup onComplete={()=>refresh(n=>n+1)}/>
   {error&&<div className="ops-error" role="alert">{error} <button type="button" onClick={()=>refresh(n=>n+1)}>{tr("重试")}</button></div>}
   {loading?<div className="ops-empty" role="status">{tr("正在加载…")}</div>:results&&<Grid items={results.rows}
    remote={{info:results,change:(page,size)=>{
      setQuery({...query,page,size})
      if(anchor.current&&anchor.current.getBoundingClientRect().top<0)anchor.current.scrollIntoView({block:"start"})
    }}}
    headers={[tr("服务商 / 分组"),tr("检测型号"),tr("验真得分"),tr("能力"),tr("来源"),tr("检测时间"),tr("操作")]} render={c=><tr key={c.id}>
      <td><b>{name(c)}</b><small>{data.services.find(s=>s.id===c.service)?.groups.find(g=>g.id===c.group)?.name}</small></td>
      <td>{model(c)}</td><td><Rating report={c}/></td><td>{scoreText(c.ability)}</td>
      <td>{originLabel(c)}<small>{c.private?tr("私有"):c.published?tr("公开"):tr("已撤下")}</small></td>
      <td>{timestamp(c.testedAt)}</td><td><button onClick={()=>lookup(c.id)}>{tr("查看证据")}</button></td></tr>}/>}
 </Block>
}
const labels:Record<keyof Weights,string>={availability:tr("稳定性权重"),verification:tr("验真权重"),coverage:tr("最低采样覆盖率（%）"),minChecks:tr("最低有效验真次数")}
export function Configuration(){
 const {data,save}=useOps()
 const [w,update]=useState(data.settings.weights)
 const total=w.availability+w.verification
 const field=(key:keyof Weights)=><label key={key}>{labels[key]}
   <Input type="number" min={1} required max={key==="minChecks"?30:key==="coverage"?100:99} value={w[key]} onChange={e=>update({...w,[key]:Number(e.target.value)})}/>
 </label>
 return <form className="ops-ranking grid min-w-0 items-start gap-(--work-gap) @min-[1000px]/admin:grid-cols-2" onSubmit={async e=>{
   e.preventDefault()
   await save("config",{weights:w,revision:data.revision},tr("已更新排名规则"))
 }}>
  <Block title={tr("综合排名")} hint={tr("按网站汇总已检测的模型和分组。两项权重合计为 100。个人验真、星级、评价、热度与广告不计分。")}
     action={<Flag on={total===100}>{tr("权重合计")} {total}</Flag>}>
    <div className="form-grid">{field("availability")}{field("verification")}</div>
    <div className="weight-ratio mx-(--work-pad) mb-3.5 flex h-[7px] gap-[3px] overflow-hidden rounded-sm" aria-hidden="true"><span className="bg-[#f39166]" style={{flex:w.availability}}/><span className="bg-[#5589cb]" style={{flex:w.verification}}/></div>
   <p className="ops-inline ops-help">{tr("综合分 =")} {w.availability} {tr("× 可用率下限 +")} {w.verification} {tr("× 验真通过率下限。两个下限采用 95% Wilson 置信区间计算。")}</p>
  </Block>
  <Block title={tr("验真入榜条件")} help={tr("只对比同一个生效方案，历史版本保留在报告中。")}>
    <div className="form-grid">{field("coverage")}{field("minChecks")}</div>
    <div className="ops-inline ops-help"><VerificationEligibility minChecks={w.minChecks}/></div>
  </Block>
  <EditActions text={tr("保存配置")}/>
 </form>
}

export function Audit({compact=false}:{compact?:boolean}){
 const {data}=useOps()
 const modelNames=new Map(data.models.map(model=>[model.id,model.name]))
 const entries=(compact?data.audit.slice(0,6):data.audit).map(row=>auditDisplay(row,modelNames))
 return <Block title={compact?tr("近期操作"):tr("操作日志")} help={compact?undefined:tr("展示最近 100 条资料、审核、规则与探测操作。")}
   action={compact?<a href="#audit" className="read-link">{tr("全部记录")}<ArrowRight size={14}/></a>:undefined}>
   {compact?entries.length?<ul className="ops-audit-feed m-0 list-none divide-y divide-ops-divider px-(--work-pad)">{entries.map((row,i)=>
     <li className="grid grid-cols-1 items-baseline gap-x-4 gap-y-1 py-3 text-ops-body @min-[496px]/admin:grid-cols-[minmax(0,1fr)_auto]" key={row.time+"-"+i}>
       <span className="flex min-w-0 flex-wrap items-center gap-2.5"><b className="font-[550]">{row.operation}</b><bdi className="text-[12px] text-ops-muted">{row.actor}</bdi></span>
       <time className="text-[12px] text-ops-muted tabular-nums @max-[496px]/admin:row-start-3">{timestamp(row.time)}</time>
       <p className="col-span-full text-[12px] leading-[1.55] wrap-anywhere text-ops-muted" dir="auto">{row.summary||row.resource}</p>
     </li>)}</ul>:<div className="ops-empty">{tr("暂无记录")}</div>:
    <Grid items={entries} headers={[tr("操作时间"),tr("操作人"),tr("操作"),tr("对象"),tr("摘要")]}
     terms={row=>[row.source,row.actor,row.operation,row.resource,row.summary].join(" ")}
     render={row=><tr key={row.time+row.source}><td>{timestamp(row.time)}</td><td><bdi>{row.actor}</bdi></td><td>{row.operation}</td><td className="ops-wrap" dir="auto">{row.resource}</td><td className="ops-wrap" dir="auto">{row.summary}</td></tr>}/>}
 </Block>
}
