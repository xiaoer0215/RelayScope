import {defaultGptRules,type GptFingerprintRules} from "./gpt-fingerprint.ts"
import type {Target} from "./health.ts"

export type Line={id:string,name:string,region:string,enabled:boolean}
export type Weights={availability:number,verification:number,coverage:number,minChecks:number}
export const homeVerificationLimit=24
export const defaultBranding={
  name:"RelayScope",subtitle:"AI API 服务评测与选型",footerNote:"",
  keywords:"AI API,模型验真,服务商,分组倍率,可用性",
  description:"查看 AI API 服务商的模型覆盖、分组倍率、在线率与验真报告，查找适合你的模型接口。",
  indexable:true,sitemap:true,defaultTarget:"api" as Target,revision:1,hiddenPages:[] as string[],
  homeVerificationModels:["gpt-6-3-astra","claude-opus-5-6","gemini-4-neon","deepseek-v4-pro","gpt-6-sol","claude-sonnet-5-6"],
  homeVerificationPopularModels:[] as string[]
}
export type Branding=typeof defaultBranding
export type PlatformConfig={lines:Line[],weights:Weights,branding:Branding,gptFingerprint:GptFingerprintRules}
// A single internal source identifies the active deployment, never an inferred ISP or region.
export const initialConfig:PlatformConfig={
  lines:[{id:"main",name:"默认采样",region:"默认",enabled:true}],
  branding:defaultBranding,gptFingerprint:defaultGptRules,
  weights:{availability:30,verification:70,coverage:85,minChecks:2}
}
export let settings=initialConfig
export let mode:"demo"|"live"="demo"
export let activeLine=initialConfig.lines[0].id
export function installConfig(config:PlatformConfig,nextMode:"demo"|"live"){
  settings=config
  mode=nextMode
  activeLine=settings.lines[0].id
}
export function setLineId(id:string){
  activeLine=settings.lines.find(line=>line.id===id)?.id??settings.lines[0].id
  return activeLine
}
