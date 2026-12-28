import {useEffect,useRef,useState,type FormEvent} from "react"
import {Activity,ArrowRight,Clock3,Fingerprint,Flame,Gauge,Globe2,KeyRound,ListChecks,LoaderCircle,ShieldCheck} from "lucide-react"
import {ChallengeCancelled,get,messageFor,post,RequestError} from "./api"
import {models} from "./data"
import {baseAddress,progressSections,type HomePlan,type VerificationProgress} from "./endpoint"
import type {Protocol} from "./data"
import {subtitle,tr} from "./i18n"
import {useApp} from "./state"
import {Button} from "./ui/button"
import {Input} from "./ui/input"
import {NativeSelect} from "./ui/native-select"
import {ModelIcon} from "./visuals"
import {runVerification} from "./verification-job"
import {homeVerification,usageEstimate} from "./verification-plan"

type ModelDiscovery={models:string[],protocols:Record<string,Protocol[]>}

function HomeRunStats({progress}:{progress?:VerificationProgress}){
  const [seconds,setSeconds]=useState(0)
  useEffect(()=>{
    // Measure from dispatch locally so server clock skew cannot affect the timer.
    const start=performance.now()
    const timer=window.setInterval(()=>setSeconds(Math.floor((performance.now()-start)/1000)),1000)
    return ()=>window.clearInterval(timer)
  },[])
  const sections=progress?progressSections(progress):[]
  const finished=sections.filter(row=>row.status!=="waiting"&&row.status!=="running").length
  const sampling=sections.find(row=>row.id==="numeric"&&row.status!=="waiting")
  const elapsed=[Math.floor(seconds/60),seconds%60].map(value=>String(value).padStart(2,"0")).join(":")
  return <dl className="home-execution-stats flex min-w-0 flex-wrap items-center gap-x-5 gap-y-2">
    <div><dt><Clock3 size={15} aria-hidden="true"/>{tr("Elapsed time")}</dt><dd dir="ltr">{elapsed}</dd></div>
    {progress&&<div><dt><Activity size={15} aria-hidden="true"/>{tr("Completed requests")}</dt><dd>{progress.completed}</dd></div>}
    {sections.length>0&&<div><dt><ListChecks size={15} aria-hidden="true"/>{tr("Detection item")}</dt><dd dir="ltr">{finished} / {sections.length}</dd></div>}
    {sampling&&<div><dt><Fingerprint size={15} aria-hidden="true"/>{tr(sampling.valid===undefined?"Sampling requests":"Valid samples")}</dt>
      <dd>{sampling.valid??sampling.completed}</dd></div>}
  </dl>
}

// This request goes only to RelayScope. It never carries a user address or key.
export function useHomePlans(enabled:boolean,revision:number){
  const [plans,setPlans]=useState<HomePlan[]>()
  const [error,fail]=useState(""),[attempt,refresh]=useState(0)
  useEffect(()=>{
    if(!enabled){setPlans(undefined);fail("");return}
    const controller=new AbortController()
    fail("")
    get<HomePlan[]>("verification/home-plans",controller.signal).then(next=>{
      if(!controller.signal.aborted)setPlans(next)
    }).catch(cause=>{
      if(controller.signal.aborted)return
      if(cause instanceof RequestError&&cause.status===404)setPlans([])
      else fail(tr("The program failed."))
    })
    return ()=>controller.abort()
  },[enabled,revision,attempt])
  return {plans,error,reload:()=>refresh(n=>n+1)}
}

export function HomeVerification({plans,error,reload}:ReturnType<typeof useHomePlans>){
  const {go,notify}=useApp()
  const [selection,choose]=useState(plans?.[0]?.model??""),[address,setAddress]=useState("")
  const [stage,setStage]=useState<"idle"|"preparing"|"running">("idle")
  const [progress,report]=useState<VerificationProgress>()
  const [issue,setIssue]=useState(""),[stopping,stop]=useState(false),[offline,reconnect]=useState(false)
  const [discovery,setDiscovery]=useState<ModelDiscovery>(),[readError,setReadError]=useState(""),[reading,setReading]=useState(false)
  const [hasKey,setHasKey]=useState(false)
  const password=useRef<HTMLInputElement>(null)
  const request=useRef<AbortController|null>(null),discoveryRequest=useRef<AbortController|null>(null),jobId=useRef("")
  // Never silently switch the user's endpoint and key to another model after a catalog update.
  const plan=selection?plans?.find(item=>item.model===selection):discovery?undefined:plans?.[0]
  useEffect(()=>{
    if(!selection&&!discovery&&plans?.length)choose(plans[0].model)
  },[selection,plans,discovery])
  const run=plan&&homeVerification(plan,address.trim())
  const model=models.find(item=>item.id===plan?.model)
  const usage=run&&usageEstimate(run.usage,model?.officialPrice)
  function selectModel(id:string){choose(id);setIssue("")}
  function matchingPlan(name:string){
    const normalized=name.toLowerCase()
    return plans?.find(item=>[item.model,item.alias,item.name].some(value=>value.toLowerCase()===normalized))
  }
  const discoveredIds=new Set((discovery?.models??[]).map(name=>matchingPlan(name)?.model).filter((id):id is string=>!!id))
  const discoveredPlans=(plans??[]).filter(item=>discoveredIds.has(item.model))
  const selectablePlans=[...discoveredPlans,...(plans??[])].filter((item,index,all)=>all.findIndex(candidate=>candidate.model===item.model)===index)
  function clearDiscovery(){
    discoveryRequest.current?.abort()
    discoveryRequest.current=null
    setDiscovery(undefined);setReadError("");setReading(false)
  }
  async function readModels(){
    const protocol=run?.options.protocol
    const token=password.current?.value.trim()??""
    if(!protocol||reading||discoveryRequest.current||sending)return
    if(!baseAddress(address,protocol)){
      setReadError(tr("The address format does not match the protocol, fill in the HTTPS root address that does not contain parameters or accounts"))
      document.getElementById("home-api-address")?.focus()
      return
    }
    if(!token){
      setReadError(tr("Please fill in the API key."))
      password.current?.focus()
      return
    }
    const controller=new AbortController()
    discoveryRequest.current=controller
    setReadError("");setDiscovery(undefined);setReading(true)
    try{
      const result=await post<ModelDiscovery>("verification/models",{address:address.trim(),protocol,token},controller.signal)
      if(!controller.signal.aborted){
        const available=new Set(result.models.map(matchingPlan).filter((item):item is HomePlan=>!!item).map(item=>item.model))
        const firstPlan=plans?.find(item=>available.has(item.model))
        if(firstPlan)choose(firstPlan.model)
        setDiscovery(result)
      }
    }catch(cause){
      if(!controller.signal.aborted)setReadError(messageFor(cause))
    }finally{
      if(discoveryRequest.current===controller)discoveryRequest.current=null
      if(!controller.signal.aborted)setReading(false)
    }
  }
  const sending=stage!=="idle"
  const canVerify=!!plan&&!!run&&!!hasKey&&!!baseAddress(address,run.options.protocol)
  useEffect(()=>{
    const leave=()=>{
      request.current?.abort()
      discoveryRequest.current?.abort()
      if(jobId.current)void post("verification/jobs/"+jobId.current+"/cancel",{}).catch(()=>undefined)
      jobId.current=""
      if(password.current)password.current.value=""
    }
    window.addEventListener("pagehide",leave)
    return ()=>{window.removeEventListener("pagehide",leave);leave()}
  },[])
  async function stopJob(finish:boolean){
    if(!jobId.current||stopping)return
    stop(true)
    try{await post("verification/jobs/"+jobId.current+(finish?"/finish":"/cancel"),{})}
    catch(cause){setIssue(messageFor(cause));stop(false)}
  }
  async function submit(event:FormEvent<HTMLFormElement>){
    event.preventDefault()
    if(!plan||!run||request.current||error)return
    const {alias,protocol,suiteNumber,bankId,requestLimit}=run.options
    if(!baseAddress(address,protocol)){
      setIssue(tr("The address format does not match the protocol, fill in the HTTPS root address that does not contain parameters or accounts"))
      document.getElementById("home-api-address")?.focus()
      return
    }
    if(!password.current?.value.trim()){
      setIssue(tr("Please fill in the API key."));password.current?.focus();return
    }
    discoveryRequest.current?.abort()
    discoveryRequest.current=null
    setReading(false)
    const controller=new AbortController(),progressId=crypto.randomUUID()
    request.current=controller
    setIssue("");report(undefined);reconnect(false);setStage("preparing")
    const payload={model:plan.model,alias,address:address.trim(),protocol,suiteNumber,bankId,requestLimit,progressId,
      token:password.current.value.trim()}
    try{
      const id=await runVerification({path:"verification/home-jobs",payload,signal:controller.signal,
        progress:report,reconnect,onDispatch:()=>{
          if(password.current)password.current.value=""
          jobId.current=progressId
          setStage("running")
        }})
      if(controller.signal.aborted)return
      jobId.current=""
      if(id)go("#/check/"+id)
      else notify(tr("Testing has been canceled."))
    }catch(cause){
      if(controller.signal.aborted||cause instanceof ChallengeCancelled)return
      setIssue(messageFor(cause))
      if(cause instanceof RequestError&&[404,409].includes(cause.status))reload()
    }finally{
      jobId.current="";request.current=null;setStage("idle");stop(false)
    }
  }
  return <form className="home-verification" aria-labelledby="home-verify-title" autoComplete="off" onSubmit={submit}>
    <header className="home-verify-heading">
      <h1 id="home-verify-title">{subtitle().startsWith("AI API ")?<><span>AI API</span> {subtitle().slice(7)}</>:subtitle()}</h1>
      <p>{tr("Find providers by model or tool. Check model identity, group multipliers and availability.")}</p>
    </header>
    <div className="home-verify-content">
    {stage==="running"?<div className="home-execution">
      <div role="status"><LoaderCircle className="motion-safe:animate-spin" size={17} aria-hidden="true"/><bdi>{plan?.name}</bdi>
        <span>{offline?tr("The progress connection was interrupted and is reconnecting. Avoid submitting another detection."):tr(progress?.currentLabel||"Preparing detection plan")}</span>
        <strong>{progress?.percent??0}%</strong></div>
      <progress value={progress?.percent??0} max="100" aria-label={tr("Detection progress")}/>
      <div className="home-execution-footer">
        <HomeRunStats progress={progress}/>
        <div className="home-execution-actions flex items-center gap-2">
          <Button type="button" variant="outline" disabled={stopping||(!progress&&!offline)} onClick={()=>void stopJob(false)}>{tr("Cancel test")}</Button>
          <Button type="button" disabled={stopping||!progress?.completed} onClick={()=>void stopJob(true)}>{tr("Finish and view results")}</Button>
        </div>
      </div>
    </div>:<>
      <fieldset disabled={sending} className="home-verify-fields">
        <div className="home-verify-connections">
          <label htmlFor="home-api-address">{tr("API endpoint")}
            <span className="home-verify-input"><Globe2 size={17} aria-hidden="true"/>
              <Input id="home-api-address" dir="ltr" inputMode="url" required maxLength={280} spellCheck={false} autoComplete="off"
                value={address} placeholder="https://api.example.com/v1" onBlur={()=>{if(hasKey&&!discovery&&!reading)void readModels()}}
                onChange={e=>{setAddress(e.target.value);setIssue("");clearDiscovery()}}/>
            </span>
          </label>
          <label htmlFor="home-api-key">{tr("API key")}
            <span className="home-verify-input"><KeyRound size={17} aria-hidden="true"/>
              <input ref={password} id="home-api-key" data-slot="input" type="password" dir="ltr" autoComplete="new-password"
                required maxLength={4096} autoCorrect="off" spellCheck={false} autoCapitalize="off" data-1p-ignore="true"
                data-lpignore="true" placeholder={tr("Sk-... only for this test")}
                onBlur={()=>{if(address.trim()&&!discovery&&!reading)void readModels()}}
                onChange={event=>{setHasKey(!!event.currentTarget.value.trim());setIssue("");clearDiscovery()}}/>
            </span>
          </label>
          <label className="home-verify-model-field" htmlFor="home-model-select">
            <span className="home-verify-model-label">{tr("Model")}{reading&&<span role="status" aria-live="polite"><LoaderCircle size={12} aria-hidden="true" className="motion-safe:animate-spin"/>{tr("Loading")}</span>}</span>
            <NativeSelect id="home-model-select" aria-label={tr("Model")} value={selection} disabled={sending||!selectablePlans.length} onChange={event=>selectModel(event.target.value)}
              renderValue={value=>{
                const item=selectablePlans.find(candidate=>candidate.model===value)
                return item?<><ModelIcon model={item} size={16}/><bdi className="home-model-option-name">{item.name}</bdi>
                  {item.popular&&<span className="home-model-option-popular" title={tr("Popular verification model")}><Flame size={14} fill="currentColor" aria-hidden="true"/></span>}
                </>:tr("Select a model")
              }}
              renderOption={option=>{
                const item=selectablePlans.find(candidate=>candidate.model===option.value)
                if(!item)return option.label
                return <><ModelIcon model={item} size={16}/><bdi className="home-model-option-name">{item.name}</bdi>
                  {item.popular&&<span className="home-model-option-popular" role="img" aria-label={tr("Popular verification model")} title={tr("Popular verification model")}>
                    <Flame size={14} fill="currentColor" aria-hidden="true"/>
                  </span>}
                </>
              }}>
              {!selection&&<option value="">{tr("Select a model")}</option>}
              {selectablePlans.map(item=><option key={item.model} value={item.model}>{item.name}</option>)}
            </NativeSelect>
          </label>
        </div>
        {readError&&<p className="home-verify-inline-error" role="alert">{readError}</p>}
        <div className="home-verify-actions">
          <p className="home-verify-action-hint">
            <Activity size={15} aria-hidden="true"/>
            <span>{tr("Enter your endpoint and API key to check which model responds.")}</span>
          </p>
          <Button type="submit" disabled={sending||!canVerify||!!error} className="home-verify-submit" aria-describedby={error?undefined:"home-verify-notes"}>
            {tr(sending?"Testing…":"Start verification")}<ArrowRight size={17} aria-hidden="true"/>
          </Button>
        </div>
      </fieldset>
      {error?<p role="alert" className="home-verify-error">{error}<Button type="button" variant="outline" onClick={reload}>{tr("Re-read it again")}</Button></p>:
        <div className="home-verify-notes" id="home-verify-notes">
          <span><ShieldCheck size={15} aria-hidden="true"/>{tr("Keys are never stored. Completed reports are public by default and stored permanently.")}</span>
          {run&&usage&&<span className="home-verify-estimate" aria-live="polite">
            <span><Gauge size={15} aria-hidden="true"/>{tr("Estimated requests · {{range}}",{range:run.minimum===run.options.requestLimit?String(run.minimum):run.minimum+"–"+run.options.requestLimit})}</span>
            <bdi dir="ltr">{usage[0].tokens}–{usage[1].tokens}k Tokens</bdi>
            <span>{tr("Usage charges apply")}</span>
          </span>}
        </div>}
    </>}
    </div>
    {issue&&<p className="home-verify-error" role="alert">{issue}</p>}
  </form>
}
