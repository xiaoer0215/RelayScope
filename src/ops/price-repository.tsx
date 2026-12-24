import {useConfirm} from "../ui/confirm"
import {useCallback,useEffect,useState} from "react"
import {ArrowLeft,ExternalLink,GitBranch,RefreshCw} from "lucide-react"
import {get,messageFor,post,timestamp} from "../api"
import {newTabProps,tr} from "../i18n"
import {formatRate} from "../commerce-ui"
import {Button} from "../ui/button"
import {Input} from "../ui/input"
import {Block,Grid,useOps} from "./context"
import type {PricePreview,PriceSource,PriceRollback,ReleaseCheck} from "../price-source"

const path="model-price/repository"
const example={version:1,unit:"USD/1M",models:[{alias:"example-model",input:1.25,output:5,sourceUrl:"https://vendor.example/pricing",asOf:"2026-12-19",releasedOn:"2026-12-01"}]}

export function PriceRepository({close}:{close:()=>void}){
  const confirmAction=useConfirm()
  const {save,busy,fail}=useOps()
  const [saved,setSaved]=useState<PriceSource>()
  const [draft,setDraft]=useState<PriceSource>()
  const [preview,setPreview]=useState<PricePreview>()
  const [selected,select]=useState<string[]>([])
  const [visible,showVisible]=useState<string[]>([])
  const [release,showRelease]=useState<ReleaseCheck>()
  const [rollback,setRollback]=useState<PriceRollback>({available:false,count:0})
  const [source,chooseSource]=useState<"models.dev"|"GitHub">("models.dev")
  const [verified,setVerified]=useState(false)
  const directory=source==="models.dev"
  const [loading,setLoading]=useState("")
  const [error,setError]=useState("")
  const [retry,reload]=useState(0)
  useEffect(()=>{
    const controller=new AbortController()
    get<PriceSource>("ops/"+path,controller.signal).then(data=>{setSaved(data);setDraft(data)}).catch(error=>{
      if(!controller.signal.aborted)setError(messageFor(error))
    })
    get<PriceRollback>("ops/"+path+"/rollback",controller.signal).then(setRollback).catch(error=>{
      if(!controller.signal.aborted)setError(messageFor(error))
    })
    return ()=>controller.abort()
  },[retry])
  const rememberVisible=useCallback((rows:PricePreview["changes"])=>{
    const next=rows.map(row=>row.model)
    showVisible(current=>current.length===next.length&&current.every((id,index)=>id===next[index])?current:next)
  },[])
  const back=<Button type="button" variant="outline" onClick={close} disabled={busy||!!loading}><ArrowLeft/>{tr("返回型号列表")}</Button>
  if(!draft||!saved)return <Block title={tr("在线报价与仓库")} action={back}><div className="ops-empty">{error||tr("读取中…")}
    {error&&<Button variant="outline" onClick={()=>{setError("");reload(retry+1)}}>{tr("重试")}</Button>}</div></Block>
  const changed=Object.keys(draft).some(k=>draft[k as keyof PriceSource]!==saved[k as keyof PriceSource])
  const disabled=busy||!!loading
  const ready=(directory||saved.enabled&&!changed)&&!disabled
  const pageSelection=visible.filter(id=>selected.includes(id))
  const allVisible=visible.length>0&&pageSelection.length===visible.length
  const selectionLimitReached=selected.length>=500
  const picker=(ids:string[])=>{select(ids);setVerified(false)}
  const check=async(action:"preview"|"release")=>{
    if(!ready)return
    fail("")
    setLoading(action)
    try{
      const url="ops/"+path+"/"+action
      const body={revision:saved.revision,...(directory?{provider:source}:{})}
      if(action==="preview"){
        setPreview(undefined)
        picker([])
        setPreview(await post<PricePreview>(url,body))
      }else{
        showRelease(undefined)
        showRelease(await post<ReleaseCheck>(url,body))
      }
    }catch(error){fail(messageFor(error))}
    finally{setLoading("")}
  }
  const apply=async()=>{
    if(!preview||!ready||!selected.length||directory&&!verified)return
    const items=preview.changes.filter(row=>selected.includes(row.model)).map(({model,revision})=>({model,revision}))
    const result=await save<{updated:number}>(path+"/apply",{revision:saved.revision,digest:preview.digest,selected:items,
      ...(directory?{provider:source,vendorChecked:verified}:{})},tr("已更新 {{count}} 个型号",{count:items.length}))
    if(result){
      setPreview(undefined)
      picker([])
      try{setRollback(await get<PriceRollback>("ops/"+path+"/rollback"))}
      catch(error){setRollback({available:false,count:0});setError(messageFor(error))}
    }
  }
  const undo=async()=>{
    if(!rollback.available||!rollback.batchId||disabled)return
    if(!await confirmAction(tr("恢复 {{count}} 个型号导入前的官方价格和发布日期？",{count:rollback.count})))return
    setLoading("rollback")
    try{
      const result=await save<{updated:number}>(path+"/rollback",{batchId:rollback.batchId},tr("已撤销 {{count}} 个型号的导入",{count:rollback.count}))
      if(result){setRollback({available:false,count:0});setPreview(undefined);picker([])}
    }finally{setLoading("")}
  }
  return <div className="ops-form catalog-workspace @container/catalog min-w-0 price-repository">
    <Block title={tr("在线报价与仓库")} action={back}>
      {error&&<div role="alert" className="ops-error">{error}</div>}
      <div className="catalog-source flex flex-wrap items-center gap-2 border-b border-(--stroke) bg-[#fafbfd] px-(--catalog-pad) py-[15px] @max-[451px]/catalog:[&>button]:flex-1" role="group" aria-label={tr("数据来源")}>
        <span className="me-2 text-[13px] text-(--catalog-muted) @max-[451px]/catalog:basis-full">{tr("数据来源")}</span>
        {(["models.dev","GitHub"] as const).map(key=><Button type="button" key={key} disabled={disabled}
          aria-pressed={source===key} variant={source===key?"secondary":"outline"} className="aria-pressed:border-[#f3bca7] aria-pressed:bg-(--tint) aria-pressed:text-(--hot)"
          onClick={()=>{if(key!==source){chooseSource(key);setPreview(undefined);picker([]);showRelease(undefined);fail("")}}}>{key}</Button>)}
      </div>
      {directory?<div className="catalog-source-summary flex flex-wrap items-center gap-3.5 px-(--catalog-pad) py-[15px]">
        <div className="min-w-0 flex-1 basis-80 text-sm leading-relaxed text-slate-600">
          <a href="https://models.dev/api.json" dir="ltr" {...newTabProps()}>models.dev/api.json <ExternalLink size={13}/></a> · USD / 1M
          <p className="mt-1">{tr("第三方整理的文本报价。请对照厂商定价页核实单价和适用条件，确认后再导入。")}</p>
          {preview?.readAt&&<p className="mt-1 text-xs">{tr("读取时间")} · <bdi>{timestamp(preview.readAt)} UTC+8</bdi></p>}
        </div>
        <Button type="button" disabled={!ready} onClick={()=>check("preview")}><RefreshCw className={loading?"motion-safe:animate-spin":""}/>{loading?tr("读取中…"):tr("预览报价差异")}</Button>
      </div>:<form className="catalog-source-form" onSubmit={async event=>{
        event.preventDefault()
        if(disabled||!changed)return
        const next=await save<PriceSource>(path,draft,tr("已保存仓库设置"))
        if(next){setSaved(next);setDraft(next);showRelease(undefined);setPreview(undefined);select([])}
      }}>
        <fieldset className="form-grid" disabled={disabled}>
          <label className="check-label full"><input type="checkbox" checked={draft.enabled} onChange={e=>setDraft({...draft,enabled:e.target.checked})}/>{tr("启用仓库更新")}</label>
          <label>{tr("公开仓库")}<Input dir="ltr" value={draft.repository} placeholder="owner/repository" maxLength={140} required={draft.enabled} onChange={e=>setDraft({...draft,repository:e.target.value})}/></label>
          <label>{tr("分支或版本标签")}<Input dir="ltr" value={draft.ref} maxLength={80} required onChange={e=>setDraft({...draft,ref:e.target.value})}/></label>
          <label className="full">{tr("报价文件路径")}<Input dir="ltr" value={draft.path} required maxLength={240} onChange={e=>setDraft({...draft,path:e.target.value})}/></label>
          <details className="full"><summary>{tr("查看报价文件示例")}</summary><pre className="wrap-anywhere whitespace-pre-wrap" dir="ltr">{JSON.stringify(example,null,2)}</pre></details>
        </fieldset>
        <div className="ops-foot">
          <Button type="button" variant="outline" disabled={!ready} onClick={()=>check("release")}><GitBranch/>{loading==="release"?tr("读取中…"):tr("检查新版本")}</Button>
          <Button type="button" variant="outline" disabled={!ready} onClick={()=>check("preview")}><RefreshCw/>{loading==="preview"?tr("读取中…"):tr("预览报价差异")}</Button>
          <Button type="submit" disabled={disabled||!changed}>{tr("保存设置")}</Button>
        </div>
      </form>}
      {!directory&&!changed&&release&&<p className="repository-release" role="status">
        {release.newer?tr("发现新版本"):tr("已是最新版本")} · {tr("当前版本")} {release.current}
        <a href={release.url} {...newTabProps()}>GitHub Releases · {release.latest} <ExternalLink size={13}/></a></p>}
      {rollback.available&&<div className="ops-foot px-4 sm:px-5" role="status">
        <span>{tr("最近一次批量导入")} · {tr("{{count}} 个型号可撤销",{count:rollback.count})}{rollback.createdAt&&<> · <bdi>{timestamp(rollback.createdAt)} UTC+8</bdi></>}</span>
        <Button type="button" variant="outline" disabled={disabled} onClick={undo}>{loading==="rollback"?tr("正在撤销…"):tr("撤销最近一次导入")}</Button>
      </div>}
    </Block>
    {(directory||!changed)&&preview&&<Block title={tr("报价差异")+" · "+source} hint={tr("按请求标识匹配。保留手动报价、较新报价、已暂停的型号和已有发布日期。")}>
      <div className="repository-counts" role="status">
        {[[tr("待更新"),preview.changes.length],[tr("已保留"),preview.protected],[tr("无变化"),preview.unchanged],[tr("未匹配"),preview.unmatched]].map(([label,n])=><span className="grid gap-1 text-[12px] text-(--catalog-muted)" key={label}>{label} <b>{n}</b></span>)}
      </div>
      <Grid items={preview.changes} placeholder={tr("搜索型号")} terms={row=>row.name+" "+row.quote.alias} onPageItems={rememberVisible}
        headers={[tr("型号"),tr("官方价格"),tr("参考报价"),tr(directory?"读取日期":"报价日期"),tr("型号发布日期")]}
        filters={<Button variant="outline" onClick={()=>picker(allVisible?selected.filter(id=>!visible.includes(id)):[...new Set([...selected,...visible])].slice(0,500))}
          disabled={busy||!visible.length||!allVisible&&selectionLimitReached}>{allVisible?tr("取消本页选择"):selectionLimitReached?tr("已达到 500 项上限"):tr("选择本页")}</Button>}
        render={({model,name,current,quote,dateOnly})=><tr key={model}>
          <td data-label={tr("型号")}><label className="check-label"><input type="checkbox" checked={selected.includes(model)} disabled={busy||selectionLimitReached&&!selected.includes(model)}
            onChange={e=>picker(e.target.checked?[...selected,model]:selected.filter(id=>id!==model))}/>{name}</label><small>{quote.alias}</small></td>
          <td data-label={tr("官方价格")}>{current?<bdi dir="ltr">{formatRate(current.input)} / {formatRate(current.output)}</bdi>:"—"}</td>
          <td data-label={tr("参考报价")}><a href={quote.sourceUrl} {...newTabProps()}><bdi dir="ltr">{formatRate(quote.input)} / {formatRate(quote.output)}</bdi> <ExternalLink size={12}/></a><small dir="ltr">{new URL(quote.sourceUrl).hostname}</small></td>
          <td data-label={tr(directory?"读取日期":"报价日期")}><bdi dir="ltr">{quote.asOf}</bdi></td>
          <td data-label={tr("型号发布日期")}><bdi dir="ltr">{quote.releasedOn??"—"}</bdi>{dateOnly&&<small>{tr("仅更新发布日期")}</small>}</td>
        </tr>}/>
      <div className="ops-foot">
        {directory&&!!selected.length&&<label className="check-label me-auto min-w-0 text-sm"><input type="checkbox" disabled={busy} checked={verified} onChange={e=>setVerified(e.target.checked)}/>{tr("我已核对所选型号的厂商报价和发布日期。")}</label>}
        <Button type="button" onClick={apply} disabled={!ready||!selected.length||directory&&!verified}>{busy?tr("正在保存…"):tr("确认导入")} ({selected.length})</Button>
      </div>
    </Block>}
  </div>
}
