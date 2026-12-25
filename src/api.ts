import {language,localizedError,tr} from "./i18n.ts"
import {activeLine,installConfig,mode} from "./config"
import {byId,installCatalog,installCatalogService,isCatalogSummary} from "./data"
import {decodeCatalogSummary} from "./catalog-codec"
import {installMonitoring,snapshot} from "./health"
import {loadBriefs} from "./verification"
import type {CompactCatalog,PublicMeasurements,ServiceRecord,SessionStatus} from "./contracts"
import {protectedActions,type AuthOptions} from "./sign-in-policy"

let sessionPromise:Promise<SessionStatus>|undefined
let readingSession:Promise<SessionStatus>|undefined
export const sessionEvents=typeof window!=="undefined"&&"BroadcastChannel" in window?new BroadcastChannel("relayscope.session"):undefined
export const accountChanges=new EventTarget()
function invalidateSession(){
  readingSession=undefined
  sessionPromise=undefined
}
sessionEvents?.addEventListener("message",()=>{
  invalidateSession()
  accountChanges.dispatchEvent(new Event("change"))
})
export function sessionInfo(refresh=false){
  if(readingSession)return readingSession
  if(!refresh&&sessionPromise)return sessionPromise
  const pending:Promise<SessionStatus>=get<SessionStatus>("session").catch(err=>{
    if(sessionPromise===pending)sessionPromise=undefined
    throw err
  }).finally(()=>{if(readingSession===pending)readingSession=undefined})
  return readingSession=sessionPromise=pending
}
export class RequestError extends Error{
  status:number
  upstreamStatus?:number|null
  constructor(message:string,status:number,upstreamStatus?:number|null){
    super(localizedError(message))
    this.status=status
    if(upstreamStatus===null||typeof upstreamStatus==="number"&&Number.isInteger(upstreamStatus)&&upstreamStatus>=100&&upstreamStatus<=599)
      this.upstreamStatus=upstreamStatus
  }
}
export function messageFor(error:unknown){
  return error instanceof RequestError?error.message:error instanceof DOMException&&error.name==="AbortError"?tr("检测已取消"):tr("未能取得服务响应，请检查连接后重试。")
}
async function send<T>(path:string,options:RequestInit):Promise<T>{
  const result=await fetch("/api/v1/"+path,{cache:"no-store",credentials:"same-origin",redirect:"error",referrerPolicy:"no-referrer",...options})
  if(!result.ok){
    if(result.status===401||result.status===403)invalidateSession()
    const problem=await result.json().catch(()=>({}))
    throw new RequestError(problem.error??"操作未完成，请刷新页面。",result.status,problem.upstreamStatus)
  }
  return result.json()
}
export const get=<T,>(path:string,signal?:AbortSignal)=>send<T>(path,{signal})
export function signInOptions(signal?:AbortSignal){
  return get<AuthOptions>("account/auth-options",signal).catch(error=>{
    // A development preview may be serving new assets while an older backend finishes a check.
    if(error instanceof RequestError&&error.status===404)return {mail:false,emailRegistration:false,providers:[]} as AuthOptions
    throw error
  })
}
export function isReviewAction(path:string){
  return ["reviews","account/review-reply","account/site-reply","account/review-flags","account/appeals"].includes(path)
}
export class ChallengeCancelled extends Error{}
export async function post<T>(path:string,payload:unknown,signal?:AbortSignal,onDispatch?:()=>void):Promise<T>{
  const actions=protectedActions(path,payload)
  const page=actions.length?location.href:undefined
  const trigger=actions.length?document.activeElement:null
  const body=JSON.stringify(payload)
  if(payload&&typeof payload==="object")for(const field of ["token","username","password","code","cards","prompt","newPassword","materials"])delete (payload as Record<string,unknown>)[field]
  const reviewAction=isReviewAction(path)
  const {csrf,memberId}=await sessionInfo(reviewAction)
  if(reviewAction){
    const expected=(payload as {expectedMember?:string}).expectedMember
    if(!memberId)throw new RequestError("登录状态已过期，请重新登录后发布评价。",401)
    if(expected&&expected!==memberId)throw new RequestError("登录账号已切换，请确认账号后重新提交评价。",409)
  }
  const headers:Record<string,string>={"Content-Type":"application/json","csrf-token":csrf}
  if(actions.length){
    const {turnstile}=await signInOptions(signal)
    const action=turnstile&&actions.find(name=>turnstile.actions.includes(name))
    if(page!==location.href)throw new ChallengeCancelled()
    if(turnstile&&action){
      try{headers["x-turnstile-token"]=await (await import("./turnstile")).requestProof(turnstile.siteKey,action,signal,trigger)}
      catch(error){
        if(signal?.aborted)throw error
        if(error instanceof DOMException&&error.name==="AbortError")throw new ChallengeCancelled()
        throw new RequestError("人机验证失败，请重试。",400)
      }
      if(page!==location.href)throw new ChallengeCancelled()
    }
  }
  signal?.throwIfAborted()
  onDispatch?.()
  const result=await send<T>(path,{method:"POST",headers,body,signal})
  if(path.startsWith("session/")||["account/register","account/login","account/email/login","account/password/reset","account/logout","account/password","account/operator"].includes(path)){
    invalidateSession()
    if(path.startsWith("session/"))sessionPromise=Promise.resolve(result as SessionStatus)
    accountChanges.dispatchEvent(new Event("change"))
    sessionEvents?.postMessage("changed")
  }
  return result
}
export const catalogEvents=new EventTarget()
let summaryTag=""
let summarySequence=0
let installedSequence=0
let history:PublicMeasurements|undefined
let measurementsComplete=false
const measuredSites=new Set<string>()
let previousSites=new Set<string>()
export const hasSiteMeasurements=(id:string)=>!!byId(id)&&(measurementsComplete||measuredSites.has(id)||previousSites.has(id))
const directoryPages=new Set(["home","providers","saved","status","reports","ranking","model"])
export async function bootCatalog(signal?:AbortSignal){
  const sequence=++summarySequence
  const response=await fetch("/api/v1/catalog/summary?format=compact",{
    cache:summaryTag?"no-store":"default",credentials:"omit",redirect:"error",referrerPolicy:"no-referrer",signal,
    headers:summaryTag?{"If-None-Match":summaryTag}:{}
  })
  signal?.throwIfAborted()
  if(response.status===304)return false
  if(!response.ok)throw new RequestError("未能读取最新评测数据",response.status)
  const payload=await response.json() as CompactCatalog
  signal?.throwIfAborted()
  if(sequence<installedSequence)return false
  const catalog=decodeCatalogSummary(payload)
  const compatible=mode===catalog.mode&&activeLine===catalog.settings.lines[0].id
  if(compatible&&history?.revision===catalog.revision&&history.end===catalog.end){
    installedSequence=sequence
    summaryTag=response.headers.get("etag")??""
    return false
  }
  // On refresh display the previous samples only for the very same site,
  // mode and monitoring location while the new history is in flight.
  previousSites=new Set(compatible?catalog.services.filter(site=>
    hasSiteMeasurements(site.id)&&byId(site.id)?.domain===site.domain).map(site=>site.id):[])
  const previous=history?.measurements.filter(row=>previousSites.has(row.service))??[]
  installCatalog(catalog.services,catalog.models,true)
  installConfig(catalog.settings,catalog.mode)
  measurementsComplete=false
  measuredSites.clear()
  history={revision:catalog.revision,end:catalog.end,measurements:previous,currentWeb:catalog.currentWeb}
  installMonitoring(catalog.end,previous,catalog.currentWeb)
  loadBriefs(catalog.checks)
  installedSequence=sequence
  summaryTag=response.headers.get("etag")??""
  catalogEvents.dispatchEvent(new Event("change"))
  return true
}

const measurementPath=(id?:string)=>id?"catalog/services/"+encodeURIComponent(id)+"/measurements":"catalog/measurements"
const readCatalog=<T,>(path:string,signal?:AbortSignal,reload=false)=>
  send<T>(path,{signal,credentials:"omit",cache:reload?"reload":"default"})

// Start the independent history request alongside the directory. Keep this
// separate from installation until the route and the snapshot are known.
let initialHistory:{id?:string,request:Promise<PublicMeasurements|undefined>,cancel:()=>void}|undefined
export function preloadCatalogMeasurements(path:string,signal:AbortSignal){
  initialHistory?.cancel()
  initialHistory=undefined
  const [page,slug]=path.split("?")[0].split("/")
  const id=(page==="site"||page==="report")&&slug&&/^[a-z0-9_-]{1,70}$/.test(slug)?slug:undefined
  if(!id&&!directoryPages.has(page||"home"))return
  const controller=new AbortController()
  const cancel=()=>controller.abort()
  if(signal.aborted)return
  signal.addEventListener("abort",cancel,{once:true})
  const request=readCatalog<PublicMeasurements>(measurementPath(id),controller.signal)
    .catch(()=>undefined) // The active page will retry a failed speculative request.
    .finally(()=>signal.removeEventListener("abort",cancel))
  initialHistory={id,request,cancel}
}
export async function loadCatalogMeasurements(signal?:AbortSignal,id?:string){
  signal?.throwIfAborted()
  const target=history
  if(!target||measurementsComplete||id&&measuredSites.has(id))return false
  const warm=initialHistory?.id===id?initialHistory:undefined
  if(initialHistory&&!warm)initialHistory.cancel()
  initialHistory=undefined
  const path=measurementPath(id)
  let data:PublicMeasurements|undefined
  if(warm){
    signal?.addEventListener("abort",warm.cancel,{once:true})
    try{data=await warm.request}finally{signal?.removeEventListener("abort",warm.cancel)}
    signal?.throwIfAborted()
  }
  data??=await readCatalog<PublicMeasurements>(path,signal)
  signal?.throwIfAborted()
  if(history!==target)return false
  // The summary and history are cached independently at the edge. Revalidate
  // an older response once, and never mix two versions of the directory.
  if(data.revision<target.revision||data.end<target.end){
    data=await readCatalog<PublicMeasurements>(path,signal,true)
    signal?.throwIfAborted()
    if(history!==target)return false
  }
  if(data.revision!==target.revision||data.end!==target.end){
    if((data.revision>target.revision||data.end>target.end)&&await bootCatalog(signal))return false
    throw new RequestError("未能读取最新评测数据",409)
  }
  if(measurementsComplete)return false
  if(id){
    if(measuredSites.has(id))return false
    target.measurements=target.measurements.filter(row=>row.service!==id).concat(data.measurements.filter(row=>row.service===id))
    if(data.currentWeb?.[id])target.currentWeb={...target.currentWeb,[id]:data.currentWeb[id]}
    measuredSites.add(id)
  }else{
    target.measurements=data.measurements
    target.currentWeb=data.currentWeb??target.currentWeb
    measurementsComplete=true
    previousSites.clear()
    measuredSites.clear()
  }
  installMonitoring(target.end,target.measurements,target.currentWeb)
  return true
}
export async function loadCatalogService(id:string,signal?:AbortSignal){
  signal?.throwIfAborted()
  const site=byId(id)
  if(!site||!isCatalogSummary(id))return site
  const path="catalog/services/"+encodeURIComponent(id)
  const matches=(entry:ServiceRecord)=>entry.id===id&&entry.domain===site.domain&&entry.revision===site.profileRevision
  let entry=await readCatalog<ServiceRecord>(path,signal)
  signal?.throwIfAborted()
  if(!matches(entry)){
    entry=await readCatalog<ServiceRecord>(path,signal,true)
    signal?.throwIfAborted()
  }
  if(byId(id)!==site)return isCatalogSummary(id)?undefined:byId(id)
  if(!matches(entry))throw new RequestError("未能读取最新评测数据",409)
  return installCatalogService(entry)
}

type CatalogRoute={page:string,site?:{id:string},account?:string}
export function pageCatalogReady(route:CatalogRoute,owned:string[]=[]){
  const {page,site}=route
  if(directoryPages.has(page))return measurementsComplete
  if((page==="site"||page==="report")&&site)
    return (measurementsComplete||measuredSites.has(site.id))&&(page==="report"||!isCatalogSummary(site.id))
  if(page==="account"&&route.account==="merchant")
    return measurementsComplete||owned.every(id=>!byId(id)||measuredSites.has(id))
  return true
}
export async function loadPageCatalog(route:CatalogRoute,owned:string[]=[],signal?:AbortSignal){
  const {page,site}=route
  if(directoryPages.has(page))return loadCatalogMeasurements(signal)
  const requests:Promise<unknown>[]=[]
  if((page==="site"||page==="report")&&site){
    requests.push(loadCatalogMeasurements(signal,site.id))
    if(page==="site"&&isCatalogSummary(site.id))requests.push(loadCatalogService(site.id,signal))
  }
  if(page==="account"&&route.account==="merchant"){
    for(const id of new Set(owned))if(byId(id))requests.push(loadCatalogMeasurements(signal,id))
  }
  // Keep the page's cancellation deadline in force for every request,
  // including profiles that can finish after a failed monitoring request.
  const results=await Promise.allSettled(requests)
  const failure=results.find(item=>item.status==="rejected")
  if(failure)throw failure.reason
  return results.some(item=>item.status==="fulfilled"&&item.value)
}
export const stampLabel=()=>mode==="demo"?"模拟快照":"数据截至"
export const shortStamp=()=>snapshot.slice(5).replace("-","/")
const dateTime=new Intl.DateTimeFormat(language,{timeZone:"Asia/Shanghai",dateStyle:"medium",timeStyle:"short",hourCycle:"h23"})
export const localISO=(ms:number)=>new Date(ms+28800000).toISOString().slice(0,16).replace("T"," ")
export const timestamp=(ms:number)=>language.startsWith("zh")?localISO(ms):dateTime.format(ms)
export const shortDateTime=(ms:number)=>language.startsWith("zh")?localISO(ms).slice(5):dateTime.format(ms)
export const dateLabel=(ms:number)=>language.startsWith("zh")?localISO(ms).slice(0,10):new Date(ms).toLocaleDateString(language,{timeZone:"Asia/Shanghai"})
export const fullStamp=(ms:number)=>timestamp(ms)
