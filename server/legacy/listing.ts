import {createHash} from "node:crypto"
import {type Model,type DeclaredPlan,type ListingDetails} from "../../src/data.ts"
import type {ServiceRecord} from "../../src/contracts.ts"
import type {SqlRow} from "../database.ts"
import {hostname,serviceInput} from "../validation.ts"
import {dateOf} from "../repository.ts"

export {legacyModels as additions} from "../model-catalog.ts"
const colors=["#2554b1","#4070a0","#16765f","#8c5066","#6653af","#097681","#43587c","#995524"]
const brandRules:[RegExp,string][]=[
  [/^(?:anthropic|claude)/i,"claude"],[/^(?:openai|gpt|codex)/i,"openai"],[/^(?:google|gemini)/i,"gemini"],
  [/^deepseek/i,"deepseek"],[/^(?:qwen|通义)/i,"qwen"],[/^kimi/i,"kimi"],[/^(?:grok|xai)/i,"grok"]
]
export const stringOf=(v:unknown)=>String(v??"").trim()
export function legacyTime(v:unknown){
  const value=stringOf(v)
  const ms=Date.parse(/^\d{4}-\d\d-\d\d[ T]\d\d:\d\d:\d\d$/.test(value)?value.replace(" ","T")+"+08:00":value)
  return Number.isFinite(ms)&&ms>0?ms:null
}
export function publicText(v:unknown,max:number){
  return stringOf(v).replace(/<[^>]*>/g," ").replace(/https?:\/\/[^\s]+/gi," ")
    .replace(/\b[\w.+-]+@[\w.-]+\.\w+\b/g," ").replace(/\b(?:sk-|bearer\s+)[a-z0-9_.-]{6,}/gi," ")
    .replace(/(?:微信|QQ|[Tt]elegram|联系(?:方式)?|密码|账号|密钥|令牌|token)\s*[：:=]\s*[\w@+.-]+/gi," ")
    .replace(/(?:^|\s)@[a-z0-9_]{3,}/gi," ").replace(/\s+/g," ").trim().slice(0,max)
}
export function websiteOf(v:unknown){
  const url=new URL(stringOf(v))
  if(url.protocol!=="https:"||url.username||url.password||url.port||!hostname.safeParse(url.hostname).success)throw Error("旧站官网地址无效")
  const aff=url.searchParams.get("aff")
  url.search=""
  url.hash=""
  if(aff&&/^[a-z0-9_-]{1,80}$/i.test(aff))url.searchParams.set("aff",aff)
  return {domain:url.hostname,website:url.href}
}
const splitList=(v:unknown)=>stringOf(v).split(/[,，、|\r\n]+/).map(s=>s.trim()).filter(Boolean)
const modelKey=(name:string)=>name.toLowerCase().replace(/[^a-z0-9]/g,"").replace(/^claude46sonnet$/,"claudesonnet46")
const supportedModel=(value:string)=>/^[a-zA-Z][\w. :/-]{1,78}$/.test(value)&&/\d|deepseek-chat/i.test(value)
function readPlans(rows:SqlRow[]){
  const names=new Map<string,DeclaredPlan>()
  const conflicts=new Set<string>()
  let asOf:number|null=null
  for(const row of rows){
    if(!Number(row.status))continue
    const name=publicText(row.group_name,80)
    const model=publicText(row.model_name,80)
    const factor=stringOf(row.multiplier)
    if(!name||/^(?:vendorName|vendorSlug)$/i.test(name)||(/^\d+$/.test(name)&&!factor&&(!model||name===model)))continue
    const ratio=/^(?:\d+\.?\d*|\.\d+)$/.test(factor)&&Number(factor)<=999?Number(factor):null
    const plan=names.get(name)??{name,ratio,models:[] as string[]}
    if(ratio!==null&&plan.ratio!==null&&plan.ratio!==ratio)conflicts.add(name)
    plan.ratio=conflicts.has(name)?null:plan.ratio??ratio
    if(supportedModel(model)&&!plan.models.includes(model))plan.models.push(model)
    names.set(name,plan)
    const fetched=legacyTime(row.fetched_at)
    if(fetched&&(!asOf||asOf<fetched))asOf=fetched
  }
  return {plans:[...names.values()],asOf}
}
export function listingFor(site:SqlRow,rows:SqlRow[],models:Model[],prices:Map<string,string>):ListingDetails{
  const {plans,asOf}=readPlans(rows)
  const brands=new Set<string>()
  const ids=new Set<string>()
  const declared=splitList(site.models).map(value=>prices.get(value)??value)
  if(site.model_prices_json){
    const entries:unknown=JSON.parse(String(site.model_prices_json))
    if(Array.isArray(entries))for(const row of entries)if(row&&typeof row.model_name==="string")declared.push(row.model_name)
  }
  for(const raw of [...declared,...plans.flatMap(group=>group.models)]){
    const brand=brandRules.find(([pattern])=>pattern.test(raw))?.[1]
    if(brand)brands.add(brand)
    const model=models.find(m=>modelKey(m.alias)===modelKey(raw)||modelKey(m.name)===modelKey(raw))
    if(model){ids.add(model.id);brands.add(model.brand)}
  }
  const features=[...new Set(splitList(site.features).map(v=>publicText(v,55)).filter(v=>v&&v.length<40))].slice(0,10)
  return {brands:[...brands],modelIds:[...ids],plans,asOf,website:websiteOf(site.url).website,features,
    billing:publicText(site.pricing,100).replaceAll(",","、")||undefined,
    quota:Number(site.has_free_quota)?publicText(site.free_quota,80)||undefined:undefined}
}
export function convertService(site:SqlRow,listing:ListingDetails,index:number):ServiceRecord{
  const {domain}=websiteOf(site.url)
  const name=publicText(site.name,80)||domain.replace(/^www\./,"").split(".")[0].slice(0,80)
  const id="legacy-"+site.id
  const created=legacyTime(site.created_at)
  if(!created)throw Error("旧站缺少收录日期")
  const platform=site.pricing_adapter==="newapi"?"New API":site.pricing_adapter==="sub2api"?"Sub2API":undefined
  const info=[site.features,site.models,site.description,site.category].join(" ")
  const topics:string[]=[]
  if(/编程|开发|codex|claude code/i.test(info))topics.push("编程开发")
  if(/多模态|绘图|视频|生图|图像|语音/.test(info))topics.push("多模态")
  if(/国产|deepseek|qwen|kimi/i.test(info))topics.push("国产模型")
  if(/长文本|长上下文/.test(info))topics.push("长文本")
  if(!topics.length||listing.brands.length>1)topics.unshift("综合接入")
  const fallback=[platform,site.category==="AI绘图"?"AI 绘图":topics.join("、"),listing.billing].filter(Boolean).join(" · ")
  const intro=publicText(site.description,1200)||publicText(site.summary,250)||fallback
  const summary=publicText(site.summary,250)||intro.slice(0,105)
  const profile=serviceInput.parse({id,revision:1,active:!!Number(site.status),name,domain,platform,
    color:colors[createHash("sha256").update(domain).digest()[0]%colors.length],area:"未提供",registration:"官网注册",
    summary,intro,topics,access:"https://"+domain,listedAt:created,adOrder:0,adUntil:0,
    notice:publicText(site.risk_note,500)||"接入地址和可用分组请以官网说明为准。",
    // The previous directory did not store a protocol per group. Only operator-confirmed routes are callable.
    groups:[]})
  return {...profile,listing,index,simulated:false,updated:dateOf(Math.max(legacyTime(site.updated_at)??created,listing.asOf??0))}
}
