import {merchantDomain} from "./merchant-profile.ts"

export const reportTitle="中转站API真伪检测报告"
export const reportDisclaimer="本报告基于中转站 API 的自动化真伪与质量检测。检测覆盖、网络状况及站点策略变化均可能影响结论，结果可能存在偏差，仅供参考。报告不构成对服务商的推荐、背书或担保，请结合实际使用体验独立判断。"

// Public identity is always supplied separately. Never derive it from a test endpoint.
export function reportProvider(value?:string|null){
  if(typeof value!=="string")return
  const text=value.normalize("NFKC").trim()
  if(!text||text.length>100||!/\p{L}/u.test(text)||!/^[\p{L}\p{N} .&+·_%!()-]+$/u.test(text))return
  if(/(?:^|[ _.-])(?:sk|pk|rk|ghp|token|secret|bearer|password|api[ _-]?key)[ _.-]|eyJ[a-z0-9_-]+\.|[a-z0-9_-]{28,}|\d(?:[ .-]?\d){6}/i.test(text))return
  if(!text.includes("."))return {name:text}
  if(!/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/i.test(text)||!merchantDomain(text))return
  return {name:text.toLowerCase(),domain:text.toLowerCase()}
}

export function reportIdentity(report:{providerName?:string|null,domain?:string|null}){
  const provider=reportProvider(report.providerName)
  const domain=reportProvider(report.domain)?.domain??provider?.domain
  return {providerName:provider?.name??domain,domain}
}
