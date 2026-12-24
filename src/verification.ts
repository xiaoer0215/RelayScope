import type {ToolEvidence,CallUsage,PrefixReading,UsageSummary,DrawingResult} from "./usage.ts"
import type {Model,Protocol} from "./data.ts"
import {chanshuiRules} from "./chanshui-family.ts"
import type {ProtocolDecision} from "./endpoint.ts"
import type {TaskProfile} from "./task-profiles.ts"
import {detectorsFor,type DetectorDefinition,type DetectorResult,type NumericPlan} from "./detection.ts"
import {sectionNames,type ChannelPlan,type FeatureEvidence,type VisionEvidence,composeScore,fingerprintDecision,injectionScore,type ScorePart,type InjectionMeasurement,type ChannelCheck} from "./chanshui-score.ts"
import type {NumericEvidence,TokenizerEvidence} from "./fingerprint-types.ts"
export {defaultDetectors,detectorsFor,detectorEnabled} from "./detection.ts"
export type {DetectorCategory,DetectorDefinition,DetectorResult,DetectorStatus,DetectorId,NumericPlan,TokenUsage} from "./detection.ts"
export const version="RS-ID 3.4 · Chanshui "+chanshuiRules.slice(0,8)
export type Scenario="aligned"|"mixed"|"mismatch"|"sparse"
export const scenarios:Record<Scenario,string>={aligned:"特征接近",mixed:"局部偏差",mismatch:"标识冲突",sparse:"证据不足"}
export const verdicts={consistent:"与目标型号吻合",review:"需要复核",conflict:"疑似模型替换",insufficient:"证据不足"} as const
export type Verdict=keyof typeof verdicts
export type Policy={identifier:number,protocol:number,stream:number,ability:number,behavior:number,repeat:number,numeric?:number}
export const defaultPolicy:Policy={identifier:10,protocol:15,stream:10,ability:15,behavior:35,repeat:15}
export type BenchmarkTask={prompt:string,expected:string,label?:string}
export type ComparisonTask={prompt:string,target:string,control:string}
export type CandidateMatch={label:string,score:number,source:"target"|"comparison"|"observed"|"reference"}
export type Suite={taskEngine?:"chanshui"|"custom",channel?:ChannelPlan,claudeChecks?:boolean,taskProfile?:TaskProfile,tokenizerClass?:string,usageReferenceTokens?:number|null,aliases?:string[],model:string,number:number,adapter:string,label:string,weights:Policy,baseline:string,tasks:BenchmarkTask[],comparison:ComparisonTask[],enabled:boolean,detectors?:DetectorDefinition[],numeric?:NumericPlan}
export type ProtocolEvidence={
  total:number,received:number,sse:number,structure:number,delta:number,complete:number,
  ended:number,identified:number,usage:number,invalid:number
}
export type Evidence={
  preset?:"fast"|"standard"|"deep",conversation?:FeatureEvidence,
  partial?:"deadline"|"requested"|"upstream",
  behavior?:import("./chanshui-behavior.ts").BehaviorEvidence,
  claude?:import("./chanshui-claude.ts").ClaudeEvidence,
  engine?:"chanshui",iq?:{score:number|null,answered:number,total:number},injection?:InjectionMeasurement,channelChecks?:ChannelCheck[],vision?:VisionEvidence,web?:FeatureEvidence,cache?:FeatureEvidence,
  toolCheck?:ToolEvidence,pelican?:DrawingResult,calls?:CallUsage[],prefix?:PrefixReading,
  tokenizer?:TokenizerEvidence,profile?:{taskEngine?:Suite["taskEngine"],channel?:ChannelPlan,claudeChecks?:boolean,taskProfile?:TaskProfile,tokenizerClass?:string,usageReferenceTokens?:number|null,usageReference?:import("./chanshui-claude.ts").ClaudeUsageReference|null,number:number,label:string,adapter:string,weights:Policy,detectors?:DetectorDefinition[],numeric?:NumericPlan},
  startedAt?:number,finishedAt?:number,durationMs?:number,taskResults?:TaskOutcome[],validReplies?:number,retest?:boolean[],extended?:boolean,
  kind?:"full"|"quick",taskLabels?:string[],usageOK?:boolean[],identityOK?:boolean[],rounds?:number,
  requestCount?:number,requestTotal?:number,detectors?:DetectorResult[],numeric?:NumericEvidence,
  usage?:UsageSummary,
  requested:string,returned:string,protocol:Protocol,protocolDecision?:ProtocolDecision,protocolEvidence?:ProtocolEvidence,baseline:string,
  formatOK:boolean[],streamOK:boolean[],taskOK:boolean[],
  reference:string[],control:string[],trials:string[][]
}
export type CheckBrief={
  id:string,service:string,group:string,model:string,line:string,testedAt:number,
  providerName?:string,domain?:string,modelAlias?:string,permanent?:boolean,
  scoreKind?:"channel"|"ability"|"check",
  history?:Record<"day"|"week"|"month",{passed:number,count:number}>,activeSuite?:boolean,custom?:boolean,
  kind?:Evidence["kind"],bankId?:string,expiresAt?:number,canUnshare?:boolean,published:boolean,private?:boolean,origin:"demo"|"collector"|"supplier"|"user",score:number|null,ability:number|null,verdict:Verdict,suite:string
}
export type Certificate={number:string,issuedAt:number,signature:string,origin?:string,verified?:boolean}
export type CheckResult=CheckBrief&{evidence:Evidence,details:Assessment,certificate?:Certificate}
export type Finding={key?:string,known?:boolean,rawPoints?:number,rawMax?:number,weight?:number,name:string,points:number,max:number,note:string}
export type Assessment={abilityOnly?:boolean,score:number|null,verdict:Verdict,items:Finding[],skippedSections?:string[],reason:string,compared:number,expected?:number,comparisonReady?:boolean,similarity:number,control:number,consistency:number,version:string,candidates:CandidateMatch[],evidenceCoverage:number,confidence?:number,method?:"chanshui"|"numeric"|"comparison"|"combined",limitation:string,provisional?:{version:"RS-ID 2.1",earned:number,possible:number,cap:number}}

function acceptance(results:boolean[]){
  return results.length?results.filter(Boolean).length/results.length:0
}
function comparisonStats(e:Evidence){
  const rows=e.trials
  let compared=0,matching=0,controlHits=0,repeatPairs=0,agree=0
  let distinct=0,questions=0
  const completed=rows.map(()=>0)
  // Only prompts that distinguish both reference families contribute to model similarity.
  for(let j=0;j<e.reference.length;j++){
    if(!e.control[j]||e.reference[j]===e.control[j])continue
    questions++
    const responses=rows.map((row,round)=>{
      if(!/^[A-D]$/.test(row[j]))return ""
      completed[round]++
      return row[j]
    }).filter(Boolean)
    if(responses.length>=2)distinct++
    for(let a=0;a<responses.length;a++){
      compared++
      if(responses[a]===e.reference[j])matching++
      if(responses[a]===e.control[j])controlHits++
      for(let b=a+1;b<responses.length;b++){
        repeatPairs++
        if(responses[a]===responses[b])agree++
      }
    }
  }
  const similarity=compared?matching/compared:0
  const control=compared?controlHits/compared:0
  const consistency=repeatPairs?agree/repeatPairs:0
  const expected=questions*rows.length
  const comparisonReady=!!e.baseline&&distinct>=6&&compared>=18&&rows.length>=3&&
    compared>=expected*.8&&completed.every(count=>count*3>=questions*2)
  return {compared,expected,similarity,control,consistency,comparisonReady,matching,controlHits,agree,repeatPairs,distinct}
}

function evaluateComparison(e:Evidence,model:Pick<Model,"alias">,protocol:Protocol):Assessment{
  const rows=e.trials
  const {compared,expected,similarity,control,consistency,comparisonReady:ready,matching,controlHits,agree,repeatPairs,distinct}=comparisonStats(e)
  const match=e.returned===model.alias&&e.requested===model.alias
  const correctProtocol=e.protocol===protocol
  const points=(name:string,max:number,ratio:number,note:string):Finding=>({name,max,points:Math.round(max*ratio*10)/10,note})
  const summary=(items:boolean[])=>items.filter(Boolean).length+" / "+items.length+" 项符合"
  const weights=e.profile?.weights??defaultPolicy
  const candidates:CandidateMatch[]=[{label:model.alias,score:Math.round(similarity*1000)/10,source:"target"}]
  if(compared)candidates.push({label:"对照基线",score:Math.round(control*1000)/10,source:"comparison"})
  const evidenceCoverage=Math.round(Math.min(1,Math.max(0,Math.min(compared/(Math.max(expected,1)*.8),rows.length/3,distinct/6)))*100)
  const limitation="该结论来自本次接口响应、协议结构、客观任务和版本化行为基线，只能表示证据一致性，不能单独证明上游官方身份。"
  const items=[
    points("返回标识",weights.identifier,match?(e.identityOK?.length?acceptance(e.identityOK):1):0,match?(e.identityOK?.length?summary(e.identityOK):"返回字段与请求标识一致"):"返回 "+(e.returned||"缺失")+"，预期 "+model.alias),
    points("响应协议",weights.protocol,correctProtocol?acceptance(e.formatOK):0,correctProtocol?summary(e.formatOK)+"，检查响应结构与结束原因":"请求协议与本组不符"),
    points("流式事件",weights.stream,acceptance(e.streamOK),summary(e.streamOK)+"，检查内容增量及结束事件"),
    points("约束任务",weights.ability,acceptance(e.taskOK),summary(e.taskOK)+"，检查客观任务的精确答案和输出格式"),
    points("基线行为",weights.behavior,similarity,matching+" / "+compared+" 次匹配目标基线，"+controlHits+" 次匹配对照模型"),
    points("重复一致性",weights.repeat,consistency,agree+" / "+repeatPairs+" 对重复回答一致")
  ]
  const detectorByFinding:Record<string,string>={"返回标识":"identity","响应协议":"protocol","流式事件":"stream","约束任务":"ability","基线行为":"fingerprint","重复一致性":"repeat"}
  const definitions=detectorsFor(e.profile??{})
  const enabled=(id:string)=>definitions.some(detector=>detector.id===id&&detector.enabled)
  const threshold=(id:DetectorDefinition["id"])=>definitions.find(item=>item.id===id)!.passThreshold
  for(const item of items)if(!enabled(detectorByFinding[item.name])){item.max=0;item.points=0}
  const activeMax=items.reduce((sum,item)=>sum+item.max,0)
  const identityActive=enabled("identity"),protocolActive=enabled("protocol"),streamActive=enabled("stream"),abilityActive=enabled("ability")
  const fingerprintActive=enabled("fingerprint"),repeatActive=enabled("repeat")
  const comparisonReady=fingerprintActive&&ready
  const metrics={items,compared,expected,comparisonReady,similarity,control,consistency,version:e.profile?version+" / "+e.profile.label+" v"+e.profile.number:version,candidates,evidenceCoverage,limitation}
  if(!comparisonReady||protocolActive&&e.formatOK.length<3||streamActive&&e.streamOK.length<3||abilityActive&&e.taskOK.length<3){
    return {...metrics,score:null,verdict:"insufficient",reason:e.kind==="quick"?"本次只评估协议和客观任务，未执行身份对照。":!e.baseline?"该型号没有可用的对照基线，暂不评定模型身份。":"至少需要 3 轮、6 道有效区分题与 18 份可比回答。有效回答须覆盖全部区分题的 80%，每轮至少完成三分之二。"}
  }
  if(identityActive&&!e.returned)return {...metrics,score:null,verdict:"insufficient",reason:"响应未提供型号标识，无法核对请求对象。"}
  if(identityActive&&match&&e.identityOK?.length&&acceptance(e.identityOK)<threshold("identity"))
    return {...metrics,score:null,verdict:"insufficient",reason:"部分有效响应缺少型号标识。"}
  const raw=Math.round(activeMax?items.reduce((n,it)=>n+it.points,0)*100/activeMax:0)
  if(identityActive&&!match||protocolActive&&!correctProtocol){
    return {...metrics,score:Math.min(59,raw),verdict:"review",reason:"返回标识或响应协议与方案不一致。网关别名和协议转换可能造成偏差，需要复核。"}
  }
  const quality=(!abilityActive||acceptance(e.taskOK)>=threshold("ability"))&&(!protocolActive||acceptance(e.formatOK)>=threshold("protocol"))&&(!streamActive||acceptance(e.streamOK)>=threshold("stream"))
  if(quality&&raw>=85&&similarity-control>=.30&&similarity>=threshold("fingerprint")&&(!repeatActive||consistency>=threshold("repeat"))){
    return {...metrics,score:raw,verdict:"consistent",reason:"行为接近目标基线，且与对照模型有明显区分。上游身份仍未确认。"}
  }
  if(control-similarity>=.30&&control>=threshold("fingerprint"))return {...metrics,score:Math.min(59,raw),verdict:"conflict",reason:"多项检测结果与目标基线存在明显差异，建议复测。"}
  return {...metrics,score:Math.min(raw,84),verdict:"review",reason:!quality?"客观任务、协议或流式完整性未达到当前方案阈值，需要复核。":raw>=85?"行为区分度或重复一致性不足，得分上限为 84。":"部分检测项与目标基线有差异，建议更换时段复测。"}
}
export type BridgeResult={times:number[],minutes:number,issue?:"torch"|"pairs"|"answer"}
export type TaskOutcome={index:number,label:string,passed:boolean,durationMs:number,error?:string,points?:number,max?:number,half?:boolean,bridge?:BridgeResult}
export function abilityScore(e:Pick<Evidence,"iq"|"taskOK">){
  if(e.iq)return e.iq.score
  return e.taskOK.length?Math.round(100*acceptance(e.taskOK)):null
}
export const numericPolicy:Policy={identifier:5,protocol:10,stream:10,ability:15,behavior:15,repeat:10,numeric:35}
// The identity verdict and the weighted channel assessment are deliberately
// separate. A complete channel can have an inconclusive model attribution.
function assessChanshui(e:Evidence):Assessment{
  const {compared,expected,similarity,control,consistency,comparisonReady}=comparisonStats(e)
  const n=e.numeric
  const quick=e.kind==="quick"
  const parts:ScorePart[]=[]
  const matched=!!n?.claimedReferences.length
  const winner=n?.candidates[0]
  const family=n?.winningFamily??winner?.family
  const fp=n&&winner&&family&&family!=="unknown"?fingerprintDecision(n.usedSamples,n.topWeight,winner.claimed&&n.familyAgreement!==false):undefined
  if(!quick&&n&&(matched||n.familyCovered))parts.push({key:"fingerprint",name:"数值指纹",known:!!fp&&n.usedSamples>=3,points:fp?.points??0,maxPoints:10,note:n.reason})
  if(!quick&&e.injection){
    const sample=e.injection
    const tokens=sample.tokens
    const measured=sample.state==="measured"&&typeof tokens==="number"&&Number.isSafeInteger(tokens)&&tokens>=0
    parts.push({key:"injection",name:"注入大小",known:measured,
      points:measured?injectionScore(tokens):0,maxPoints:10})
  }
  if(!quick&&e.toolCheck)parts.push({key:"tools",name:"工具调用",known:e.toolCheck.state==="passed"||e.toolCheck.state==="invalid",points:Number(e.toolCheck.state==="passed"),maxPoints:1})
  if(!quick&&e.vision){
    const v=e.vision
    parts.push({key:"vision",name:v.strict?sectionNames.vision:"识图连通",known:!v.error,
      points:!v.recognized?0:v.strict?v.score:1,maxPoints:v.strict?100:1,weight:v.strict?15:8})
  }
  if(!quick)for(const key of ["web","cache"] as const){
    const feature=e[key]
    if(feature)parts.push({key,name:sectionNames[key],known:feature.known,points:Number(feature.passed),maxPoints:1})
  }
  if(!quick)for(const {key,passed,total} of e.channelChecks??[]){
    if(total>0)parts.push({key,name:sectionNames[key],known:true,points:passed,maxPoints:total})
  }
  const abilityOnly=quick||!parts.length&&e.taskOK.length>0
  if(abilityOnly){
    const points=abilityScore(e)
    parts.push({key:"iq",name:"任务能力",points:points??0,maxPoints:100,known:points!==null})
  }
  if(!quick&&n?.replay?.length){
    const escalate=n.replay.includes("fp_cyclic_wrap")&&n.replay.includes("fp_block_rotation_replay")
    for(const part of parts)if(part.key==="fingerprint"||escalate&&part.known&&["thinking","deep","strictness","injection","cache","forcecache"].includes(part.key)){
      part.points=0
      part.known=true
    }
  }
  // Freeze both the attempted coverage and the allocation actually used.
  // A missing response is not a negative observation. Recorded failures still count.
  const skippedSections=parts.filter(part=>!part.known).map(part=>part.name)
  const {score,items}=composeScore(parts.filter(part=>part.known))
  const evidenceCoverage=skippedSections.length?composeScore(parts).items.reduce((sum,p)=>sum+(p.known?p.max:0),0):items.length?100:0
  let verdict:Verdict="insufficient"
  let reason=quick?"本次只评估协议和客观任务，未执行身份对照。":n?.reason??"该型号没有可用的对照基线，暂不评定模型身份。"
  if(!quick&&(matched||n?.familyCovered)&&(fp||n?.replay?.length)){
    if(n?.replay?.length){
      verdict="review"
      reason="检测到数值样本回放特征，指纹项计零分。"
    }else if(fp?.conflict){
      verdict="conflict"
      if(!matched)reason="指纹强烈指向其他候选，所测型号缺少直接基线。"
    }
    else if(fp?.suspicious){
      verdict="review"
    }else if(fp?.match){
      // Match the upstream fingerprint verdict independently of channel checks.
      // Returned labels, protocol adapters and cache usage are separate evidence.
      verdict="consistent"
      if(items.some(item=>item.points<item.max))reason="型号指纹吻合，部分渠道检查未通过。"
    }
  }
  return {compared,expected,similarity,control,consistency,comparisonReady,abilityOnly,version:e.profile?version+" / "+e.profile.label+" v"+e.profile.number:version,method:"chanshui",score:items.length?score:null,items,skippedSections,reason,verdict,
    candidates:n?.candidates.map(c=>({label:c.label,score:Math.round(c.weight*1000)/10,source:"reference" as const}))??[],
    evidenceCoverage,
    limitation:abilityOnly?"本次仅有能力题计分，不能据此判断模型身份。":"总分反映本次渠道检查结果，满分不证明型号。"}
}

// Score incomplete checks from their frozen measurements. Never promote a verdict
// or substitute the current suite, bank, or unrelated model for missing evidence.
export function scoreReport(details:Assessment,e:Evidence):Assessment&{score:number}{
  if(typeof details.score==="number"&&Number.isFinite(details.score))return {...details,score:details.score}
  const numeric=e.numeric
  const items=details.items.filter(row=>row.max>0).map(row=>({...row}))
  const active=(name:string)=>items.find(row=>row.name===name)
  const weights=e.profile?.weights??numericPolicy
  const detectors=detectorsFor(e.profile??{})
  const enabled=(id:string)=>detectors.some(row=>row.id===id&&row.enabled)
  if(!details.comparisonReady){
    const comparison=active("基线行为")
    if(comparison){
      if(!e.baseline||!details.compared)items.splice(items.indexOf(comparison),1)
      else comparison.points=Math.round(comparison.points*Math.min(1,details.compared/Math.max(18,details.expected??0))*10)/10
    }
    const repeat=active("重复一致性")
    if(repeat&&!e.retest?.length&&(!e.baseline||!details.compared||(e.rounds??e.trials.length)<2))items.splice(items.indexOf(repeat),1)
  }
  // A ranking among reference candidates is not an authenticity percentage.
  // When a complete batch cannot distinguish the candidates, withhold the
  // dimension and keep the evidence ceiling instead of charging a mismatch.
  // For completed numeric assessments a missing row means that the
  // comparison or cross-check vetoed it, including on missing model IDs.
  const undecided=numeric?.state==="insufficient"&&numeric.usedSamples>=numeric.minimumSamples||
    (details.method==="numeric"||details.method==="combined")&&!active("数值指纹")
  if(!undecided&&numeric?.claimedReferences.length&&enabled("numeric")&&!active("数值指纹")){
    const max=weights.numeric??weights.behavior
    const coverage=Math.min(1,numeric.usedSamples/Math.max(1,numeric.minimumSamples))
    const weight=Math.min(1,Math.max(0,numeric.targetWeight))
    if(max)items.push({name:"数值指纹",max,points:Math.round(max*weight*coverage*10)/10,note:numeric.reason})
  }
  if(!items.length){
    const calls=e.requestCount===undefined?e.formatOK.length:Math.max(0,e.requestCount-(e.claude?.requests??0))
    const received=e.validReplies??e.formatOK.filter(Boolean).length
    items.push({name:"接口可达性",max:100,points:calls?Math.min(100,Math.round(100*received/calls)):0,note:""})
  }
  const possible=items.reduce((sum,row)=>sum+row.max,0)
  const earned=Math.round(items.reduce((sum,row)=>sum+Math.max(0,Math.min(row.max,row.points)),0)*10)/10
  const cap=84
  return {...details,items,score:Math.min(cap,Math.round(100*earned/possible)),
    provisional:{version:"RS-ID 2.1",earned,possible,cap}}
}

export function evaluate(e:Evidence,model:Pick<Model,"alias">,protocol:Protocol){
  if(e.engine==="chanshui"||e.numeric?.method==="chanshui"||e.kind==="quick")return assessChanshui(e)
  return scoreReport(evaluateComparison(e,model,protocol),e)
}

export const checkKey=(service:string,group:string,model:string,line:string)=>[service,group,model,line].join("/")
export let checkRevision=0
const checks=new Map<string,CheckBrief>()
export function loadBriefs(list:CheckBrief[]){
  checkRevision++
  checks.clear()
  for(const item of list){
    if(item.private||!item.published||item.origin==="user"||item.custom)continue
    const key=checkKey(item.service,item.group,item.model,item.line)
    if(!checks.has(key)||checks.get(key)!.testedAt<item.testedAt)checks.set(key,item)
  }
}
export function checkFor(service:string,group:string,model:string,line:string){return checks.get(checkKey(service,group,model,line))}
export function recentChecks(){return Array.from(checks.values())}
