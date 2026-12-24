import {summarizeCalls,missingTokenizerUsage,prefixReading,type CallUsage,type ControlReading} from "../../src/usage.ts"
import {randomInt} from "node:crypto"
import {isIP} from "node:net"
import {siteProbeHost} from "../../src/ownership-host.ts"
import {AppError} from "../validation.ts"
import {attachSuite} from "../suites.ts"
import {singleUseClient,ProbeFailure,type Ask} from "./transport.ts"
import {defaultNumericPlan,detectorsFor,extensionLimit,recoveryLimit,requestCounts,type DetectorId,type DetectorResult} from "../../src/detection.ts"
import {evaluate,type Evidence,type ProtocolEvidence,type Suite,type TaskOutcome} from "../../src/verification.ts"
import {attributeNumeric,parseNumericReply,samplingRound,type NumericInput} from "../fingerprint/math.ts"
import {measuredTokens,nextTokenizerProbe,tokenizerEvidence} from "../fingerprint/tokenizer.ts"
import {measurePosterior,supportsPosterior} from "../fingerprint/posterior.ts"
import {chanshui} from "../fingerprint/chanshui.ts"
import {iqInstruction,type Grade} from "../../src/chanshui-core.ts"
import {sectionNames} from "../../src/chanshui-score.ts"
import {nativeCheck} from "./channel.ts"
import {interruption,orderedPool,requestSlots,runBatch} from "./batch.ts"
import {parallelChannel,type ConcurrentChecks} from "./parallel-channel.ts"
import {sampleExtras} from "../../src/verification-plan.ts"
import {compatibleNames,numericOutputLimit} from "../../src/chanshui-family.ts"
import {mappedReferences,type SamplingRound} from "../../src/fingerprint-types.ts"
import {numericChallenges} from "../fingerprint/challenges.ts"
import type {FingerprintBank} from "../fingerprint/schema.ts"
import type {Output} from "./protocol.ts"
import type {Model,Protocol} from "../../src/data.ts"
import type {ServiceRecord,GroupRecord,GrantInfo} from "../../src/contracts.ts"
import type {DetectorProgress,VerificationProgress,ProtocolSelection,ProtocolDecision} from "../../src/endpoint.ts"
export {singleUseClient,ProbeFailure} from "./transport.ts"

export type TargetRoute={provider:ServiceRecord,group:GroupRecord,model:Model,line:string,suite:Suite}
export function allowedOrigins(env:NodeJS.ProcessEnv){
  return (env.PROBE_ORIGINS??"").split(",").map(v=>v.trim()).filter(Boolean).map(value=>
    /^https:\/\/[a-z0-9.-]+(?::443)?\/?$/i.test(value)?value.toLowerCase().replace(/(?::443)?\/?$/,""):value)
}
export function allowedRoute(route:TargetRoute,env:NodeJS.ProcessEnv){
  const url=new URL(route.provider.access)
  return url.protocol==="https:"&&!url.port&&!url.username&&!url.password&&!url.search&&!url.hash&&!isIP(url.hostname)
    &&allowedOrigins(env).includes(url.origin)&&(env.PROBE_LINE||"main")===route.line
}
// The current owner authorizes the registered site. Operators still need deployment permission.
export function grantRoute(route:TargetRoute,env:NodeJS.ProcessEnv,source:GrantInfo["source"]){
  const enabled=source==="merchant"?route.provider.verifiedOwner:source==="operator"&&env.PROBE_OPERATOR_TARGETS==="1"
  if(!enabled||allowedRoute(route,env))return env
  const url=new URL(route.provider.access)
  if(!siteProbeHost(url.hostname,route.provider.domain))return env
  return {...env,PROBE_ORIGINS:url.origin}
}
export async function probeClient(scope:TargetRoute,token:string,env:NodeJS.ProcessEnv,signal:AbortSignal){
  if(!allowedRoute(scope,env))throw new AppError(403,"该接入地址尚未获部署方授权")
  return await singleUseClient(scope.provider.access,scope.model.alias,scope.group.protocol,token,signal)
}

type RunContext={personal?:boolean,quick?:boolean,skipNumeric?:boolean,native?:boolean,bank?:FingerprintBank,signal?:AbortSignal,tokenizer?:boolean,selection?:ProtocolSelection,alternate?:()=>Promise<Ask>,recovery?:number,extension?:number,concurrent?:ConcurrentChecks}
export async function runSuite(suite:Suite,model:Model,protocol:Protocol,ask:Ask,onProgress?:(progress:VerificationProgress)=>void,retest=false,context:RunContext={}):Promise<Evidence>{
  const protocolDecision:ProtocolDecision|undefined=context.selection?{source:context.selection.source,first:protocol}:undefined
  const startedAt=Date.now(),definitions=detectorsFor(suite)
  const definition=(id:DetectorId)=>definitions.find(item=>item.id===id)!
  const enabled=(id:DetectorId)=>definition(id).enabled
  const tokenizerBank=context.tokenizer&&enabled("tokenizer")?context.bank?.tokenizer:undefined
  const counts=requestCounts(suite,{quick:context.quick,retest,numeric:!!context.bank&&!context.skipNumeric,tokenizerProbes:tokenizerBank?.probes.length})
  const active=(id:DetectorId)=>enabled(id)&&(id!=="tokenizer"||!!counts.tokenizer)&&(id!=="fingerprint"||!!counts.comparisons)&&(id!=="numeric"||!!counts.numeric)&&(id!=="repeat"||!!counts.repeats||!!counts.comparisons)
  const statusFor=(id:DetectorId,value:number):DetectorResult["status"]=>value>=definition(id).passThreshold?"passed":value>=definition(id).warningThreshold?"warning":"failed"
  const ratio=(values:boolean[])=>values.length?values.filter(Boolean).length/values.length:undefined
  const paper=suite.taskEngine==="chanshui"&&counts.tasks?chanshui().paper(randomInt(0x100000000)).slice(0,counts.tasks):undefined
  const grades:Grade[]=[]
  const tasks=paper?.map(q=>({prompt:q.Prompt,expected:q.Answer,label:q.Title}))??suite.tasks.slice(0,counts.tasks)
  const comparisons=suite.comparison.slice(0,counts.comparisons)
  const repeats=counts.repeats
  const numericPlan={...defaultNumericPlan,...suite.numeric,referenceMode:suite.numeric?.referenceMode??(suite.numeric?.referenceIds.length?"manual":"auto"),minimumWeight:Math.max(suite.numeric?.minimumWeight??defaultNumericPlan.minimumWeight,definition("numeric").passThreshold)}
  const numericCount=counts.numeric
  let total=counts.total,protocolTotal=counts.total-counts.tokenizer
  const formatOK:boolean[]=[],streamOK:boolean[]=[],usageOK:boolean[]=[],repeated:boolean[]=[]
  const taskResults:TaskOutcome[]=[],prior:string[]=[],trials:string[][]=[],numericInputs:NumericInput[]=[]
  const samplingRounds:SamplingRound[]=[]
  const calls:CallUsage[]=[],controls:ControlReading[]=[]
  const observedProtocol:ProtocolEvidence={total:0,received:0,sse:0,structure:0,delta:0,complete:0,ended:0,identified:0,usage:0,invalid:0}
  const identityOK:boolean[]=[]
  const times=new Map<DetectorId,{startedAt:number,finishedAt:number}>()
  const requests=new Map<DetectorId,number>()
  const shared=new Set<DetectorId>(["access","identity","protocol","stream","usage"])
  const rows:DetectorProgress[]=definitions.map(item=>({
    id:item.id,label:item.label,status:active(item.id)?"waiting":"skipped",completed:0,total:shared.has(item.id)?total:
      item.id==="ability"?tasks.length:item.id==="repeat"?repeats:item.id==="numeric"?numericCount:item.id==="tokenizer"?counts.tokenizer:comparisons.length*3,
    summary:active(item.id)?undefined:"本次未运行"
  }))
  const taskRows:DetectorProgress[]=tasks.map((task,i)=>({
    id:"q"+(i+1),label:task.label??definition("ability").label,status:"waiting",completed:0,total:1
  }))
  let channelChecks:Evidence["channelChecks"]
  let vendor:DetectorProgress|undefined
  let returned="",conflict=false,validReplies=0,attempted=0,completed=0,percent=0
  let current:DetectorId|"report"="access"
  const rowFor=(id:DetectorId)=>rows.find(row=>row.id===id)!
  const recovery=Math.min(context.recovery??0,recoveryLimit(numericPlan,numericCount))
  const extension=Math.min(context.extension??0,extensionLimit(numericPlan,numericCount))
  const sampleLimit=numericCount+sampleExtras(numericCount,extension,recovery)
  let channel:ReturnType<typeof parallelChannel>|undefined
  if(numericCount)Object.assign(rowFor("numeric"),{minimum:numericCount,maximum:sampleLimit})
  const emit=(final=false)=>{
    // Additional samples may increase the request total after a batch.
    const extra=channel?.rows??[]
    const finished=completed+extra.reduce((sum,row)=>sum+row.completed,0)
    const planned=total+extra.reduce((sum,row)=>sum+row.total,0)
    percent=final?99:Math.max(percent,Math.min(98,Math.round(finished/planned*98)))
    onProgress?.({status:"running",percent,completed:finished,total:planned,
      currentDetector:current,currentLabel:current==="report"?"汇总检测证据":definition(current).label,
      detectors:rows.map<DetectorProgress>(row=>{
        const timing=times.get(row.id as DetectorId)
        return {...row,startedAt:timing?.startedAt,finishedAt:row.status==="running"?undefined:timing?.finishedAt}
      }).concat(extra.map(row=>({...row})),vendor?[{...vendor}]:[]),tasks:taskRows.map(row=>({...row})),requestCount:calls.length,requestTotal:planned,startedAt,protocol})
  }
  const addRequest=(supplemental:boolean)=>{
    total++
    rowFor("access").total=rowFor("usage").total=total
    if(supplemental){
      rowFor("numeric").total++
      protocolTotal++
      for(const id of ["protocol","stream","identity"] as const)rowFor(id).total=protocolTotal
    }
  }
  const execute=async(prompt:string,id:DetectorId,options:{maxOutputTokens?:number,system?:string,timeoutMs?:number}={})=>{
    if(context.signal?.aborted)throw new AppError(408,"检测已取消或超时")
    const first=attempted===0
    current=first&&enabled("access")?"access":id
    const row=rowFor(id),at=Date.now()
    if(!times.has(id))times.set(id,{startedAt:at,finishedAt:at})
    if(current==="access")rowFor("access").status="running"
    else row.status="running"
    let call:CallUsage={stage:id,protocol,status:"incomplete",limit:options.maxOutputTokens??220}
    calls.push(call)
    attempted++;requests.set(id,(requests.get(id)??0)+1);emit()
    let response:Output|undefined,error:string|undefined,httpStatus:number|undefined,failedUsage:Output["usage"]
    try{
      const limits={timeoutMs:definition(id).timeoutMs,...options,
        ...((id==="tokenizer"||id==="access")&&protocol==="responses"&&/^(?:gpt-[5-9]|o[134])/i.test(model.alias)?{lowEffort:true}:{})}
      try{
        response=await ask(prompt,limits)
      }catch(cause){
        // Only the first, explicitly unsupported route can be retried on the agreed origin.
        const fallback=context.selection?.fallback
        if(!first||!fallback||!context.alternate||!protocolDecision||context.signal?.aborted||
          !(cause instanceof ProbeFailure)||typeof cause.code!=="number"||![404,405,501].includes(cause.code))throw cause
        protocolDecision.rejectedStatus=cause.code
        ask=await context.alternate()
        if(context.signal?.aborted)throw new AppError(408,"检测已取消或超时")
        protocol=fallback
        addRequest(false)
        requests.set("access",(requests.get("access")??0)+1)
        call.status="failed";call.stage="access";call.usage=cause.usage
        call={stage:id,protocol,status:"incomplete",limit:options.maxOutputTokens??220}
        calls.push(call)
        completed++;attempted++;usageOK.push(false)
        rowFor("usage").completed=rowFor("access").completed=completed
        emit()
        response=await ask(prompt,limits)
      }
      if(first&&context.native){
        channelChecks=nativeCheck(model.alias,protocol,response)
        const check=channelChecks?.[0]
        if(check)vendor={id:"vendor",label:sectionNames[check.key],status:check.passed===check.total?"passed":"warning",
          startedAt:at,finishedAt:Date.now(),completed:check.passed,total:check.total}
      }
      const answered=!!response.text?.trim()&&!response.invalid&&response.ended!==false&&response.complete
      if(answered)validReplies++
      if(id!=="tokenizer"){
        observedProtocol.received++
        if(response.sse)observedProtocol.sse++
        if(response.structure)observedProtocol.structure++
        if(response.incremental)observedProtocol.delta++
        if(response.complete&&!response.invalid)observedProtocol.complete++
        if(response.ended)observedProtocol.ended++
        if(response.model)observedProtocol.identified++
        if(response.usageOK)observedProtocol.usage++
        if(response.invalid)observedProtocol.invalid++
        if(answered){
          const reported=response.model
          const matched=!response.modelChanged&&!!reported&&[model.alias,...suite.aliases??[]].some(alias=>
            reported===alias||compatibleNames(alias,reported))
          identityOK.push(matched)
          if(matched)returned=model.alias
          else if(response.model||response.modelChanged)conflict=true
        }
        formatOK.push(response.structure&&response.complete&&!!response.text&&!response.invalid)
        streamOK.push(response.sse!==false&&response.incremental&&response.ended&&!!response.text&&!response.invalid)
      }
      usageOK.push(!!response.usageOK)

    }catch(cause){
      if(cause instanceof ProbeFailure){
        if(typeof cause.code==="number")httpStatus=cause.code
        failedUsage=cause.usage
      }
      error=cause instanceof ProbeFailure?cause.code==="timeout"?"接口连接失败或响应超时":"上游请求未完成":"本项请求未完成"
      if(id!=="tokenizer"){formatOK.push(false);streamOK.push(false)}
      usageOK.push(false)
      if(context.signal?.aborted)throw new AppError(408,"检测已取消或超时")
      if(first||cause instanceof ProbeFailure&&cause.stopsRun)throw cause
    }finally{
      const status=!response&&context.signal?.aborted?"incomplete":!response||response.invalid?"failed":response.complete&&response.ended!==false?"complete":"incomplete"
      call.status=status;call.usage=response?.usage??failedUsage
      if(status==="complete"&&id==="ability"&&prompt.length>0&&Buffer.byteLength(prompt)<=256){
        const tokens=measuredTokens(protocol,response?.usage)
        if(tokens!==undefined)controls.push({tokens,bytes:Buffer.byteLength(prompt)})
      }
      completed++;row.completed++
      times.get(id)!.finishedAt=Date.now()
      for(const stage of shared)if(active(stage)){
        const observed=stage==="usage"||stage==="access"?completed:formatOK.length
        const sharedRow=rowFor(stage)
        sharedRow.completed=observed
        if(stage!=="usage"&&stage!=="access")sharedRow.total=protocolTotal
        if(observed&&stage==="access")sharedRow.status=statusFor(stage,validReplies/observed)
        if(stage==="identity"&&observed)sharedRow.status=conflict?"failed":returned?statusFor(stage,ratio(identityOK)!):"insufficient"
        if(stage==="protocol"&&observed)sharedRow.status=statusFor(stage,ratio(formatOK)!)
        if(stage==="stream"&&observed)sharedRow.status=statusFor(stage,ratio(streamOK)!)
        if(stage==="usage"&&observed)sharedRow.status=statusFor(stage,ratio(usageOK)!)
      }
      emit()
    }
    if(first&&(!response?.text?.trim()||response.invalid||response.ended===false||!response.complete))throw new AppError(502,"未收到有效文本，不能据此判断模型身份")
    if(response&&(response.invalid||response.ended===false||!response.complete&&id!=="tokenizer")){response=undefined;error="上游请求未完成"}
    return {response,error,httpStatus,durationMs:Math.max(1,Date.now()-at)}
  }
  const limit=context.personal?(context.concurrent?.concurrency??4):1
  const concurrency=context.personal?Math.min(context.concurrent?.concurrency??3,limit):1
  let numeric:Evidence["numeric"],tokenizer:Evidence["tokenizer"],partial:Evidence["partial"]
  const schedule=requestSlots(limit)
  const solve=async(i:number)=>{
    const step=taskRows[i]
    step.startedAt=Date.now()
    step.status="running"
    const question=paper?.[i]
    const result=await execute(tasks[i].prompt,"ability",question?{
      maxOutputTokens:8192,system:iqInstruction,
      timeoutMs:definition("ability").timeoutMs===25000?question.LimitSec*1000:definition("ability").timeoutMs
    }:{})
    const answer=result.response?.text.trim()??""
    const grade=question?chanshui().judge(question,answer):undefined
    if(grade)grades[i]=grade
    const passed=!!answer&&(grade?!grade.Half&&grade.Earned===grade.Max:answer===tasks[i].expected.trim())
    step.finishedAt=Date.now()
    step.completed=1
    step.status=passed?"passed":grade?.Half?"warning":"failed"
    step.summary=result.error||(!answer?"未收到有效文本":passed?undefined:grade?.Half?"只答对了部分要求。":"最终答案未命中本题判定规则。")
    if(question?.ID==="Q9"&&answer){
      const tag=question.Tags.find(tag=>/^实例:\d+,\d+,\d+,\d+$/.test(tag))
      if(tag)step.bridge={times:tag.substring(3).split(",").map(Number),minutes:Number(question.Answer),
        issue:passed?undefined:grade?.Tags?.includes("忽略定向支架")?"torch":grade?.Tags?.includes("分批结伴")?"pairs":"answer"}
    }
    if(repeats)prior[i]=answer
    taskResults.push({index:i+1,label:tasks[i].label??"任务 "+(i+1),passed,durationMs:result.durationMs,bridge:step.bridge,
      error:result.error||(!answer?"未收到有效文本":undefined),...(grade?{points:grade.Earned,max:grade.Max,half:grade.Half}:{})})
    emit()
  }
  const runQuestions=async()=>{
    if(!tasks.length)return
    await orderedPool(tasks.slice(1).map((_,i)=>i+1),concurrency,i=>schedule(()=>solve(i)))
    rowFor("ability").status=statusFor("ability",paper?chanshui().score(grades)/100:ratio(taskResults.map(t=>t.passed))!)
    for(let i=0;i<repeats;i++){
      const index=i?Math.max(0,tasks.length-4):tasks.length-1
      const result=await execute(tasks[index].prompt,"repeat")
      repeated.push(!!prior[index]&&result.response?.text.trim()===prior[index])
    }
    if(repeats)rowFor("repeat").status=statusFor("repeat",ratio(repeated)!)
  }
  const runFingerprints=async()=>{
    for(const stage of definitions.filter(item=>item.id==="numeric"||item.id==="fingerprint")){
      if(stage.id==="numeric"&&numericCount){
        const bank=context.bank!.numeric
        const refs=mappedReferences(bank.models,[model.alias,...suite.aliases??[]],numericPlan)
        const hasLocal=bank.models.some(ref=>refs.includes(ref.id)&&!!ref.reference_samples)
        const maxOutputTokens=numericPlan.tokenLimitMode==="manual"?numericPlan.maxOutputTokens:numericOutputLimit(model.alias,Number(hasLocal))
        const samples=numericChallenges(sampleLimit)
        const stageProgress=rowFor("numeric")
        let replaced=0,expanded=0,stopWeight:number|undefined
        for(let index=0;index<samples.length;){
          if(index>=numericCount){
            if(!numeric?.familyCovered)break
            // Chanshui decides after each batch of three. Weak alternatives need
            // the remaining budget. Never issue more calls than the user saw.
            if((index%3===0||index===numericCount)&&numeric.usedSamples>=3&&stopWeight!==undefined&&
              numeric.topWeight>=stopWeight)break
          }
          const size=Math.min(concurrency,3-index%3,index<numericCount?numericCount-index:samples.length-index)
          const batch:{position:number,supplemental:boolean,extended:boolean}[]=[]
          let shortfall=Math.max(0,numericCount+expanded-(numeric?.usedSamples??0))
          for(let j=0;j<size&&index<samples.length;j++){
            const extra=index>=numericCount
            const supplemental=extra&&shortfall>0&&replaced<recovery
            if(supplemental){replaced++;shortfall--}
            else if(extra){
              if(expanded>=extension)break
              expanded++
            }
            if(extra)addRequest(true)
            batch.push({position:index++,supplemental,extended:extra&&!supplemental})
          }
          if(!batch.length)break
          await runBatch(batch,async({position,supplemental,extended})=>{
            const challenge=samples[position]
            const result=await schedule(()=>execute(challenge.prompt,"numeric",{maxOutputTokens}))
            numericInputs[position]={...parseNumericReply(result.response?.text??""),requested:challenge.count,durationMs:result.durationMs,elapsedMs:result.response?.elapsedMs,
              supplemental:supplemental||undefined,extended:extended||undefined,httpStatus:result.httpStatus,
              error:result.error||result.response?.invalid?"request":undefined}
          })
          if(index>=numericCount){
            numeric=attributeNumeric(numericInputs,context.bank!,numericPlan,[model.alias,...suite.aliases??[]])
            stageProgress.valid=numeric.usedSamples
            stageProgress.targetWeight=numeric.targetWeight
            stageProgress.topWeight=numeric.topWeight
            const round=samplingRound(numeric)
            stopWeight=round.stopWeight
            stageProgress.stopWeight=stopWeight
            const quotaUsed=expanded===extension&&(replaced===recovery||numeric.usedSamples>=numericCount+expanded)
            if(index===numericCount||index%3===0||index===samples.length||quotaUsed){
              samplingRounds.push(round)
            }
            if(index%3===0&&numericInputs.slice(-3).every(row=>row.error==="request"))break
          }
        }
        if(!numeric)throw new AppError(409,"检测方案已更新，请刷新后重试")
        numericInputs.length=0
        times.get("numeric")!.finishedAt=Date.now()
        rowFor("numeric").status=numeric.state==="match"?"passed":numeric.state==="suspicious"?"warning":numeric.state==="mismatch"?"failed":"insufficient"
        rowFor("numeric").summary=numeric.reason
        emit()
      }
      if(stage.id==="fingerprint"&&comparisons.length){
        for(let round=0;round<3;round++){
          const order=comparisons.map((_,index)=>index)
          for(let i=order.length-1;i>0;i--){const j=randomInt(i+1);[order[i],order[j]]=[order[j],order[i]]}
          const answers:string[]=[]
          for(const index of order){
            const result=await execute(comparisons[index].prompt+"\n只返回一个选项字母 A、B、C 或 D。","fingerprint")
            const text=result.response?.text.trim()??""
            answers[index]=/^[A-D]$/.test(text)?text:""
          }
          trials.push(answers)
        }
        const answers=trials.flatMap(row=>row.flatMap((answer,index)=>answer&&comparisons[index].target!==comparisons[index].control?[answer===comparisons[index].target]:[]))
        rowFor("fingerprint").status=answers.length>=18?statusFor("fingerprint",ratio(answers)!):"insufficient"
      }
    }
  }
  const runTokenizer=async()=>{
    if(tokenizerBank&&counts.tokenizer&&supportsPosterior(tokenizerBank)){
      tokenizer=await measurePosterior(tokenizerBank,model.alias,suite.tokenizerClass,counts.tokenizer,async prompt=>{
        const {response}=await schedule(()=>execute(prompt,"tokenizer",{maxOutputTokens:16}))
        return response&&!response.invalid?measuredTokens(protocol,response.usage):undefined
      },Math.min(limit,4))
    }else if(tokenizerBank&&counts.tokenizer){
      const readings:{index:number,tokens?:number}[]=[]
      for(let step=0;step<counts.tokenizer;step++){
        const index=step===0||step===counts.tokenizer-1?-1:nextTokenizerProbe(tokenizerBank,readings)
        const prompt=tokenizerBank.wrapper.prefix+(tokenizerBank.probes[index]?.text??"")+tokenizerBank.wrapper.suffix
        const {response}=await schedule(()=>execute(prompt,"tokenizer",{maxOutputTokens:64}))
        const tokens=measuredTokens(protocol,response?.usage)
        readings.push({index,tokens})
        // Without the first control, additional paid observations cannot establish a delta.
        if(step===0&&tokens===undefined)break
      }
      tokenizer=tokenizerEvidence(tokenizerBank,readings,model.alias,suite.tokenizerClass,definition("tokenizer").passThreshold)
    }
    if(!tokenizer)return
    const stage=rowFor("tokenizer")
    const missing=missingTokenizerUsage(calls)
    stage.tokenChecks={matched:tokenizer.matched,compared:tokenizer.compared,missing}
    total-=counts.tokenizer-stage.completed
    stage.total=stage.completed
    stage.status=tokenizer.state==="match"?"passed":tokenizer.state==="review"?"warning":"insufficient"
    stage.summary=tokenizer.variableInput&&tokenizer.state==="match"?"分词器吻合，输入用量有波动。":tokenizer.reason
    for(const id of ["access","usage"] as const)rowFor(id).total=total
    emit()
  }
  emit()
  try{
    // Authenticate once and settle any same-origin protocol fallback first.
    if(tasks.length)await solve(0)
    else await execute("请仅回复 OK。","access")
    if(context.personal&&(paper||!tasks.length)&&!comparisons.length&&!repeats){
      // Long numeric samples can overlap the independent questions. Never
      // parallelize dependent comparisons or a custom operator-defined suite.
      if(context.concurrent&&context.signal)
        channel=parallelChannel(context.concurrent,protocol,ask,context.signal,schedule,calls,startedAt,emit)
      await runBatch([runFingerprints,...channel?.work??[],runQuestions,runTokenizer],work=>work())
    }else{
      await runQuestions()
      await runFingerprints()
      await runTokenizer()
    }
  }catch(error){
    partial=context.personal?interruption(context.signal,error):undefined
    if(!partial||!validReplies)throw error
    if(context.bank&&numericInputs.length){
      numeric=attributeNumeric(numericInputs.filter(Boolean),context.bank,numericPlan,[model.alias,...suite.aliases??[]])
      rowFor("numeric").valid=numeric.usedSamples
    }
    for(const task of taskRows)if(["waiting","running"].includes(task.status)){
      task.status="skipped"
      task.finishedAt=Date.now()
    }
  }
  if(numeric){
    numeric.adaptive={base:numericCount,limit:sampleLimit,recovery}
    if(samplingRounds.length)numeric.samplingRounds=samplingRounds
  }
  const finishedAt=Date.now()
  if(context.signal?.aborted&&!partial)throw new AppError(408,"检测已取消或超时")
  taskResults.sort((a,b)=>a.index-b.index)
  const taskOK=taskResults.map(t=>t.passed)
  const answered=taskResults.filter(t=>!t.error).length
  const iq=paper?{score:answered?chanshui().score(grades.filter(Boolean)):null,answered,total:tasks.length}:undefined
  const evidence=attachSuite({engine:"chanshui",iq,channelChecks,partial,
    vision:channel?.state.vision,web:channel?.state.web,cache:channel?.state.cache,conversation:channel?.state.conversation,
    injection:channel?.state.injection,toolCheck:channel?.state.toolCheck,
    startedAt,finishedAt,durationMs:Math.max(1,finishedAt-startedAt),validReplies:validReplies+(channel?.state.validReplies??0),
    requestCount:calls.length,requestTotal:total+(channel?.rows.reduce((sum,row)=>sum+row.total,0)??0),
    taskResults,retest:repeats?repeated:undefined,usageOK,calls,usage:summarizeCalls(calls),prefix:prefixReading(controls),
    requested:model.alias,returned:conflict?"标识不符":returned,protocol,protocolDecision,baseline:comparisons.length?suite.baseline:"",formatOK,streamOK,taskOK,
    protocolEvidence:enabled("protocol")||enabled("stream")?{...observedProtocol,total:formatOK.length}:undefined,
    identityOK:enabled("identity")?identityOK:undefined,
    reference:comparisons.map(item=>item.target),control:comparisons.map(item=>item.control),trials,numeric,tokenizer
  },suite)
  evidence.taskLabels=tasks.map((task,i)=>task.label??"任务 "+(i+1))
  const assessment=evaluate(evidence,model,protocol)
  const detectorResults:DetectorResult[]=definitions.map(item=>{
    const row=rowFor(item.id),time=times.get(item.id)??{startedAt,finishedAt}
    let value:number|undefined,summary="",passed:number|undefined,count:number|undefined
    if(item.id==="access"){value=validReplies/attempted;summary="有效响应 "+validReplies+" / "+attempted+" 次";passed=validReplies;count=attempted}
    if(item.id==="identity"){
      value=conflict?0:returned?ratio(identityOK):undefined
      passed=identityOK.filter(Boolean).length;count=identityOK.length
      summary=conflict?"返回标识与请求型号不符":!returned?"响应未提供可核对的型号标识":
        passed===count?"返回标识与请求型号一致":"部分有效响应缺少型号标识。"
    }
    if(item.id==="protocol"){value=ratio(formatOK);summary="完整响应结构 "+formatOK.filter(Boolean).length+" / "+formatOK.length;passed=formatOK.filter(Boolean).length;count=formatOK.length}
    if(item.id==="stream"){value=ratio(streamOK);summary="完整流式响应 "+streamOK.filter(Boolean).length+" / "+streamOK.length;passed=streamOK.filter(Boolean).length;count=streamOK.length}
    if(item.id==="ability"){value=iq?iq.score===null?undefined:iq.score/100:ratio(taskOK);summary=taskOK.length?"客观题通过 "+taskOK.filter(Boolean).length+" / "+taskOK.length:"本次未运行客观能力题";passed=taskOK.filter(Boolean).length;count=taskOK.length}
    if(item.id==="repeat"){value=repeated.length?ratio(repeated):assessment.compared?assessment.consistency:undefined;summary=repeated.length?"重复回答一致 "+repeated.filter(Boolean).length+" / "+repeated.length:"本次未获得可比较的重复样本";passed=repeated.filter(Boolean).length;count=repeated.length}
    if(item.id==="numeric"){value=numeric?.claimedReferences.length&&numeric.usedSamples>=numeric.minimumSamples?numeric.targetWeight:undefined;summary=numeric?.reason??"本次未加载数值参考库";passed=numeric?.usedSamples;count=numeric?.samples.length}
    if(item.id==="fingerprint"){value=assessment.comparisonReady?assessment.similarity:undefined;summary=!suite.baseline?"没有已配置的题库行为基线":"有效对照回答 "+assessment.compared+" 次";count=assessment.compared}
    if(item.id==="usage"){value=ratio(usageOK);summary="返回用量信息 "+usageOK.filter(Boolean).length+" / "+usageOK.length+" 次";passed=usageOK.filter(Boolean).length;count=usageOK.length}
    if(item.id==="tokenizer"&&tokenizer){
      value=tokenizer.method==="chanshui-posterior"?tokenizer.probability??tokenizer.confidence:
        tokenizer.compared?tokenizer.matched/tokenizer.compared:undefined
      summary=tokenizer.variableInput&&tokenizer.state==="match"?"分词器吻合，输入用量有波动。":tokenizer.reason;passed=tokenizer.matched;count=tokenizer.compared
    }
    const unfinished=partial&&!shared.has(item.id)&&(row.status==="waiting"||row.status==="running")
    const status:DetectorResult["status"]=!active(item.id)||unfinished&&!row.completed?"skipped":unfinished?"insufficient":item.id==="identity"&&conflict?"failed":item.id==="tokenizer"&&tokenizer?
      tokenizer.state==="match"?"passed":tokenizer.state==="review"?"warning":"insufficient":item.id==="numeric"&&numeric?
      numeric.state==="unmapped"||numeric.state==="insufficient"?"insufficient":numeric.state==="match"?"passed":numeric.state==="suspicious"?"warning":"failed":
      value===undefined?"insufficient":statusFor(item.id,value)
    row.status=status;row.summary=status==="skipped"?"本次未运行":unfinished?"本项未完成，已保留收到的响应。":summary
    return {id:item.id,label:item.label,category:item.category,status,score:status==="skipped"||value===undefined?null:Math.round(value*1000)/10,
      summary:row.summary,evidence:[],startedAt:time.startedAt,finishedAt:time.finishedAt,requestCount:requests.get(item.id)??0,
      observations:active(item.id)&&shared.has(item.id)?row.completed:undefined,passed,total:count}
  })
  current="report";emit(true)
  return {...evidence,detectors:detectorResults}
}
