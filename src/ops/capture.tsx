import {useConfirm} from "../ui/confirm"
import {useEffect,useRef,useState,type FormEvent} from "react"
import {ArrowLeft,Check,FlaskConical,RefreshCw,ShieldCheck,Square,X} from "lucide-react"
import {get,messageFor,timestamp} from "../api"
import {localizedBankLabel,tr} from "../i18n"
import {bareModel} from "../chanshui-family"
import {formatWeight} from "../identity-samples"
import {protocols,type Protocol} from "../data"
import {baseAddress,selectProtocol} from "../endpoint"
import {captureMessages,type CaptureInput,type CaptureJob,type CaptureState,type CapturedReference} from "../capture-types"
import {referenceMatches,type FingerprintIndex} from "../fingerprint-types"
import {Button} from "../ui/button"
import {Input} from "../ui/input"
import {NativeSelect} from "../ui/native-select"
import {Block,Grid,useOps} from "./context"

const path="fingerprints/capture"
const statuses:Record<CaptureJob["status"],string>={
  running:"正在采集",validating:"独立验证中",ready:"待发布",published:"已发布",cancelled:"已取消",failed:"采集失败"
}
const inProgress=(job?:CaptureJob)=>job?.status==="running"||job?.status==="validating"
const blank={model:"",id:"",label:"",aliases:"",protocol:"" as Protocol|""}
type Draft=typeof blank&{prefilled?:boolean}

function CaptureForm({index,state,start,draft,edit}:{index:FingerprintIndex,state:CaptureState,start:(input:CaptureInput)=>void,draft:Draft,edit:(draft:Draft)=>void}){
  const {data,busy,fail}=useOps()
  const token=useRef<HTMLInputElement>(null)
  const authorization=useRef<HTMLInputElement>(null)
  const [address,setAddress]=useState("")
  const [train,setTrain]=useState("36"),[holdout,setHoldout]=useState(12)
  const model=draft.model.trim(),id=draft.id.trim()||bareModel(model),label=draft.label.trim()||id
  const aliases=[...new Set(draft.aliases.split(/[,，\s]+/).filter(Boolean))]
  const protocol=draft.protocol||selectProtocol(address,model).protocol
  const replacing=state.items.some(item=>item.id===id)
  const names=[id,model,...aliases].filter(Boolean)
  const collision=index.references.find(ref=>!(replacing&&ref.id===id)&&referenceMatches(ref,names))
  const limit=!replacing&&state.items.length>=20
  const changed=state.revision!==index.revision
  const validBudget=Number.isInteger(+train)&&+train>=30&&+train<=40
  function submit(event:FormEvent<HTMLFormElement>){
    event.preventDefault()
    if(busy||collision||limit||changed||!validBudget||!token.current)return
    const values=new FormData(event.currentTarget)
    if(!baseAddress(address,protocol)||!model||!id||aliases.length>20||!values.has("authorized")||!token.current.value.trim()){
      fail(tr(captureMessages.invalid));return
    }
    const input:CaptureInput={revision:state.revision,address:address.trim(),token:token.current.value.trim(),model,id,label,aliases,
      protocol,train:+train,holdout,concurrency:Number(values.get("concurrency")),timeoutSeconds:Number(values.get("timeoutSeconds")),authorized:true}
    token.current.value=""
    if(authorization.current)authorization.current.checked=false
    start(input)
  }
  return <form className="ops-form capture-form" autoComplete="off" onSubmit={submit} onChange={event=>{
    if(authorization.current&&event.nativeEvent.target!==authorization.current)authorization.current.checked=false
  }}>
    <fieldset disabled={busy} className="min-w-0">
      <div className="capture-sections grid grid-cols-1 @min-[951px]/catalog:grid-cols-2">
      <section className="min-w-0 px-(--capture-pad) py-[17px] col-span-full border-b border-(--stroke)"><h3 className="mb-3.5 text-[14px] font-semibold text-(--ink)">{tr("型号信息")}</h3><div className="form-grid">
        <label>{tr("从型号库填写")}
          <NativeSelect value={data.models.find(item=>item.alias===model)?.id??""} onChange={event=>{
            const item=data.models.find(row=>row.id===event.target.value)
            if(!item){edit(blank);return}
            const aliases=data.suites.find(row=>row.model===item.id)?.aliases??[]
            edit({model:item.alias,id:bareModel(item.alias),label:item.name,aliases:aliases.join(", "),protocol:"",prefilled:true})
          }}>
            <option value="">{tr("手动填写新型号")}</option>
            {data.models.map(item=><option value={item.id} key={item.id}>{item.name} · {item.alias}</option>)}
          </NativeSelect>
        </label>
        <label>{tr("请求型号")}<Input name="model" dir="ltr" required maxLength={80} value={draft.model} spellCheck={false}
          onChange={e=>{
            const next=e.target.value
            const reset=draft.prefilled&&!referenceMatches({id,aliases:[model,...aliases]},[next])
            edit({...(reset?blank:draft),model:next})
          }}/></label>
      </div></section>
      <section className="min-w-0 px-(--capture-pad) py-[17px]"><h3 className="mb-3.5 text-[14px] font-semibold text-(--ink)">{tr("探测接入")}</h3><div className="form-grid">
        <label>{tr("接口地址")}<Input name="address" dir="ltr" required maxLength={280} value={address} inputMode="url" spellCheck={false}
          placeholder="https://api.example.com/v1" onChange={e=>{
            if(token.current)token.current.value=""
            setAddress(e.target.value)
          }}/></label>
        <label>{tr("接口协议")}
          <NativeSelect name="protocol" value={protocol} onChange={e=>edit({...draft,protocol:e.target.value as Protocol})}>
            {Object.entries(protocols).map(([key,value])=><option key={key} value={key}>{tr(value.title)}</option>)}
          </NativeSelect>
        </label>
        <label className="full">{tr("API 令牌")}
          <Input ref={token} required type="password" autoComplete="new-password" dir="ltr" maxLength={4096} placeholder={tr("仅本次采集使用，不保存令牌。")}/>
        </label>
      </div></section>
      <section className="min-w-0 px-(--capture-pad) py-[17px] border-(--stroke) @min-[951px]/catalog:border-s @max-[951px]/catalog:border-t"><h3 className="mb-3.5 text-[14px] font-semibold text-(--ink)">{tr("参考型号")}</h3><div className="form-grid">
        <label>{tr("参考 ID")}<Input name="id" dir="ltr" maxLength={100} value={draft.id} spellCheck={false} placeholder={bareModel(model)}
          onChange={e=>edit({...draft,id:e.target.value})}/></label>
        <label>{tr("展示名称")}<Input name="label" maxLength={120} value={draft.label} placeholder={id}
          onChange={e=>edit({...draft,label:e.target.value})}/></label>
        <label className="full">{tr("别名")}<Input name="aliases" dir="ltr" maxLength={2020} value={draft.aliases} spellCheck={false}
          placeholder={tr("选填，用逗号分隔，最多 20 个。")} onChange={e=>edit({...draft,aliases:e.target.value})}/></label>
        <p className="ops-help full">{tr("发布后，型号、参考 ID、展示名称、别名和聚合特征可公开查看。")}</p>
        {(collision||limit||changed||replacing)&&<p className="full text-sm text-amber-800" role="status">
          {changed?tr(captureMessages.changed):collision?<>{tr(captureMessages.conflict)} <bdi>{collision.label}</bdi></>:limit?tr(captureMessages.capacity):tr("发布后将替换同 ID 的自采参考。")}
        </p>}
      </div></section>
      </div>
      <details className="capture-options">
        <summary>{tr("采样参数")}<span><bdi dir="ltr">{train||"—"} + {holdout}</bdi></span></summary>
        <div className="form-grid">
          <label>{tr("训练样本")} · 30–40<Input required name="train" type="number" min={30} max={40} step={1} value={train} onChange={e=>setTrain(e.target.value)}/></label>
          <label>{tr("独立验证样本")}
            <NativeSelect name="holdout" value={holdout} onChange={e=>setHoldout(Number(e.target.value))}>
              <option value={9}>9</option><option value={12}>12</option>
            </NativeSelect>
          </label>
          <label>{tr("并发数")} · 1–4<Input required name="concurrency" type="number" min={1} max={4} step={1} defaultValue={3}/></label>
          <label>{tr("单次超时（秒）")} · 10–300<Input required name="timeoutSeconds" type="number" min={10} max={300} step={1} defaultValue={90}/></label>
        </div>
      </details>
      <div className="capture-footer min-w-0 [&>label]:min-w-0 [&>label]:wrap-anywhere">
        <p className="ops-help">{validBudget?tr("最多 {{count}} 次请求，每次最多输出 16,384 Token。上游可能收费。",{count:+train+holdout}):tr(captureMessages.invalid)}</p>
        <label><input name="authorized" type="checkbox" ref={authorization} required/>{tr("我有权调用该接口并同意承担采样费用。")}</label>
        <Button type="submit" disabled={busy||!!collision||changed||limit||!validBudget}><FlaskConical/>{tr("开始采集")}</Button>
      </div>
    </fieldset>
  </form>
}

function CaptureResult({job,state,finish}:{job:CaptureJob,state:CaptureState,finish:(mode:"publish"|"cancel")=>void}){
  const {busy}=useOps()
  const waiting=job.status==="ready",running=inProgress(job),stale=job.revision!==state.revision
  return <div className="capture-result min-w-0 [&_bdi]:wrap-anywhere" aria-live="polite">
    <div className="capture-head">
      <strong><bdi>{job.label}</bdi> · {tr(statuses[job.status])}</strong>
      <span dir="ltr">{job.completed} / {job.total}</span>
    </div>
    <progress aria-label={tr("采集进度")} max={job.total} value={job.completed}/>
    <div className="capture-stats">
      <span>{tr("请求型号")} <bdi>{job.model}</bdi> · {tr(protocols[job.protocol].title)}</span>
      <span>{tr("参考 ID")} <bdi>{job.id}</bdi></span>
      {job.aliases.length>0&&<span>{tr("别名")} <bdi>{job.aliases.join(", ")}</bdi></span>}
      <span>{tr("训练样本")} <bdi dir="ltr">{job.trainUsable} / {job.train}</bdi></span>
      <span>{tr("独立验证样本")} <bdi dir="ltr">{job.holdoutUsable} / {job.holdout}</bdi></span>
      <span>{timestamp(job.startedAt)}</span>
    </div>
    {job.groups.length>0&&<ul className="capture-groups">{job.groups.map(group=><li key={group.group} data-pass={group.passed}>
      {group.passed?<Check size={15}/>:<X size={15}/>}<span>{tr("第 {{count}} 组",{count:group.group})} · {tr(group.passed?"通过":"未通过")}</span>
      <bdi>{group.topModel}</bdi><bdi dir="ltr">{formatWeight(group.weight)}</bdi>
    </li>)}</ul>}
    {job.error&&<p className="form-error" role="alert">{tr(job.error)}</p>}
    {waiting&&<p className="ops-help">{tr(stale?captureMessages.changed:"全部验证组已通过。结果保留 60 分钟，发布后立即启用新版本。")}</p>}
    {(waiting||running)&&<div className="bank-toolbar">
      {waiting&&<Button type="button" disabled={busy||stale} onClick={()=>finish("publish")}><ShieldCheck/>{tr("发布并启用")}</Button>}
      <Button type="button" variant="outline" disabled={busy} onClick={()=>finish("cancel")}><Square/>{tr(waiting?"丢弃结果":"取消采集")}</Button>
    </div>}
  </div>
}

export function CapturePanel({index,update,close,reload}:{index:FingerprintIndex,update:(value:FingerprintIndex)=>void,close:()=>void,reload:()=>Promise<void>}){
  const confirmAction=useConfirm()
  const {save,busy}=useOps()
  const [state,setState]=useState<CaptureState>()
  const [error,setError]=useState(""),[refresh,read]=useState(0)
  const [draft,edit]=useState<Draft>(blank)
  const [formKey,resetForm]=useState(0)
  const top=useRef<HTMLDivElement>(null)
  const job=state?.job
  const locked=inProgress(job)||job?.status==="ready"
  const active=index.banks.find(item=>item.id===index.activeId)
  useEffect(()=>{
    const controller=new AbortController()
    let timer:number|undefined
    async function poll(){
      try{
        const next=await get<CaptureState>("ops/"+path,controller.signal)
        if(controller.signal.aborted)return
        setState(next);setError("")
        if(inProgress(next.job))timer=window.setTimeout(poll,2000)
        else if(next.job?.status==="ready")timer=window.setTimeout(poll,60000)
      }catch(cause){
        if(controller.signal.aborted)return
        setError(messageFor(cause))
        timer=window.setTimeout(poll,15000)
      }
    }
    if(!busy)void poll()
    return ()=>{controller.abort();window.clearTimeout(timer)}
  },[index.revision,refresh,busy])
  function reuse(item:CapturedReference){
    resetForm(n=>n+1)
    edit({prefilled:true,id:item.id,label:item.label,model:item.model,protocol:item.protocol,aliases:item.aliases.filter(a=>a!==item.model).join(", ")})
    top.current?.scrollIntoView({block:"start"})
  }
  async function start(input:CaptureInput){
    const next=await save<CaptureJob>(path,input,tr("已开始采集"))
    if(next){setState(previous=>previous&&{...previous,job:next});top.current?.scrollIntoView({block:"start"})}
    read(n=>n+1)
  }
  async function finish(mode:"cancel"|"publish"){
    if(!job||busy)return
    if(mode==="cancel"){
      if(!await confirmAction(tr(job.status==="ready"?"丢弃本次验证结果？":"停止采集？已发出的请求仍可能计费。")))return
      const next=await save<CaptureJob>(path+"/cancel",{jobId:job.jobId},tr("已取消"))
      if(next)setState(previous=>previous&&{...previous,job:next})
    }else{
      if(!await confirmAction(tr("发布 {{id}} 并立即启用新参考库？可在版本列表中回退。",{id:job.id})))return
      const next=await save<FingerprintIndex>(path+"/publish",{jobId:job.jobId,revision:job.revision},tr("已启用"))
      if(next){update(next);edit(blank)}
    }
    read(n=>n+1)
  }
  async function remove(id:string){
    if(!state||busy||!await confirmAction(tr("从当前参考库移除 {{id}}？历史版本和报告保持不变。",{id})))return
    const next=await save<FingerprintIndex>(path+"/remove",{id,revision:state.revision},tr("已移除"))
    if(next)update(next)
    read(n=>n+1)
  }
  return <div className="catalog-workspace @container/catalog min-w-0 catalog-list fingerprint-library capture-panel" ref={top}>
    <Block title={tr("自主采样")} hint={tr("至少需要 30 份有效训练样本。每 3 份独立样本为一组，所有组均须匹配目标型号。")}
      action={<Button type="button" variant="outline" disabled={busy} onClick={close}><ArrowLeft/>{tr("数值参考库")}</Button>}>
      <div className="capture-version">
        <span>{tr("当前启用")} · <bdi>{active&&localizedBankLabel(active.label)}</bdi></span>
        <Button type="button" variant="ghost" size="sm" disabled={busy} onClick={()=>{void reload();read(n=>n+1)}}><RefreshCw/>{tr("刷新")}</Button>
      </div>
      {error?<p role="alert" className="ops-inline form-error">{error}</p>:!state&&<p role="status" className="ops-help">{tr("正在读取参考库…")}</p>}
      {job&&state&&<CaptureResult job={job} state={state} finish={finish}/>}
      {state&&!locked&&<CaptureForm key={formKey} index={index} state={state} draft={draft} edit={edit} start={start}/>}
    </Block>
    {!!state?.items.length&&<Block title={tr("自采参考")} hint={tr("自采 {{count}} 个",{count:state.items.length})+" / 20"}>
      <Grid items={state.items} terms={item=>[item.label,item.model,item.id,...item.aliases].join(" ")} placeholder={tr("搜索型号")} headers={[tr("参考型号"),tr("接口协议"),tr("训练样本"),tr("有效数值"),tr("采集时间"),tr("操作")]}
        render={item=><tr key={item.id}><td><bdi>{item.label}</bdi><small dir="ltr">{item.id}</small></td><td data-label={tr("接口协议")}>{tr(protocols[item.protocol].title)}</td>
          <td data-label={tr("训练样本")}>{item.samples}</td><td data-label={tr("有效数值")}>{item.numbers}</td><td data-label={tr("采集时间")}>{timestamp(item.capturedAt)}</td>
          <td><div className="bank-toolbar"><Button size="sm" variant="outline" type="button" disabled={busy||locked} onClick={()=>reuse(item)}>{tr("重新采集")}</Button>
          <Button size="sm" variant="destructive" type="button" disabled={busy||locked||state.revision!==index.revision} onClick={()=>remove(item.id)}>{tr("移除")}</Button></div></td>
        </tr>}/>
    </Block>}
  </div>
}
