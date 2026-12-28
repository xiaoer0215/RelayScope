import type {Sample} from "./health.ts"
import type {WebReading} from "./contracts.ts"

// A contiguous run stores [start in the same clock as catalog.end, number of slots, outcome].
// Zero is a timeout. Add 1000 only when a 2xx reply contains usable content.
// Values above 2000 preserve the exact elapsed ms of a successful HTTP 200 homepage.
export const slowWebsiteMs=1200
export const criticalSlowWebsiteMs=6000
export const verySlowWebsiteMs=10000
export type WebsiteTone=Sample["status"]|"severe"
export function websiteTone(sample:Pick<Sample,"status"|"latencyMs">):WebsiteTone{
  if(sample.status==="degraded"&&(sample.latencyMs??0)>=criticalSlowWebsiteMs)return "severe"
  return sample.status
}
export function isWebsiteReading(value:unknown):value is WebReading{
  if(!value||typeof value!=="object")return false
  const {time,checkedAt,status,code,note,latencyMs}=value as Partial<WebReading>
  return typeof time==="number"&&Number.isSafeInteger(time)&&time>0&&time<8640000000000000-28800000&&
    (checkedAt===undefined||Number.isSafeInteger(checkedAt)&&checkedAt>=time&&checkedAt<time+slotMs)&&
    (status==="normal"||status==="degraded"||status==="down")&&typeof code==="string"&&!!code&&typeof note==="string"&&
    (latencyMs===undefined||Number.isSafeInteger(latencyMs)&&latencyMs>0)
}
export function successfulOutcome(packed:number){
  return packed>=1000&&packed<2000+verySlowWebsiteMs
}
export function normalizeWebsite<T extends Sample>(sample:T):T{
  if(!sample.latencyMs||sample.code!=="200")return sample
  return {...sample,...decodeOutcome(2000+sample.latencyMs,true,sample.time)}
}
export const apiFailures={
  network:[998,"NETWORK","无法连接到接口"],
  interrupted:[997,"INTERRUPTED","响应中断"],
  oversize:[996,"OVERSIZE","响应过大，已停止接收"],
  capacity:[995,"CAPACITY","上游暂时没有可用渠道或额度"],
} as const
export type SampleCode=number|"timeout"|"dns"|keyof typeof apiFailures
export function outcome(code:SampleCode,nonempty:boolean,webLatency?:number){
  if(code==="dns")return 999
  if(typeof code==="string"&&code!=="timeout")return apiFailures[code][0]
  if(code===200&&nonempty&&webLatency&&Number.isInteger(webLatency)&&webLatency<=12000&&webLatency>0)return 2000+webLatency
  return code==="timeout"?0:code+(code>=200&&code<300&&nonempty?1000:0)
}
export function decodeOutcome(packed:number,web:boolean,time:number):Sample{
  if(packed===999)return {time,code:"DNS",note:web?"无法解析官网地址":"无法解析接口域名",status:"down"}
  if(web&&packed===apiFailures.network[0])return {time,code:"NETWORK",note:"无法连接到官网",status:"down"}
  if(web&&packed===apiFailures.interrupted[0])return {time,code:"INTERRUPTED",note:"官网响应中断",status:"down"}
  if(!web&&packed>=995&&packed<=998){
    const [,code,note]=Object.values(apiFailures).find(([value])=>value===packed)!
    return {time,code,note,status:"down"}
  }
  if(web&&packed>2000){
    const latencyMs=packed-2000
    if(latencyMs>=verySlowWebsiteMs)return {time,code:"200",note:"请求超时",status:"down",latencyMs}
    const slow=latencyMs>slowWebsiteMs
    return {time,code:"200",note:slow?"官网响应较慢":"页面可访问",status:slow?"degraded":"normal",latencyMs}
  }
  const ok=packed>=1000
  const code=packed%1000
  const note=ok?(web?"页面可访问":"模型正常返回"):!code?"请求超时":code===429?"请求限流":
    code>=200&&code<300?(web?"页面为空":"回复为空"):"服务错误"
  return {time,code:code?String(code):"超时",note,status:ok?"normal":"down"}
}
export const slotMs=300000
export const utcDay=86400000
export const retentionWindow=30*utcDay
export const inBeijing=(utc:number)=>utc+8*3600000
export const startOfDay=(time:number)=>Math.floor(time/utcDay)*utcDay
