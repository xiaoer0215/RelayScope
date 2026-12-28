import {channelOptions,channelBudget,type ChannelPlan} from "./chanshui-score.ts"
import {defaultNumericPlan,extensionLimit,recoveryLimit,requestCounts} from "./detection.ts"
import type {Suite} from "./verification.ts"
import type {Protocol} from "./data.ts"
import {selectProtocol,type HomePlan,type PublicPlan} from "./endpoint.ts"

export const scheduledLimit=63
export const scheduledPresets=["model","fast","standard","deep","quick"] as const
export type ScheduledPreset=typeof scheduledPresets[number]
export const scheduledPresetLabels:Record<ScheduledPreset,string>={
  model:"型号方案",fast:"快速验真",standard:"完整体检",deep:"深度取证",quick:"能力快测"
}

// A plan can match many routed variants, but a request must use exactly one
// gateway ID. Preserve route and reasoning flags when choosing it.
function tokenModelKey(id:string){
  return id.toLowerCase().replace(/^anthropic\/(?=claude[-.])/,"").replace(/(\d)[-_](?=\d)/g,"$1.")
}
export function selectTokenModel(ids:readonly string[],preferred:string){
  if(!preferred)return ids[0]??""
  if(ids.includes(preferred))return preferred
  const key=tokenModelKey(preferred)
  const matches=ids.filter(id=>tokenModelKey(id)===key)
  return matches.length===1?matches[0]:""
}
export function behaviorPlan(numeric:Pick<NonNullable<PublicPlan["numeric"]>,"samples"|"behavior"|"ready">|undefined,selected:boolean){
  const available=!!numeric&&numeric.samples>=3&&numeric.behavior!==false
  const enabled=available&&selected
  const replaces=enabled&&!numeric?.ready
  return {available,enabled,replaces,additional:!enabled?0:replaces?3-numeric.samples:3}
}
// Scenario estimates, never a billing cap. Scale the text input and output
// separately so the price estimate uses the two catalog rates correctly.
export function usageEstimate(plan:{samples:number,maxSamples:number,tasks:number,tokenizer:number,checks:ChannelPlan,pelican:boolean,behavior:boolean,claudeChecks?:boolean,claudeKnowledge?:boolean},price?:{input:number,output:number}){
  const {checks:c}=plan
  const estimate=(high:boolean)=>{
    let input=high?1000:120,output=high?400:16
    function add(count:number,lowIn:number,highIn:number,lowOut:number,highOut:number){
      input+=count*(high?highIn:lowIn)
      output+=count*(high?highOut:lowOut)
    }
    add(high?plan.maxSamples:plan.samples,100,3500,650,2500)
    add(plan.tasks,250,1700,500,4500)
    add(plan.tokenizer,25,4200,4,16)
    if(c.injection)add(high?10:2,650,2400,4,20)
    if(c.tools)add(2,250,3800,35,400)
    if(c.cache)add(6,2200,6600,4,512)
    if(c.vision)add(1,1500,5000,350,5000)
    if(c.web)add(1,3000,32000,250,1024)
    if(plan.claudeChecks)add(3,20,350,0,16)
    if(plan.claudeKnowledge)add(2,50,150,1,128)
    if(plan.pelican)add(1,600,1600,3000,16000)
    if(high&&plan.behavior)add(3,200,3800,300,2048)
    return {tokens:Math.ceil((input+output)/1000),usd:price?(input*price.input+output*price.output)/1e6:undefined}
  }
  return [estimate(false),estimate(true)] as const
}
export function sampleExtras(base:number,extension=0,recovery=0){
  return base>0?Math.min(Math.max(0,10-base),extension+recovery):0
}
// A fallback only happens on the first request. The remainder runs once on
// whichever protocol answered, never on both.
export function channelMaximum(selected:ChannelPlan,alias:string,protocol:Protocol,fallback?:Protocol,messagesExtras=0){
  const maximum=(p:Protocol)=>channelBudget(channelOptions(alias,p,selected),alias,p)+(p==="anthropic"?messagesExtras:0)
  return fallback?Math.max(maximum(protocol),1+maximum(fallback)):maximum(protocol)
}
// Use the same fast preset and billing ceiling on both sides of the home form.
export function homeVerification(plan:HomePlan,address:string){
  const {alias,numeric,tokenizerRequests=0}=plan
  const {protocol,fallback}=selectProtocol(address,alias,plan.brand)
  const checks={...channelOptions(alias,protocol,plan.channel),vision:false,web:false,cache:false}
  const behavior=behaviorPlan({...numeric,ready:true},true)
  const {samples,extensionBudget:extension=0,recoveryBudget:recovery=0}=numeric
  const maxSamples=samples+sampleExtras(samples,extension,recovery)
  const requestLimit=1+maxSamples+behavior.additional+tokenizerRequests+channelMaximum(checks,alias,protocol,fallback)
  const minimum=1+samples+Number(tokenizerRequests>0)+Number(checks.tools)+Number(checks.injection)
  return {minimum,usage:{samples,maxSamples,tasks:0,tokenizer:tokenizerRequests,checks,pelican:false,behavior:behavior.enabled},
    options:{alias,protocol,routing:{declared:[],fallback},suiteNumber:plan.number,bankId:numeric.bankId,
      kind:"full" as const,preset:"fast" as const,expanded:false,concurrency:4,share:true,
      ...checks,behavior:behavior.enabled,tokenizer:tokenizerRequests>0,extension,recovery,requestLimit}}
}
export function scheduledPlan(suite:Suite,alias:string,protocol:Protocol,withBank=true,preset:ScheduledPreset="model"){
  const quick=preset==="quick",fast=preset==="fast",extended=preset==="standard"||preset==="deep"
  // personalSuite adds four generated questions only for extended custom plans.
  const counts=requestCounts(suite,{quick,numeric:withBank&&!quick,dynamicTasks:extended?4:0})
  const supported=channelOptions(alias,protocol,suite.channel)
  const policy:ChannelPlan=preset==="model"?supported:{
    injection:!quick&&supported.injection,tools:!quick&&supported.tools,native:!quick&&supported.native,
    vision:extended&&supported.vision,web:extended&&supported.web,cache:preset==="deep"&&supported.cache
  }
  const numeric={...defaultNumericPlan,...suite.numeric}
  const extension=extensionLimit(numeric,counts.numeric)
  const recovery=recoveryLimit(numeric,counts.numeric)
  const extra=sampleExtras(counts.numeric,extension,recovery)
  // Fast runs start with an access check instead of a question. Quick runs
  // select up to three questions with no comparisons, repeats or fingerprint.
  const base=fast?1+counts.numeric:quick?Math.max(1,Math.min(3,counts.tasks)):counts.total
  const maximum=base+extra+channelBudget(policy,alias,protocol)
  // The connectivity call in worker.ts consumes one of the 63 granted calls.
  const total=maximum+1
  const reason=!suite.enabled?"该型号的验真方案已暂停":
    preset==="deep"&&!policy.cache?"当前协议或型号未启用缓存检测，无法执行深度取证。":
    (quick||extended)&&!counts.tasks?"该型号未启用任务能力检测。":
    (fast||extended)&&!counts.numeric?"该型号未启用数值指纹检测。":
    total>scheduledLimit?"每轮最多需要 "+total+" 次请求（含 1 次连通探测），超过授权上限 "+scheduledLimit+" 次，请选择其他方案。":undefined
  return {policy,extension,recovery,maximum,total,allowed:!reason,reason}
}
