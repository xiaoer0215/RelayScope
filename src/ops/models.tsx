import {useConfirm} from "../ui/confirm"
import {PriceRepository} from "./price-repository"
import {PriceEditor} from "./price-editor"
import {formatRate} from "../commerce-ui"
import {newestModels} from "../market-prices"
import {modelReleaseDate} from "../model-releases"
import {newTabProps,tr} from "../i18n"
import {useEffect,useRef,useState} from "react"
import {ArrowLeft,History,Plus,Trash2,Database,Pencil,Fingerprint} from "lucide-react"
import {formatCount,type Model} from "../data"
import {modelCheckLabel} from "./model-label"
import type {RepositoryModel} from "../price-source"
import {get,timestamp,messageFor} from "../api"
import {Input} from "../ui/input"
import {NativeSelect} from "../ui/native-select"
import {Button} from "../ui/button"
import {ModelIcon} from "../visuals"
import {defaultChannel,sectionWeights,sectionNames,type ChannelPlan} from "../chanshui-score"
import type {Suite} from "../verification"
import {Block,EditActions,Flag,Grid,useOps} from "./context"
import {FingerprintLibrary,NumericSettings} from "./fingerprints"
import {GptRules} from "./gpt-rules"
import {DetectorSettings,numericFor} from "./detectors"
import {channelMaximum,sampleExtras} from "../verification-plan"
import {claudeBudget,claudeRules} from "../chanshui-claude"
import {requestCounts,recoveryLimit,extensionLimit} from "../detection"
import {taskLabels,taskProfiles,taskProfileFor,type TaskProfile} from "../task-profiles"
import {inferBrand} from "../endpoint"
import {numericCoverage,type FingerprintIndex} from "../fingerprint-types"
import {BaselineImport} from "./baseline-import"
import {opsLocation} from "./location"
import {useOpsLocation} from "./use-location"

const adapterNames:Record<string,string>={openai:"OpenAI",claude:"Claude",gemini:"Gemini",compatible:tr("通用兼容")}
const brandNames:Record<string,string>={openai:"OpenAI",claude:"Claude",gemini:"Gemini",deepseek:"DeepSeek",qwen:"Qwen",kimi:"Kimi",grok:"Grok",zhipu:"GLM",minimax:"MiniMax",mistral:"Mistral AI",other:tr("其他")}
const brandTemplates:Record<string,Partial<Model>>={
 openai:{vendor:"OpenAI",family:"GPT",type:"通用对话"},
 claude:{vendor:"Anthropic",family:"Claude",type:"编程与推理"},
 gemini:{vendor:"Google",family:"Gemini",type:"多模态"},
 deepseek:{vendor:"DeepSeek",family:"DeepSeek",type:"通用对话"},
 qwen:{vendor:"通义千问",family:"Qwen",type:"通用对话"},
 kimi:{vendor:"月之暗面",family:"Kimi",type:"长文本"},
 grok:{vendor:"xAI",family:"Grok",type:"通用对话"},
 zhipu:{vendor:"智谱 AI",family:"GLM",type:"通用对话"},
 minimax:{vendor:"MiniMax",family:"MiniMax",type:"通用对话"},
 mistral:{vendor:"Mistral AI",family:"Mistral",type:"通用对话"},
 other:{vendor:"",family:"",type:"通用"},
}

type Version={suite:Suite,createdAt:number|null}

function PublicModelSearch({brand,choose}:{brand:string,choose:(item:RepositoryModel)=>void}){
 const [query,setQuery]=useState("")
 const [request,retry]=useState(0)
 const [rows,setRows]=useState<RepositoryModel[]>()
 const [error,setError]=useState("")
 const [busy,setBusy]=useState(false)
 useEffect(()=>{
   setRows(undefined)
   setError("")
   setBusy(false)
   if(!query.trim()&&!request)return
   const controller=new AbortController()
   const params=new URLSearchParams({q:query.trim()})
   if(brand!=="other")params.set("brand",brand)
   const timer=setTimeout(async()=>{
     setBusy(true)
     try{
       const results=await get<RepositoryModel[]>("ops/model-price/repository/models?"+params,controller.signal)
       if(!controller.signal.aborted)setRows(results)
     }catch(error){if(!controller.signal.aborted)setError(messageFor(error))}
     finally{if(!controller.signal.aborted)setBusy(false)}
   },request?0:400)
   return ()=>{clearTimeout(timer);controller.abort()}
 },[query,brand,request])
 return <div className="model-repository-search min-w-0 [&_input]:flex-1 [&_button]:shrink-0" role="search" aria-busy={busy}>
   <label htmlFor="model-directory-query">models.dev · {brand==="other"?tr("全部厂商"):brandNames[brand]}</label>
   <div className="mt-1.5 flex min-w-0 items-center gap-2">
     <Input id="model-directory-query" dir="auto" type="search" value={query} maxLength={80} placeholder={tr("搜索型号")}
       onChange={event=>{retry(0);setQuery(event.target.value)}} onKeyDown={event=>{
         if(event.key==="Enter"&&!event.nativeEvent.isComposing){event.preventDefault();if(!busy)retry(n=>n+1)}
       }}/>
     <Button type="button" variant="outline" disabled={busy} onClick={()=>retry(n=>n+1)}>{busy?tr("读取中…"):tr("搜索")}</Button>
   </div>
   {error&&<p className="ops-error" role="alert">{error}</p>}
   {rows?.length===0&&<p className="ops-help" role="status">{tr("没有匹配的模型")}</p>}
   {!!rows?.length&&<div className="model-repository-results grid grid-cols-[repeat(auto-fit,minmax(min(100%,240px),1fr))]!">
     {rows.map(item=><button type="button" key={item.brand+":"+item.alias} onClick={()=>{choose(item);setQuery("");retry(0)}}>
       <bdi className="wrap-anywhere" dir="ltr">{item.name||item.alias}</bdi>
       {item.name&&item.name!==item.alias&&<small dir="ltr">{item.alias}</small>}
       <small>{brandNames[item.brand]} · <bdi dir="ltr">{formatRate(item.input)} / {formatRate(item.output)} USD / 1M</bdi>{item.releasedOn&&<> · <bdi>{item.releasedOn}</bdi></>}</small>
     </button>)}
   </div>}
 </div>
}

function SuiteEditor({active,close}:{active:Suite,close:()=>void}){
 const {data,save}=useOps()
 const [draft,set]=useState(active)
 const [aliasText,setAliasText]=useState(active.aliases?.join(", ")??"")
 const [bank,setBank]=useState<FingerprintIndex>()
 const [versions,history]=useState<Version[]>([])
 const [error,fail]=useState("")
 const item=data.models.find(model=>model.id===active.model)!
 const channel=draft.channel??defaultChannel
 const valid=draft.comparison.filter(t=>t.target!==t.control).length
 const calls=requestCounts(draft,{dynamicTasks:4,tokenizerProbes:bank?.tokenizerClasses?.length?14:0})
 const numericPlan=numericFor(draft)
 const extras=sampleExtras(calls.numeric,extensionLimit(numericPlan,calls.numeric),recoveryLimit(numericPlan,calls.numeric))
 const claude=claudeRules(item.alias,draft.adapter)
 const optional=claude&&draft.claudeChecks!==false?claudeBudget(true,true):0
 const channels=Math.max(...(["openai","anthropic","responses","google"] as const).map(protocol=>channelMaximum(channel,item.alias,protocol,protocol==="openai"?undefined:"openai",optional)))
 const counts=calls.total+extras+channels+1+(calls.numeric&&numericPlan.behavior!==false?3:0)
 const update=(change:Partial<Suite>)=>set({...draft,...change})
 useEffect(()=>{
   const controller=new AbortController()
   get<FingerprintIndex>("ops/fingerprints",controller.signal).then(setBank).catch(e=>{if(!controller.signal.aborted)fail(messageFor(e))})
   get<Version[]>("ops/suites/"+active.model,controller.signal).then(history).catch(e=>{if(!controller.signal.aborted)fail(messageFor(e))})
   return ()=>controller.abort()
 },[active.model])
 return <form className="ops-form catalog-workspace @container/catalog min-w-0 suite-editor" onSubmit={async e=>{
   e.preventDefault()
   const result=await save("suites",draft,tr("已发布新的验真方案"))
   if(result)close()
 }}>
   <Block title={item.name+tr(" · 检测方案")} hint={tr("{{adapter}} 检测器 · 当前版本 v{{version}} · 新版本最多 {{count}} 次调用",{adapter:adapterNames[draft.adapter],version:active.number,count:formatCount(counts)})}
     action={<Button variant="outline" type="button" onClick={close}><ArrowLeft/>{tr("返回型号列表")}</Button>}>
    <div className="form-grid">
      <label>{tr("方案名称")}<Input required maxLength={64} value={modelCheckLabel(draft.label,item.name)} onChange={e=>update({label:e.target.value})}/></label>
      <label>{tr("载入历史版本")}<NativeSelect aria-label={tr("载入历史版本")} value="" onChange={e=>{
        const selected=versions.find(v=>v.suite.number===Number(e.target.value))
        if(selected){set({...selected.suite,number:active.number});setAliasText(selected.suite.aliases?.join(", ")??"")}
      }}>
        <option disabled value="">{tr("选择一个版本作为编辑起点")}</option>
        {versions.map(row=><option key={row.suite.number} value={row.suite.number}>v{row.suite.number} · {row.createdAt?timestamp(row.createdAt):tr("初始方案")} · {modelCheckLabel(row.suite.label,item.name)}</option>)}
      </NativeSelect></label>
      <label className="full">{tr("允许的完整型号别名（可选，用逗号分隔）")}
        <Input value={aliasText} placeholder={tr("仅填写由厂商确认的版本标识，不接受通配符")}
          onChange={e=>{setAliasText(e.target.value);update({aliases:e.target.value.split(/[,，]/).map(s=>s.trim()).filter(Boolean)})}}/>
      </label>
      <label className="check-label"><input type="checkbox" checked={draft.enabled} onChange={e=>update({enabled:e.target.checked})}/>{tr("允许发起该型号的验真")}</label>
      <p className="ops-help"><History size={14}/>{tr("发布只影响后续检测。既有报告保留原版本和权重。")}</p>
    </div>
    {error&&<div className="ops-error" role="alert">{error}</div>}
   </Block>
   <DetectorSettings suite={draft} update={update}/>
   <NumericSettings suite={draft} model={item} index={bank} update={update}/>
   {claude&&<Block title={tr("Claude 5.6 专属核对")} hint={tr("专属核对默认关闭，仅在 Anthropic Messages 协议下可选。")}>
     <div className="ops-inline suite-claude">
     <label className="check-label"><input type="checkbox" checked={draft.claudeChecks!==false}
       onChange={event=>update({claudeChecks:event.target.checked})}/>{tr("允许用户选做专属核对")}</label>
     <p className="ops-help">{tr("参数兼容性与输出上限")} · <bdi>between_tools / tool_choice / temperature · {tr("{{count}} 个 Token",{count:formatCount(claude.output)})}</bdi></p>
     <p className="ops-help">{tr("知识下界参考")} · <bdi>{claude.knowledge}</bdi> · {tr("参考规则")} <bdi>Chanshui {claude.revision.slice(0,8)}</bdi></p>
     <p className="ops-help">{tr("仅供参考，不参与评分。网关可能改写参数，答题结果不能证明训练截止日期。")}</p>
     </div>
   </Block>}
   <Block title={tr("渠道评分项目")} help={tr("按掺水规则分配 100 分。下列数字是原始权重，实际分值按本次适用项目折算。")}>
     <div className="form-grid suite-checks min-w-0">
       {(["vision","injection","tools","web","cache","native"] as (keyof ChannelPlan)[]).map(key=><label key={key} className="check-label rounded-md border border-(--stroke) p-2.5">
         <input type="checkbox" checked={channel[key]} onChange={event=>update({channel:{...channel,[key]:event.target.checked}})}/>
         {key==="native"?tr("厂商协议核对"):tr(sectionNames[key])} <small>{key==="native"?"8 / 10":key==="vision"?"8 / 15":key==="injection"?tr("仅观察"):sectionWeights[key]}</small>
       </label>)}
     </div>
     <p className="ops-help">{tr("数值指纹权重 36，由上方检测器控制。推理题单列能力分。关闭的项目不发起额外请求。")}</p>
   </Block>
   <Block title={tr("客观能力任务")} help={tr("动态题只影响能力测试，身份判断仍需对应型号的参考样本。")}>
    <div className="form-grid">
      <label>{tr("能力题库")}
        <NativeSelect value={draft.taskEngine??"custom"} onChange={e=>update({taskEngine:e.target.value==="chanshui"?"chanshui":"custom"})}>
          <option value="chanshui">{tr("掺水 · 动态九题")}</option>
          <option value="custom">{tr("自定义题库")}</option>
        </NativeSelect>
      </label>
      <p className="ops-help">{draft.taskEngine==="chanshui"?tr("完整验真最多九题，快测取前三题。沿用掺水的出题和判卷规则。"):tr("3 至 15 道可复核的短题。以去除首尾空白后的精确答案判定通过，不保存模型原文。")}</p>
    </div>
    {draft.taskEngine!=="chanshui"&&<>
    <div className="form-grid">
      <label>{tr("个人完整验真的动态题型")}
        <NativeSelect value={draft.taskProfile??"auto"} onChange={e=>update({taskProfile:e.target.value==="auto"?undefined:e.target.value as TaskProfile})}>
          <option value="auto">{tr("按模型识别")} · {tr(taskLabels[taskProfileFor(item.brand)])}</option>
          {taskProfiles.map(id=><option value={id} key={id}>{brandNames[id]??adapterNames[id]} · {tr(taskLabels[id])}</option>)}
        </NativeSelect>
      </label>
      <p className="ops-help">{tr("动态题只影响能力测试，身份判断仍需对应型号的参考样本。")}</p>
    </div>
    <div className="ops-inline suite-tasks">
     {draft.tasks.map((task,i)=><div className="task-row" key={i}><span>{i+1}</span>
       <div className="task-content"><Input aria-label={tr("任务标签 ")+(i+1)} placeholder={tr("报告中显示的任务名称")} maxLength={40} value={task.label??""} onChange={e=>update({tasks:draft.tasks.map((t,k)=>k===i?{...t,label:e.target.value||undefined}:t)})}/>
       <textarea rows={2} required maxLength={800} value={task.prompt} aria-label={tr("任务 ")+(i+1)} placeholder={tr("题目和明确的输出要求")} onChange={e=>update({tasks:draft.tasks.map((t,k)=>k===i?{...t,prompt:e.target.value}:t)})}/></div>
       <Input required maxLength={140} aria-label={tr("标准答案 ")+(i+1)} value={task.expected} placeholder={tr("标准答案")} onChange={e=>update({tasks:draft.tasks.map((t,k)=>k===i?{...t,expected:e.target.value}:t)})}/>
       <Button type="button" variant="ghost" size="icon" aria-label={tr("移除任务 ")+(i+1)} disabled={draft.tasks.length<=3} onClick={()=>update({tasks:draft.tasks.filter((_,k)=>k!==i)})}><Trash2/></Button>
     </div>)}
     <Button type="button" variant="outline" disabled={draft.tasks.length>=15} onClick={()=>update({tasks:[...draft.tasks,{prompt:"",expected:""}]})}><Plus/>{tr("增加任务")}</Button>
    </div></>}
   </Block>
   <Block title={tr("行为基线与对照")} hint={tr("选填。使用目标与对照模型实测的 A–D 题，至少 6 道有效区分题，每题重复 3 轮。留空时仍可使用数值参考。")}
    action={<Flag on={valid>=6}>{valid} {tr("道有效区分题")}</Flag>}>
    <div className="ops-inline suite-comparisons">
     <BaselineImport key={JSON.stringify(draft.aliases)} alias={item.alias} aliases={draft.aliases} apply={update}/>
     <label className="mb-2.5">{tr("基线标识")}<Input maxLength={70} value={draft.baseline} onChange={e=>update({baseline:e.target.value})} placeholder={tr("记录目标、对照型号与基线批次")}/></label>
     {draft.comparison.length>0&&<div className="task-row contrast task-head"><span/><span>{tr("题干与四个选项")}</span><span>{tr("目标")}</span><span>{tr("对照")}</span><span/></div>}
     {draft.comparison.map((item,i)=><div className="task-row contrast" key={i}>
       <span>{i+1}</span>
       <textarea rows={2} required maxLength={700} value={item.prompt} aria-label={tr("基线题目 ")+(i+1)} placeholder={tr("写明题干与 A、B、C、D 四个选项")} onChange={e=>update({comparison:draft.comparison.map((t,k)=>k===i?{...t,prompt:e.target.value}:t)})}/>
       {(["target","control"] as const).map(key=><label key={key}><span>{tr(key==="target"?"目标":"对照")}</span><NativeSelect aria-label={(key==="target"?tr("目标题 "):tr("对照题 "))+(i+1)} value={item[key]}
        onChange={e=>update({comparison:draft.comparison.map((t,k)=>k===i?{...t,[key]:e.target.value}:t)})}>
        {["A","B","C","D"].map(c=><option key={c}>{c}</option>)}
       </NativeSelect></label>)}
       <Button type="button" variant="ghost" size="icon" aria-label={tr("移除基线题目 ")+(i+1)} onClick={()=>update({comparison:draft.comparison.filter((_,k)=>k!==i)})}><Trash2/></Button>
     </div>)}
     <Button variant="outline" type="button" disabled={draft.comparison.length>=16} onClick={()=>update({comparison:[...draft.comparison,{prompt:"",target:"A",control:"B"}]})}><Plus/>{tr("增加对照题")}</Button>
      <p className="ops-help">{tr("本方案用于真实上游请求。用户自带令牌仅在检测请求期间使用，平台只保存脱敏后的结构化证据。")}</p>
    </div>
   </Block>
   <EditActions text={tr("发布 v")+(active.number+1)} onCancel={close}/>
 </form>
}

export function ModelPlans(){
 const confirmAction=useConfirm()
 const {data,save,fail}=useOps()
 const route=useOpsLocation()
 const editing=route.view==="edit"?data.models.find(model=>model.id===route.id):undefined
 const [draft,setDraft]=useState<Partial<Model>>()
 const libraryDraft=useRef<Partial<Model>|undefined>(undefined)
 const [quoted,setQuoted]=useState<RepositoryModel>()
 const [confirmed,confirmQuote]=useState(false)
 const pricedModel=data.models.find(model=>model.id===route.id)
 const pricing=pricedModel&&(route.view==="price"||route.view==="official-price")?{item:pricedModel,official:route.view==="official-price"}:undefined
 const repository=route.view==="repository"
 const library=route.view==="library"||route.view==="capture"
 const [bank,setBank]=useState<FingerprintIndex>()
 useEffect(()=>{
   if(route.view)return
   const controller=new AbortController()
   get<FingerprintIndex>("ops/fingerprints",controller.signal).then(setBank).catch(error=>{if(!controller.signal.aborted)fail(messageFor(error))})
   return ()=>controller.abort()
 },[route.view])
 const plan=route.view==="plan"?data.suites.find(suite=>suite.model===route.id):undefined
 const [brand,setBrand]=useState("")
 const [mapping,filterMapping]=useState("")
 const models=new Map(data.models.map(m=>[m.id,m]))
 const navigate=(view="",id="")=>{location.hash=opsLocation("models",view,id);window.scrollTo(0,0)}
 useEffect(()=>{
   setQuoted(undefined)
   confirmQuote(false)
   if(route.view==="edit")setDraft(data.models.find(model=>model.id===route.id))
   else if(route.view==="new")setDraft(libraryDraft.current??{brand:brand||"openai",...brandTemplates[brand||"openai"]})
   else setDraft(undefined)
   libraryDraft.current=undefined
 },[route.hash])
 const select=(suite?:Suite)=>navigate(suite?"plan":"",suite?.model)
 if(library)return <FingerprintLibrary close={()=>navigate()} create={item=>{
   const inferred=inferBrand(item.id)
   const brand=Object.hasOwn(brandTemplates,inferred)?inferred:"other"
   const template=data.models.find(model=>model.brand===brand&&brand!=="other")
   const next={id:item.id.toLowerCase().replace(/[^a-z0-9_-]+/g,"-").slice(0,32),alias:item.id.slice(0,80),
     name:item.label.slice(0,48),brand,family:item.familyName.slice(0,24),vendor:template?.vendor??brandTemplates[brand].vendor??"",type:template?.type??brandTemplates[brand].type??tr("通用")}
   libraryDraft.current=next
   navigate("new")
 }}/>
 if(repository)return <PriceRepository close={()=>navigate()}/>
 if(route.view==="gpt-rules")return <GptRules/>
 if(pricing)return <div className="catalog-workspace @container/catalog min-w-0 price-editor"><PriceEditor key={route.hash} item={pricing.item} official={pricing.official} close={()=>navigate()}/></div>
 if(plan)return <SuiteEditor key={plan.model} active={plan} close={()=>select()}/>
 if(["edit","plan","price","official-price"].includes(route.view)&&!pricedModel)return <Block title={tr("未收录该型号")}><div className="ops-inline"><Button type="button" variant="outline" onClick={()=>navigate()}>{tr("返回列表")}</Button></div></Block>
 if(draft){
  const current=draft
  const isEditing=!!editing
  const update=(change:Partial<Model>)=>{
   if(quoted&&((change.brand&&change.brand!==quoted.brand)||("alias" in change&&change.alias!==quoted.alias))){
     setQuoted(undefined)
     confirmQuote(false)
     if(current.releasedOn===quoted.releasedOn)change.releasedOn=undefined
   }
   setDraft(previous=>({...previous,...change}))
  }
  const closeForm=()=>{setDraft(undefined);setQuoted(undefined);confirmQuote(false);navigate()}
  const submit=async()=>{
   const values={id:current.id,name:current.name,brand:current.brand,family:current.family,vendor:current.vendor,type:current.type,alias:current.alias,
     releasedOn:current.releasedOn||(isEditing?null:undefined),
     ...(editing?{priceRevision:editing.priceRevision??0}:{}),
     ...(!isEditing&&quoted&&confirmed?{repositoryQuote:{brand:quoted.brand,alias:quoted.alias,input:quoted.input,output:quoted.output,vendorChecked:true}}:{})}
   const result=await save<Model>(isEditing?"models/edit":"models",values,isEditing?tr("已更新型号"):tr("已添加型号及默认方案"))
   if(result){closeForm();window.scrollTo(0,0)}
  }
  const brandField=<label className="catalog-brand">{tr("厂商模板")}<NativeSelect name="brand" value={current.brand??"openai"} onChange={event=>{
     const brand=event.target.value
     const defaults=brandTemplates[current.brand??"openai"]
     const next:Partial<Model>={brand}
     for(const field of ["vendor","family","type"] as const){
       if(!current[field]||current[field]===defaults?.[field])next[field]=brandTemplates[brand][field]
     }
     update(next)
   }}>{Object.entries(brandNames).map(([key,name])=><option value={key} key={key}>{name}</option>)}</NativeSelect></label>
  return <form className="ops-form catalog-workspace @container/catalog min-w-0 model-editor" onSubmit={async event=>{
   event.preventDefault()
   await submit()
 }}>
   {!isEditing&&<Block title={tr("新增型号")} help={tr("新型号使用与厂商对应的初始模板。录入后可独立编辑任务、基线与评分。")}
     action={<Button type="button" variant="outline" onClick={closeForm}><ArrowLeft/>{tr("返回型号列表")}</Button>}>
     <div className="form-grid catalog-template">
       {brandField}
       <PublicModelSearch brand={current.brand??"openai"} choose={item=>{
         const id=item.alias.toLowerCase().replace(/[^a-z0-9_-]+/g,"-").replace(/^[^a-z0-9]+/,"").slice(0,32)
         setDraft({...brandTemplates[item.brand],id,name:item.name||item.alias.slice(0,48),alias:item.alias,brand:item.brand,releasedOn:item.releasedOn})
         setQuoted(item)
         confirmQuote(false)
       }}/>
     </div>
     {quoted&&<div className="catalog-quote grid gap-[9px] border-t border-(--stroke) bg-[#f7f9fc] px-(--catalog-pad) py-[13px] text-[13px]">
       <div className="flex flex-wrap items-center gap-2">
         <strong>{tr("参考报价")}</strong>
         <bdi dir="ltr">{formatRate(quoted.input)} / {formatRate(quoted.output)} USD / 1M</bdi>
         <a className="read-link" {...newTabProps()} href={quoted.sourceUrl}>{tr("厂商公开报价链接")}</a>
       </div>
       <label className="check-label"><input type="checkbox" checked={confirmed} onChange={e=>confirmQuote(e.target.checked)}/>{tr("我已核对厂商报价，保存为官方价格。")}</label>
     </div>}
   </Block>}
   <Block title={tr("型号信息")} action={isEditing?<Button type="button" variant="outline" onClick={closeForm}><ArrowLeft/>{tr("返回型号列表")}</Button>:undefined}>
     <div className="form-grid">
       {isEditing&&brandField}
       {(["id","name","vendor","family","alias","type"] as const).map((key,i)=><label key={key} className={!isEditing&&key==="alias"?"full":undefined}>{[tr("内部标识"),tr("完整型号"),tr("厂商名称"),tr("模型系列"),tr("请求标识"),tr("适用场景")][i]}
        <Input name={key} value={(key==="vendor"||key==="type")&&current[key]===brandTemplates[current.brand??"openai"]?.[key]?tr(current[key]??""):current[key]??""} onChange={event=>update({[key]:event.target.value})} required maxLength={[32,48,35,24,80,32][i]} placeholder={[tr("小写字母、数字、短横线或下划线"),tr("展示名称"),tr("例如 Anthropic"),tr("例如 Claude"),tr("调用 API 时使用的型号标识"),tr("例如 编程与推理")][i]} readOnly={isEditing&&key==="id"}/></label>)}
       <label>{tr("型号发布日期")}<Input name="releasedOn" value={current.releasedOn??""} onChange={event=>update({releasedOn:event.target.value})} type="date" max={new Date(Date.now()+28800000).toISOString().slice(0,10)}/></label>
     </div>
   </Block>
     <EditActions text={isEditing?tr("保存型号"):tr("添加型号")} onCancel={closeForm}/>
 </form>
 }
 const mappingLabels={numeric:tr("已关联数值参考"),family:tr("仅有同家族参考"),comparison:tr("已配置行为基线"),missing:tr("待补充目标参考"),off:tr("未启用")}
 const rows=data.suites.filter(suite=>!brand||models.get(suite.model)?.brand===brand).map(suite=>{
   const model=models.get(suite.model)!
   const counts=requestCounts(suite)
   const numeric=numericFor(suite)
   const coverage=bank&&counts.numeric>=numeric.minimumSamples?numericCoverage(bank.references,[model.alias,...suite.aliases??[]],numeric):undefined
   let key:keyof typeof mappingLabels="missing"
   if(!suite.enabled)key="off"
   else if(coverage?.references.length)key="numeric"
   else if(coverage?.covered)key="family"
   else if(suite.baseline&&counts.comparisons>=6)key="comparison"
   else if(!counts.numeric)key="off"
   return {model,suite,key,samples:counts.numeric}
 })
 return <div className="catalog-workspace @container/catalog min-w-0 catalog-models"><Block title={tr("型号与验真方案")} help={tr("每个具体型号单独管理检测器、规则版本、能力题库和行为基线。")}
   action={<div className="bank-toolbar min-w-0">
     <Button type="button" variant="outline" onClick={()=>navigate("repository")}>{tr("在线报价与仓库")}</Button>
     <Button type="button" variant="outline" onClick={()=>navigate("library")}><Database/>{tr("数值参考库")}</Button>
     <Button type="button" variant="outline" onClick={()=>navigate("gpt-rules")}><Fingerprint/>{tr("GPT 指纹规则")}</Button>
     <Button type="button" className="col-span-1!" onClick={()=>navigate("new")}><Plus/>{tr("新增型号")}</Button>
   </div>}>
  <div className="model-plan-list">
  <Grid items={newestModels(rows.filter(row=>!mapping||mapping===row.key),row=>row.model)}
   filters={<><NativeSelect aria-label={tr("厂商")} value={brand} onChange={event=>setBrand(event.target.value)}>
    <option value="">{tr("全部厂商")}</option>
    {[...new Map(data.models.map(m=>[m.brand,m.vendor])).entries()].map(([id,label])=><option key={id} value={id}>{tr(label)}</option>)}
   </NativeSelect>
   <NativeSelect aria-label={tr("参考型号")} value={mapping} disabled={!bank} onChange={event=>filterMapping(event.target.value)}>
     <option value="">{tr("全部状态")}</option>
     {bank&&Object.entries(mappingLabels).map(([key,label])=><option key={key} value={key}>{label} ({rows.filter(row=>row.key===key).length})</option>)}
   </NativeSelect></>}
   headers={[tr("型号"),tr("官方价格"),tr("厂商")+" / "+tr("检测器"),tr("能力题 / 数值样本"),tr("基价 · 输入 / 输出"),tr("状态"),tr("操作")]}
   terms={({model,suite})=>[model.name,model.vendor,tr(model.vendor),model.alias,suite.label,modelCheckLabel(suite.label,model.name),...suite.aliases??[]].join(" ")} placeholder={tr("搜索型号、厂商或验真方案")}
   render={({model,suite,key,samples})=>{
     const date=modelReleaseDate(model)
     return <tr key={suite.model}><td><span className="list-model [&>:first-child]:flex-none"><ModelIcon model={model} size={19}/><b>{model.name}</b></span><small>{model.alias}</small>{date&&<small><time dateTime={date}>{date}</time>{!model.releasedOn&&" · models.dev"}</small>}</td>
       <td data-label={tr("官方价格")}><button type="button" className="price-link" aria-label={tr("官方价格")+" "+model.name} onClick={()=>navigate("official-price",model.id)}>
         {model.officialPrice?<bdi dir="ltr">{formatRate(model.officialPrice.input)} / {formatRate(model.officialPrice.output)}</bdi>:tr("设置官方价格")}</button>
         <small>{model.officialPrice?"USD / 1M":tr("未配置")}{model.officialPrice?.source==="models.dev"&&" · models.dev"}</small></td>
       <td data-label={tr("厂商")+" / "+tr("检测器")}>{tr(model.vendor)}<small>{adapterNames[suite.adapter]} · <bdi dir="ltr">v{suite.number}</bdi></small></td>
       <td data-label={tr("能力题 / 数值样本")}>{requestCounts(suite).tasks} / {samples}<small>{!bank?tr("正在读取参考库…"):mappingLabels[key]}</small></td>
       <td className="catalog-base-price" data-label={tr("基价 · 输入 / 输出")}><button type="button" className="price-link" aria-label={tr("编辑模型价格")+" "+model.name} onClick={()=>navigate("price",model.id)}>
         {model.price?<bdi dir="ltr">{formatRate(model.price.input)} / {formatRate(model.price.output)}</bdi>:tr("设置价格")}</button>
         <small>{model.price?"USD / 1M":tr("未配置")}</small></td>
       <td><Flag on={suite.enabled}>{suite.enabled?tr("启用"):tr("已暂停")}</Flag></td>
       <td><div className="model-plan-actions min-w-[115px]">
         <button type="button" onClick={()=>navigate("edit",model.id)}><Pencil size={14}/>{tr("编辑型号")}</button>
         <button type="button" onClick={()=>select(suite)}>{tr("编辑方案")}</button>
         <button className="danger" type="button" onClick={async()=>{
           if(!await confirmAction(tr("删除型号 {{name}}？仅未被历史记录引用的型号可以删除。",{name:model.name})))return
           await save("models/delete",{id:model.id},tr("已删除型号"))
         }}><Trash2 size={14}/>{tr("删除")}</button>
       </div></td></tr>
   }}/>
  </div>
 </Block></div>
}
