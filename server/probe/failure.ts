import {apiFailures} from "../../src/sample-series.ts"
import type {ProbeFailure} from "./transport.ts"

// Keep raw provider messages and credentials out of grant history and audit logs.
export function probeFailureText({code,reason,quotaExhausted}:{
  code:ProbeFailure["code"],reason?:ProbeFailure["reason"]|"dns",quotaExhausted?:boolean
}){
  const http=typeof code==="number"?"HTTP "+code+" · ":""
  if(reason==="dns")return "无法解析接口域名"
  if(quotaExhausted||code===402)return http+"上游余额不足或计费受限，已停止检测。"
  if(code===429)return "429 · 受到限流"
  if(reason)return (reason==="capacity"?http:"")+apiFailures[reason][2]
  if(code==="timeout")return "连接超时"
  if(code===200)return "回复为空或不完整"
  if(code===401)return "401 · 令牌无效"
  if(code===403)return "403 · 访问被拒绝"
  if(code===502)return "HTTP 502 · 上游网关错误"
  return String(code)
}
