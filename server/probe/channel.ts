import {randomUUID} from "node:crypto"
import type {Protocol} from "../../src/data.ts"
import type {Evidence} from "../../src/verification.ts"
import type {DetectorProgress,VerificationProgress} from "../../src/endpoint.ts"
import {modelFamily} from "../../src/chanshui-family.ts"
import {behaviorPrompts,compareBehavior} from "../../src/chanshui-behavior.ts"
import {channelOptions,type ChannelPlan,sectionNames,type ChannelCheck} from "../../src/chanshui-score.ts"
import {summarizeCalls,type CallUsage} from "../../src/usage.ts"
import type {Output,GenerationOptions} from "./protocol.ts"
import {ProbeFailure,type Ask} from "./transport.ts"
import {AppError} from "../validation.ts"
import {chartChallenge,gradeChart} from "./vision.ts"
import {claudeThreshold,checkInjection} from "./injection.ts"
import type {ClaudeUsageReference} from "../../src/chanshui-claude.ts"
import {checkTool} from "./tool-check.ts"

// Observe the actual successful endpoint, including same-host fallback. Do not
// retain provider request IDs, tool payloads, hidden text or the response body.
export function nativeCheck(alias:string,protocol:Protocol,response:Output):ChannelCheck[]|undefined{
  const native=response.native
  if(!native||response.invalid||!response.complete||!response.ended||!response.text?.trim()&&!response.search?.executed)return
  const family=modelFamily(alias)
  const check=(key:ChannelCheck["key"],observations:NonNullable<ChannelCheck["observations"]>):ChannelCheck[]=>[
    {key,observations,passed:observations.filter(o=>o.passed).length,total:observations.length}
  ]
  const clean=!!response.sse
  if(family==="gpt"&&protocol==="responses")return check("gpt_official",[
    {label:"Responses 原生事件",passed:clean&&native.created&&response.ended},
    {label:"响应对象及标识格式",passed:native.responseId&&native.responseObject},
    {label:"文本增量",passed:clean&&response.incremental&&response.complete},
    {label:"用量字段",passed:native.usageFields}
  ])
  if(family==="deepseek"&&protocol==="openai")return check("deepseek_official",[
    {label:"原生缓存计费字段",passed:native.cacheFields},
    {label:"SSE 原生流式帧",passed:clean&&native.chatFrame&&response.ended}
  ])
  if(family==="claude"&&protocol==="anthropic")return check("strictness",[
    {label:"Messages 消息起止",passed:clean&&native.messageStart&&native.stop},
    {label:"内容块增量与用量",passed:clean&&native.delta&&response.usage?.inputTokens!==undefined&&!!response.usageOK}
  ])
}

export function cacheResult(calls:CallUsage[]){
  const known=calls.length===6&&calls.every(c=>c.status==="complete"&&c.usage?.cacheReadTokens!==undefined)
  if(!known)return {passed:false,known:false,requests:calls.length}
  const last=calls.at(-1)!.usage!,previous=calls.at(-2)!.usage!,read=last.cacheReadTokens!
  const onlyRead=calls.every(c=>c.usage?.cacheWriteTokens===undefined)
  if(onlyRead)return {passed:read>0&&read<=(last.inputTokens??0),known:last.inputTokens!==undefined,requests:calls.length}
  if(calls.some(c=>c.usage?.cacheWriteTokens===undefined))return {passed:false,known:false,requests:calls.length}
  const expected=previous.cacheReadTokens!+previous.cacheWriteTokens!
  if(!expected)return {passed:false,known:false,requests:calls.length}
  // Responses may explicitly report zero writes while the implicit prefix
  // advances in 128-token blocks. Compare against the entire warm prefix so
  // successive one-block losses cannot disguise a multi-block eviction.
  if(calls.every(c=>c.protocol==="responses"&&c.usage!.cacheWriteTokens===0)){
    let peak=0
    const bounded=calls.every(({usage},i)=>{
      const value=usage!.cacheReadTokens!,input=usage!.inputTokens
      const prior=calls[i-1]?.usage
      if(input!==undefined&&value>input+64)return false
      if(prior?.inputTokens!==undefined&&value>prior.inputTokens+64)return false
      if(value+64<peak&&(value+128<peak||value*10<peak*9))return false
      peak=Math.max(peak,value)
      return true
    })
    if(read>expected+64&&previous.inputTokens===undefined)return {passed:false,known:false,requests:calls.length}
    const grew=peak>calls[0].usage!.cacheReadTokens!+64
    return {passed:read>0&&bounded&&grew,known:true,requests:calls.length}
  }
  return {passed:read>0&&Math.abs(read-expected)<=64,known:true,requests:calls.length}
}
export type ChannelOutput=Pick<Evidence,"protocol"|"calls"|"usage"|"validReplies"|"finishedAt"|"durationMs"|"requestCount"|"requestTotal"|"numeric"|"injection"|"toolCheck"|"vision"|"web"|"cache"|"behavior"|"conversation">
export async function runChannel(plan:ChannelPlan,ask:Ask,alias:string,signal:AbortSignal,e:ChannelOutput,
    last:VerificationProgress,progress?:(p:VerificationProgress)=>void,behavior=false,conversation=false,usageReference?:ClaudeUsageReference|null){
  const protocol=e.protocol,selected=channelOptions(alias,protocol,plan)
  if(selected.injection)last=await checkInjection(ask,alias,signal,e,last,progress,usageReference)
  if(selected.tools)last=await checkTool(ask,signal,e,last,progress)
  for(const key of ["behavior","vision","web","cache"] as const){
    if(key==="behavior"?!behavior:!selected[key])continue
    const calls:CallUsage[]=[]
    const stage:DetectorProgress={id:key,label:key==="behavior"?"行为比对":key==="cache"&&conversation?"多轮对话与缓存":sectionNames[key],status:"running",completed:0,total:key==="behavior"?3:key==="cache"?6:1,startedAt:Date.now()}
    const emit=(finished=false)=>{
      const total=last.total+stage.total,completed=last.completed+stage.completed
      const value:VerificationProgress={...last,currentDetector:finished?"report":key,currentLabel:finished?"汇总检测证据":stage.label,
        requestCount:last.requestCount+calls.length,total,requestTotal:total,completed,percent:Math.floor(completed/total*99),
        detectors:[...last.detectors,{...stage}]}
      progress?.(value)
      return value
    }
    const send=async(prompt:string,options:GenerationOptions)=>{
      if(signal.aborted)throw new AppError(408,"检测已取消或超时")
      const call:CallUsage={stage:key,status:"failed",protocol,limit:options.maxOutputTokens}
      calls.push(call)
      emit()
      try{
        const output=await ask(prompt,{...options,timeoutMs:key==="vision"?150000:60000})
        call.usage=output.usage
        const complete=output.complete&&output.ended!==false&&(key!=="cache"||!!output.text?.trim())
        call.status=output.invalid?"failed":complete?"complete":"incomplete"
        if(output.invalid)return
        if(output.text&&call.status==="complete")e.validReplies=(e.validReplies??0)+1
        if(output.ended===false)return
        return output
      }catch(error){
        if(error instanceof ProbeFailure)call.usage=error.usage
        if(signal.aborted)throw new AppError(408,"检测已取消或超时")
        if(!(error instanceof ProbeFailure)||error.stopsRun)throw error
      }finally{stage.completed=calls.length}
    }
    if(key==="behavior"){
      const replies:string[]=[]
      for(const prompt of behaviorPrompts){
        const output=await send(prompt,{maxOutputTokens:2048})
        replies.push(output?.complete?output.text.trim():"")
        if(!replies.at(-1))break
      }
      e.behavior=compareBehavior(replies,e.numeric?.winningFamily)
      stage.status=e.behavior.candidates.length?"passed":"insufficient"
    }else if(key==="vision"){
      const {image,prompt,expected}=await chartChallenge()
      const output=await send(prompt,{image,maxOutputTokens:8192})
      e.vision=gradeChart(alias,expected,output?.complete&&output.text?.trim()?output.text:undefined)
      stage.status=e.vision.error==="request"?"insufficient":e.vision.error?"failed":e.vision.recognized&&(!e.vision.strict||e.vision.score===100)?"passed":"warning"
    }else if(key==="web"){
      const today=new Date().toISOString().slice(0,10)
      const output=await send("Use web search to find a recent science news story as of "+today+". Cite one source URL.",{web:true,maxOutputTokens:1024})
      const known=!!output?.complete&&!!(output.text?.trim()||output.search?.executed)
      const passed=known&&!!output?.search?.executed&&!!output.search.sources
      e.web={passed,known,requests:calls.length}
      stage.status=!known?"insufficient":passed?"passed":"warning"
    }else{
      const cacheKey=randomUUID(),count=protocol==="anthropic"&&claudeThreshold(alias)>=4096?360:170
      const system="Reference "+cacheKey+"\n"+Array.from({length:count},(_,i)=>
        "In section "+(i+1)+" the team records the daily count and checks all entries.").join("\n")
      const history:NonNullable<GenerationOptions["history"]>=[]
      const marker=randomUUID().slice(0,8)
      for(let i=0;i<6;i++){
        const prompt=conversation&&i===0?"Remember the reference code "+marker+" for this conversation. Reply only OK.":
          conversation&&i===5?"Return only the reference code in my first message.":"Acknowledge reference section "+(i+1)+" with only its number."
        const output=await send(prompt,{system,history,cacheKey,maxOutputTokens:512})
        if(!output?.complete||!output.text)break
        if(conversation&&i===5)e.conversation={known:true,passed:output.text.trim()===marker,requests:calls.length}
        history.push({role:"user",content:prompt},{role:"assistant",content:output.text.slice(0,512)})
      }
      if(conversation&&!e.conversation)e.conversation={known:false,passed:false,requests:calls.length}
      e.cache=cacheResult(calls)
      stage.status=e.cache.passed&&(!conversation||e.conversation?.passed)?"passed":e.cache.known?"warning":"insufficient"
    }
    stage.finishedAt=Date.now()
    stage.total=calls.length
    e.calls?.push(...calls)
    if(e.calls)e.usage=summarizeCalls(e.calls)
    e.finishedAt=stage.finishedAt
    e.durationMs=Math.max(1,stage.finishedAt-last.startedAt)
    last=emit(true)
    e.requestCount=last.requestCount
    e.requestTotal=last.total
  }
  return last
}
