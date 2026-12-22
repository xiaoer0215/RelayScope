export type DetectorCategory="access"|"protocol"|"identity"|"ability"|"fingerprint"|"usage"
export type DetectorId="access"|"protocol"|"stream"|"ability"|"identity"|"fingerprint"|"numeric"|"tokenizer"|"repeat"|"usage"
export type DetectorStatus="passed"|"warning"|"failed"|"skipped"|"insufficient"
export type TokenUsage={inputTokens?:number,outputTokens?:number,totalTokens?:number,reasoningTokens?:number,cacheReadTokens?:number,cacheWriteTokens?:number}
export type DetectorDefinition={
  id:DetectorId,label:string,category:DetectorCategory,enabled:boolean,order:number,
  timeoutMs:number,requestBudget:number,passThreshold:number,warningThreshold:number
}
export type DetectorResult={
  id:DetectorId,label:string,category:DetectorCategory,status:DetectorStatus,score:number|null,
  summary:string,evidence:string[],startedAt:number,finishedAt:number,requestCount:number,
  observations?:number,passed?:number,total?:number,usage?:TokenUsage
}
export type NumericPlan={
  behavior?:boolean,
  adaptiveMax?:number,tokenLimitMode?:"auto"|"manual",
  referenceMode?:"auto"|"manual",referenceIds:string[],samples:number,minimumSamples:number,sampleSize:number,
  minimumWeight:number,minimumAgreement:number,minimumMargin:number,maxOutputTokens:number,recoveryBudget?:number
}
export const defaultNumericPlan:NumericPlan={
  behavior:true,
  referenceMode:"auto",tokenLimitMode:"auto",referenceIds:[],adaptiveMax:10,samples:3,minimumSamples:3,sampleSize:326,
  minimumWeight:.6,minimumAgreement:2/3,minimumMargin:.2,maxOutputTokens:4096,recoveryBudget:2
}
export function extensionLimit(plan:NumericPlan,samples:number){
  if(samples<plan.minimumSamples)return 0
  return Math.max(0,Math.min(10,Math.floor(plan.adaptiveMax??10))-samples)
}
export function recoveryLimit(plan:NumericPlan,samples:number){
  if(samples<plan.minimumSamples)return 0
  return Math.max(0,Math.min(2,Math.floor(plan.recoveryBudget??2)))
}
export const defaultDetectors:DetectorDefinition[]=[
  {id:"access",label:"接口可达性",category:"access",enabled:true,order:0,timeoutMs:25000,requestBudget:1,passThreshold:1,warningThreshold:.5},
  {id:"identity",label:"返回型号标识",category:"identity",enabled:true,order:10,timeoutMs:25000,requestBudget:0,passThreshold:1,warningThreshold:.5},
  {id:"protocol",label:"响应协议",category:"protocol",enabled:true,order:20,timeoutMs:25000,requestBudget:0,passThreshold:.8,warningThreshold:.5},
  {id:"stream",label:"流式事件",category:"protocol",enabled:true,order:30,timeoutMs:25000,requestBudget:0,passThreshold:.8,warningThreshold:.5},
  {id:"ability",label:"客观任务能力",category:"ability",enabled:true,order:40,timeoutMs:25000,requestBudget:20,passThreshold:.5,warningThreshold:.2},
  {id:"repeat",label:"重复一致性",category:"fingerprint",enabled:true,order:50,timeoutMs:25000,requestBudget:2,passThreshold:.7,warningThreshold:.4},
  {id:"numeric",label:"数值行为指纹",category:"fingerprint",enabled:true,order:60,timeoutMs:120000,requestBudget:3,passThreshold:.6,warningThreshold:.4},
  {id:"fingerprint",label:"题库行为对照",category:"fingerprint",enabled:true,order:70,timeoutMs:25000,requestBudget:48,passThreshold:.75,warningThreshold:.45},
  {id:"tokenizer",label:"分词器交叉核对",category:"fingerprint",enabled:true,order:75,timeoutMs:15000,requestBudget:14,passThreshold:.85,warningThreshold:0},
  {id:"usage",label:"Token 用量回传",category:"usage",enabled:true,order:80,timeoutMs:25000,requestBudget:0,passThreshold:.8,warningThreshold:.4}
]
export function detectorsFor(suite:{detectors?:DetectorDefinition[]}):DetectorDefinition[]{
  const configured=new Map(suite.detectors?.map(detector=>[detector.id,detector]))
  return defaultDetectors.map(base=>({...base,...configured.get(base.id),id:base.id,category:base.category})).sort((a,b)=>a.order-b.order)
}
export function detectorEnabled(suite:{detectors?:DetectorDefinition[]},id:DetectorId){
  return detectorsFor(suite).find(detector=>detector.id===id)!.enabled
}
export function detectorThreshold(suite:{detectors?:DetectorDefinition[]},id:DetectorId){
  return detectorsFor(suite).find(detector=>detector.id===id)!.passThreshold
}
export const detectorDescriptions:Record<DetectorId,string>={
  access:"通过真实调用检查接口是否可达，鉴权与额度异常会单独提示。",
  identity:"核对响应中的型号字段及已配置别名。该字段可被网关改写。",
  protocol:"检查响应结构、结束原因和文本内容是否符合所选协议。",
  stream:"检查内容增量、流式终止事件和响应是否完整。",
  ability:"运行版本化客观任务及本次生成的动态题，按明确答案核验。",
  repeat:"重复请求已完成的任务，检查回答的一致性。",
  numeric:"采集独立数值选择响应，与已发布指纹基线逐一比对。",
  fingerprint:"使用已审阅的目标与对照题库重复三轮，检查区分度。",
  tokenizer:"通过短请求比较输入 Token 的差值。共用分词器的型号无法单独区分。",
  usage:"汇总上游返回的输入、输出和缓存用量，不作为计费真实性证明。"
}


export function requestCounts(suite:{taskEngine?:"chanshui"|"custom",tasks:unknown[],comparison:unknown[],detectors?:DetectorDefinition[],numeric?:NumericPlan},options:{quick?:boolean,dynamicTasks?:number,retest?:boolean,numeric?:boolean,tokenizerProbes?:number}={}){
  const definitions=detectorsFor(suite),find=(id:DetectorId)=>definitions.find(item=>item.id===id)!
  const upstream=suite.taskEngine==="chanshui"
  const size=upstream?(options.quick?3:9):suite.tasks.length+(options.dynamicTasks??0)
  const tasks=find("ability").enabled?Math.min(size,find("ability").requestBudget):0
  const repeats=!upstream&&options.retest!==false&&find("repeat").enabled&&tasks?Math.min(2,find("repeat").requestBudget):0
  const comparisons=find("fingerprint").enabled?Math.min(suite.comparison.length,Math.floor(find("fingerprint").requestBudget/3)):0
  const numeric=options.numeric!==false&&find("numeric").enabled?Math.min(suite.numeric?.samples??defaultNumericPlan.samples,find("numeric").requestBudget):0
  const tokenizer=options.tokenizerProbes&&find("tokenizer").enabled?Math.min(14,options.tokenizerProbes+2,find("tokenizer").requestBudget):0
  return {tasks,repeats,comparisons,numeric,tokenizer,total:Math.max(1,tasks)+repeats+comparisons*3+numeric+tokenizer}
}

