import {pelicanPrompt,renderPelican,type PelicanImage} from "./drawing.ts"
import {ProbeFailure,singleUseClient} from "./transport.ts"
import {AppError} from "../validation.ts"
import {rideVerdicts} from "../../src/pelican-review.ts"
import type {Evidence} from "../../src/verification.ts"
import type {VerificationProgress,DetectorProgress} from "../../src/endpoint.ts"
import {drawingTokenLimit,summarizeCalls,type CallUsage,type DrawingResult} from "../../src/usage.ts"

// Keep the drawing separate from the evidence used to decide a model's identity.
export async function illustrate(input:{address:string,alias:string,token:string},signal:AbortSignal,evidence:Evidence,
  last:VerificationProgress,progress?:(stage:VerificationProgress)=>void){
  const startedAt=Date.now()
  const stage:DetectorProgress={id:"pelican",label:"鹈鹕降智测试",status:"running",completed:0,total:1,startedAt}
  const total=last.total+1
  const pending={...last,total,percent:Math.floor(last.completed/total*99),requestTotal:total,currentDetector:stage.id,
    currentLabel:stage.label,detectors:[...last.detectors,stage]}
  progress?.(pending)
  let image:PelicanImage|undefined,attempted=false,received=false
  const call:CallUsage={stage:"pelican",protocol:evidence.protocol,status:"failed",limit:drawingTokenLimit(evidence.protocol)}
  let state:DrawingResult["state"]="failed",failure:DrawingResult["failure"]
  try{
    const ask=await singleUseClient(input.address,input.alias,evidence.protocol,input.token,signal,true)
    attempted=true
    progress?.({...pending,requestCount:last.requestCount+1})
    const response=await ask(pelicanPrompt)
    received=!!response.text&&!response.invalid
    call.usage=response.usage
    call.status=response.invalid?"failed":response.complete?"complete":"incomplete"
    state="invalid"
    if(response.truncated)failure="truncated"
    if(received&&!response.truncated&&response.complete&&response.structure){
      image=await renderPelican(response.text)
      state="ready"
    }
  }catch(error){
    if(signal.aborted)throw new AppError(408,"检测已取消或超时")
    if(error instanceof ProbeFailure)failure=error.code==="timeout"?"timeout":error.code===502?"connection":"upstream"
    else if(!(error instanceof AppError))throw error
  }
  const finishedAt=Date.now()
  const count=last.requestCount+Number(attempted)
  if(attempted){
    evidence.calls?.push(call)
    if(evidence.calls)evidence.usage=summarizeCalls(evidence.calls)
  }
  evidence.requestCount=count
  evidence.requestTotal=total
  evidence.validReplies=(evidence.validReplies??0)+Number(received)
  evidence.finishedAt=finishedAt
  evidence.durationMs=Math.max(1,finishedAt-last.startedAt)
  evidence.pelican={state,failure,assessment:image?.assessment,durationMs:finishedAt-startedAt,call:attempted?call:undefined}
  const verdict=image?.assessment?.verdict??"unknown"
  progress?.({...pending,currentDetector:"report",currentLabel:"汇总检测证据",requestCount:count,completed:total,percent:99,
    detectors:[...last.detectors,{...stage,status:verdict==="clear"?"passed":verdict==="suspect"?"warning":"insufficient",
      summary:rideVerdicts[verdict],finishedAt,completed:1}]})
  return image
}
