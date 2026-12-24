import {useEffect,useRef,useState} from "react"
import {ArrowLeft,CloudDownload,Download,Fingerprint,FlaskConical,RefreshCw,Upload} from "lucide-react"
import {CapturePanel} from "./capture"
import {opsLocation} from "./location"
import {useOpsLocation} from "./use-location"
import {newTabProps,localizedBankLabel,tr} from "../i18n"
import {get,messageFor,timestamp} from "../api"
import {numericCoverage,referenceDisplayName,referenceMatches,type FingerprintBankSummary,type FingerprintIndex,type FingerprintReference} from "../fingerprint-types"
import {referenceFamily} from "../chanshui-family"
import {claudeHiReference,claudeUsageReference} from "../chanshui-claude"
import {detectorsFor,type NumericPlan} from "../detection"
import type {Suite} from "../verification"
import type {Model} from "../data"
import {Input} from "../ui/input"
import {Button} from "../ui/button"
import {NativeSelect} from "../ui/native-select"
import {Block,Flag,Grid,useOps} from "./context"
import {numericFor} from "./detectors"

export function NumericSettings({suite,model,index,update}:{suite:Suite,model:Model,index?:FingerprintIndex,update:(value:Partial<Suite>)=>void}){
  const plan=numericFor(suite),[search,setSearch]=useState("")
  const usage=claudeUsageReference(model.alias,suite.usageReferenceTokens)
  const usageMode=suite.usageReferenceTokens===undefined?"auto":suite.usageReferenceTokens===null?"off":"custom"
  const manual=plan.referenceMode==="manual"||!plan.referenceMode&&plan.referenceIds.length>0
  const coverage=index&&numericCoverage(index.references,[model.alias,...suite.aliases??[]],plan)
  const selected=manual?plan.referenceIds:coverage?.references??[]
  const related=index&&coverage?.covered&&!selected.length?index.references.filter(ref=>referenceFamily(ref.family)===coverage.family):[]
  const change=(patch:Partial<NumericPlan>)=>{
    const next={...plan,...patch}
    update({numeric:next,detectors:detectorsFor(suite).map(item=>item.id==="numeric"?{...item,
      passThreshold:next.minimumWeight,requestBudget:Math.max(item.requestBudget,next.samples)}:item)})
  }
  const numberFields:[keyof NumericPlan,string,number,number,number][]=[
    ["samples","采样组数",3,6,1],
    ["adaptiveMax","个人验真有效样本上限",3,10,1],["recoveryBudget","无效样本补采上限",0,2,1]
  ]
  return <Block title={tr("数值指纹与参考映射")} help={tr("频率与顺序特征联合比较。每组请求使用随机长度，样本不足、候选接近或结果不稳定时保留未知。")}>
    <div className="form-grid numeric-fields">
      {numberFields.map(([key,label,min,max,step])=><label key={key}>{tr(label)}<Input type="number" min={min} max={max} step={step} required value={plan[key] as number} onChange={event=>change({[key]:Number(event.target.value)})}/></label>)}
      <label>{tr("输出上限")}<NativeSelect value={plan.tokenLimitMode??"auto"} onChange={event=>change({tokenLimitMode:event.target.value as "auto"|"manual"})}>
        <option value="auto">{tr("按型号自动选择")}</option><option value="manual">{tr("手动设置")}</option></NativeSelect></label>
      {plan.tokenLimitMode==="manual"&&<label>{tr("单次输出 Token 上限")}<Input type="number" min={2048} max={16384} required value={plan.maxOutputTokens} onChange={event=>change({maxOutputTokens:Number(event.target.value)})}/></label>}
      <label>{tr("参考映射方式")}<NativeSelect value={manual?"manual":"auto"} onChange={event=>change({referenceMode:event.target.value as "manual"|"auto",referenceIds:event.target.value==="manual"?selected:plan.referenceIds})}><option value="auto">{tr("按完整型号自动匹配")}</option><option value="manual">{tr("手动指定参考型号")}</option></NativeSelect></label>
    </div>
    <label className="check-label catalog-behavior flex items-start gap-2 text-[13px]"><input type="checkbox" checked={plan.behavior!==false} onChange={e=>change({behavior:e.target.checked})}/>{tr("允许个人验真在型号证据不足时补充 3 次行为比对")}</label>
    <div className="reference-selection min-w-0 [&_code]:wrap-anywhere">
      <header><span><Fingerprint size={16}/>{tr("目标参考型号")} <b>{selected.length}</b></span><small>{localizedBankLabel(index?.banks.find(bank=>bank.id===index.activeId)?.label??tr("正在读取参考库…"))}</small></header>
      {!!selected.length&&<div className="reference-selected">{selected.map(id=><span key={id} dir="ltr">{id}
        {manual&&index&&!index.references.some(item=>item.id===id)&&<button type="button" onClick={()=>change({referenceIds:selected.filter(value=>value!==id)})}>{tr("移除失效映射")}</button>}</span>)}</div>}
      {manual&&index&&<><Input type="search" aria-label={tr("搜索参考型号或家族")} onKeyDown={e=>{if(e.key==="Enter")e.preventDefault()}} value={search} placeholder={tr("搜索参考型号或家族")} onChange={event=>setSearch(event.target.value)}/>
        <div className="reference-options">{index.references.filter(item=>(item.id+" "+item.label+" "+item.familyName).toLowerCase().includes(search.trim().toLowerCase())).map(item=><label key={item.id}>
          <input type="checkbox" checked={selected.includes(item.id)} onChange={event=>change({referenceIds:event.target.checked?[...plan.referenceIds,item.id]:plan.referenceIds.filter(id=>id!==item.id)})}/><span dir="ltr">{item.label}</span><small>{item.familyName}</small>
        </label>)}</div></>}
      {index&&!coverage?.references.length&&<p>{related.length?
        tr("仅有 {{family}} 家族的 {{count}} 个参考型号，无法确认具体版本。",{family:related[0].familyName,count:related.length}):
        tr("当前样本库未覆盖该型号，完成检测后会标明证据范围。")}</p>}
      <p>{tr("请只关联确实对应此型号的参考。切换参考库后，缺失的映射会保留为证据不足。")}</p>
    </div>
    {suite.adapter==="claude"&&<div className="reference-selection min-w-0 [&_code]:wrap-anywhere">
      <header><span>{tr("Claude hi 请求输入 Token 基线")} <bdi>{usage?.tokens||tr("未设置")}</bdi></span>
        {usage?.revision&&<small>{tr("来源提交")} <code dir="ltr">{usage.revision.slice(0,12)}</code></small>}</header>
      <label>{tr("短请求基线来源")}
        <NativeSelect aria-label={tr("短请求基线来源")} value={usageMode} onChange={event=>update({
          usageReferenceTokens:event.target.value==="auto"?undefined:event.target.value==="off"?null:claudeHiReference(model.alias)?.tokens??0
        })}>
          <option value="auto">{tr("沿用内置基线")}</option>
          <option value="custom">{tr("自定义基线")}</option>
          <option value="off">{tr("关闭")}</option>
        </NativeSelect>
      </label>
      {usageMode==="custom"&&<label>{tr("Claude hi 请求输入 Token 基线")}
        <Input aria-label={tr("Claude hi 请求输入 Token 基线")} required type="number" min={1} max={100000} step={1}
          value={suite.usageReferenceTokens||""} onChange={event=>update({usageReferenceTokens:Number(event.target.value)})}/>
      </label>}
      {usageMode==="auto"&&!usage&&<p>{tr("该型号尚无内置短请求基线，可根据独立实测配置自定义值。")}</p>}
      <p>{tr("仅用于核对短请求用量，不参与型号评分。")}</p>
    </div>}
    {detectorsFor(suite).find(item=>item.id==="tokenizer")?.enabled&&<div className="reference-selection min-w-0 [&_code]:wrap-anywhere">
      <header><span>{tr("分词器交叉核对")}</span><small>{tr("{{count}} 类分词器",{count:index?.tokenizerClasses?.length??0})}</small></header>
      <NativeSelect aria-label={tr("预期分词器")} value={suite.tokenizerClass??"auto"} onChange={event=>update({tokenizerClass:event.target.value})}>
        <option value="auto">{tr("自动选择已知映射")}</option><option value="observe">{tr("仅观察，不指定对照")}</option>
        {index?.tokenizerClasses?.map(item=><option key={item.id} value={item.id}>{item.label} · {item.id}</option>)}
      </NativeSelect>
      <p>{tr("仅在用户勾选时执行。短请求包含首尾两次空白对照，结果不参与身份计分。")}</p>
    </div>}
  </Block>
}
export function FingerprintLibrary({close,create}:{close:()=>void,create:(item:FingerprintReference)=>void}){
  const {save,fail,busy,data}=useOps()
  const aliases=data.models.flatMap(model=>[model.alias,...data.suites.find(suite=>suite.model===model.id)?.aliases??[]]),[index,setIndex]=useState<FingerprintIndex>(),[failed,setFailed]=useState(false)
  const file=useRef<HTMLInputElement>(null)
  const [syncing,setSyncing]=useState(false)
  const capture=useOpsLocation().view==="capture"
  const setCapture=(active:boolean)=>{location.hash=opsLocation("models",active?"capture":"library")}
  const [synced,setSynced]=useState<FingerprintBankSummary>()
  const load=async()=>{setFailed(false);try{setIndex(await get<FingerprintIndex>("ops/fingerprints"))}catch(error){setFailed(true);fail(messageFor(error))}}
  useEffect(()=>{void load()},[])
  async function importFile(input:File){
    if(input.size>8*1024*1024){fail(tr("参考库文件不能超过 8 MB"));return}
    let value:unknown
    try{value=JSON.parse(await input.text())}catch{fail(tr("JSON 格式不正确，请检查参考库文件"));return}
    const result=await save<FingerprintBankSummary>("fingerprints/import",value,tr("已导入参考库，启用后应用于后续检测"))
    if(result)await load()
  }
  const active=index?.banks.find(bank=>bank.id===index.activeId)
  async function syncDubias(){
    setSynced(undefined)
    setSyncing(true)
    try{
      const bank=await save<FingerprintBankSummary>("fingerprints/sync",{},tr("Dubias 参考库已核对"))
      if(bank){setSynced(bank);await load()}
    }finally{setSyncing(false)}
  }
  if(index&&capture)return <CapturePanel index={index} update={setIndex} reload={load} close={()=>{setCapture(false);void load()}}/>
  return <div className="catalog-workspace @container/catalog min-w-0 catalog-list fingerprint-library bank-library">
    <Block title={tr("数值参考库")} hint={tr("启用后，API 和免令牌自测共用此版本。自测会下载公开数值特征，进行中的任务和历史报告保留原版本。")}
      action={<Button type="button" variant="outline" onClick={close}><ArrowLeft/>{tr("返回型号列表")}</Button>}>
      <div className="bank-toolbar"><input type="file" hidden ref={file} accept=".json,application/json" onChange={event=>{const selected=event.target.files?.[0];if(selected)void importFile(selected);event.target.value=""}}/>
        <Button type="button" disabled={!index||busy||syncing} onClick={()=>void syncDubias()}><CloudDownload/>{tr(syncing?"正在同步…":"从 Dubias 同步")}</Button>
        <Button type="button" variant="outline" disabled={!index||busy||syncing} onClick={()=>{setCapture(true);window.scrollTo(0,0)}}><FlaskConical/>{tr("自主采样")}</Button>
        <Button type="button" variant="outline" disabled={busy||syncing} onClick={()=>file.current?.click()}><Upload/>{tr("导入 JSON 参考库")}</Button>
        {active&&<a className="bank-download" href={"/api/v1/ops/fingerprints/"+active.id+"/export"}><Download size={15}/>{tr("导出当前版本")}</a>}
        <Button type="button" variant="outline" disabled={busy} onClick={()=>void load()}><RefreshCw/>{tr("刷新")}</Button>
      </div>
      {synced&&<p role="status" className="ops-help"><bdi>{localizedBankLabel(synced.label)}</bdi> · <code dir="ltr">{synced.sourceCommit.slice(0,12)}</code> · {tr("{{count}} 个参考型号",{count:synced.modelCount})} · {tr(synced.id===active?.id?"当前启用":"已导入参考库，启用后应用于后续检测")}</p>}
      {!index?<p className="ops-help">{tr(failed?"参考库读取失败，请重试":"正在读取参考库…")}</p>:<>
        <div className="bank-current min-w-0 @max-[641px]/catalog:[&>svg]:hidden"><Fingerprint size={28}/><div><small>{tr("当前启用")}</small><b>{active&&localizedBankLabel(active.label)}</b><span>{tr("{{count}} 个参考型号",{count:active?.modelCount??0})} · {active?.sourceCommit.slice(0,12)} · {tr("{{count}} 类分词器",{count:index.tokenizerClasses?.length??0})}</span></div><Flag on>{tr("已启用")}</Flag></div>
        <Grid items={index.banks} terms={bank=>[bank.label,bank.sourceCommit,bank.checksum].join(" ")} placeholder={tr("参考库版本")} headers={[tr("参考库版本"),tr("型号数"),tr("来源提交"),tr("导入时间"),tr("状态"),tr("操作")]} render={bank=><tr key={bank.id}>
          <td><b>{localizedBankLabel(bank.label)}</b><small><code>{bank.checksum.slice(0,16)}</code></small>
            {bank.changes&&<details className="bank-changes">
              <summary>{tr("与当前版本相比")} <bdi dir="ltr">+{bank.changes.added.length} / −{bank.changes.missing.length}</bdi></summary>
              {bank.changes.added.length>0&&<p>{tr("新增参考型号")} <bdi dir="ltr">{bank.changes.added.join(", ")}</bdi></p>}
              {bank.changes.missing.length>0&&<p>{tr("缺少参考型号")} <bdi dir="ltr">{bank.changes.missing.join(", ")}</bdi></p>}
            </details>}
          </td><td data-label={tr("型号数")}>{bank.modelCount}</td>
          <td data-label={tr("来源提交")}><a href={bank.source} {...newTabProps()}>{bank.sourceCommit.slice(0,12)}</a></td><td data-label={tr("导入时间")}>{timestamp(bank.createdAt)}</td>
          <td data-label={tr("状态")}><Flag on={bank.id===index.activeId}>{tr(bank.id===index.activeId?"当前启用":"未启用")}</Flag></td><td><button type="button" disabled={busy||bank.id===index.activeId} onClick={async()=>{
            const next=await save<FingerprintIndex>("fingerprints/activate",{id:bank.id,revision:index.revision},tr("已切换参考库，历史报告保持不变"))
            if(next)setIndex(next)
          }}>{tr("启用此版本")}</button></td>
        </tr>}/>
        <p className="ops-help">{active&&tr(active.notice)}</p>
      </>}
    </Block>
    {index&&<Block title={tr("当前参考型号")} hint={tr("型号名称与样本数量来自参考库记录，不构成官方认证或独立实测背书。")}>
      <Grid items={index.references.map(item=>({...item,label:referenceDisplayName(item,data.models)}))}
        headers={[tr("参考型号"),tr("模型家族"),tr("参考采样数"),tr("别名"),tr("操作")]}
        terms={item=>[item.id,item.label,item.familyName,...item.aliases].join(" ")} placeholder={tr("搜索参考型号或家族")}
        render={item=><tr key={item.id}><td><b dir="ltr">{item.label}</b>{item.id!==item.label&&<small>{item.id}</small>}{item.local&&<Flag on>{tr("自采参考")}</Flag>}</td><td data-label={tr("模型家族")}>{item.familyName}</td><td data-label={tr("参考采样数")}>{item.samples||"—"}</td><td data-label={tr("别名")}>{item.aliases.join(", ")||"—"}</td><td>{referenceMatches(item,aliases)?tr("已收录"):<button type="button" onClick={()=>create(item)}>{tr("新增型号")}</button>}</td></tr>}/>
    </Block>}
  </div>
}
