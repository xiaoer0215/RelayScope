import {language,localizedError,tr} from "./i18n.ts"
import {installConfig,mode} from "./config"
import {installCatalog,installCatalogService,isCatalogSummary} from "./data"
import {installMonitoring,snapshot} from "./health"
import {loadBriefs} from "./verification"
import type {PublicIndex,PublicMeasurements,ServiceRecord,SessionStatus} from "./contracts"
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
let catalogTag=""
let summaryTag=""
let measurementsComplete=false
export type CatalogMode="full"|"summary"
export async function bootCatalog(signal?:AbortSignal,kind:CatalogMode="full"){
  const tag=kind==="summary"?summaryTag:catalogTag
  const endpoint=kind==="summary"?"catalog/summary":"catalog"
  const response=await fetch("/api/v1/"+endpoint,{
    cache:tag?"no-store":"default",credentials:"same-origin",redirect:"error",referrerPolicy:"no-referrer",signal,
    headers:tag?{"If-None-Match":tag}:{}
  })
  if(response.status===304)return false
  if(!response.ok&&kind==="summary"&&response.status===404)return bootCatalog(signal,"full")
  if(!response.ok)throw new RequestError("未能读取最新评测数据",response.status)
  const catalog=await response.json() as PublicIndex
  signal?.throwIfAborted()
  installCatalog(catalog.services,catalog.models,kind==="summary")
  installConfig(catalog.settings,catalog.mode)
  installMonitoring(catalog.end,catalog.measurements,catalog.currentWeb)
  loadBriefs(catalog.checks)
  measurementsComplete=kind==="full"
  if(kind==="summary")summaryTag=response.headers.get("etag")??""
  else catalogTag=response.headers.get("etag")??""
  return true
}
export async function loadCatalogMeasurements(signal?:AbortSignal){
  if(measurementsComplete)return false
  const catalog=await get<PublicMeasurements>("catalog/measurements",signal)
  signal?.throwIfAborted()
  installMonitoring(catalog.end,catalog.measurements,catalog.currentWeb)
  measurementsComplete=true
  return true
}
const serviceDetails=new Map<string,Promise<ReturnType<typeof installCatalogService>>>()
export async function loadCatalogService(id:string,signal?:AbortSignal){
  if(!isCatalogSummary(id))return undefined
  const existing=serviceDetails.get(id)
  if(existing)return existing
  const request=get<ServiceRecord>("catalog/services/"+encodeURIComponent(id),signal).then(installCatalogService)
  serviceDetails.set(id,request)
  try{return await request}finally{serviceDetails.delete(id)}
}
export const stampLabel=()=>mode==="demo"?"模拟快照":"数据截至"
export const shortStamp=()=>snapshot.slice(5).replace("-","/")
const dateTime=new Intl.DateTimeFormat(language,{timeZone:"Asia/Shanghai",dateStyle:"medium",timeStyle:"short",hourCycle:"h23"})
export const localISO=(ms:number)=>new Date(ms+28800000).toISOString().slice(0,16).replace("T"," ")
export const timestamp=(ms:number)=>language.startsWith("zh")?localISO(ms):dateTime.format(ms)
export const shortDateTime=(ms:number)=>language.startsWith("zh")?localISO(ms).slice(5):dateTime.format(ms)
export const dateLabel=(ms:number)=>language.startsWith("zh")?localISO(ms).slice(0,10):new Date(ms).toLocaleDateString(language,{timeZone:"Asia/Shanghai"})
export const fullStamp=(ms:number)=>timestamp(ms)
