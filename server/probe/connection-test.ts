import type {FastifyInstance} from "fastify"
import {z} from "zod"
import {baseAddress} from "../../src/endpoint.ts"
import {rate} from "../auth.ts"
import type {Database} from "../database.ts"
import {requireMember,requireOwner} from "../members.ts"
import {AppError,checkScope,ephemeralToken} from "../validation.ts"
import {lookupGrant,matchesTarget,requireMerchantGrant,running,unseal} from "./consent.ts"
import {probeFailureText} from "./failure.ts"
import {allowedRoute,grantRoute,probeClient,ProbeFailure} from "./run.ts"
import {resolveTarget,takeCredentials} from "./service.ts"

const connectionTest=z.union([
  checkScope.extend({destination:z.string().min(1).max(280),token:ephemeralToken,confirmed:z.literal(true)}).strict(),
  z.object({id:z.uuid(),tokenRevision:z.number().int().positive(),confirmed:z.literal(true)}).strict()
])

// One fixed message. Never store a draft key, return the upstream body, or
// include a connection test in monitoring samples, reports or rankings.
export function registerConnectionTest(app:FastifyInstance,db:Database,env:NodeJS.ProcessEnv){
  app.post("/api/v1/account/grants/test",{onRequest:app.csrfProtection,config:rate(10),bodyLimit:8192},async(req,reply)=>{
    reply.header("Cache-Control","private, no-store")
    const input=takeCredentials(req,connectionTest)
    const controller=new AbortController()
    const signal=AbortSignal.any([controller.signal,AbortSignal.timeout(30000)])
    let decrypted:Buffer|undefined
    try{
      const {target,stored}=await db.transaction(async tx=>{
        const owner=await requireMember(tx,req)
        if("token" in input){
          await requireOwner(tx,owner.member_id,input.service)
          const target=await resolveTarget(tx,input,false)
          if(target.provider.access!==input.destination)throw new AppError(409,"目标接口发生变化，请重新核对")
          return {target}
        }
        const grant=await lookupGrant(tx,"s.grant_id=? AND s.revoked_at IS NULL AND s.agreed_at IS NOT NULL",[input.id])
        await requireMerchantGrant(tx,owner.member_id,grant)
        if(grant.tokenRevision!==input.tokenRevision)throw new AppError(409,"授权已更新，请刷新后重试。")
        const target=await resolveTarget(tx,grant,false)
        if(!matchesTarget(grant,target))throw new AppError(409,"目标接口发生变化，请重新核对")
        // A worker that was terminated during a deploy may leave the summary
        // at "检测中". The worker's stale recovery window is eleven minutes,
        // so an older record must remain testable instead of blocking the
        // owner indefinitely. An in-process task is always rejected.
        if(running.has(input.id)||grant.summary==="检测中"&&Number(grant.lastRun)>Date.now()-11*60000)
          throw new AppError(409,"检测正在进行")
        running.set(input.id,controller)
        const [row]=await tx.rows<{ciphertext:string}>("SELECT ciphertext FROM supplier_consent WHERE grant_id=? AND revoked_at IS NULL AND token_revision=?",[input.id,input.tokenRevision])
        if(!row?.ciphertext)throw new AppError(409,"授权已更新，请刷新后重试。")
        return {target,stored:{grant,ciphertext:row.ciphertext}}
      })
      const transport=grantRoute(target,env,"merchant")
      if(target.provider.simulated&&env.DATA_MODE==="live"||!baseAddress(target.provider.access,target.group.protocol)||!allowedRoute(target,transport))
        throw new AppError(409,"授权目标已变化或采样未开放")
      if(stored)decrypted=unseal(stored.ciphertext,stored.grant,env)
      const start=performance.now()
      const ask=await probeClient(target,"token" in input?input.token:decrypted!.toString(),transport,signal)
      const response=await ask("hi")
      if(controller.signal.aborted)throw new AppError(409,"授权已撤回")
      const ok=!!response.text.trim()&&response.complete&&response.ended&&!response.invalid
      return {ok,elapsedMs:Math.round(performance.now()-start),reason:ok?undefined:probeFailureText({code:200})}
    }catch(err){
      if(controller.signal.aborted)throw new AppError(409,"授权已撤回")
      if(err instanceof ProbeFailure)return {ok:false,reason:probeFailureText(err)}
      if(signal.aborted)return {ok:false,reason:probeFailureText({code:"timeout"})}
      if(err instanceof AppError&&err.statusCode===502)return {ok:false,reason:probeFailureText({code:"timeout",reason:"dns"})}
      throw err
    }finally{
      controller.abort()
      if("token" in input)input.token=""
      else if(running.get(input.id)===controller)running.delete(input.id)
      decrypted?.fill(0)
    }
  })
}
