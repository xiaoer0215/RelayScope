import {randomUUID} from "node:crypto"
import {z} from "zod"
import type {FastifyInstance} from "fastify"
import {captureMessages as messages,type CaptureJob,type CaptureState} from "../../src/capture-types.ts"
import {baseAddress} from "../../src/endpoint.ts"
import {canonicalModel} from "../../src/chanshui-family.ts"
import {referenceMatches} from "../../src/fingerprint-types.ts"
import {parseNumericReply,rankNumbers} from "../../src/chanshui-numeric.ts"
import {replaySignals} from "../../src/chanshui-replay.ts"
import {validateSamples} from "../../src/identity-samples.ts"
import {operator,rate} from "../auth.ts"
import type {Database} from "../database.ts"
import {recordChange} from "../repository.ts"
import {AppError,ephemeralToken} from "../validation.ts"
import {orderedPool} from "../probe/batch.ts"
import {singleUseClient,ProbeFailure} from "../probe/transport.ts"
import {numericChallenges} from "./challenges.ts"
import {activateBank,activeVersion,saveBank} from "./repository.ts"
import {captureIdentity,type FingerprintBank,type StoredBank} from "./schema.ts"
import {captureSummaries,changeCapture,checkCapture} from "./capture-bank.ts"

const revision=z.number().int().positive()
const startInput=captureIdentity.extend({
  revision,authorized:z.literal(true),token:ephemeralToken,address:z.string().trim().min(1).max(280),
  aliases:captureIdentity.shape.aliases.max(20),train:z.number().int().min(30).max(40).default(36),
  holdout:z.union([z.literal(9),z.literal(12)]).default(12),concurrency:z.number().int().min(1).max(4).default(3),
  timeoutSeconds:z.number().int().min(10).max(300).default(90)
})
const jobInput=z.object({jobId:z.uuid()}).strict()
type Session={job:CaptureJob,controller:AbortController,candidate?:StoredBank,task?:Promise<void>,publishing?:boolean}
type Sample=ReturnType<typeof parseNumericReply>&{requested:number}
const maxAge=60*60*1000

function failureMessage(cause:unknown){
  if(cause instanceof ProbeFailure){
    if(cause.code===401||cause.code===403)return messages.auth
    if(cause.stopsRun)return messages.limited
    if(cause.code==="timeout")return messages.timeout
  }
  if(cause instanceof AppError&&Object.values(messages).some(value=>value===cause.message))return cause.message
  return cause instanceof AppError?messages.response:messages.failure
}

async function collect(session:Session,bank:FingerprintBank,input:z.infer<typeof startInput>){
  const {job,controller}=session
  const deadline=AbortSignal.timeout(maxAge),signal=AbortSignal.any([controller.signal,deadline])
  let failure:string|undefined
  // Do not wait for another lane's timeout after a fatal upstream response.
  // Preserve the original sanitized failure when the other calls abort.
  function stop(cause:unknown):never{
    if(!signal.aborted){
      failure=failureMessage(cause)
      controller.abort()
    }
    throw cause
  }
  try{
    const ask=await singleUseClient(input.address,job.model,job.protocol,input.token,signal,false,input.timeoutSeconds*1000)
    const prompts=numericChallenges(job.total),seen=new Set<string>()
    let rejected=0
    const sample=async({prompt,count}:typeof prompts[number]):Promise<Sample|undefined>=>{
      signal.throwIfAborted()
      const reply=await ask(prompt,{maxOutputTokens:16384}).finally(()=>{if(!signal.aborted)job.completed++}).catch(stop)
      signal.throwIfAborted()
      if(reply.invalid||reply.truncated||!reply.complete||!reply.ended||reply.modelChanged||reply.text.length>16000||
        reply.model&&!referenceMatches(job,[reply.model])||input.token.length>=8&&reply.text.includes(input.token))
        return
      const row={...parseNumericReply(reply.text),requested:count}
      const [check]=validateSamples([row],bank.numeric.minimum_valid_numbers)
      const key=row.numbers.slice(0,100).join(",")
      if(check.issue||check.warning||row.numbers.length>512||seen.has(key)||replaySignals([row]).length)return
      seen.add(key)
      return row
    }
    // Dispatch training first. If it cannot reach 30 usable replies, do not
    // spend the remaining budget on a validation that can never succeed.
    const training=await orderedPool(prompts.slice(0,job.train),input.concurrency,async challenge=>{
      const row=await sample(challenge)
      if(row)job.trainUsable++
      else if(++rejected>job.train-30)stop(new AppError(422,messages.training))
      return row
    })
    signal.throwIfAborted()
    const {id,label,aliases,model,protocol}=job
    const samples=training.flatMap(row=>row?[row.numbers]:[])
    const candidate=changeCapture(bank,id,{id,label,aliases,model,protocol,samples,capturedAt:Date.now()})
    job.status="validating"
    const holdout=await orderedPool(prompts.slice(job.train),input.concurrency,async challenge=>{
      const row=await sample(challenge)
      if(!row)stop(new AppError(422,messages.holdout))
      job.holdoutUsable++
      return row
    })
    signal.throwIfAborted()
    for(let i=0;i<holdout.length;i+=3){
      const group=holdout.slice(i,i+3)
      const [top]=rankNumbers(group.map(row=>row.numbers),candidate.numeric).candidates
      job.groups.push({group:i/3+1,topModel:top.id,weight:top.weight,passed:top.id===job.id&&!replaySignals(group).length})
    }
    if(job.groups.some(group=>!group.passed))throw new AppError(422,messages.mismatch)
    session.candidate=candidate
    job.status="ready"
  }catch(cause){
    if(job.status!=="cancelled"){
      job.status="failed"
      job.error=deadline.aborted?messages.timeout:failure??failureMessage(cause)
    }
  }finally{
    input.token=""
    controller.abort()
    job.finishedAt??=Date.now()
  }
}

function cancel(session:Session){
  session.job.status="cancelled"
  session.job.finishedAt=Date.now()
  session.candidate=undefined
  session.controller.abort()
}

export function registerCapture(app:FastifyInstance,db:Database){
  const path="/api/v1/ops/fingerprints/capture"
  let current:Session|undefined,starting=false,expiry:NodeJS.Timeout|undefined
  function active(){
    if(current?.job.finishedAt&&!current.publishing&&Date.now()-current.job.finishedAt>=maxAge)current=undefined
    return current
  }
  function find(jobId:string){
    const session=active()
    if(!session||session.job.jobId!==jobId)throw new AppError(404,messages.missing)
    if(session.publishing)throw new AppError(409,messages.pending)
    return session
  }
  app.addHook("onClose",async()=>{
    if(current){cancel(current);await current.task}
    clearTimeout(expiry)
  })
  app.get(path,{config:rate(120)},async req=>{
    operator(req)
    const {bank,revision}=await activeVersion(db)
    return {activeId:bank.id,revision,items:captureSummaries(bank),job:active()?.job} satisfies CaptureState
  })
  app.post(path,{onRequest:app.csrfProtection,config:rate(10),bodyLimit:16384},async req=>{
    const actor=operator(req),parsed=startInput.safeParse(req.body)
    if(req.body&&typeof req.body==="object")delete (req.body as {token?:string}).token
    if(!parsed.success)throw new AppError(400,messages.invalid)
    const input=parsed.data
    const {id,label,model,protocol,revision,train,holdout}=input
    if(!baseAddress(input.address,protocol)||![id,model,...input.aliases].every(canonicalModel)||
      [id,label,model,...input.aliases].some(value=>value===input.token||input.token.length>=8&&value.includes(input.token)))
      throw new AppError(400,messages.invalid)
    if(starting||["running","validating","ready"].includes(active()?.job.status??""))throw new AppError(409,messages.pending)
    starting=true
    try{
      const aliases=[...new Set(input.aliases.filter(alias=>alias!==id))]
      if(!referenceMatches({id,aliases},[model]))aliases.push(model)
      const job:CaptureJob={jobId:randomUUID(),status:"running",revision,id,label,model,protocol,aliases,train,holdout,
        completed:0,total:train+holdout,trainUsable:0,holdoutUsable:0,startedAt:Date.now(),groups:[]}
      const bank=await db.transaction(async tx=>{
        const version=await activeVersion(tx)
        if(version.revision!==revision)throw new AppError(409,messages.changed)
        checkCapture(version.bank,job)
        await recordChange(tx,actor,"开始采集数值参考",id,protocol+" · "+train+" + "+holdout+" · "+job.jobId)
        return version.bank
      })
      const session:Session={job,controller:new AbortController()}
      current=session
      clearTimeout(expiry)
      session.task=collect(session,bank,input).then(()=>{
        if(current!==session)return
        expiry=setTimeout(()=>{if(current===session&&!session.publishing)current=undefined},maxAge).unref()
      })
      return structuredClone(job)
    }finally{starting=false}
  })
  const mutation={onRequest:app.csrfProtection,config:rate(15),bodyLimit:1024}
  app.post(path+"/cancel",mutation,async req=>{
    const actor=operator(req),session=find(jobInput.parse(req.body).jobId)
    if(session.job.status==="cancelled")return session.job
    if(!["running","validating","ready"].includes(session.job.status))throw new AppError(409,messages.unavailable)
    cancel(session)
    await recordChange(db,actor,"取消采集数值参考",session.job.id,session.job.jobId)
    return session.job
  })
  app.post(path+"/publish",mutation,async req=>{
    const actor=operator(req),input=jobInput.extend({revision}).parse(req.body)
    const session=find(input.jobId),{job,candidate}=session
    if(job.status!=="ready"||!candidate)throw new AppError(409,messages.unavailable)
    if(input.revision!==job.revision)throw new AppError(409,messages.changed)
    session.publishing=true
    try{
      const index=await db.transaction(async tx=>activateBank(tx,await saveBank(tx,candidate),job.revision,actor,"发布自采数值参考",
        job.id+" · "+job.trainUsable+" + "+job.holdoutUsable+" · "+job.jobId))
      session.candidate=undefined
      job.status="published"
      return index
    }finally{session.publishing=false}
  })
  app.post(path+"/remove",mutation,async req=>{
    const actor=operator(req),input=z.object({id:captureIdentity.shape.id,revision}).strict().parse(req.body)
    return db.transaction(async tx=>{
      const version=await activeVersion(tx)
      if(version.revision!==input.revision)throw new AppError(409,messages.changed)
      const next=await saveBank(tx,changeCapture(version.bank,input.id))
      return activateBank(tx,next,input.revision,actor,"移除自采数值参考",input.id)
    })
  })
}
