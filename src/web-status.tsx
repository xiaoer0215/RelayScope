import {tr} from "./i18n"
import {useEffect,useState} from "react"
import {Globe2,LoaderCircle,RefreshCw} from "lucide-react"
import type {Provider} from "./data"
import type {WebReading} from "./contracts"
import {activeLine,mode} from "./config"
import {monitorPoint} from "./grant-summary"
import {post,messageFor,timestamp} from "./api"
import {StatusDot} from "./monitor"
import {rememberWeb,type History} from "./health"
import {isWebsiteReading,normalizeWebsite,verySlowWebsiteMs} from "./sample-series"
import {useApp} from "./state"

export function WebsiteStatus({site,h}:{site:Provider,h:History}){
  return <SiteReading key={site.id+"/"+site.domain} site={site} h={h}/>
}

function SiteReading({site,h}:{site:Provider,h:History}){
  const [sample,setSample]=useState<WebReading>()
  const [busy,loading]=useState(false)
  const [error,failed]=useState("")
  const [attempt,retry]=useState(0)
  const {notify}=useApp()
  const active=mode==="live"&&!site.simulated
  useEffect(()=>{
    if(!active)return
    const controller=new AbortController()
    let timer=0
    let manual=attempt>0
    async function refresh(){
      timer=0
      if(document.hidden||controller.signal.aborted)return
      timer=-1
      loading(true)
      failed("")
      try{
        const result=await post<WebReading|null>("web-status",{service:site.id,...(manual?{recheck:true}:{})},controller.signal)
        if(controller.signal.aborted)return
        if(result!==null){
          if(!isWebsiteReading(result))throw Error("Invalid website reading")
          rememberWeb(site,result)
          setSample(normalizeWebsite(result))
          if(manual&&sample?.time===result.time)notify(tr("已显示最新采样。异常后满 15 分钟可补测，正常时每小时更新。"))
        }
      }catch(e){
        if(controller.signal.aborted)return
        failed(messageFor(e))
        if(manual)notify(messageFor(e),"error")
      }finally{
        manual=false
        if(!controller.signal.aborted){
          loading(false)
          timer=window.setTimeout(refresh,3600000)
        }
      }
    }
    const visible=()=>{if(!document.hidden&&!timer)void refresh()}
    document.addEventListener("visibilitychange",visible)
    void refresh()
    return ()=>{controller.abort();clearTimeout(timer);document.removeEventListener("visibilitychange",visible)}
  },[site.id,site.domain,attempt,active])
  const recent=sample&&sample.time+28800000>=h.latest.time?sample:undefined
  const reading=recent??h.latest
  const ready=!!sample||!busy&&!error
  return <div className="website-check" aria-live="polite">
    {busy&&!sample?<span className="website-pending"><LoaderCircle size={14}/>{tr("正在检查官网…")}</span>:
      error&&!sample?<span title={error} className="website-pending"><Globe2 size={14}/>{tr("暂时无法确认")}</span>:
      <><StatusDot status={reading.status}/>
        {reading.status!=="unknown"&&<><span>{/^\d{3}$/.test(reading.code)?"HTTP "+reading.code:tr(reading.note)}</span>
          {/^2\d\d$/.test(reading.code)&&reading.status!=="normal"&&<span>{tr(reading.note)}</span>}
          {reading.latencyMs&&<span dir="ltr">{reading.latencyMs} ms</span>}</>}</>}
    <span className="website-sample-time">
      {ready&&reading.status!=="unknown"&&<time dir="ltr">{timestamp(recent?(recent.checkedAt??recent.time):reading.time-28800000)} · UTC+8</time>}
      {active&&<button type="button" title={tr("刷新官网状态")} aria-label={tr("刷新官网状态")} disabled={busy} onClick={()=>retry(n=>n+1)}><RefreshCw size={13}/></button>}
    </span>
    {active&&reading.status!=="unknown"&&<small className="website-sampling-note">
      <bdi>{monitorPoint(activeLine)}</bdi>
      {reading.status==="degraded"&&<> · {tr("官网已连通，但响应时间达到 5 秒，未计入达标次数。")}</>}
      {reading.status==="down"&&<> · {reading.code==="超时"||Number(reading.latencyMs)>=verySlowWebsiteMs?
        tr("官网响应耗时达到 10 秒，已超时。请核对当时的网络和官网日志。"):
        tr("这是平台采样时的访问结果。你的网络线路和访问时间可能不同。")}</>}
    </small>}
  </div>
}
