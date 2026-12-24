import type {DetectorId,TokenUsage} from "./detection.ts"
import type {Protocol} from "./data.ts"

// Messages requires max_tokens. Other drawing APIs use their own model defaults.
export const drawingTokenLimit=(protocol:Protocol)=>protocol==="anthropic"?16384:undefined
export type CallUsage={stage:DetectorId|"behavior"|"vision"|"cache"|"web"|"pelican"|"tools"|"injection"|"claude",protocol:Protocol,status:"complete"|"incomplete"|"failed",limit?:number,usage?:TokenUsage,
  claudeCheck?:import("./chanshui-claude.ts").ClaudeParameter|"metadata"|"knowledge",parameterRejected?:true}
export type UsageSummary=TokenUsage&{reportedRequests:number,totalRequests:number,completeRequests?:number,inconsistent?:number}
export type ToolEvidence={
  state:"passed"|"invalid"|"unavailable"|"incomplete",requests:number,
  name?:boolean,arguments?:boolean,identifier?:boolean,returned?:boolean
}
export type DrawingResult={assessment?:import("./pelican-review.ts").DrawingAssessment,review?:import('./pelican-review.ts').DrawingReview,failure?:"timeout"|"connection"|"truncated"|"upstream",state:"ready"|"invalid"|"failed",durationMs:number,png?:string,svg?:string,animated?:boolean,call?:CallUsage,version?:string,modelName?:string,testedAt?:number,expiresAt?:number}
export type ControlReading={tokens:number,bytes:number}
export type PrefixReading={state:"insufficient"|"varying"|"elevated"|"normal",count:number,low?:number,high?:number,excess?:number}

export function outputExceedsLimit(call?:CallUsage){
  return call?.limit!==undefined&&call.usage?.outputTokens!==undefined&&call.usage.outputTokens>call.limit
}

// Anthropic reports cache reads and writes separately. OpenAI includes cached
// input and reasoning in the respective subtotals. Gemini splits thoughts out.
export function measuredTokens(protocol:Protocol,usage?:TokenUsage){
  if(usage?.inputTokens===undefined)return
  return protocol==="anthropic"?usage.inputTokens+(usage.cacheReadTokens??0)+(usage.cacheWriteTokens??0):usage.inputTokens
}
export function missingTokenizerUsage(calls:CallUsage[]|undefined){
  return calls?.filter(call=>{
    if(call.stage!=="tokenizer")return false
    const value=measuredTokens(call.protocol,call.usage)
    return call.status==="failed"||value===undefined||!Number.isSafeInteger(value)||value<1||value>0x7fffffff
  }).length??0
}
function sumParts(protocol:Protocol,usage:TokenUsage){
  const input=measuredTokens(protocol,usage)
  if(input===undefined||usage.outputTokens===undefined)return
  return input+usage.outputTokens+(protocol==="google"?usage.reasoningTokens??0:0)
}
export function completeUsage(protocol:Protocol,usage:TokenUsage){
  return {...usage,totalTokens:usage.totalTokens??sumParts(protocol,usage)}
}
export function correctedUsage(protocol:Protocol,usage?:UsageSummary):UsageSummary|undefined{
  if(!usage||usage.completeRequests!==undefined)return usage
  const input=usage.inputTokens,output=usage.outputTokens
  if(input===undefined||output===undefined)return usage
  // Old readers synthesized a total from just two components. Never add to
  // a provider total that already contains cache writes, reads or thoughts.
  if(usage.totalTokens!==undefined&&usage.totalTokens!==input+output)return usage
  return {...usage,totalTokens:sumParts(protocol,usage)}
}
export function summarizeCalls(calls:CallUsage[]):UsageSummary|undefined{
  // Model metadata and explicit parameter validation errors count toward
  // the request cap, but do not represent missing generation telemetry.
  const result:UsageSummary={reportedRequests:0,totalRequests:0,completeRequests:0,inconsistent:0}
  for(const {protocol,usage,claudeCheck,parameterRejected} of calls){
    if(!usage&&(claudeCheck==="metadata"||parameterRejected))continue
    result.totalRequests++
    if(!usage)continue
    const row=completeUsage(protocol,usage)
    result.reportedRequests++
    if(row.totalTokens!==undefined)result.completeRequests!++
    const computed=sumParts(protocol,usage)
    if(usage.totalTokens!==undefined&&computed!==undefined&&usage.totalTokens!==computed)result.inconsistent!++
    for(const key of ["inputTokens","outputTokens","reasoningTokens","cacheReadTokens","cacheWriteTokens","totalTokens"] as const){
      const value=row[key]
      if(value!==undefined&&Number.isSafeInteger(value)&&value>=0&&value<=4000000000)result[key]=(result[key]??0)+value
    }
  }
  return result.reportedRequests?result:undefined
}

// Reuse short, independent, tool-free probe prompts. Reserve their entire
// UTF-8 byte length plus generous protocol overhead before flagging excess.
// No prompt, account data, or response content is retained.
export function prefixReading(readings:ControlReading[]):PrefixReading{
  const count=readings.length
  if(count<3)return {state:"insufficient",count}
  const low=Math.min(...readings.map(row=>row.tokens)),high=Math.max(...readings.map(row=>row.tokens))
  const floor=Math.min(...readings.map(row=>row.tokens-row.bytes-64))
  const spread=Math.max(...readings.map(row=>row.bytes))
  if(high-low>spread+128)return {state:"varying",count,low,high}
  if(floor>=128)return {state:"elevated",count,low,high,excess:floor}
  return {state:"normal",count,low,high}
}
