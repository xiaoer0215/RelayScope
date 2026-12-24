import {useEffect,useRef,useState} from "react"
import {Eye,EyeOff,KeyRound,ListFilter} from "lucide-react"
import {tr} from "../i18n"
import {formatCount} from "../data"
import {messageFor,post} from "../api"
import type {GrantPlans,Submission} from "../contracts"
import {GrantPlanField} from "../grant-plan"
import type {ScheduledPreset} from "../verification-plan"
import {Button} from "../ui/button"
import {NativeSelect} from "../ui/native-select"
import {useOps} from "./context"

type Preview={previewId:string,models:string[],plansByModel:Record<string,GrantPlans["plans"]>,group:string,destination:string}

export function SubmittedToken({item,changed=false,onConnected}:{item:Submission,changed?:boolean,onConnected?:()=>void}){
  const {data,busy,save,fail}=useOps()
  const [token,show]=useState("")
  const [pending,setPending]=useState<"view"|"models">()
  const [preview,display]=useState<Preview>()
  const [model,select]=useState("")
  const [preset,choose]=useState<ScheduledPreset>("model")
  const plans=preview?.plansByModel?.[model]
  const plan=plans?.find(row=>row.preset===preset)
  const [confirmed,consent]=useState(false)
  const request=useRef<AbortController|null>(null)
  const site=data.services.find(s=>s.id==="s-"+item.id.slice(0,12)&&s.domain===item.domain)
  const allowed=item.stage==="approved"&&data.access.role==="owner"&&item.hasDedicatedToken
  const group=site?.groups.find(g=>g.id===preview?.group)
  const existing=data.grants.some(g=>g.service===site?.id&&g.group===group?.id&&g.model===model&&g.line===data.probeLine&&!g.revokedAt&&g.consentedAt)
  const details={id:item.id,domain:item.domain}
  useEffect(()=>{
    function clear(){
      request.current?.abort()
      show("")
      setPending(undefined)
      display(undefined)
      consent(false)
    }
    clear()
    window.addEventListener("pagehide",clear)
    return ()=>{request.current?.abort();window.removeEventListener("pagehide",clear)}
  },[allowed,item.id,item.domain,site?.revision,changed])
  useEffect(()=>{
    if(!token)return
    const hide=()=>show("")
    const timer=setTimeout(hide,30000)
    document.addEventListener("visibilitychange",hide)
    return ()=>{clearTimeout(timer);document.removeEventListener("visibilitychange",hide)}
  },[token])
  if(!item.hasDedicatedToken||item.stage==="rejected")return null
  async function load(action:"view"|"models"){
    if(pending||busy||changed||!allowed)return
    show("")
    if(action==="view"&&token)return
    const controller=new AbortController()
    request.current=controller
    setPending(action)
    fail("")
    try{
      if(action==="view"){
        const result=await post<{token:string}>("ops/application-token",details,controller.signal)
        if(!controller.signal.aborted&&!document.hidden)show(result.token)
      }else{
        display(undefined)
        consent(false)
        const result=await post<Preview>("ops/application-token/models",details,controller.signal)
        if(!controller.signal.aborted){display(result);select(result.models[0]);choose("model")}
      }
    }catch(error){if(!controller.signal.aborted)fail(messageFor(error))}
    finally{if(!controller.signal.aborted)setPending(undefined)}
  }
  async function connect(){
    if(busy||pending||changed||!allowed||!preview||!model||!plan?.allowed||!confirmed||existing)return
    show("")
    consent(false)
    const result=await save<{id:string}>("application-token/connect",{...details,previewId:preview.previewId,model,preset,confirmed:true},
      data.worker?tr("已接入，正在安排首次探测"):tr("已接入专用令牌"))
    if(result)onConnected?.()
  }
  return <section className="submitted-token [&_bdi]:wrap-anywhere">
    <div className="flex flex-wrap items-center gap-2">
      <KeyRound size={16}/><strong>{tr("专用探测令牌")}</strong>
      <span>{tr("令牌分组")} · <bdi>{item.tokenGroup}</bdi></span>
      {item.stage==="pending"&&<span>{tr("已提交，审核后可用于持续探测")}</span>}
      {allowed&&!changed&&<div className="ms-auto flex min-w-0 flex-wrap gap-2 @max-[700px]/admin:w-full [&_button]:h-auto [&_button]:min-h-8 [&_button]:max-w-full [&_button]:whitespace-normal @max-[700px]/admin:[&_button]:grow">
        <Button type="button" size="sm" variant="outline" disabled={busy||!!pending} onClick={()=>void load("view")}>
          {token?<EyeOff/>:<Eye/>}{token?tr("收起"):tr("查看令牌")}</Button>
        <Button type="button" size="sm" variant="outline" disabled={busy||!!pending} onClick={()=>void load("models")}>
          <ListFilter/>{pending==="models"?tr("正在读取…"):tr("读取可用型号")}</Button>
      </div>}
    </div>
    {allowed&&changed&&<p>{tr("请先保存官网、接入地址与分组，再为已保存的配置接入令牌。")}</p>}
    {allowed&&!changed&&token&&<code dir="ltr" className="block select-all break-all">{token}</code>}
    {allowed&&!changed&&preview&&group&&<>
      <div className="grid min-w-0 items-start gap-3 @min-[700px]/admin:grid-cols-2 [&_label]:grid! [&_label]:max-w-full [&_label]:gap-1.5!">
        <div className="grid min-w-0 gap-1.5">
          <label className="text-[13px] font-medium">{tr("探测型号")}
            <NativeSelect className="w-full min-w-0" value={model} disabled={busy||!!pending} onChange={e=>{select(e.target.value);choose("model");consent(false)}}>
              {preview.models.map(id=>{
                const value=data.models.find(m=>m.id===id)
                return <option key={id} value={id}>{value?.name??id} · {value?.alias??id}</option>
              })}
            </NativeSelect>
          </label>
          {!group.modelIds.includes(model)&&<span className="text-xs leading-5">{tr("接入时将此型号添加到分组。")}</span>}
        </div>
        {!existing&&(plans?.length?<GrantPlanField state={{value:preset,plans,plan,choose}} disabled={busy||!!pending} onChange={()=>consent(false)}/>:
          <p role="alert">{tr("请重新读取可用模型。")}</p>)}
      </div>
      {existing?<p>{tr("该分组和型号已有授权或邀请，换令牌前请先撤销。")}</p>:<>
        <label className="probe-check"><input type="checkbox" checked={confirmed} disabled={busy||!!pending||!plan?.allowed} onChange={e=>consent(e.target.checked)}/>
          <span><bdi>{preview.destination}</bdi> · {tr("我已获授权，同意按所选方案持续探测并公开结果，调用可能消耗额度。")}</span></label>
        <div className="flex flex-wrap items-center gap-3">
          <Button type="button" size="sm" disabled={busy||!!pending||!plan?.allowed||!confirmed} onClick={()=>void connect()}>{tr("接入持续探测")}</Button>
          <span>{data.worker?tr("全局频率 ·")+" "+tr("{{hours}} 小时",{hours:formatCount(data.policy.hours)}):tr("可手动执行已授权的探测。开启部署环境的 PROBE_WORKER 后自动运行。")}</span>
        </div>
      </>}
    </>}
  </section>
}
