import {claudeBudget,claudeHiReference,claudeParameters,type claudeRules,type ClaudeEvidence,type ClaudeKnowledgeResult,type ClaudeParameter,type ClaudeResponse} from "../../src/chanshui-claude.ts"
import type {DetectorProgress,VerificationProgress} from "../../src/endpoint.ts"
import {summarizeCalls,type CallUsage} from "../../src/usage.ts"
import type {Evidence} from "../../src/verification.ts"
import {AppError} from "../validation.ts"
import type {Output} from "./protocol.ts"
import {functionName} from "./tool-protocol.ts"
import {ProbeFailure,type Ask,type AskOptions} from "./transport.ts"

// Chanshui v0.1.175, internal/knowledge/ladder.go (MIT). Check its initial
// anchor and the 5.6 reference date. Two observations cannot locate a cutoff.
const events=[
  {date:"2025-11-04",question:"2025年11月4日纽约市长选举的当选者是谁？A. 佐兰·马姆达尼 B. 安德鲁·科莫",correct:"A"},
  {date:"2025-10-04",question:"2025年10月4日日本自民党总裁选举结果如何？A. 高市早苗落选 B. 高市早苗当选",correct:"B"}
] as const

// Called only for structured parameter errors. Keep the classification alone.
const parameterNames={
  betweenTools:/\bbetween[_ -]tools\b/,
  forcedTool:/\b(?:tool[_ -]choice|forced?[_ -]tools?|tool and any)\b/,
  temperature:/\btemperature\b/
}
export function claudeParameterError(parameter:ClaudeParameter,model:string,message:string):ClaudeResponse{
  const text=message.toLowerCase().replace(/['"\x60]/g,"").replace(/\s+/g," ")
  if(!parameterNames[parameter].test(text))return "unknown"
  // A different unsupported feature can be mentioned alongside an echoed
  // request. Require the rejection to describe the actual field under test.
  const clause=text.replace(parameterNames[parameter],"<field>")
  const rejects=/\b(?:does not support|unsupported|not allowed) (?:the )?(?:(?:parameter|field|thinking\.type)\s*[:=]?\s*)?<field>/
  const rejected=/<field>(?:[:= ]+0\.5)?(?: parameter)? (?:is |are )?(?:not supported|unsupported|isnt supported|not allowed)\b/
  if(!rejects.test(clause)&&!rejected.test(clause))return "unknown"
  const named=new Set(text.match(/\bclaude-(?:opus|sonnet|haiku|fable)-\d{1,2}(?:[.-]\d{1,2})?(?:-20\d{6})?(?![\w-]|\.\d)/g))
  if(named.size!==1)return "unknown"
  const [name]=named
  return claudeHiReference(name)?.model===model?"unsupported":"otherModel"
}
function validReply(reply:Output){
  return reply.structure&&reply.complete&&reply.ended&&!reply.invalid&&!reply.truncated&&!reply.modelChanged&&!reply.search?.executed
}

type Options={
  rules:NonNullable<ReturnType<typeof claudeRules>>,checks:boolean,knowledge:boolean,
  ask:Ask,metadata:()=>Promise<number|undefined>,signal:AbortSignal
}
export async function checkClaude(options:Options,e:Evidence,last:VerificationProgress,progress:(step:VerificationProgress)=>void){
  const {rules,checks,knowledge,ask,metadata,signal}=options
  const total=claudeBudget(checks,knowledge)
  if(!total||e.protocol!=="anthropic")return last
  const stage:DetectorProgress={id:"claude",label:"Claude 5.6 专属核对",status:"running",startedAt:Date.now(),completed:0,total}
  const result:ClaudeEvidence={model:rules.model,revision:rules.revision,requests:0}
  e.claude=result
  const calls=e.calls??=[]
  const emit=(finished=false)=>{
    const completed=last.completed+stage.completed,planned=last.total+stage.total
    const step:VerificationProgress={...last,currentDetector:finished?"report":"claude",currentLabel:finished?"汇总检测证据":stage.label,
      completed,total:planned,requestCount:last.requestCount+result.requests,requestTotal:planned,percent:Math.floor(completed/planned*99),
      detectors:[...last.detectors,{...stage}]}
    progress(step)
    return step
  }
  async function record(check:NonNullable<CallUsage["claudeCheck"]>,work:(call:CallUsage)=>Promise<void>){
    signal.throwIfAborted()
    const call:CallUsage={stage:"claude",protocol:"anthropic",claudeCheck:check,status:"incomplete"}
    calls.push(call)
    result.requests++
    emit()
    try{
      await work(call)
    }catch(error){
      signal.throwIfAborted()
      if(error instanceof ProbeFailure){
        call.usage=error.usage
        call.status="failed"
        if(error.stopsRun)throw error
      }else if(check==="metadata"&&error instanceof AppError&&error.statusCode===502)call.status="failed"
      else throw error
    }finally{
      stage.completed++
      emit()
    }
  }
  async function send(call:CallUsage,prompt:string,config:AskOptions){
    call.limit=config.maxOutputTokens
    const reply=await ask(prompt,config)
    call.usage=reply.usage
    const valid=validReply(reply)
    call.status=reply.invalid?"failed":valid?"complete":"incomplete"
    return valid?reply:undefined
  }

  if(checks){
    const parameters:NonNullable<ClaudeEvidence["parameters"]>={}
    result.parameters=parameters
    for(const key of claudeParameters){
      await record(key,async call=>{
        parameters[key]="unknown"
        let observation:ClaudeResponse="unknown"
        const forced=key==="forcedTool"
        const prompt=forced?"Call "+functionName+" with sample A.":"Reply only OK."
        try{
          const reply=await send(call,prompt,{claudeParameter:key,maxOutputTokens:16,tool:forced?{step:"call"}:undefined,
            onParameterError:message=>{observation=claudeParameterError(key,rules.model,message)}})
          if(!reply)return
          if(reply.model&&claudeHiReference(reply.model)?.model!==rules.model)return
          if(forced){
            const tool=reply.toolCall
            if(tool?.name===functionName&&typeof tool.id==="string"&&/^[!-~]{1,256}$/.test(tool.id)&&
              tool.args&&typeof tool.args==="object"&&"sample" in tool.args&&tool.args.sample==="A")parameters[key]="accepted"
          }else if(/^OK[.!]?$/i.test(reply.text.trim()))parameters[key]="accepted"
        }catch(error){
          if(!(error instanceof ProbeFailure)||error.stopsRun||![400,422].includes(Number(error.code))||observation==="unknown")throw error
          call.status="complete"
          call.parameterRejected=true
          call.usage=error.usage
          parameters[key]=observation
        }
      })
    }
    const output:NonNullable<ClaudeEvidence["output"]>={reference:rules.output}
    result.output=output
    await record("metadata",async call=>{
      const declared=await metadata()
      if(declared!==undefined)output.declared=declared
      call.status="complete"
    })
  }
  if(knowledge){
    const results:ClaudeKnowledgeResult[]=[]
    result.knowledge={reference:rules.knowledge,results}
    for(const event of events)await record("knowledge",async call=>{
      const answer:ClaudeKnowledgeResult={date:event.date,state:"unknown"}
      results.push(answer)
      const reply=await send(call,event.question+" C. 只知道日程，不知道结果 D. 不知道。请勿联网或猜测，只回答一个选项字母。",{maxOutputTokens:128})
      if(!reply||reply.model&&claudeHiReference(reply.model)?.model!==rules.model)return
      const letter=reply.text.trim().toUpperCase()
      if(letter==="A"||letter==="B")answer.state=letter===event.correct?"correct":"incorrect"
    })
  }
  const observations=Object.values(result.parameters??{})
  const limits=result.output
  const difference=observations.includes("otherModel")||limits?.declared!==undefined&&limits.declared!==limits.reference
  const matched=observations.every(value=>value==="unsupported")&&(!limits||limits.declared===limits.reference)&&
    (!result.knowledge||result.knowledge.results.every(row=>row.state==="correct"))
  stage.status=difference?"warning":matched?"passed":"insufficient"
  stage.finishedAt=Date.now()
  e.finishedAt=stage.finishedAt
  e.durationMs=Math.max(1,stage.finishedAt-last.startedAt)
  e.usage=summarizeCalls(calls)
  const completed=emit(true)
  e.requestCount=completed.requestCount
  e.requestTotal=completed.total
  return completed
}
