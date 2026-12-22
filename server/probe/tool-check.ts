import {randomBytes} from "node:crypto"
import {functionName,type ToolRound} from "./tool-protocol.ts"
import {ProbeFailure,type Ask} from "./transport.ts"
import {AppError} from "../validation.ts"
import type {ChannelEvidence} from "./parallel-channel.ts"
import type {VerificationProgress,DetectorProgress} from "../../src/endpoint.ts"
import {summarizeCalls,type CallUsage,type ToolEvidence} from "../../src/usage.ts"

export async function checkTool(ask:Ask,signal:AbortSignal,evidence:ChannelEvidence,last:VerificationProgress,progress?:(p:VerificationProgress)=>void){
  const sample=randomBytes(6).toString("hex")
  const prompt="Call lookup_sample once with sample set to "+sample+". After the tool returns, reply with only its receipt string."
  const result:ToolEvidence={state:"unavailable",requests:0}
  const stage:DetectorProgress={id:"tools",label:"工具调用",status:"running",completed:0,total:2,startedAt:Date.now()}
  const protocol=evidence.protocol
  const calls:CallUsage[]=[]
  let valid=0
  const emit=(finished=false)=>{
    const total=last.total+(finished?calls.length:2),completed=last.completed+stage.completed
    const value:VerificationProgress={...last,currentDetector:finished?"report":stage.id,currentLabel:finished?"汇总检测证据":stage.label,
      requestCount:last.requestCount+calls.length,total,requestTotal:total,completed,percent:Math.floor(completed/total*99),
      detectors:[...last.detectors,{...stage}]}
    progress?.(value)
    return value
  }
  const send=async(tool:ToolRound)=>{
    if(signal.aborted)throw new AppError(408,"检测已取消或超时")
    const entry:CallUsage={protocol,stage:"tools",limit:512,status:"failed"}
    calls.push(entry)
    emit()
    try{
      const reply=await ask(prompt,{tool,maxOutputTokens:entry.limit})
      entry.usage=reply.usage
      entry.status=reply.invalid?"failed":!reply.complete||!reply.ended?"incomplete":"complete"
      if(entry.status!=="complete"||!reply.structure||!reply.sse)return
      if(reply.toolCall||reply.text)valid++
      return reply
    }catch(error){
      if(signal.aborted)throw new AppError(408,"检测已取消或超时")
      if(!(error instanceof ProbeFailure)||error.stopsRun)throw error
    }finally{
      stage.completed=calls.length
    }
  }
  const call=(await send({step:"call"}))?.toolCall
  if(call){
    result.name=call.name===functionName
    result.identifier=call.id===undefined&&protocol==="google"?undefined:typeof call.id==="string"&&/^[!-~]{1,256}$/.test(call.id)
    result.arguments=!!call.args&&typeof call.args==="object"&&Object.keys(call.args).length===1&&"sample" in call.args&&call.args.sample===sample
    result.state="invalid"
    if(result.name&&result.arguments&&result.identifier!==false){
      const value=randomBytes(8).toString("hex")
      const reply=await send({step:"result",call,value})
      result.returned=reply?reply.text.trim()===value:undefined
      result.state=reply?result.returned?"passed":"invalid":"incomplete"
    }
  }
  const finish=Date.now()
  result.requests=calls.length
  stage.total=calls.length
  stage.status=result.state==="passed"?"passed":result.state==="invalid"?"failed":"insufficient"
  stage.finishedAt=finish
  evidence.toolCheck=result
  evidence.calls?.push(...calls)
  if(evidence.calls)evidence.usage=summarizeCalls(evidence.calls)
  evidence.validReplies=(evidence.validReplies??0)+valid
  evidence.finishedAt=finish
  evidence.durationMs=Math.max(1,finish-last.startedAt)
  evidence.requestCount=last.requestCount+calls.length
  evidence.requestTotal=last.total+calls.length
  return emit(true)
}
