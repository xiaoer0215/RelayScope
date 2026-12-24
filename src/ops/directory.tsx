import {useEffect,useRef,useState} from "react"
import {RefreshCw} from "lucide-react"
import {get,messageFor,timestamp} from "../api"
import {localizedError,tr} from "../i18n"
import {formatCount} from "../data"
import {Button} from "../ui/button"
import {useOps} from "./context"

type Job={id:string,domain:string,kind:"profile"|"web",completed:number,busy:boolean,next:number,
  result:null|{outcome?:string,reason?:string,logo?:boolean,groups?:number,ratios?:number,models?:number,unmatched?:number,status?:string,latencyMs?:number,code?:string}}
export function useDirectoryRefresh(enabled:boolean){
  const {save,reload}=useOps()
  const [jobs,setJobs]=useState<Job[]>([])
  const [version,change]=useState(0)
  const [error,fail]=useState("")
  const active=useRef(false)
  useEffect(()=>{
    if(!enabled)return
    const controller=new AbortController()
    let timer=0
    async function poll(){
      try{
        const jobs=await get<Job[]>("ops/directory-jobs",controller.signal)
        if(controller.signal.aborted)return
        setJobs(jobs)
        fail("")
        const running=jobs.some(j=>j.kind==="profile"&&j.next>0)
        const done=active.current&&!running
        active.current=running
        if(done)await reload()
        if(!controller.signal.aborted)timer=window.setTimeout(poll,running?2500:60000)
      }catch(e){
        if(controller.signal.aborted)return
        fail(messageFor(e))
        timer=window.setTimeout(poll,15000)
      }
    }
    void poll()
    return ()=>{controller.abort();clearTimeout(timer)}
  },[enabled,version,reload])
  const profiles=jobs.filter(j=>j.kind==="profile")
  const pending=profiles.filter(j=>j.next>0)
  const complete=profiles.filter(j=>!j.next&&j.completed)
  const web=jobs.filter(j=>j.kind==="web")
  const index=new Map(profiles.map(j=>[j.id,j]))
  const readings=new Map(web.map(j=>[j.id,j]))
  async function start(service?:string){
    const queued=await save<{added:number}>("directory-jobs",service?{service}:{},tr("已提交识别任务"))
    if(queued){active.current=true;change(n=>n+1)}
  }
  return {profiles,complete,pending,index,readings,start,error}
}

type RefreshState=ReturnType<typeof useDirectoryRefresh>
export function DirectoryOverview({state,total}:{state:RefreshState,total:number}){
  const {busy}=useOps()
  const {complete,pending,start,error}=state
  const metrics=[
    [tr("已完成"),complete.length+" / "+total],
    [tr("站标"),complete.filter(j=>j.result?.logo).length],
    [tr("分组倍率"),complete.filter(j=>j.result?.ratios).length],
    [tr("读取失败"),complete.filter(j=>j.result?.outcome==="failed").length],
  ]
  return <section className="directory-overview min-w-0">
    <header><div className="min-w-0 flex-[1_1_300px] wrap-anywhere"><h2>{tr("公开资料识别")}</h2>
      <p>{tr("读取官网站标、分组、倍率和型号，保留手动编辑及已授权的分组。")}</p></div>
      <Button variant="outline" disabled={busy||pending.length>0||!total} onClick={()=>void start()}>
        <RefreshCw size={14}/>{pending.length?tr("识别中…"):tr("全部重新识别")}</Button>
    </header>
    <dl>{metrics.map(([label,value])=><div className="min-w-0 wrap-anywhere" key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
    {pending.length>0&&<progress value={complete.length} max={total}/>}
    {error&&<p role="alert">{error}</p>}
  </section>
}
function jobReason(reason?:string){
  if(!reason)return ""
  if(reason==="timeout")return tr("请求超时")
  if(reason==="unavailable")return tr("读取失败")
  if(reason==="cancelled")return tr("已取消")
  return localizedError(reason)
}
function websiteCode(code:string){
  if(code==="DNS")return tr("无法解析官网地址")
  if(code==="NETWORK")return tr("无法连接到官网")
  if(code==="INTERRUPTED")return tr("官网响应中断")
  return tr(code)
}
export function JobSummary({profile,web}:{profile?:Job,web?:Job}){
  const r=profile?.result
  const reading=web?.result
  const reason=jobReason(r?.reason)
  const title=[profile?.completed&&timestamp(profile.completed),reason,
    r?.groups&&tr("{{groups}} 个分组 · {{ratios}} 个倍率 · {{models}} 个型号",{groups:formatCount(r.groups),ratios:formatCount(r.ratios??0),models:formatCount(r.models??0)}),
    r?.unmatched?tr("未匹配型号")+" "+r.unmatched:"",jobReason(reading?.reason)].filter(Boolean).join("\n")
  return <div className="job-result wrap-anywhere" title={title}>
    {profile?.next?<span>{profile.busy?tr("识别中…"):tr("排队中")}</span>:r?.outcome==="failed"?
      <details><summary>{tr("读取失败")}</summary><p>{reason}</p></details>:
      <span>{!r?"—":[r.logo?tr("站标"):"",r.groups?tr("分组倍率"):""].filter(Boolean).join(" · ")||tr("未识别")}</span>}
    {reading?.code&&<small>{tr("官网")} · {websiteCode(reading.code)}{reading.latencyMs?" · "+reading.latencyMs+" ms":""}</small>}
  </div>
}
