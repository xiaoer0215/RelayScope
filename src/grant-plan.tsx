import {Dialog} from "@base-ui/react/dialog"
import {useEffect,useId,useState} from "react"
import {Settings2,X} from "lucide-react"
import {get,messageFor} from "./api"
import type {GrantInfo,GrantPlans} from "./contracts"
import {tr,localizedError} from "./i18n"
import {scheduledPresetLabels,scheduledPresets,type ScheduledPreset} from "./verification-plan"
import {NativeSelect} from "./ui/native-select"
import {Button} from "./ui/button"

type Area="account"|"ops"
type Target=Pick<GrantInfo,"service"|"group"|"model"|"line">
type PlanState={path:string,plans?:GrantPlans["plans"],error?:string}
export function grantPlanLabel(row:GrantInfo){
  return tr(row.suiteEnabled?scheduledPresetLabels[row.preset??"model"]:"仅 API 连通")
}

// The server computes costs and compatibility against the saved group and suite.
// A late response for a previous group must not authorize the current target.
export function useGrantPlan(area:Area,target:Target|undefined,initial:ScheduledPreset="model"){
  const path=target?area+"/grants/plans?"+new URLSearchParams({
    service:target.service,group:target.group,model:target.model,line:target.line
  }):""
  const [result,update]=useState<PlanState>()
  const [selection,select]=useState<{path:string,value:ScheduledPreset}>()
  const [revision,refresh]=useState(0)
  useEffect(()=>{
    if(!path){select(undefined);update(undefined);return}
    const controller=new AbortController()
    update({path})
    select(undefined)
    get<GrantPlans>(path,controller.signal).then(({plans})=>{
      if(!controller.signal.aborted)update({path,plans})
    }).catch(error=>{
      if(!controller.signal.aborted)update({path,error:messageFor(error)})
    })
    return ()=>controller.abort()
  },[path,revision])
  const value=selection?.path===path?selection.value:initial
  const {plans,error}=result?.path===path?result:{}
  const plan=plans?.find(item=>item.preset===value)
  return {value,plans,error,plan,ready:!!plan?.allowed,
    choose:(value:ScheduledPreset)=>select({path,value}),retry:()=>refresh(n=>n+1),
    scope:{suiteEnabled:true,preset:value}}
}

type PlanFieldState=Pick<ReturnType<typeof useGrantPlan>,"value"|"plans"|"plan"|"choose">&(
  {error?:undefined,retry?:never}|{error?:string,retry:()=>void}
)
export function GrantPlanField({state,disabled,onChange}:{state:PlanFieldState,disabled?:boolean,onChange?:()=>void}){
  const {value,plans,plan,error}=state
  const note=useId()
  const unavailable=plans?.filter(item=>item!==plan&&!item.allowed&&item.reason)??[]
  return <div className="grid min-w-0 gap-1.5">
    <label className="grid min-w-0 gap-1.5 text-[13px] font-medium">
      {tr("探测方案")}
      <NativeSelect className="w-full min-w-0" aria-describedby={note} value={value} disabled={disabled||!plans}
        onChange={e=>{state.choose(e.target.value as ScheduledPreset);onChange?.()}}>
        {scheduledPresets.map(key=>{
          const item=plans?.find(row=>row.preset===key)
          return <option key={key} value={key} disabled={!item?.allowed}>{tr(scheduledPresetLabels[key])}{item&&!item.allowed?" · "+tr("不可用"):""}</option>
        })}
      </NativeSelect>
    </label>
    <div id={note} className="grid gap-1 text-xs leading-5 text-slate-600" aria-live="polite">
      {!plans?(error?null:<span>{tr("正在读取…")}</span>):
        plan?.allowed?<span>{tr("每轮最多 {{total}} 次 API 请求，含 1 次连通探测。",{total:plan.total})}
          {value==="quick"&&" "+tr("仅测试任务能力，不判断型号。")}</span>:
        plan?.reason?<span className="text-amber-800">{localizedError(plan.reason)}</span>:!error&&<span>{tr("正在读取…")}</span>}
      {error&&<span role="alert" className="flex flex-wrap items-center gap-2 text-amber-800">{error}
        <button type="button" disabled={disabled} className="read-link" onClick={()=>{state.retry();onChange?.()}}>{tr("重试")}</button>
      </span>}
      {unavailable.length>0&&<details className="min-w-0">
        <summary className="w-fit cursor-pointer">{tr("不可用")} · {unavailable.map(item=>tr(scheduledPresetLabels[item.preset])).join(" / ")}</summary>
        {unavailable.map(item=><div key={item.preset}>{tr(scheduledPresetLabels[item.preset])} · {localizedError(item.reason!)}</div>)}
      </details>}
    </div>
  </div>
}

type EditorProps={row:GrantInfo,area:Area,title:string,busy:boolean,save:(input:unknown)=>Promise<unknown>}
export function GrantPlanEditor({row,area,title,busy,save}:EditorProps){
  const [editing,edit]=useState<number>()
  const open=editing!==undefined&&editing===row.tokenRevision
  const [confirmed,confirm]=useState(false)
  const [failed,fail]=useState(false)
  const current=row.suiteEnabled?row.preset??"model":undefined
  const state=useGrantPlan(area,open?row:undefined,current)
  if(!row.consentedAt||row.revokedAt||row.source!==(area==="ops"?"operator":"merchant"))return null
  // The current plan may be confirmed and saved again. Treating an unchanged
  // selection as disabled also disabled the consent checkbox, which made a
  // healthy editor look broken. The server safely handles the no-op update.
  const enabled=state.ready&&!busy
  const reset=()=>{confirm(false);fail(false)}
  const apply=async()=>{
    if(!confirmed||!enabled)return
    reset()
    const saved=await save({id:row.id,tokenRevision:row.tokenRevision,...state.scope,confirmed:true,
      ...(!row.suiteEnabled?{repeatSuite:true}:{})})
    if(saved)edit(undefined)
    else fail(true)
  }
  return <Dialog.Root open={open} onOpenChange={value=>{if(!busy){edit(value?row.tokenRevision:undefined);reset()}}}>
    <Dialog.Trigger render={<Button type="button" size="sm" variant="outline" disabled={busy}/>}>
      <Settings2/>{tr("更改方案")}
    </Dialog.Trigger>
    <Dialog.Portal>
      <Dialog.Backdrop className="modal-backdrop fixed inset-0 z-[200]"/>
      <Dialog.Popup className="confirm-popup fixed start-1/2 top-1/2 z-[201] grid max-h-[90dvh] w-[min(470px,calc(100vw-28px))] -translate-x-1/2 -translate-y-1/2 gap-4 overflow-y-auto rounded-md border bg-white p-5 rtl:translate-x-1/2">
        <div className="flex items-center justify-between gap-2">
          <Dialog.Title className="text-base font-semibold">{tr("更改方案")}</Dialog.Title>
          <Dialog.Close disabled={busy} render={<Button type="button" variant="ghost" size="icon-sm" aria-label={tr("关闭")}/>}><X/></Dialog.Close>
        </div>
        <Dialog.Description className="grid gap-1 text-[13px] leading-5 text-slate-600">
          <bdi className="font-medium wrap-anywhere text-slate-900">{title} · {grantPlanLabel(row)}</bdi>
          {tr("从下次探测起生效，保留原定时间和历史报告。")}
        </Dialog.Description>
        <GrantPlanField state={state} disabled={busy} onChange={reset}/>
        {row.suiteEnabled&&!row.repeatSuite&&<p className="text-xs text-slate-600">{tr("每日最多验真一次")}</p>}
        <label className="flex items-start gap-2 text-[13px] leading-5 text-slate-700">
          <input type="checkbox" className="mt-1 shrink-0" checked={confirmed} disabled={!enabled} onChange={e=>confirm(e.target.checked)}/>
          {tr("我已获授权，同意按所选方案持续探测并公开结果，调用可能消耗额度。")}
        </label>
        {failed&&<p role="alert" className="text-[13px] text-red-700">{tr("方案未保存，请核对授权状态后重试。")}</p>}
        <div className="flex flex-wrap justify-end gap-2">
          <Dialog.Close disabled={busy} render={<Button type="button" variant="outline"/>}>{tr("取消")}</Dialog.Close>
          <Button type="button" disabled={!enabled||!confirmed} onClick={apply}>{tr("保存")}</Button>
        </div>
      </Dialog.Popup>
    </Dialog.Portal>
  </Dialog.Root>
}
