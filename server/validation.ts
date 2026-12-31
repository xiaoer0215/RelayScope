import {publicContacts} from "./contact.ts"
import {afterSalesSupport,currencies,paymentMethods,supportLevels,rechargeMin,rechargeMax} from "../src/commerce.ts"
import {z} from "zod"
import {aliasPattern} from "../src/endpoint.ts"
import {protocols,topics} from "../src/data.ts"
import type {ServiceRecord} from "../src/contracts.ts"
import type {Model} from "../src/data.ts"
export const shortId=z.string().regex(/^[a-z0-9][a-z0-9_-]{0,31}$/)
export const serviceId=z.string().regex(/^[a-z0-9][a-z0-9_-]{0,49}$/)
export const lineId=z.string().regex(/^[a-z0-9][a-z0-9_-]{0,23}$/)
export const label=(n:number)=>z.string().trim().min(1).max(n)
export const protocolKey=z.enum(Object.keys(protocols) as [keyof typeof protocols,...(keyof typeof protocols)[]])
const modelIds=z.array(shortId).max(80).refine(a=>new Set(a).size===a.length,"模型不可重复")
const ratio=z.number().min(0).max(999).nullable()
export const hostname=z.string().trim().toLowerCase().min(4).max(180).regex(/^(?=.{4,180}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/,"请填写有效域名")
export const group=z.object({
  hidden:z.boolean().optional(),autoAddModels:z.boolean().optional(),catalogAutoGroup:z.boolean().optional(),
  id:shortId,name:label(32),ratio,modelIds,protocol:protocolKey,use:label(120),
  concurrency:z.number().int().min(1).max(1000000).nullable(),rpm:z.number().int().min(1).max(10000000).nullable()
}).strict()
export const serviceGroup=group.refine(value=>value.modelIds.length>0||value.catalogAutoGroup===true,"分组需要至少一个型号")
const support=z.enum(supportLevels).nullish().transform(afterSalesSupport)
export const terms=z.object({
  methods:z.array(z.enum(paymentMethods)).max(paymentMethods.length).refine(v=>new Set(v).size===v.length),
  refunds:support,invoices:support,
  rechargeRatio:z.number().finite().min(rechargeMin).max(rechargeMax).optional()
}).strict()
export const commerce=terms.extend({currency:z.enum(currencies)}).strict()
export const announcementLimit=20
export const announcementLength=8192
export const serviceInput=z.object({
  contacts:publicContacts.optional(),commerce:commerce.optional(),
  id:serviceId,revision:z.number().int().nonnegative(),active:z.boolean(),name:label(80),domain:hostname,
  pinOrder:z.number().int().min(0).max(999).optional(),listedAt:z.number().int().nonnegative().optional(),verifiedOwner:z.boolean().optional(),adOrder:z.number().int().min(0).max(999).optional(),
  adUntil:z.number().int().nonnegative().optional(),logoId:z.string().regex(/^[a-f0-9]{64}$/).optional(),platform:z.string().max(32).optional(),
  color:z.string().regex(/^#[0-9a-f]{6}$/i),area:label(50),registration:label(32),
  summary:label(250),intro:label(1200),notice:label(500),
  announcements:z.array(label(announcementLength)).max(announcementLimit).optional(),merchantLogo:z.boolean().optional(),
  topics:z.array(z.enum(topics as [string,...string[]])).min(1).max(topics.length),
  access:label(280).refine(value=>{try{
    const url=new URL(value)
    return url.protocol==="https:"&&!url.username&&!url.password&&!url.search&&!url.hash&&hostname.safeParse(url.hostname).success
  }catch{return false}},"接入地址需为不含账号、参数和片段的 HTTPS 地址"),
  groups:z.array(serviceGroup).max(40).refine(groups=>new Set(groups.map(g=>g.id)).size===groups.length&&new Set(groups.map(g=>g.name)).size===groups.length,"分组名称与标识不能重复")
}).strict()
export const publicSubmission=z.object({
  suggestedGroups:z.array(group.pick({name:true,protocol:true,ratio:true,modelIds:true,autoAddModels:true})
    .refine(value=>value.modelIds.length>0,"分组需要至少一个型号"))
    .min(1).max(40).refine(groups=>new Set(groups.map(g=>g.name)).size===groups.length,"分组名称与标识不能重复").optional(),
  commerce:commerce.optional(),
  previewId:z.uuid().optional(),manual:z.boolean().optional(),
  name:label(36).optional(),domain:hostname,summary:label(250).optional(),
  applicantRole:z.enum(["owner","user"]).default("user"),
  contactEmail:z.union([z.email().max(254),z.literal("")]).optional(),
  message:z.string().trim().max(1000).optional()
}).strict()
export const modelDate=z.iso.date().refine(value=>value>="1970-01-01"&&value<=new Date(Date.now()+28800000).toISOString().slice(0,10))
export const modelInput=z.object({id:shortId,releasedOn:modelDate.optional(),name:label(48),brand:z.enum(["claude","openai","gemini","deepseek","qwen","kimi","grok","zhipu","minimax","mistral","other"]),family:label(24),vendor:label(35),type:label(32),alias:label(80).regex(aliasPattern)}).strict()
export const settingsInput=z.object({
  revision:z.number().int().positive(),
  weights:z.object({availability:z.number().int().min(1).max(99),verification:z.number().int().min(1).max(99),coverage:z.number().int().min(1).max(100),minChecks:z.number().int().min(1).max(30)}).strict().refine(w=>w.availability+w.verification===100,"综合评分权重合计必须为 100")
}).strict()
export const loginInput=z.object({login:z.string().trim().regex(/^[a-zA-Z0-9_.-]{3,40}$/),password:z.string().min(12).max(160),code:z.string().max(250).optional()}).strict()
export const ephemeralToken=z.string().min(1).max(4096).regex(/^[\x21-\x7e]+$/)
export const checkScope=z.object({service:serviceId,group:shortId,model:shortId,line:lineId})
const cases=z.array(z.boolean()).max(100)
const choices=z.array(z.string().max(32)).max(100)
export const evidenceInput=z.object({
  requested:label(80),returned:z.string().max(90),protocol:protocolKey,baseline:z.string().max(90),
  formatOK:cases,streamOK:cases,usageOK:cases.optional(),taskOK:cases,reference:choices,control:choices,trials:z.array(choices).max(16)
}).strict()
export const measurementInput=z.object({
  line:lineId,service:serviceId,group:shortId.optional(),model:shortId.optional(),target:z.enum(["web","api"]),
  time:z.number().int().positive(),code:z.union([z.number().int().min(100).max(599),z.literal("timeout")]),
  latencyMs:z.number().int().min(1).max(12000).optional(),nonempty:z.boolean()
}).strict().refine(v=>v.target==="api"?!!v.group&&!!v.model:!v.group&&!v.model,"检测对象与分组、模型不匹配")
export class AppError extends Error{
  statusCode:number
  constructor(status:number,message:string){super(message);this.statusCode=status}
}
export function requireKnownModels(groups:Pick<ServiceRecord["groups"][number],"modelIds">[],available:Model[]){
  const ids=new Set(available.map(m=>m.id))
  if(groups.some(g=>g.modelIds.some(id=>!ids.has(id))))throw new AppError(400,"存在未收录的型号")
}
