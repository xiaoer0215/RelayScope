import type {Protocol} from "../../src/data.ts"
import type {DetectorProgress,VerificationProgress} from "../../src/endpoint.ts"
import type {CallUsage} from "../../src/usage.ts"
import {runChannel,type ChannelOutput} from "./channel.ts"
import {channelOptions,injectionBudget,sectionNames} from "../../src/chanshui-score.ts"
import {ProbeFailure,type Ask} from "./transport.ts"
import type {requestSlots} from "./batch.ts"
import type {ClaudeUsageReference} from "../../src/chanshui-claude.ts"

export type ConcurrentChecks={alias:string,injection:boolean,tools:boolean,web?:boolean,vision?:boolean,cache?:boolean,conversation?:boolean,concurrency?:number,usageReference?:ClaudeUsageReference|null}
export type ChannelEvidence=ChannelOutput

// Each check is sequential within its own lane. Only record a request once it
// actually has a slot, so cancelled queue entries never appear as paid calls.
export function parallelChannel(plan:ConcurrentChecks,protocol:Protocol,ask:Ask,signal:AbortSignal,
    schedule:ReturnType<typeof requestSlots>,calls:CallUsage[],startedAt:number,emit:()=>void){
  const rows:DetectorProgress[]=[]
  const state:ChannelEvidence={protocol}
  const work:Array<()=>Promise<void>>=[]
  for(const key of ["injection","tools","vision","web","cache"] as const){
    if(!plan[key])continue
    const selected=channelOptions(plan.alias,protocol,{injection:false,tools:false,cache:false,vision:false,web:false,native:false,[key]:true})
    if(!selected[key])continue
    const row:DetectorProgress={id:key,label:key==="cache"&&plan.conversation?"多轮对话与缓存":sectionNames[key],status:"waiting",completed:0,
      total:key==="tools"?2:key==="cache"?6:key==="injection"?injectionBudget(plan.alias,protocol):1}
    rows.push(row)
    const send:Ask=async(prompt,options)=>{
      const output=await schedule(async()=>{
        signal.throwIfAborted()
        row.status="running"
        row.startedAt??=Date.now()
        const entry:CallUsage={stage:key,protocol,limit:typeof options==="number"?options:options?.maxOutputTokens,status:"incomplete"}
        calls.push(entry)
        emit()
        try{
          const reply=await ask(prompt,options)
          entry.usage=reply.usage
          const complete=reply.complete&&reply.ended!==false&&(key!=="cache"||!!reply.text?.trim())
          entry.status=reply.invalid?"failed":complete?"complete":"incomplete"
          return reply
        }catch(error){
          if(error instanceof ProbeFailure){
            entry.status=signal.aborted?"incomplete":"failed"
            entry.usage=error.usage
            // A recoverable error belongs to this check. Throwing it inside
            // the scheduler would close admission for all the other checks.
            if(!signal.aborted&&!error.stopsRun)return error
          }
          throw error
        }finally{
          row.completed++
          emit()
        }
      })
      if(output instanceof ProbeFailure)throw output
      return output
    }
    work.push(async()=>{
      const start:VerificationProgress={status:"running",percent:0,completed:0,total:0,requestCount:0,requestTotal:0,startedAt,protocol,detectors:[]}
      const done=await runChannel(selected,send,plan.alias,signal,state,start,undefined,false,plan.conversation,plan.usageReference)
      const result=done.detectors[0]
      Object.assign(row,{...result,startedAt:row.startedAt,total:row.completed})
      emit()
    })
  }
  return {work,rows,state}
}
