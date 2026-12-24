// Chanshui internal/inject/inject.go (329cd9b1), adapted to the same-origin
// transport. Only usage counters are retained. Never request hidden text.
import {randomBytes,randomUUID} from "node:crypto"
import {setTimeout as delay} from "node:timers/promises"
import {injectionBudget,type InjectionMeasurement} from "../../src/chanshui-score.ts"
import {claudeUsageReference,type ClaudeUsageReference,type ClaudeHiCheck} from "../../src/chanshui-claude.ts"
import type {VerificationProgress,DetectorProgress} from "../../src/endpoint.ts"
import type {ChannelEvidence} from "./parallel-channel.ts"
import {measuredTokens,summarizeCalls,type CallUsage} from "../../src/usage.ts"
import {AppError} from "../validation.ts"
import {ProbeFailure,type Ask,type AskOptions} from "./transport.ts"

type Point={bytes:number,total:number,read:number,write:number,input:number}
type Estimate=Omit<InjectionMeasurement,"requests">
type Measure=(prompt:string,options:AskOptions,bytes:number)=>Promise<Point>
const nonce=()=>randomBytes(8).toString("hex")
export function claudeThreshold(alias:string){
  const m=alias.toLowerCase().replaceAll(".","-")
  if(/opus-4-[56]|4-[56]-opus|haiku-4-5|4-5-haiku/.test(m))return 4096
  if(/opus-4-7|4-7-opus|mythos-preview|3(-5)?-haiku|haiku-3/.test(m))return 2048
  if(/opus-4|4-8-opus|sonnet-5$|sonnet-4|4-[56]-sonnet|claude-3-/.test(m))return 1024
  return 512
}

function fit(a:Point,b:Point){
  const slope=(b.total-a.total)/(b.bytes-a.bytes)
  return {slope,intercept:Math.round(a.total-slope*a.bytes)}
}
function linear(a:Point,b:Point):Estimate{
  const {slope,intercept}=fit(a,b)
  if(a.input+a.write+b.input+b.write===0||!(slope>0&&slope<=4&&intercept>=0&&intercept<=100000))
    return {state:"unstable",method:"linear"}
  return {state:"measured",method:"linear",tokens:intercept}
}
function thresholdEstimate(rows:Point[],nominal:number,threshold:number,atFloor:boolean,claude:boolean,read=0):Estimate{
  const ordered=[...rows].sort((a,b)=>a.bytes-b.bytes)
  const lo=ordered[0],hi=ordered.at(-1)!
  let hidden=nominal-threshold
  if(hidden<(claude?8:24))hidden=0
  if(atFloor&&threshold<200&&read>nominal)hidden=Math.max(hidden,read-threshold)
  const {slope,intercept}=fit(lo,hi)
  const visible=slope>0&&slope<=1.2?Math.max(0,intercept):
    Math.max(0,Math.min(...ordered.map(row=>row.total-Math.round(row.bytes*(claude?.27:.25))-20)))
  if((visible>=200||atFloor&&lo.total>=nominal&&visible>=50)&&visible>hidden)
    return {state:"measured",method:"visible",tokens:visible,threshold,nominal}
  return {state:"measured",method:"cache",tokens:hidden,threshold,nominal}
}

// Produce a fresh, monotonically sized ASCII document. Each measured length
// has a separate prefix. Only deliberate warm reads reuse the same prefix.
function documentText(length:number){
  let doc=""
  const components=["worker","reader","writer","event queue","scheduler","document store","notifier"]
  const actions=["records the count","queues the next batch","closes the task","publishes a summary","checks the delivery time"]
  for(let i=0;doc.length<length;i++){
    const b=randomBytes(4)
    doc+="Section "+(i+1)+". The "+components[b[0]%components.length]+" "+actions[b[1]%actions.length]+
      " after "+(b[2]+1)+" items and reports a window of "+(b[3]+1)+" seconds.\n"
  }
  return doc
}
async function claudeMeasure(alias:string,send:Measure):Promise<Estimate>{
  const nominal=claudeThreshold(alias)
  let lo=0,hi=nominal>=4096?1500:nominal>=2048?600:200
  const max=nominal>=4096?4800:2400,doc=documentText(max*22),rows:Point[]=[]
  const probe=async(n:number)=>{
    const system="Ref: "+nonce()+"\n\n"+doc.slice(0,n*22)
    const pt=await send("Reply OK",{system,maxOutputTokens:4},system.length)
    rows.push(pt)
    return pt.write
  }
  let wrote=await probe(hi)
  while(!wrote&&hi<max){lo=hi;hi=Math.min(max,hi*2);wrote=await probe(hi)}
  if(!wrote)return linear(rows[0],rows.at(-1)!)
  while(lo+1<hi){
    const mid=Math.floor((lo+hi)/2),value=await probe(mid)
    if(value){hi=mid;wrote=value}else lo=mid
  }
  return thresholdEstimate(rows,nominal,wrote,lo===0,true)
}
async function gptMeasure(alias:string,send:Measure,signal:AbortSignal):Promise<Estimate>{
  const doc=documentText(840*12),cacheKey=randomUUID(),rows=new Map<number,Point>()
  const lowEffort=/(?:^|\/)(?:gpt-6|o[134])/i.test(alias)
  const probe=async(n:number,id:string,tag=1)=>{
    if(tag>1)await delay(1200,undefined,{signal})
    const system="Ref: "+id+(n?"\n\n"+doc.slice(0,n*12):"")
    return send("Reply OK-"+tag,{system,cacheKey,maxOutputTokens:16,lowEffort},system.length)
  }
  const active=(row:Point)=>row.read>0||row.write>0
  let start=nonce(),end=nonce()
  let first=await probe(0,start),high=await probe(420,end)
  let {slope,intercept}=fit(first,high)
  if(!(slope>0&&slope<=1.8)){
    const id=nonce(),retry=await probe(0,id),second=fit(retry,high)
    if(second.slope>0&&second.slope<=1.8){start=id;first=retry;slope=second.slope;intercept=second.intercept}
  }
  if(first.total>=1024&&slope>0&&slope<=1.8&&intercept>=200)
    return {state:"measured",method:"visible",tokens:intercept,threshold:first.total,nominal:1024}
  const cold=high
  rows.set(0,first);rows.set(420,high)
  let lo=0,hi=420,warm=false
  if(active(first)){hi=0;high=first}
  else if(!active(high)){
    if(high.total<1088){hi=840;end=nonce();high=await probe(hi,end)}
    if(!active(high)){high=await probe(hi,end,2);warm=true}
    if(!active(high))return linear(first,cold)
    rows.set(hi,high)
  }
  const ceiling=Math.max(high.total,cold.total)
  while(hi-lo>(warm?8:4)){
    const mid=Math.floor((lo+hi)/2),id=nonce()
    let pt=await probe(mid,id)
    if(warm&&!active(pt)){
      pt=await probe(mid,id,2)
      if(!active(pt)&&pt.total>=1024){
        const again=await probe(mid,id,3)
        if(active(again))pt=again
      }
    }
    if(pt.total+16<first.total||pt.total>ceiling+500)break
    rows.set(mid,pt)
    if(active(pt)){hi=mid;high=pt}else lo=mid
  }
  if(!lo&&hi&&high.total<200){
    const recheck=await probe(0,start,warm?2:1)
    if(active(recheck)){rows.set(0,recheck);high=recheck}
  }
  return thresholdEstimate([...rows.values()],1024,high.total,lo===0,false,high.read)
}

export async function checkInjection(ask:Ask,alias:string,signal:AbortSignal,e:ChannelEvidence,last:VerificationProgress,progress?:(p:VerificationProgress)=>void,usageReference?:ClaudeUsageReference|null){
  const protocol=e.protocol,maximum=injectionBudget(alias,protocol),calls:CallUsage[]=[]
  const stage:DetectorProgress={id:"injection",label:"注入大小",status:"running",completed:0,total:maximum,startedAt:Date.now()}
  const emit=(finished=false)=>{
    const total=last.total+(finished?calls.length:maximum),completed=last.completed+stage.completed
    const value:VerificationProgress={...last,currentDetector:finished?"report":stage.id,currentLabel:finished?"汇总检测证据":stage.label,
      requestCount:last.requestCount+calls.length,total,requestTotal:total,completed,percent:Math.floor(completed/total*99),detectors:[...last.detectors,{...stage}]}
    progress?.(value)
    return value
  }
  let valid=0
  const send:Measure=async(prompt,options,bytes)=>{
    signal.throwIfAborted()
    if(calls.length>=maximum)throw new ProbeFailure(502,"采样已达到请求上限")
    const call:CallUsage={stage:"injection",protocol,limit:options.maxOutputTokens,status:"failed"}
    calls.push(call)
    emit()
    const response=await ask(prompt,options).catch(error=>{
      if(error instanceof ProbeFailure)call.usage=error.usage
      throw error
    })
    call.usage=response.usage
    call.status=response.invalid?"failed":response.complete&&response.ended!==false?"complete":"incomplete"
    stage.completed=calls.length
    const total=measuredTokens(protocol,response.usage)
    if(response.invalid||response.ended===false)throw new ProbeFailure(502,"上游请求未完成")
    if(!total||!response.usage)throw new ProbeFailure(502,"未取得输入用量")
    valid++
    return {bytes,total,read:response.usage.cacheReadTokens??0,write:response.usage.cacheWriteTokens??0,input:response.usage.inputTokens??0}
  }
  let result:Estimate
  try{
    if(maximum===28)result=await gptMeasure(alias,send,signal)
    else if(maximum===16)result=await claudeMeasure(alias,send)
    else result=linear(await send("x",{maxOutputTokens:64},1),await send("x ".repeat(800).trim(),{maxOutputTokens:64},1599))
  }catch(error){
    if(signal.aborted)throw new AppError(408,"检测已取消或超时")
    if(!(error instanceof ProbeFailure))throw error
    if(error.stopsRun)throw error
    result={state:"failed",method:maximum===2?"linear":"cache",issue:error.code==="timeout"?"timeout":error.message==="未取得输入用量"?"usage":"request"}
  }
  // Use only a spare request within the existing Claude injection budget. A
  // failed optional control must not replace the main measurement or its score.
  const reference=protocol==="anthropic"?(usageReference===undefined?claudeUsageReference(alias):usageReference):undefined
  if(reference&&calls.length<maximum&&result.state!=="failed"){
    const hi:ClaudeHiCheck={model:reference.model,reference:reference.tokens,source:reference.source,
      ...(reference.revision?{revision:reference.revision}:{}),state:"inconclusive"}
    try{
      const point=await send("hi",{maxOutputTokens:8},2)
      hi.measured=point.total
      if(point.total>reference.tokens)hi.state="higher"
      else if(point.total===reference.tokens&&!point.read&&!point.write)hi.state="aligned"
    }catch(error){
      if(signal.aborted)throw new AppError(408,"检测已取消或超时")
      if(!(error instanceof ProbeFailure)||error.stopsRun)throw error
    }
    result.hi=hi
  }
  const finish=Date.now()
  stage.finishedAt=finish
  stage.completed=stage.total=calls.length
  stage.status=result.state!=="measured"?"insufficient":(result.tokens??0)<50?"passed":"warning"
  if(result.state==="measured")stage.extraTokens=result.tokens
  if(result.state==="unstable")stage.summary="用量波动较大，无法可靠估算，本项不计分。"
  if(result.state==="failed")stage.summary=result.issue==="timeout"?"请求超时，无法估算额外输入。":result.issue==="usage"?"接口缺少输入用量，无法估算。":"上游请求未完成"
  e.injection={...result,requests:calls.length}
  e.calls?.push(...calls)
  if(e.calls)e.usage=summarizeCalls(e.calls)
  e.validReplies=(e.validReplies??0)+valid
  e.finishedAt=finish;e.durationMs=Math.max(1,finish-last.startedAt)
  e.requestCount=last.requestCount+calls.length;e.requestTotal=last.total+calls.length
  return emit(true)
}
