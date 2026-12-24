import {behaviorPlan,channelMaximum,sampleExtras,usageEstimate} from "./verification-plan"
import {resolveModelPlan} from "./chanshui-family"
import {claudeBudget,claudeHiReference,claudeRules,claudeUsageReference} from "./chanshui-claude"
import {numericCoverage} from "./fingerprint-types"
import {channelOptions,injectionBudget,sectionNames} from "./chanshui-score"
import {DrawingExample} from "./drawing-example"
import {RecentPelicans} from "./pelicans"
import {DrawingPanel} from "./usage-report"
import type {DrawingResult} from "./usage"
import {newTabProps,href,tr} from "./i18n"
import {useEffect,useMemo,useRef,useState} from "react"
import {ArrowRight,Bike,Fingerprint,FlaskConical,Globe2,Image,Database,KeyRound,Layers3,LockKeyhole,Play,RefreshCw,ScanSearch,ScanLine,ShieldCheck,Wrench,Zap} from "lucide-react"
import {ChallengeCancelled,get,messageFor,post,RequestError} from "./api"
import {models,providers,protocols,publishedGroup,ratioText} from "./data"
import {Link,useApp} from "./state"
import {useTokenModels} from "./use-token-models"
import {ModelListFailure} from "./model-list-failure"
import {ModelIcon} from "./visuals"
import {Input} from "./ui/input"
import {NativeSelect} from "./ui/native-select"
import {Button} from "./ui/button"
import {detectorsFor,detectorDescriptions} from "./detection"
import {Duration,VerificationProgressPanel} from "./verification-progress"
import {aliasPattern,baseAddress,sameAccess,inferBrand,inferProtocol,protocolSources,selectProtocol,requestDestination,type PlanCatalog,type TestKind,type VerificationProgress,type VerificationJob} from "./endpoint"

function verificationPlan(catalog:PlanCatalog|undefined,name:string){
  if(!catalog||!name)return
  const claude=claudeHiReference(name)
  const configured=resolveModelPlan(catalog.plans,name)??(claude&&resolveModelPlan(catalog.plans,claude.model))
  if(configured)return configured
  const {references,covered}=numericCoverage(catalog.references,[name])
  const numeric=catalog.fallback.numeric!
  const ready=covered&&numeric.samples>=numeric.minimumSamples
  return {...catalog.fallback,brand:inferBrand(name),usageReference:claudeUsageReference(name)??null,numeric:{...numeric,ready,referenceIds:references,
    extensionBudget:ready?numeric.extensionBudget:0,recoveryBudget:ready?numeric.recoveryBudget:0}}
}

export function TestLab(){
  const {r,go,notify}=useApp()
  const drawingOnly=r.tab==="pelican"
  const [drawing,showDrawing]=useState<DrawingResult>()
  const [drawingStart,setDrawingStart]=useState(0)
  const [recentRevision,setRecentRevision]=useState(0)
  const drawingArea=useRef<HTMLElement>(null)
  const group=r.site&&publishedGroup(r.site,r.group,r.probe)
  const initial=models.find(m=>m.id===r.probe)??group?.models[0]??r.site?.models[0]
  const [catalog,setCatalog]=useState<PlanCatalog>()
  const plans=catalog?.plans??[]
  const [address,setAddress]=useState(()=>r.site?.simulated?"":r.site?.access??"")
  const [chosen,choose]=useState(()=>r.site&&group&&r.site.groups.some(g=>g.id===r.group)?r.site.id+"/"+group.id:"")
  const groupHint=address===r.site?.access?group?.protocol:undefined
  const discoveryProtocol=inferProtocol(address,groupHint)
  const tokenModels=useTokenModels(initial?.alias??"",address,discoveryProtocol,r.site?undefined:setAddress)
  const {password,alias,ids,status,notice}=tokenModels
  const discovering=status==="loading",manual=status==="manual"
  const retryFocus=useRef(false)
  useEffect(()=>{
    if(!retryFocus.current||status==="loading")return
    retryFocus.current=false
    // The manual input is replaced by a disabled select during a retry.
    if(!tokenModels.failure&&document.activeElement===document.body)
      document.getElementById("token-model")?.focus({preventScroll:true})
  },[status,tokenModels.failure])
  const tokenizer=true,recover=true,compareStyle=true,tools=true,injection=true
  const specific={model:"",parameters:false,knowledge:false}
  const capabilities:{vision?:boolean,web?:boolean,cache?:boolean,conversation?:boolean}={}
  const concurrency="4",timeout=""
  const advanced=catalog?.optionsVersion===2
  const pelican=false
  const [mode,selectMode]=useState<"fast"|"standard"|"deep"|"quick">("fast")
  function setMode(value:typeof mode){
    selectMode(value)
  }
  const kind:TestKind=mode==="quick"?"quick":"full"
  const [busy,pending]=useState(false),[cancelling,setCancelling]=useState(false)
  const [preparing,prepare]=useState(false)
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
  const tokenProtocols=Object.hasOwn(tokenModels.protocols,name)&&Array.isArray(tokenModels.protocols[name])?tokenModels.protocols[name]:[]
  const site=r.site
  const selectedRoute=site&&site.groups.find(g=>site.id+"/"+g.id===chosen)
  const planRoutes=site&&selectedRoute&&known?site.groups.filter(g=>(g.planId??g.id)===(selectedRoute.planId??selectedRoute.id)&&g.models.includes(known)):[]
  const offered=planRoutes.map(g=>g.protocol).filter(protocol=>!tokenProtocols.length||tokenProtocols.includes(protocol))
  const declared=offered.length?offered:tokenProtocols
  const selection=selectProtocol(address,name,plan?.brand,declared,groupHint)
  const {protocol}=selection
  const base=baseAddress(address,protocol),validName=!!name&&aliasPattern.test(name)
  const bindings=!drawingOnly&&base&&known?providers.flatMap(site=>{
    if(site.simulated||!sameAccess(site.access,base,protocol))return []
    return site.groups.filter(g=>g.protocol===protocol&&g.models.some(m=>m.id===known.id))
      .map(g=>({service:site.id,group:g.id,key:site.id+"/"+g.id,label:site.name+" · "+g.name+(g.ratio===null?"":" · "+ratioText(g.ratio))}))
  }):[]
  const bound=bindings.find(b=>b.key===chosen)??bindings.find(b=>b.service===site?.id&&planRoutes.some(g=>g.id===b.group))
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
  const preview=full&&!name&&!manual&&!ids.length?initial:undefined
  const previewPlan=preview&&verificationPlan(catalog,preview.alias)
  const candidate=plan??previewPlan
  const rules=full&&candidate?.enabled&&candidate.claudeChecks&&(protocol==="anthropic"||preview)?
    claudeRules(candidate.alias,candidate.adapter):undefined
  const claude=rules&&claudeHiReference(name||preview?.alias||"")?.model===rules.model?rules:undefined
  const claudeChecks=!!claude&&specific.model===claude.model&&specific.parameters
  const claudeKnowledge=!!claude&&specific.model===claude.model&&specific.knowledge
  const claudeCount=claudeBudget(claudeChecks,claudeKnowledge)
  const extra=channelMaximum(checks,name,protocol,selection.fallback,claudeCount)
  const addedSamples=sampleExtras(plan?.numeric?.samples??3,extension,recovery)
  const plannedSamples=plan?.numeric?.samples??3
  const minimum=fixed+(behavior.replaces?behavior.additional:0)+Number(useTokenizer)+Number(checks.tools)+Number(checks.injection)+Number(checks.vision)+Number(checks.cache)+Number(checks.web)+(selection.fallback?0:claudeCount)
  const count=fixed+extra+(useTokenizer?tokenizerRequests:0)+addedSamples+behavior.additional
  const [low,high]=usageEstimate({
    samples:full&&!behavior.replaces?plannedSamples:0,maxSamples:full&&!behavior.replaces?plannedSamples+addedSamples:0,
    tasks:fast?0:full?plan?.taskCount??9:3,tokenizer:useTokenizer?tokenizerRequests:0,checks,pelican,behavior:behavior.enabled,claudeChecks,claudeKnowledge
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
    if(control.current||busy||discovering||!plans.length||plan?.enabled===false)return
    if(!base||!validName||!password.current?.value.trim()){notify(tr("请填写有效的接口地址、API Key 和模型 ID。"),"error");return}
    notify("")
    const publicName=""
    const progressId=crypto.randomUUID(),controller=new AbortController()
    control.current=controller
    prepare(true)
    if(drawingOnly){
      let began=0
      try{
        const result=await post<DrawingResult>("verification/pelican",{address,alias:name,protocol,token:password.current.value.trim()},controller.signal,()=>{
          began=Date.now()
          setDrawingStart(began);tick(began)
          prepare(false);pending(true);showDrawing(undefined)
          if(window.matchMedia("(max-width:760px)").matches){
            requestAnimationFrame(()=>drawingArea.current?.scrollIntoView({block:"start",behavior:"instant"}))
          }
        })
        showDrawing(result)
        if(result.state==="ready")setRecentRevision(value=>value+1)
      }catch(error){
        if(!controller.signal.aborted&&!(error instanceof ChallengeCancelled)){
          if(began)showDrawing({state:"failed",durationMs:Date.now()-began})
          notify(messageFor(error),"error")
        }
      }
      finally{prepare(false);pending(false);control.current=null}
      return
    }
    const routing={declared,group:groupHint,fallback:selection.fallback}
    const payload={progressId,...(claudeCount?{claudeChecks,claudeKnowledge}:{}),...(advanced&&full?{conversation,concurrency:Number(concurrency),timeoutSeconds:timeout?Number(timeout):undefined}:{}),share:true,providerName:publicName||undefined,binding:bound?{service:bound.service,group:bound.group}:undefined,pelican,...checks,behavior:behavior.enabled,requestLimit:count,expanded:!fast,tokenizer:useTokenizer,recovery,extension,routing,bankId:plan?.numeric?.bankId??plans[0]?.numeric?.bankId,address,alias:name,protocol,suiteNumber:plan?.number??1,kind,preset:mode==="quick"?undefined:mode,token:password.current.value.trim()}
    function startProgress(){
      jobId.current=progressId
      setProgress({status:"queued",percent:0,completed:0,total:count,requestCount:0,requestTotal:count,protocol,startedAt:Date.now(),currentLabel:"准备检测方案",
        detectors:[...enabled.map(item=>({id:item.id,label:item.label,status:"waiting" as const,completed:0,total:0})),
          ...(claudeCount?[{id:"claude",label:"Claude 5.6 专属核对",status:"waiting" as const,completed:0,total:claudeCount}]:[])]})
      prepare(false);pending(true);tick(Date.now());setConnectionIssue(false)
      requestAnimationFrame(()=>document.getElementById("verification-progress")?.scrollIntoView({block:"start",behavior:"instant"}))
    }
    try{
      let job:VerificationJob
      try{job=await post<VerificationJob>("verification/jobs",payload,controller.signal,startProgress)}
      catch(error){
        if(controller.signal.aborted||!jobId.current)throw error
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
      if(error instanceof ChallengeCancelled)return
      if(!controller.signal.aborted)notify(messageFor(error),"error")
      if(!jobId.current)return
      setProgress(current=>current&&!current.finishedAt?{...current,status:"failed",currentLabel:messageFor(error),finishedAt:Date.now(),
        detectors:current.detectors.filter(item=>item.completed>0).map(item=>item.status==="running"?{...item,status:"failed"}:item),
        tasks:current.tasks?.filter(item=>item.completed>0)}:current)
    }finally{
      payload.token="";prepare(false);pending(false);jobId.current="";control.current=null;setCancelling(false)
    }
  }
  return <div className={"test-wrap verification-layout"+(busy&&!drawingOnly?" is-executing":"")}>
    <ModelListFailure failure={tokenModels.failure} message={notice} close={tokenModels.dismissFailure}
      retry={()=>{retryFocus.current=true;tokenModels.read(address,discoveryProtocol)}}/>
    {progress&&<VerificationProgressPanel progress={progress} model={known?.name||name} host={base?new URL(base).hostname:""} now={now} cancelling={cancelling} cancel={()=>void cancelRun()} finish={()=>void cancelRun(true)} close={()=>setProgress(null)}/>}
    {connectionIssue&&<p className="execution-connection" role="status">{tr("进度连接暂时中断，正在重新连接。请勿重复发起检测。")}</p>}
    <form className="connect-test" autoComplete="off" onSubmit={run}>
      <header><h2><Fingerprint size={20}/>{tr("连接你的 API")}</h2><small>{tr("刷新后清除令牌")}</small></header>
      <fieldset disabled={busy||preparing} hidden={busy&&!drawingOnly}>
        <div className="connection-fields">
          <label>{tr("接口地址")} <small>Base URL</small><span className="test-input"><Globe2/><Input required aria-label={tr("接口地址")} dir="ltr" inputMode="url" autoComplete="off" value={address} maxLength={280} spellCheck={false} placeholder={location.origin+"/v1"}
            onChange={event=>{tokenModels.reset();choose("");setAddress(event.target.value)}} onBlur={()=>{if(base&&status==="idle"&&password.current?.value.trim())tokenModels.read(address,discoveryProtocol)}}/></span></label>
          <label>API Key <small>{base?tr("填写后自动从 {{host}} 获取可用模型",{host:new URL(base).hostname}):tr("地址和令牌填好后自动获取模型")}</small>
            <span className="test-input"><KeyRound/><input data-slot="input" ref={password} type="password" autoComplete="new-password" autoCorrect="off" spellCheck={false} autoCapitalize="off" maxLength={4096} data-1p-ignore="true" data-lpignore="true" aria-label="API Key" required dir="ltr" placeholder={tr("sk-…   仅用于本次检测")} onChange={()=>tokenModels.read(address,discoveryProtocol,650)}/></span>
          </label>
        </div>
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
        {destination&&<div className="detected-protocol" role="status">
          <span>{tr("接口协议")} · {tr(protocolSources[selection.source])}</span><bdi>{tr(protocols[protocol].title)}</bdi>
          <small><bdi dir="ltr">{destination}</bdi></small>
          {alternate&&<small>{tr("首个接口返回 404、405 或 501 时，仅改用以下同站接口一次。")} <bdi dir="ltr">{alternate}</bdi></small>}
        </div>}
        {!drawingOnly&&<><div className={"test-modes"+(advanced?" has-advanced":"")} role="group" aria-label={tr("检测范围")}>
          <button type="button" aria-pressed={fast} onClick={()=>setMode("fast")}><Zap/>{tr("快速验真")}</button>
          <button type="button" aria-pressed={mode==="standard"} onClick={()=>setMode("standard")}><ScanLine/>{tr("完整体检")}</button>
          {advanced&&<button type="button" aria-pressed={mode==="deep"} onClick={()=>setMode("deep")}><Layers3/>{tr("深度取证")}</button>}
          {advanced&&<button type="button" aria-pressed={mode==="quick"} onClick={()=>setMode("quick")}><FlaskConical/>{tr("能力快测")}</button>}
          {!advanced&&<>
          <button type="button" aria-pressed={!full} onClick={()=>setMode("quick")}><FlaskConical/>{tr("能力快测")}</button></>}
        </div>
        <p className="mode-description">{tr(mode==="deep"?supported.cache?"完整体检加六轮对话，同时验证缓存命中和首轮信息。":"当前协议未配置缓存检测，将执行完整体检。":fast?"核对型号和渠道，不运行能力题。":full?"核对型号和渠道，同时评估任务能力。":"只测试任务能力，不判断型号。")}</p>
        {name&&plan&&<div className="test-estimate">
          <span>{tr("预估用量")} <bdi dir="ltr">{low.tokens}–{high.tokens}k Tokens</bdi></span>
          {low.usd!==undefined&&high.usd!==undefined&&<span>{tr("官方价")} <bdi dir="ltr">${low.usd<.01?"<0.01":low.usd.toFixed(2)}–${Math.ceil(high.usd*100)/100}</bdi></span>}
          <small>{tr("按所选项目的典型输入与输出估算，实际用量可能超出范围。费用不含联网等附加费。")}</small>
        </div>}
        </>}
      </fieldset>
      {failed&&<p role="alert" className="form-error">{tr("方案加载失败。")}<button type="button" onClick={()=>refresh(value=>value+1)}>{tr("重新读取")}</button></p>}
      {plan&&!plan.enabled&&<p className="form-error">{tr("对应型号已暂停检测。")}</p>}
      <div className="test-run" hidden={busy&&!drawingOnly}>
        <span aria-live="polite">{destination&&plans.length>0&&<><b>{tr("预计 {{range}} 次请求",{range:drawingOnly?"1":minimum===count?String(count):minimum+"–"+count})}</b><small>{tr("按所选模型计费，失败可能提前结束。")}</small></>}</span>
        <Button type="submit" disabled={busy||preparing||discovering||!destination||!plans.length||plan?.enabled===false}><Play/>{tr(preparing?"正在验证…":drawingOnly?busy?"绘图中…":"开始绘图":full?"开始验真":"开始快测")}</Button>
      </div>
      <div className="private-copy"><h3><LockKeyhole size={15}/>{tr("本站不保存你在此填写的 API Key。")}</h3><p>{tr("仅用于获取模型和本次检测，刷新页面即清除。如有顾虑，请在验真后立即停用或删除该密钥。")} <a href={href("verification-rules")} {...newTabProps()} className="private-copy-link">{tr("检测协议")}</a></p></div>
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
      <Link newTab to="about?section=identity">{tr("查看评分规则和证据限制")}<ArrowRight size={14}/></Link>
    </section>}
    {drawingOnly&&<RecentPelicans revision={recentRevision}/>}
  </div>
}
