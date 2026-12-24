import {recordProbeHeat} from "../heat.ts"
import {apiFailures,slowWebsiteMs,verySlowWebsiteMs} from "../../src/sample-series.ts"
import type {Database} from "../database.ts"
import {activeBank} from "../fingerprint/repository.ts"
import {webAllowed,websiteStatus} from "./website.ts"
import {AppError,measurementInput} from "../validation.ts"
import {getPolicy,nextTick} from "./schedule.ts"
import {recordChange,saveCheck,slotOf} from "../repository.ts"
import {allowedRoute,grantRoute,probeClient,ProbeFailure,type TargetRoute} from "./run.ts"
import {lookupGrant,matchesTarget,requireMerchantGrant,running,unseal} from "./consent.ts"
import {resolveTarget,verify,writeSample} from "./service.ts"
import type {Evidence} from "../../src/verification.ts"

const day=24*3600000
async function connectivity(target:TargetRoute,env:NodeJS.ProcessEnv,token:string|undefined,signal:AbortSignal){
  if(!token)throw new AppError(503,"缺少有效的托管令牌")
  try{
    const ask=await probeClient(target,token,env,signal)
    const response=await ask("仅输出从 1 到 15 的整数，以空格分隔。")
    return {code:200,nonempty:!!response.text&&response.complete&&response.ended&&!response.invalid}
  }catch(error){
    if(signal.aborted)throw error
    if(error instanceof ProbeFailure)return {code:error.code,nonempty:false,reason:error.reason}
    if(error instanceof AppError&&error.statusCode===502)return {code:"timeout" as const,nonempty:false,reason:"dns" as const}
    throw error
  }
}
export async function executeGrant(db:Database,env:NodeJS.ProcessEnv,id:string,actor="定时采样",member?:string){
  const start=Date.now()
  if(running.has(id))throw new AppError(409,"检测正在进行")
  const controller=new AbortController()
  const signal=AbortSignal.any([controller.signal,AbortSignal.timeout(600000)])
  running.set(id,controller)
  let decrypted:Buffer|undefined
  let claimedRevision:number|undefined
  try{
    const {grant,route,encrypted,runSuite,transport,planned}=await db.transaction(async tx=>{
      const {hours}=await getPolicy(tx,true)
      const grant=await lookupGrant(tx,"s.grant_id=? AND s.revoked_at IS NULL AND s.agreed_at IS NOT NULL",[id])
      if(grant.source==="merchant"||member!==undefined)await requireMerchantGrant(tx,member,grant)
      const route=await resolveTarget(tx,grant,false)
      if(route.provider.simulated&&env.DATA_MODE==="live")throw new AppError(403,"样例授权不能用于实际探测")
      const transport=grantRoute(route,env,grant.source)
      if(!matchesTarget(grant,route)||!allowedRoute(route,transport))throw new AppError(403,"授权目标已变化或采样未开放")
      const first=grant.firstRun??start
      const next=nextTick(first,start,hours)
      const changed=await tx.run("UPDATE supplier_consent SET next_run=?,summary=? WHERE grant_id=? AND revoked_at IS NULL AND next_run<=? AND token_revision=?",[next,"检测中",id,start,grant.tokenRevision])
      if(!changed)throw new AppError(409,"本轮已执行，每 "+hours+" 小时最多一次")
      await tx.run("UPDATE probe_schedule SET first_run=COALESCE(first_run,?),last_run=? WHERE grant_id=?",[start,start,id])
      const [row]=await tx.rows("SELECT ciphertext FROM supplier_consent WHERE grant_id=?",[id])
      const runSuite=grant.suiteEnabled&&route.suite.enabled&&(grant.repeatSuite||Number(grant.nextSuite)<=start)
      if(runSuite)await tx.run("UPDATE grant_access SET next_suite=? WHERE grant_id=?",[grant.repeatSuite?next:start+day,id])
      const planned=next-hours*3600000
      return {grant,route,runSuite,transport,encrypted:row.ciphertext,planned}
    })
    claimedRevision=grant.tokenRevision
    if(!encrypted)throw new AppError(503,"未找到加密托管令牌，请重新授权")
    decrypted=unseal(String(encrypted),grant,env)
    const scope={service:grant.service,model:grant.model,group:grant.group,line:grant.line}
    const [result,website]=await Promise.all([
      connectivity(route,transport,decrypted?.toString(),signal),
      grant.website&&env.DIRECTORY_WEB_CHECKS!=="1"&&webAllowed(grant.website,env)?websiteStatus(grant.website,env,signal).catch(error=>{
        if(error instanceof AppError&&error.statusCode===400)return null
        throw error
      }):null
    ])
    const time=slotOf(start-planned<300000?planned:start)
    const measurement=measurementInput.parse({...scope,target:"api",time,code:result.code,nonempty:result.nonempty})
    let evidence:Evidence|undefined
    let skipped:string|undefined
    if(runSuite&&result.nonempty&&!signal.aborted){
      // A model may have changed after consent. Keep the connectivity result
      // and explain an unavailable plan without sending any verification calls.
      try{
        const bank=grant.preset==="quick"?undefined:await activeBank(db)
        evidence=await verify(route,transport,decrypted.toString(),signal,bank,grant.preset)
      }catch(err){
        if(!(err instanceof AppError))throw err
        if(err.statusCode===409)skipped=err.message
      }
    }
    const webSummary=grant.website&&env.DIRECTORY_WEB_CHECKS!=="1"?" · "+(!website?"官网未获准采样":
      website.code==="timeout"||Number(website.latencyMs)>=verySlowWebsiteMs?"官网请求超时":
      !website.nonempty?"官网异常 "+website.code:Number(website.latencyMs)>=slowWebsiteMs?"官网响应较慢":"官网正常"):""
    const failure=result.reason==="dns"?"无法解析接口域名":result.reason?
      (result.reason==="capacity"&&typeof result.code==="number"?"HTTP "+result.code+" · ":"")+apiFailures[result.reason][2]:
      result.code===502?"HTTP 502 · 上游网关错误":result.code===200?"回复为空或不完整":result.code==="timeout"?"连接超时":result.code===401?"401 · 令牌无效":result.code===403?"403 · 访问被拒绝":result.code===429?"429 · 受到限流":result.code
    const suiteSummary=runSuite?(evidence?" · 已验真":skipped?" · 验真未完成 · "+skipped:result.nonempty?" · 验真未完成":" · API 探测失败，未启动自动验真"):grant.suiteEnabled&&!route.suite.enabled?" · 验真方案已停用":""
    const summary=(result.nonempty?"API 正常返回":"API 异常 · "+failure)+webSummary+suiteSummary
    return await db.transaction(async tx=>{
      if(controller.signal.aborted)throw new AppError(409,"授权已撤回")
      const ok=await tx.run("UPDATE supplier_consent SET summary=? WHERE grant_id=? AND revoked_at IS NULL AND token_revision=? AND EXISTS (SELECT 1 FROM probe_schedule p WHERE p.grant_id=? AND p.last_run=?)",[summary,id,grant.tokenRevision,id,start])
      if(!ok)throw new AppError(409,"授权已撤回或过期")
      const check=evidence?await saveCheck(tx,scope,evidence,start,"supplier",actor):null
      await writeSample(tx,{...measurement,code:result.reason??measurement.code,probe:{source:grant.source,reportId:check,startedAt:start}})
      if(website)await writeSample(tx,{target:"web",line:scope.line,service:scope.service,time,...website})
      if(check){
        await tx.run("UPDATE probe_schedule SET report_id=? WHERE grant_id=?",[check,id])
        if(grant.source==="merchant"||grant.source==="supplier")await recordProbeHeat(tx,scope.service,check,start)
      }
      await recordChange(tx,actor,"供应商主动探测",id,summary)
      return {summary,check}
    })
  }catch(error){
    if(claimedRevision!==undefined){
      const reason=error instanceof AppError?error.message:"未完成，请核对接入地址和托管配置"
      await db.run("UPDATE supplier_consent SET summary=? WHERE grant_id=? AND revoked_at IS NULL AND token_revision=? AND EXISTS (SELECT 1 FROM probe_schedule p WHERE p.grant_id=? AND p.last_run=?)",[reason.slice(0,230),id,claimedRevision,id,start])
    }
    if(error instanceof AppError)throw error
    throw new AppError(502,"检测未完成，请核对接入地址和托管配置")
  }finally{
    controller.abort()
    decrypted?.fill(0)
    running.delete(id)
  }
}
// Drain the due queue in bounded batches without scheduling the same grant twice.
export function startWorker(db:Database,env:NodeJS.ProcessEnv){
  const concurrency=Number(env.PROBE_CONCURRENCY??6)
  if(!Number.isInteger(concurrency)||concurrency<1||concurrency>16)throw Error("PROBE_CONCURRENCY 必须是 1～16 的整数")
  let closing=false,current:Promise<void>|undefined
  async function poll(){
    const cutoff=Date.now()
    const size=concurrency*8
    const {hours}=await getPolicy(db)
    const scope=env.PROBE_OPERATOR_ONLY==="1"?" AND p.source_name='operator'":
      env.PROBE_SITE_GRANTS_ONLY==="1"?" AND p.source_name IN ('operator','merchant')":""
    while(!closing){
      const rows=await db.rows<{grant_id:string}>("SELECT s.grant_id FROM supplier_consent s JOIN probe_schedule p ON p.grant_id=s.grant_id WHERE s.next_run<=? AND s.revoked_at IS NULL AND s.agreed_at IS NOT NULL AND s.line_id=?"+scope+" ORDER BY s.next_run,s.grant_id LIMIT "+size,[cutoff,env.PROBE_LINE||"main"])
      let index=0
      async function consume(){
        while(!closing&&index<rows.length){
          const id=rows[index++].grant_id
          if(running.has(id))continue
          try{await executeGrant(db,env,id)}
          catch{
            if(!closing)await db.run("UPDATE supplier_consent SET next_run=?,summary=? WHERE grant_id=? AND revoked_at IS NULL AND next_run<=?",[Date.now()+hours*3600000,"未完成，请核对授权和地址",id,cutoff])
          }
        }
      }
      const batch=await Promise.allSettled(Array.from({length:Math.min(concurrency,rows.length)},consume))
      if(batch.some(result=>result.status==="rejected"))throw Error("采样状态保存失败")
      if(rows.length<size||rows.every(row=>running.has(row.grant_id)))break
    }
  }
  function tick(){
    if(current||closing)return
    current=poll().catch(()=>console.error("采样服务暂时不可用")).finally(()=>{current=undefined})
  }
  const handle=setInterval(tick,5000)
  handle.unref()
  tick()
  return async()=>{
    closing=true
    clearInterval(handle)
    for(const controller of running.values())controller.abort()
    await current
  }
}
