import {PriceRepository} from "./price-repository"
import {PriceEditor} from "./price-editor"
import {formatRate} from "../commerce-ui"
import {tr} from "../i18n"
import {useEffect,useState} from "react"
import {History,Plus,Trash2,Database,Pencil} from "lucide-react"
import type {Model} from "../data"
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
import {DetectorSettings,numericFor} from "./detectors"
import {channelMaximum,sampleExtras} from "../verification-plan"
import {requestCounts,recoveryLimit,extensionLimit} from "../detection"
import {taskLabels,taskProfiles,taskProfileFor,type TaskProfile} from "../task-profiles"
import {inferBrand} from "../endpoint"
import {numericCoverage,type FingerprintIndex} from "../fingerprint-types"
import {BaselineImport} from "./baseline-import"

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

function PublicModelSearch({choose}:{choose:(item:RepositoryModel)=>void}){
 const [query,setQuery]=useState(""),[rows,setRows]=useState<RepositoryModel[]>([]),[busy,setBusy]=useState(false),[error,setError]=useState("")
 const search=async()=>{
  setBusy(true);setError("")
  try{setRows(await get<RepositoryModel[]>("ops/model-price/repository/models?q="+encodeURIComponent(query)))}catch(error){setError(messageFor(error));setRows([])}finally{setBusy(false)}
 }
 return <div className="model-repository-search" role="search">
  <label>{tr("从公开仓库搜索模型")}
   <div className="ops-inline"><Input dir="ltr" value={query} maxLength={80} placeholder={tr("输入模型名称或厂商")} onChange={event=>setQuery(event.target.value)} onKeyDown={event=>{if(event.key==="Enter"){event.preventDefault();void search()}}}/><Button type="button" variant="outline" disabled={busy} onClick={()=>void search()}>{busy?tr("读取中…"):tr("搜索")}</Button></div>
  </label>
  {error&&<p className="ops-error" role="alert">{error}</p>}
  {!!rows.length&&<div className="model-repository-results">{rows.map(item=><button type="button" key={item.brand+":"+item.alias} onClick={()=>choose(item)}><bdi dir="ltr">{item.alias}</bdi><small>{item.brand} · {formatRate(item.input)} / {formatRate(item.output)} USD / 1M{item.releasedOn?" · "+item.releasedOn:""}</small></button>)}</div>}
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
 const channels=Math.max(...(["openai","anthropic","responses","google"] as const).map(protocol=>channelMaximum(channel,item.alias,protocol,protocol==="openai"?undefined:"openai")))
 const counts=calls.total+extras+channels+1+(calls.numeric&&numericPlan.behavior!==false?3:0)
 const update=(change:Partial<Suite>)=>set({...draft,...change})
 useEffect(()=>{
   const controller=new AbortController()
   get<FingerprintIndex>("ops/fingerprints",controller.signal).then(setBank).catch(e=>{if(!controller.signal.aborted)fail(messageFor(e))})
   get<Version[]>("ops/suites/"+active.model,controller.signal).then(history).catch(e=>{if(!controller.signal.aborted)fail(messageFor(e))})
   return ()=>controller.abort()
 },[active.model])
 return <form onSubmit={async e=>{
   e.preventDefault()
   const result=await save("suites",draft,tr("已发布新的验真方案"))
   if(result)close()
 }}>
   <Block title={item.name+tr(" · 检测方案")} hint={adapterNames[draft.adapter]+tr(" 检测器 · 当前版本 v")+active.number+tr(" · 新版本最多 ")+counts+tr(" 次调用")}
     action={<Button variant="outline" type="button" onClick={close}>{tr("返回型号列表")}</Button>}>
    <div className="form-grid">
      <label>{tr("方案名称")}<Input required maxLength={64} value={draft.label} onChange={e=>update({label:e.target.value})}/></label>
      <label>{tr("载入历史版本")}<NativeSelect aria-label={tr("载入历史版本")} value="" onChange={e=>{
        const selected=versions.find(v=>v.suite.number===Number(e.target.value))
        if(selected){set({...selected.suite,number:active.number});setAliasText(selected.suite.aliases?.join(", ")??"")}
      }}>
        <option disabled value="">{tr("选择一个版本作为编辑起点")}</option>
        {versions.map(row=><option key={row.suite.number} value={row.suite.number}>v{row.suite.number} · {row.createdAt?timestamp(row.createdAt):tr("初始方案")} · {row.suite.label}</option>)}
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
   <Block title={tr("渠道评分项目")} hint={tr("按掺水规则分配 100 分。下列数字是原始权重，实际分值按本次适用项目折算。")}>
     <div className="form-grid">
       {(["vision","injection","tools","web","cache","native"] as (keyof ChannelPlan)[]).map(key=><label key={key} className="check-label">
         <input type="checkbox" checked={channel[key]} onChange={event=>update({channel:{...channel,[key]:event.target.checked}})}/>
         {key==="native"?tr("厂商协议核对"):tr(sectionNames[key])} <small>{key==="native"?"8 / 10":key==="vision"?"8 / 15":sectionWeights[key]}</small>
       </label>)}
     </div>
     <p className="ops-help">{tr("数值指纹权重 36，由上方检测器控制。推理题单列能力分。关闭的项目不发起额外请求。")}</p>
   </Block>
   <Block title={tr("客观能力任务")} hint={tr("动态题只影响能力测试，身份判断仍需对应型号的参考样本。")}>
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
    <div className="ops-inline">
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
    <div className="ops-inline">
     <BaselineImport key={JSON.stringify(draft.aliases)} alias={item.alias} aliases={draft.aliases} apply={update}/>
     <label>{tr("基线标识")}<Input maxLength={70} value={draft.baseline} onChange={e=>update({baseline:e.target.value})} placeholder={tr("记录目标、对照型号与基线批次")}/></label>
     {draft.comparison.length>0&&<div className="task-row contrast task-head"><span/><span>{tr("题干与四个选项")}</span><span>{tr("目标")}</span><span>{tr("对照")}</span><span/></div>}
     {draft.comparison.map((item,i)=><div className="task-row contrast" key={i}>
       <span>{i+1}</span>
       <textarea rows={2} required maxLength={700} value={item.prompt} aria-label={tr("基线题目 ")+(i+1)} placeholder={tr("写明题干与 A、B、C、D 四个选项")} onChange={e=>update({comparison:draft.comparison.map((t,k)=>k===i?{...t,prompt:e.target.value}:t)})}/>
       {(["target","control"] as const).map(key=><NativeSelect key={key} aria-label={(key==="target"?tr("目标题 "):tr("对照题 "))+(i+1)} value={item[key]}
        onChange={e=>update({comparison:draft.comparison.map((t,k)=>k===i?{...t,[key]:e.target.value}:t)})}>
        {["A","B","C","D"].map(c=><option key={c}>{c}</option>)}
       </NativeSelect>)}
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
 const {data,save,fail}=useOps()
 const [create,show]=useState<Partial<Model>>()
 const [editing,setEditing]=useState<Model>()
 const [draft,setDraft]=useState<Partial<Model>>()
 const [pricing,setPricing]=useState<{item:Model,official:boolean}>()
 const [repository,openRepository]=useState(false)
 const [library,setLibrary]=useState(false)
 const [bank,setBank]=useState<FingerprintIndex>()
 useEffect(()=>{
   if(library)return
   const controller=new AbortController()
   get<FingerprintIndex>("ops/fingerprints",controller.signal).then(setBank).catch(error=>{if(!controller.signal.aborted)fail(messageFor(error))})
   return ()=>controller.abort()
 },[library])
 const [plan,open]=useState<Suite>()
 const [brand,setBrand]=useState("")
 const [mapping,filterMapping]=useState("")
 const models=new Map(data.models.map(m=>[m.id,m]))
 const select=(suite?:Suite)=>{open(suite);window.scrollTo(0,0)}
 if(library)return <FingerprintLibrary close={()=>setLibrary(false)} create={item=>{
   const brand=inferBrand(item.id)
   const template=data.models.find(model=>model.brand===brand&&brand!=="other")
   setLibrary(false)
   const next={id:item.id.toLowerCase().replace(/[^a-z0-9_-]+/g,"-").slice(0,32),alias:item.id.slice(0,80),
     name:item.label.slice(0,48),brand,family:item.familyName.slice(0,24),vendor:template?.vendor??"",type:template?.type??tr("通用")}
   setDraft(next)
   show(next)
   window.scrollTo(0,0)
 }}/>
 if(repository)return <PriceRepository close={()=>openRepository(false)}/>
 if(pricing)return <PriceEditor item={pricing.item} official={pricing.official} close={()=>setPricing(undefined)}/>
 if(plan)return <SuiteEditor active={plan} close={()=>select()}/>
 if(create||editing){
  const current=draft??editing??create??{}
  const isEditing=!!editing
  const update=(change:Partial<Model>)=>setDraft(previous=>({...current,...previous,...change}))
  const closeForm=()=>{show(undefined);setEditing(undefined);setDraft(undefined)}
  const submit=async()=>{
   const values={id:current.id,name:current.name,brand:current.brand,family:current.family,vendor:current.vendor,type:current.type,alias:current.alias,releasedOn:current.releasedOn}
   if(!values.releasedOn)delete values.releasedOn
   const result=await save<Model>(isEditing?"models/edit":"models",values,isEditing?tr("已更新型号"):tr("已添加型号及默认方案"))
   if(result){closeForm();window.scrollTo(0,0)}
  }
  return <form onSubmit={async event=>{
   event.preventDefault()
   await submit()
 }}>
   <Block title={isEditing?tr("编辑型号"):tr("新增型号")} hint={tr("新型号使用与厂商对应的初始模板。录入后可独立编辑任务、基线与评分。")}>
     {!isEditing&&<PublicModelSearch choose={item=>{
       const brand=brandTemplates[item.brand]?item.brand:inferBrand(item.alias)
       const template=brandTemplates[brand]??brandTemplates.other
       const next={...template,id:item.alias.toLowerCase().replace(/[^a-z0-9_-]+/g,"-").slice(0,32),name:item.alias.slice(0,48),alias:item.alias.slice(0,80),brand,vendor:template.vendor??"",family:template.family??item.alias.split(/[\s.-]+/)[0].slice(0,24),type:template.type??tr("通用")}
       setDraft(next)
     }}/>}
     <div className="form-grid">
       <label>{tr("厂商模板")}<NativeSelect name="brand" value={current.brand??"openai"} onChange={event=>update({brand:event.target.value,...brandTemplates[event.target.value]})}>{Object.entries(brandNames).map(([key,name])=><option value={key} key={key}>{name}</option>)}</NativeSelect></label>
       {(["id","name","vendor","family","alias","type"] as const).map((key,i)=><label key={key}>{[tr("内部标识"),tr("完整型号"),tr("厂商名称"),tr("模型系列"),tr("请求标识"),tr("适用场景")][i]}
        <Input name={key} value={current[key]??""} onChange={event=>update({[key]:event.target.value})} required maxLength={[32,48,35,24,80,32][i]} placeholder={[tr("小写字母、数字、短横线或下划线"),tr("展示名称"),tr("例如 Anthropic"),tr("例如 Claude"),tr("调用 API 时使用的型号标识"),tr("例如 编程与推理")][i]} readOnly={isEditing&&key==="id"}/></label>)}
       <label>{tr("型号发布日期")}<Input name="releasedOn" value={current.releasedOn??""} onChange={event=>update({releasedOn:event.target.value})} type="date" max={new Date(Date.now()+28800000).toISOString().slice(0,10)}/></label>
     </div>
     <EditActions text={isEditing?tr("保存型号"):tr("添加型号")} onCancel={closeForm}/>
   </Block>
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
 }).sort((a,b)=>{
   const left=a.model.releasedOn?Date.parse(a.model.releasedOn):Number.NEGATIVE_INFINITY
   const right=b.model.releasedOn?Date.parse(b.model.releasedOn):Number.NEGATIVE_INFINITY
   return right-left||a.model.name.localeCompare(b.model.name)||a.model.id.localeCompare(b.model.id)
 })
 return <Block title={tr("型号与验真方案")} hint={tr("每个具体型号单独管理检测器、规则版本、能力题库和行为基线。")}
   action={<div className="bank-toolbar"><Button type="button" variant="outline" onClick={()=>openRepository(true)}>{tr("在线报价与仓库")}</Button><Button type="button" variant="outline" onClick={()=>setLibrary(true)}><Database/>{tr("数值参考库")}</Button><Button type="button" onClick={()=>{const next={brand:"openai",...brandTemplates.openai};setDraft(next);show(next)}}><Plus/>{tr("新增型号")}</Button></div>}>
  <Grid key={brand+":"+mapping} items={rows.filter(row=>!mapping||mapping===row.key)}
   filters={<><NativeSelect aria-label={tr("厂商")} value={brand} onChange={event=>setBrand(event.target.value)}>
    <option value="">{tr("全部厂商")}</option>
    {[...new Map(data.models.map(m=>[m.brand,m.vendor])).entries()].map(([id,label])=><option key={id} value={id}>{tr(label)}</option>)}
   </NativeSelect>
   <NativeSelect aria-label={tr("参考型号")} value={mapping} disabled={!bank} onChange={event=>filterMapping(event.target.value)}>
     <option value="">{tr("全部状态")}</option>
     {bank&&Object.entries(mappingLabels).map(([key,label])=><option key={key} value={key}>{label} ({rows.filter(row=>row.key===key).length})</option>)}
   </NativeSelect></>}
   headers={[tr("型号"),tr("官方价格"),tr("厂商"),tr("检测器"),tr("版本"),tr("能力题 / 数值样本"),tr("基价 · 输入 / 输出"),tr("状态"),tr("操作")]}
   terms={({model,suite})=>[model.name,model.vendor,model.alias,suite.label,...suite.aliases??[]].join(" ")} placeholder={tr("搜索型号、厂商或验真方案")}
   render={({model,suite,key,samples})=>{
     return <tr key={suite.model}><td><span className="list-model"><ModelIcon model={model} size={19}/><b>{model.name}</b></span><small>{model.alias}</small></td>
       <td><button type="button" className="price-link" aria-label={tr("官方价格")+" "+model.name} onClick={()=>{setPricing({item:model,official:true});window.scrollTo(0,0)}}>
         {model.officialPrice?<bdi dir="ltr">{formatRate(model.officialPrice.input)} / {formatRate(model.officialPrice.output)}</bdi>:tr("设置官方价格")}</button>
         <small>{model.officialPrice?"USD / 1M":tr("未配置")}{model.officialPrice?.source==="models.dev"&&" · models.dev"}</small></td>
       <td>{tr(model.vendor)}</td><td>{adapterNames[suite.adapter]}</td><td>v{suite.number}</td><td>{requestCounts(suite).tasks} / {samples}<small>{!bank?tr("正在读取参考库…"):mappingLabels[key]}</small></td>
       <td><button type="button" className="price-link" aria-label={tr("编辑模型价格")+" "+model.name} onClick={()=>{setPricing({item:model,official:false});window.scrollTo(0,0)}}>
         {model.price?<bdi dir="ltr">{formatRate(model.price.input)} / {formatRate(model.price.output)}</bdi>:tr("设置价格")}</button>
         <small>{model.price?"USD / 1M":tr("未配置")}</small></td>
       <td><Flag on={suite.enabled}>{suite.enabled?tr("启用"):tr("已暂停")}</Flag></td>
       <td><div className="ops-inline"><button type="button" onClick={()=>{setEditing(model);setDraft(model);window.scrollTo(0,0)}}><Pencil size={14}/>{tr("编辑型号")}</button><button type="button" onClick={async()=>{if(!window.confirm(tr("删除型号 {{name}}？仅未被历史记录引用的型号可以删除。",{name:model.name})))return;await save("models/delete",{id:model.id},tr("已删除型号"))}}><Trash2 size={14}/>{tr("删除")}</button><button type="button" onClick={()=>select(suite)}>{tr("编辑方案")}</button></div></td></tr>
   }}/>
 </Block>
}
