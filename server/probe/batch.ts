import {ProbeFailure} from "./transport.ts"
import type {Evidence} from "../../src/verification.ts"

// A stop at a batch boundary never leaves chargeable work in the background.
export async function runBatch<T>(items:T[],work:(item:T)=>Promise<void>){
  const results=await Promise.allSettled(items.map(work))
  const failure=results.find(r=>r.status==="rejected")
  if(failure)throw failure.reason
}

// All lanes of one personal check share the same FIFO. A fatal failure closes
// admission before releasing its slot. Already sent requests still settle.
export function requestSlots(limit:number){
  const waiting:Array<()=>void>=[]
  let active=0,stopped=false,cause:unknown
  return async function schedule<T>(work:()=>Promise<T>):Promise<T>{
    if(stopped)throw cause
    if(active<limit)active++
    else await new Promise<void>(resolve=>waiting.push(resolve))
    try{
      if(stopped)throw cause
      return await work()
    }catch(error){
      if(!stopped){stopped=true;cause=error}
      throw error
    }finally{
      const next=waiting.shift()
      if(next)next()
      else active--
    }
  }
}

// Keep independent calls moving when one reply is slow. After any fatal
// response, drain only the already-started calls before returning to the job.
export async function orderedPool<T,R>(items:T[],limit:number,work:(item:T)=>Promise<R>){
  const results:R[]=[]
  let next=0,stopped=false
  await runBatch(Array.from({length:Math.min(limit,items.length)}),async()=>{
    while(!stopped&&next<items.length){
      const index=next++
      try{results[index]=await work(items[index])}
      catch(error){stopped=true;throw error}
    }
  })
  return results
}

export function interruption(signal?:AbortSignal,error?:unknown):Evidence["partial"]{
  if(signal?.aborted){
    if(signal.reason==="finish")return "requested"
    if(signal.reason?.name==="TimeoutError")return "deadline"
    return
  }
  if(error instanceof ProbeFailure&&error.stopsRun)return "upstream"
}
