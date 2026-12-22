import {behaviorPlan,channelMaximum,sampleExtras,usageEstimate} from "./verification-plan"
import {modelFamily,referenceFamily,resolveModelPlan} from "./chanshui-family"
import {numericCoverage} from "./fingerprint-types"
import {channelOptions,injectionBudget,sectionNames} from "./chanshui-score"
import {DrawingExample} from "./drawing-example"
import {RecentPelicans} from "./pelicans"
import {DrawingPanel} from "./usage-report"
import type {DrawingResult} from "./usage"
import {language,tr} from "./i18n"
import {useEffect,useMemo,useRef,useState} from "react"
import {ArrowRight,Bike,ChevronDown,Fingerprint,FlaskConical,Globe2,Layers3,Image,Database,KeyRound,LockKeyhole,Play,RefreshCw,ScanSearch,ScanLine,ShieldCheck,SlidersHorizontal,Wrench,Zap} from "lucide-react"
import {get,messageFor,post,RequestError} from "./api"
import {models,providers,protocols,ratioText} from "./data"
import {Link,useApp} from "./state"
import {lastTestAddress,useTokenModels} from "./use-token-models"
import {ModelIcon} from "./visuals"
import {Input} from "./ui/input"
import {NativeSelect} from "./ui/native-select"
import {Button} from "./ui/button"
import {reportProvider} from "./report-provider"
import {detectorsFor,detectorDescriptions} from "./detection"
import {Duration,VerificationProgressPanel} from "./verification-progress"
import {aliasPattern,baseAddress,sameAccess,inferBrand,inferProtocol,protocolSources,selectProtocol,requestDestination,type PlanCatalog,type TestKind,type VerificationProgress,type VerificationJob} from "./endpoint"

function verificationPlan(catalog:PlanCatalog|undefined,name:string){
  if(!catalog||!name)return
  const configured=resolveModelPlan(catalog.plans,name)
  if(configured)return configured
  const {references,covered}=numericCoverage(catalog.references,[name])
  const numeric=catalog.fallback.numeric!
  const ready=covered&&numeric.samples>=numeric.minimumSamples
  return {...catalog.fallback,brand:inferBrand(name),numeric:{...numeric,ready,referenceIds:references,
    extensionBudget:ready?numeric.extensionBudget:0,recoveryBudget:ready?numeric.recoveryBudget:0}}
}

function SampleCoverage({catalog,plan,name}:{catalog:PlanCatalog,plan:PlanCatalog["fallback"],name:string}){
  const numeric=plan.numeric
  if(!numeric?.samples)return null
  const refs=catalog.references.filter(ref=>numeric.referenceIds.includes(ref.id))
  const family=modelFamily(plan.alias||name)
  const related=!refs.length&&numeric.ready?catalog.references.filter(ref=>referenceFamily(ref.family)===family):[]
  // Only public library IDs and family names may appear in the link.
  const query=refs.length===1?refs[0].id:related[0]?.familyName??""
  const url="verify?tab=library"+(query?"&q="+encodeURIComponent(query):"")
  return <div className="sample-coverage" data-covered={refs.length>0} role="status">
    <div>
      {refs.length?<><span>{tr("参考型号")} <bdi>{refs.map(ref=>ref.label).join(" / ")}</bdi></span>
        <span>{refs.every(ref=>ref.samples!==undefined)&&<>{tr("参考回答")} <bdi>{refs.reduce((sum,ref)=>sum+ref.samples!,0).toLocaleString(language)}</bdi> · </>}
          {tr("{{count}} 个有效数值",{count:refs.reduce((sum,ref)=>sum+ref.numbers,0).toLocaleString(language)})}</span></>:
        <span>{related.length?tr("仅有 {{family}} 家族的 {{count}} 个参考型号，无法确认具体版本。",{family:related[0].familyName,count:related.length}):
          tr("当前样本库未覆盖该型号，完成检测后会标明证据范围。")}</span>}
    </div>
    <Link to={url} className="read-link">{tr("样本库")}<ArrowRight size={13}/></Link>
  </div>
}

export function TestLab(){
  const {r,go,notify}=useApp()
  const drawingOnly=r.tab==="pelican"
  const [drawing,showDrawing]=useState<DrawingResult>()
  const [drawingStart,setDrawingStart]=useState(0)
  const [recentRevision,setRecentRevision]=useState(0)
  const drawingArea=useRef<HTMLElement>(null)
  const group=r.site?.groups.find(g=>g.id===r.group)??r.site?.groups[0]
  const initial=models.find(m=>m.id===r.probe)??group?.models[0]??r.site?.models[0]
  const [catalog,setCatalog]=useState<PlanCatalog>()
  const plans=catalog?.plans??[]
  const [address,setAddress]=useState(()=>r.site?.simulated?"":r.site?.access??lastTestAddress())
  const [providerName,setProviderName]=useState("")
  const [share,setShare]=useState(true)
  const [chosen,choose]=useState(()=>r.site&&r.group?r.site.id+"/"+r.group:"")
  const groupHint=address===r.site?.access?group?.protocol:undefined
  const discoveryProtocol=inferProtocol(address,groupHint)
  const tokenModels=useTokenModels(initial?.alias??"",address,discoveryProtocol)
  const {password,alias,ids,status,notice}=tokenModels
  const discovering=status==="loading",manual=status==="manual"
  const [tokenizer,setTokenizer]=useState(true)
  const [recover,setRecover]=useState(true)
  const [compareStyle,setCompareStyle]=useState(true)
  const [tools,setTools]=useState(true)
  const [injection,setInjection]=useState(true)
  const [capabilities,setCapabilities]=useState<{vision?:boolean,web?:boolean,cache?:boolean,conversation?:boolean}>({})
  const [concurrency,setConcurrency]=useState("4"),[timeout,setTimeoutSeconds]=useState("")
  const advanced=catalog?.optionsVersion===2
  const [pelican,setPelican]=useState(false)
  const [mode,selectMode]=useState<"fast"|"standard"|"deep"|"quick">("fast")
  function setMode(value:typeof mode){
    selectMode(value)
    setCapabilities({})
  }
  const kind:TestKind=mode==="quick"?"quick":"full"
  const [busy,pending]=useState(false),[cancelling,setCancelling]=useState(false)
  const [failed,setFailed]=useState(false),[reload,refresh]=useState(0),[now,tick]=useState(Date.now)
  const [progress,setProgress]=useState<VerificationProgress|null>(null),[connectionIssue,setConnectionIssue]=useState(false)
  const control=useRef<AbortController|null>(null),jobId=useRef("")
  useEffect(()=>{
    const controller=new AbortController()
    setFailed(false)
    get<PlanCatalog>("verification/plans?withDefaults=1",controller.signal).then(setCatalog).catch(()=>{if(!controller.signal.aborted)setFailed(true)})
    return ()=>controller.abort()
  },[reload])
  useEffect(()=>{
    const leave=()=>{
      const id=jobId.current
      if(id)void post("verification/jobs/"+id+"/cancel",{}).catch(()=>undefined)
      control.current?.abort()
    }
    window.addEventListener("pagehide",leave)
    return ()=>{leave();window.removeEventListener("pagehide",leave)}
  },[])
  useEffect(()=>{if(!busy)return;const timer=setInterval(()=>tick(Date.now()),250);return ()=>clearInterval(timer)},[busy])
  const name=alias.trim(),plan=useMemo(()=>verificationPlan(catalog,name),[catalog,name])
  const known=models.find(m=>m.id===plan?.model)??models.find(m=>m.alias===name)
  const declared=Object.hasOwn(tokenModels.protocols,name)&&Array.isArray(tokenModels.protocols[name])?tokenModels.protocols[name]:[]
  const selection=selectProtocol(address,name,plan?.brand,declared,groupHint)
  const {protocol}=selection
  const base=baseAddress(address,protocol),validName=!!name&&aliasPattern.test(name)
  const bindings=!drawingOnly&&base&&known?providers.flatMap(site=>{
    if(site.simulated||!sameAccess(site.access,base,protocol))return []
    return site.groups.filter(g=>g.protocol===protocol&&g.models.some(m=>m.id===known.id))
      .map(g=>({service:site.id,group:g.id,key:site.id+"/"+g.id,label:site.name+" · "+g.name+(g.ratio===null?"":" · "+ratioText(g.ratio))}))
  }):[]
  const bound=bindings.find(b=>b.key===chosen)
  const destination=base&&validName?requestDestination(base,protocol,name):""
  const alternate=!drawingOnly&&base&&validName&&selection.fallback?requestDestination(base,selection.fallback,name):""
  const full=!drawingOnly&&kind==="full"
  const behavior=behaviorPlan(full?plan?.numeric:undefined,compareStyle)
  const fast=full&&mode==="fast"
  const tokenizerRequests=full?(plan?.tokenizerRequests??(plans.some(p=>p.tokenizerRequests)?14:0)):0
  const useTokenizer=tokenizer&&tokenizerRequests>0
  const budget=full&&plan?.numeric?.ready?plan.numeric.recoveryBudget??0:0
  const recovery=recover?budget:0
  const extension=full&&plan?.numeric?.ready&&recover?plan.numeric.extensionBudget??0:0
  const fixed=(fast?1+(plan?.numeric?.samples??3):full?plan?.fullRequests??12:plan?.quickRequests??3)+Number(pelican)
  const supported=channelOptions(name,protocol,plan?.channel)
  const extended=mode==="standard"||mode==="deep"
  const conversation=full&&supported.cache&&(capabilities.conversation??mode==="deep")
  const checks={injection:full&&supported.injection&&injection,tools:full&&supported.tools&&tools,
    vision:full&&supported.vision&&(capabilities.vision??extended),web:full&&supported.web&&(capabilities.web??extended),
    cache:full&&supported.cache&&(conversation||!!capabilities.cache),native:full&&supported.native}
  const extra=channelMaximum(checks,name,protocol,selection.fallback)
  const addedSamples=sampleExtras(plan?.numeric?.samples??3,extension,recovery)
  const plannedSamples=plan?.numeric?.samples??3
  const minimum=fixed+(behavior.replaces?behavior.additional:0)+Number(useTokenizer)+Number(checks.tools)+Number(checks.injection)+Number(checks.vision)+Number(checks.cache)+Number(checks.web)
  const count=fixed+extra+(useTokenizer?tokenizerRequests:0)+addedSamples+behavior.additional
  const [low,high]=usageEstimate({
    samples:full&&!behavior.replaces?plannedSamples:0,maxSamples:full&&!behavior.replaces?plannedSamples+addedSamples:0,
    tasks:fast?0:full?plan?.taskCount??9:3,tokenizer:useTokenizer?tokenizerRequests:0,checks,pelican,behavior:behavior.enabled
  },known?.officialPrice)
  const definitions=plan?.detectors??detectorsFor({})
  const enabled=definitions.filter(item=>item.enabled&&(!fast||!["ability","repeat","fingerprint"].includes(item.id))&&
    (item.id!=="numeric"||!behavior.replaces)&&(item.id!=="repeat"||plan?.taskEngine==="custom")&&
    (item.id!=="tokenizer"||useTokenizer)&&(item.id!=="fingerprint"||!!plan?.comparisonCount)&&(full||!["numeric","fingerprint","repeat"].includes(item.id)))
  const extras=(["injection","tools","vision","web","cache"] as const).filter(key=>checks[key])
  const extraDetails={
    injection:[ScanSearch,tr("按输入用量估算额外前缀，最多增加 {{count}} 次请求",{count:injectionBudget(name,protocol)})],
    tools:[Wrench,tr("检查工具名称、参数和结果能否正确传递。")],
    web:[Globe2,tr("增加 1 次搜索请求，服务商可能另收联网费用。")],
    cache:[Database,tr("增加 6 次连续请求，核对缓存读写用量。")],
    vision:[Image,tr("增加 1 次读图请求，核对 20 根 K 线的收盘价之和。")]
  } as const
  const selectionLabels=[...enabled.filter(item=>["ability","numeric","tokenizer","fingerprint"].includes(item.id)).map(item=>tr(item.label)),
    ...extras.map(key=>tr(key==="cache"&&conversation?"多轮对话与缓存":sectionNames[key])),...(checks.native?[tr(protocol==="anthropic"?"Claude 协议校验":protocol==="responses"?"GPT 协议校验":"DeepSeek 协议校验")]:[]),...(behavior.replaces?[tr("行为比对")]:[]),...(pelican?[tr("鹈鹕降智测试")]:[])]
  const vendors=useMemo(()=>{
    const groups=new Map<string,string[]>()
    for(const id of ids){
      const configured=catalog&&resolveModelPlan(catalog.plans,id)
      const vendor=configured?.vendor??models.find(m=>m.brand===inferBrand(id))?.vendor??tr("其他")
      if(!groups.has(vendor))groups.set(vendor,[])
      groups.get(vendor)!.push(id)
    }
    return groups
  },[ids,catalog])
  async function cancelRun(save=false){
    const id=jobId.current
    if(!id||cancelling)return
    setCancelling(true)
    try{await post("verification/jobs/"+id+(save?"/finish":"/cancel"),{})}
    catch(error){notify(messageFor(error),"error")}
    finally{setCancelling(false)}
  }
  async function run(event:React.FormEvent<HTMLFormElement>){
    event.preventDefault()
    if(busy||discovering)return
    if(!base||!validName||!password.current?.value.trim()){notify(tr("请填写有效的接口地址、API Key 和模型 ID。"),"error");return}
    notify("")
    const publicName=share&&!drawingOnly&&!bindings.length?providerName.trim():""
    if(publicName&&!reportProvider(publicName)){
      notify(tr("请填写公开名称或域名，勿包含密钥、路径或联系方式。"),"error")
      return
    }
    const progressId=crypto.randomUUID(),controller=new AbortController()
    if(drawingOnly){
      const began=Date.now()
      setDrawingStart(began);tick(began)
      pending(true);control.current=controller;showDrawing(undefined)
      if(window.matchMedia("(max-width:760px)").matches){
        requestAnimationFrame(()=>drawingArea.current?.scrollIntoView({block:"start",behavior:"instant"}))
      }
      try{
        const result=await post<DrawingResult>("verification/pelican",{address,alias:name,protocol,token:password.current.value.trim()},controller.signal)
        showDrawing(result)
        if(result.state==="ready")setRecentRevision(value=>value+1)
      }catch(error){
        if(!controller.signal.aborted){
          showDrawing({state:"failed",durationMs:Date.now()-began})
          notify(messageFor(error),"error")
        }
      }
      finally{pending(false);control.current=null}
      return
    }
    control.current=controller;jobId.current=progressId
    const routing={declared,group:groupHint,fallback:selection.fallback}
    const payload={progressId,...(advanced&&full?{conversation,concurrency:Number(concurrency),timeoutSeconds:timeout?Number(timeout):undefined}:{}),share,providerName:publicName||undefined,binding:share&&bound?{service:bound.service,group:bound.group}:undefined,pelican,...checks,behavior:behavior.enabled,requestLimit:count,expanded:!fast,tokenizer:useTokenizer,recovery,extension,routing,bankId:plan?.numeric?.bankId??plans[0]?.numeric?.bankId,address,alias:name,protocol,suiteNumber:plan?.number??1,kind,preset:mode==="quick"?undefined:mode,token:password.current.value.trim()}
    setProgress({status:"queued",percent:0,completed:0,total:count,requestCount:0,requestTotal:count,protocol,startedAt:Date.now(),currentLabel:"准备检测方案",
      detectors:enabled.map(item=>({id:item.id,label:item.label,status:"waiting",completed:0,total:0}))})
    pending(true);tick(Date.now());setConnectionIssue(false)
    requestAnimationFrame(()=>document.getElementById("verification-progress")?.scrollIntoView({block:"start",behavior:"instant"}))
    try{
      let job:VerificationJob
      try{job=await post<VerificationJob>("verification/jobs",payload,controller.signal)}
      catch(error){
        if(controller.signal.aborted)throw error
        // Recover the known job ID without resubmitting any paid upstream calls.
        try{job=await get<VerificationJob>("verification/jobs/"+progressId,controller.signal)}
        catch{throw error}
      }
      payload.token=""
      while(!controller.signal.aborted){
        setProgress(job.progress)
        if(job.reportId){jobId.current="";go("#/check/"+job.reportId);return}
        if(job.progress.status==="cancelled"){notify(tr("检测已取消"));break}
        if(job.progress.status==="failed")throw new RequestError(job.error??tr("检测未完成，请检查接口后重试"),502)
        await new Promise(resolve=>window.setTimeout(resolve,900))
        for(let attempt=0;;attempt++){
          try{job=await get<VerificationJob>("verification/jobs/"+progressId,controller.signal);setConnectionIssue(false);break}
          catch(error){
            if(controller.signal.aborted||error instanceof RequestError&&error.status===404||attempt>=8)throw error
            setConnectionIssue(true)
            await new Promise(resolve=>window.setTimeout(resolve,Math.min(5000,1000+attempt*500)))
          }
        }
      }
    }catch(error){
      if(!controller.signal.aborted)notify(messageFor(error),"error")
      setProgress(current=>current&&!current.finishedAt?{...current,status:"failed",currentLabel:messageFor(error),finishedAt:Date.now(),
        detectors:current.detectors.filter(item=>item.completed>0).map(item=>item.status==="running"?{...item,status:"failed"}:item),
        tasks:current.tasks?.filter(item=>item.completed>0)}:current)
    }finally{
      payload.token="";pending(false);jobId.current="";control.current=null;setCancelling(false)
    }
  }
  return <div className={"test-wrap verification-layout"+(busy&&!drawingOnly?" is-executing":"")}>
    {progress&&<VerificationProgressPanel progress={progress} model={known?.name||name} host={base?new URL(base).hostname:""} now={now} cancelling={cancelling} cancel={()=>void cancelRun()} finish={()=>void cancelRun(true)} close={()=>setProgress(null)}/>}
    {connectionIssue&&<p className="execution-connection" role="status">{tr("进度连接暂时中断，正在重新连接。请勿重复发起检测。")}</p>}
    <form className="connect-test" autoComplete="off" onSubmit={run}>
      <header><h2><Fingerprint size={20}/>{tr("连接你的 API")}</h2><small>{tr("刷新后清除令牌")}</small></header>
      <fieldset disabled={busy} hidden={busy&&!drawingOnly}>
        <label>{tr("接口地址")} <small>Base URL</small><span className="test-input"><Globe2/><Input required aria-label={tr("接口地址")} dir="ltr" inputMode="url" autoComplete="off" value={address} maxLength={280} spellCheck={false} placeholder={location.origin+"/v1"}
          onChange={event=>{tokenModels.reset();choose("");setAddress(event.target.value)}} onBlur={()=>{if(base&&status==="idle"&&password.current?.value.trim())tokenModels.read(address,discoveryProtocol)}}/></span></label>
        <label>API Key <small>{base?tr("填写后自动从 {{host}} 获取可用模型",{host:new URL(base).hostname}):tr("地址和令牌填好后自动获取模型")}</small>
          <span className="test-input"><KeyRound/><input data-slot="input" ref={password} type="password" autoComplete="new-password" autoCorrect="off" spellCheck={false} autoCapitalize="off" maxLength={4096} data-1p-ignore="true" data-lpignore="true" aria-label="API Key" required dir="ltr" placeholder={tr("sk-…   仅用于本次检测")} onChange={()=>tokenModels.read(address,discoveryProtocol,650)}/></span>
        </label>
        <div className="token-models"><div className="token-model-title"><label htmlFor="token-model">{manual?tr("模型 ID"):tr("可用模型")}{ids.length>0&&!manual&&<small>({ids.length})</small>}</label>
          {ids.length>0&&<button type="button" onClick={tokenModels.toggle}>{manual?tr("返回列表"):tr("手动填写")}</button>}</div>
          <div className="model-select-row" aria-busy={discovering}>
            {manual?<Input id="token-model" required dir="ltr" value={alias} maxLength={80} spellCheck={false} autoComplete="off" placeholder={tr("输入模型 ID")} onChange={event=>tokenModels.choose(event.target.value)}/>:
              <NativeSelect required dir="ltr" id="token-model" value={alias} disabled={!ids.length} onChange={event=>tokenModels.choose(event.target.value)}>
                {!ids.length&&<option value="">{discovering?tr("正在获取可用模型…"):password.current?.value?tr("点击刷新获取模型"):tr("输入 API Key 后自动获取")}</option>}
                {[...vendors].map(([vendor,values])=><optgroup key={vendor} label={tr(vendor)}>{values.map(id=><option key={id} value={id}>{id}</option>)}</optgroup>)}
              </NativeSelect>}
            <Button type="button" variant="outline" aria-label={tr("刷新模型列表")} title={tr("刷新模型列表")} disabled={discovering||!base||!password.current?.value.trim()} onClick={()=>tokenModels.read(address,discoveryProtocol)}><RefreshCw size={15} className={discovering?"animate-spin":undefined}/></Button>
          </div>
        </div>
        {notice&&<p className="token-model-note" role="status">{notice===tr("无法获取型号，请核对厂商、协议和 API Key")?tr("无法获取型号，请检查接口地址和令牌是否填写正确。"):notice}</p>}
        {full&&validName&&catalog&&plan&&<SampleCoverage catalog={catalog} plan={plan} name={name}/>}
        {destination&&<div className="detected-protocol" role="status">
          <span>{tr("接口协议")} · {tr(protocolSources[selection.source])}</span><bdi>{tr(protocols[protocol].title)}</bdi>
          <small><bdi dir="ltr">{destination}</bdi></small>
          {alternate&&<small>{tr("首个接口返回 404、405 或 501 时，仅改用以下同站接口一次。")} <bdi dir="ltr">{alternate}</bdi></small>}
        </div>}
        {!drawingOnly&&<><div className="test-modes" role="group" aria-label={tr("检测范围")}>
          <button type="button" aria-pressed={fast} onClick={()=>setMode("fast")}><Zap/>{tr("快速验真")}</button>
          <button type="button" aria-pressed={mode==="standard"} onClick={()=>setMode("standard")}><ScanLine/>{tr("完整体检")}</button>
          {advanced&&<button type="button" aria-pressed={mode==="deep"} onClick={()=>setMode("deep")}><Layers3/>{tr("深度取证")}</button>}
          {!advanced&&<>
          <button type="button" aria-pressed={!full} onClick={()=>setMode("quick")}><FlaskConical/>{tr("能力快测")}</button></>}
        </div>
        <p className="mode-description">{tr(mode==="deep"?supported.cache?"完整体检加六轮对话，同时验证缓存命中和首轮信息。":"当前协议未配置缓存检测，将执行完整体检。":fast?"核对型号和渠道，不运行能力题。":full?"核对型号和渠道，同时评估任务能力。":"只测试任务能力，不判断型号。")}</p>
        {name&&plan&&<div className="test-estimate">
          <span>{tr("预估用量")} <bdi dir="ltr">{low.tokens}–{high.tokens}k Tokens</bdi></span>
          {low.usd!==undefined&&high.usd!==undefined&&<span>{tr("官方价")} <bdi dir="ltr">${low.usd<.01?"<0.01":low.usd.toFixed(2)}–${Math.ceil(high.usd*100)/100}</bdi></span>}
          <small>{tr("按所选项目的典型输入与输出估算，实际用量可能超出范围。费用不含联网等附加费。")}</small>
        </div>}
        {advanced&&<button type="button" className="ability-preset" aria-pressed={mode==="quick"} onClick={()=>setMode(mode==="quick"?"fast":"quick")}><FlaskConical size={14}/>{tr("能力快测")}</button>}
        <details className="check-options">
          <summary><SlidersHorizontal size={16}/><strong>{tr("调整检测项目")}</strong><ChevronDown size={16}/></summary>
          <div className="check-choices">
        {tokenizerRequests>0&&<label className="test-agree tokenize-setting"><input type="checkbox" checked={tokenizer} onChange={event=>setTokenizer(event.target.checked)}/>{tr("核对分词器，最多增加 {{count}} 次短请求",{count:tokenizerRequests})}</label>}
        {(budget>0||!!(full&&plan?.numeric?.extensionBudget))&&<label className="test-agree recovery-setting"><input type="checkbox" checked={recover} onChange={event=>setRecover(event.target.checked)}/>{tr("按置信度采样，最多 {{max}} 组，含无效样本补采",{max:(plan?.numeric?.samples??0)+sampleExtras(plan?.numeric?.samples??0,plan?.numeric?.extensionBudget,budget),count:budget})}</label>}
        {behavior.available&&<label className="test-agree behavior-setting"><input type="checkbox" checked={compareStyle} onChange={event=>setCompareStyle(event.target.checked)}/><span>{tr("行为比对")}<small>{tr(plan?.numeric?.ready?"首选权重低于 60% 时最多增加 3 次请求，不影响型号判定。":"无对应数值基线，改用 3 次行为比对，不能确认型号。")}</small></span></label>}
        {full&&supported.injection&&<label className="test-agree injection-setting"><input type="checkbox" checked={injection} onChange={event=>setInjection(event.target.checked)}/><span>{tr("注入大小")}<small>{tr("按输入用量估算额外前缀，最多增加 {{count}} 次请求",{count:injectionBudget(name,protocol)})}</small></span></label>}
        {full&&supported.tools&&<label className="test-agree tool-setting"><input type="checkbox" checked={tools} onChange={event=>setTools(event.target.checked)}/><span>{tr("工具调用")}<small>{tr("增加 1–2 次请求，核对随机参数和结果回传")}</small></span></label>}
        {full&&(["vision","web","cache"] as const).map(key=>supported[key]&&<label key={key} className="test-agree tool-setting">
          <input type="checkbox" checked={checks[key]} disabled={key==="cache"&&conversation} onChange={event=>setCapabilities(current=>({...current,[key]:event.target.checked}))}/>
          <span>{tr(sectionNames[key])}<small>{tr(key==="vision"?"增加 1 次读图请求，核对 20 根 K 线的收盘价之和。":key==="web"?"增加 1 次搜索请求，服务商可能另收联网费用。":"增加 6 次连续请求，核对缓存读写用量。")}</small></span>
        </label>)}
        {advanced&&full&&supported.cache&&<label className="test-agree"><input type="checkbox" checked={conversation} onChange={event=>setCapabilities(current=>({...current,conversation:event.target.checked}))}/><span>{tr("多轮对话与缓存")}<small>{tr("复用缓存检测的六次请求，不重复计费。")}</small></span></label>}
        {advanced&&full&&<div className="execution-options">
          <label>{tr("并发上限")}<Input type="number" min="1" max="8" step="1" required dir="ltr" value={concurrency} onChange={e=>setConcurrency(e.target.value)}/></label>
          <label>{tr("单次超时（秒）")}<Input type="number" min="10" max="300" step="1" dir="ltr" placeholder={tr("自动")} value={timeout} onChange={e=>setTimeoutSeconds(e.target.value)}/></label>
          <small>{tr("并发 1–8，超时 10–300 秒。留空按项目自动设置，绘图单独计时。")}</small>
        </div>}
        <label className="test-agree pelican-setting"><input type="checkbox" checked={pelican} onChange={event=>setPelican(event.target.checked)}/><span>{tr("鹈鹕降智测试")}<small>{tr("增加 1 次绘图请求，实耗以上游回传为准。")}</small></span></label>
          </div>
        </details>
        <div className="selected-checks" aria-live="polite">
          <p>{selectionLabels.join(" · ")}</p>
          {advanced&&full&&<small>{tr("并发上限")} {concurrency} · {tr("单次超时（秒）")} {timeout||tr("自动")}</small>}
          {checks.web&&<small>{tr("增加 1 次搜索请求，服务商可能另收联网费用。")}</small>}
        </div>
        {share&&bindings.length>0&&<label className="group-binding">{tr("关联分组（可选）")}
          <NativeSelect value={bound?.key??""} onChange={e=>choose(e.target.value)}>
            <option value="">{tr("仅关联服务商")}</option>
            {bindings.map(b=><option key={b.key} value={b.key}>{b.label}</option>)}
          </NativeSelect>
          <small>{tr("请按令牌所属分组选择，报告会注明为用户自选。")}</small>
        </label>}
        {!drawingOnly&&<div className="personal-publish-options">
          <small>{tr("完整报告默认永久保存，可在「我的检测」撤回公开。")}</small>
          <label className="test-agree"><input type="checkbox" checked={share} onChange={e=>setShare(e.target.checked)}/><span>{tr("公开此报告")}</span></label>
          {share&&!bindings.length&&<label>{tr("服务商名称或公开域名（选填）")}<Input value={providerName} maxLength={100} placeholder={tr("例如 Example AI 或 example.com")} onChange={e=>setProviderName(e.target.value)}/></label>}
        </div>}
        </>}
      </fieldset>
      {failed&&<p role="alert" className="form-error">{tr("方案加载失败。")}<button type="button" onClick={()=>refresh(value=>value+1)}>{tr("重新读取")}</button></p>}
      {plan&&!plan.enabled&&<p className="form-error">{tr("对应型号已暂停检测。")}</p>}
      <div className="test-run" hidden={busy&&!drawingOnly}>
        <Button type="submit" disabled={busy||discovering||!destination||!plans.length||plan?.enabled===false}><Play/>{tr(drawingOnly?busy?"绘图中…":"开始绘图":full?"开始验真":"开始快测")}</Button>
        <span aria-live="polite">{destination&&plans.length?<><b>{tr("预计 {{range}} 次请求",{range:drawingOnly?"1":minimum===count?String(count):minimum+"–"+count})}</b><small>{tr("按所选模型计费，失败可能提前结束。")}</small></>:tr("选定模型后显示请求次数")}</span>
      </div>
      <div className="private-copy"><h3><LockKeyhole size={15}/>{tr("本站不保存你在此填写的 API Key。")}</h3><p>{tr("仅用于获取模型和本次检测，刷新页面即清除。如有顾虑，请在验真后立即停用或删除该密钥。")}</p></div>
    </form>
    {drawingOnly?<section className="test-plan drawing-lab" ref={drawingArea} aria-busy={busy}>
      {drawing?<DrawingPanel drawing={drawing}/>:<>
        <header><h2><Bike size={20}/>{tr("鹈鹕降智测试")}</h2></header>
        {busy?<div className="ride-wait">
          <div role="status"><Bike size={22}/><div><b>{tr("绘图中…")}</b><bdi>{name}</bdi></div></div>
          <Duration ms={now-drawingStart}/>
          <Button type="button" variant="outline" onClick={()=>control.current?.abort()}>{tr("取消")}</Button>
        </div>:<>
          <p>{tr("只请求一次二维 SVG 动画，按上游实际用量计费。若模型只画出静态图，将按原样展示。")}</p>
          <p className="ride-public-note">{tr("鹈鹕测试成功后会默认永久保存，展示模型名称、绘图和平台判断，不显示接口地址和令牌。")}</p>
          {protocol==="anthropic"&&<p>{tr("Messages 协议要求指定输出上限，此次为 16,384 Token。")}</p>}
        </>}
        <DrawingExample/>
      </>}
    </section>:<section className="test-plan verification-plan" hidden={busy}>
      <header><h2>{known?<ModelIcon model={known} size={20}/>:<ScanLine size={18}/>}{known?.name||name||tr("检测方案")}</h2><small>{plan?"v"+plan.number:tr("按所选型号执行")}</small></header>
      {full&&enabled.some(item=>item.id==="numeric")&&<div className="fingerprint-plan"><Fingerprint size={21}/><div><b>{tr("多样本行为识别")}</b>
        <p>{plan?.numeric?.ready?tr(plan.numeric.referenceIds.length?"已匹配参考型号，采集 {{count}} 组独立样本。":"仅有同家族基线，采集 {{count}} 组样本，无法确认具体版本。",{count:addedSamples?plannedSamples+"–"+(plannedSamples+addedSamples):plannedSamples}):plan?tr("当前样本库未覆盖该型号，完成检测后会标明证据范围。"):tr("选择型号后，系统会核对指纹库的覆盖情况。")}</p>
      </div></div>}
      {behavior.replaces&&<div className="fingerprint-plan"><Fingerprint size={21}/><div><b>{tr("行为比对")}</b><p>{tr("无对应数值基线，改用 3 次行为比对，不能确认型号。")}</p></div></div>}
      <div className="verification-checklist">{enabled.map((item,index)=><div key={item.id}><span>{String(index+1).padStart(2,"0")}</span><div><h3>{tr(item.label)}</h3><p>{item.id==="ability"&&plan?.taskEngine!=="custom"?tr("掺水动态出题，按每题分值判卷。共 {{count}} 题，每题输出上限为 8,192 Token。",{count:full?plan?.taskCount??9:3}):tr(detectorDescriptions[item.id as keyof typeof detectorDescriptions]??"")}</p></div></div>)}
        {extras.map(key=>{
          const [Icon,description]=extraDetails[key]
          return <div key={key}><span><Icon size={16}/></span><div><h3>{tr(sectionNames[key])}</h3><p>{description}</p></div></div>
        })}
        {behavior.enabled&&!behavior.replaces&&<div><span><Fingerprint size={16}/></span><div><h3>{tr("行为比对")}</h3><p>{tr("首选权重低于 60% 时最多增加 3 次请求，不影响型号判定。")}</p></div></div>}
        {pelican&&<div><span><Bike size={16}/></span><div><h3>{tr("鹈鹕降智测试")}</h3><p>{tr("生成鹈鹕骑车的二维 SVG 动画，随报告展示，不影响模型真实度。")}</p></div></div>}</div>
      <div className="verification-plan-note"><ShieldCheck size={17}/><p>{tr(fast?"总分反映本次渠道检查结果，满分不证明型号。":full?"型号字段、客观题和行为相似度会联合呈现。任何单项结果都不等于官方身份认证。":"只测试任务能力，不判断型号。")}</p></div>
      <Link to="about?section=identity">{tr("查看评分规则和证据限制")}<ArrowRight size={14}/></Link>
    </section>}
    {drawingOnly&&<RecentPelicans revision={recentRevision}/>}
  </div>
}
