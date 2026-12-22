import {z} from "zod"
import {normalizeWebsite} from "../../src/sample-series.ts"
import type {FastifyInstance} from "fastify"
import {rate} from "../auth.ts"
import type {Database,Executor} from "../database.ts"
import {AppError,hostname,serviceId} from "../validation.ts"
import {configuration,slotOf} from "../repository.ts"
import {websiteStatus} from "./website.ts"
import {writeSample} from "./service.ts"
import type {WebReading} from "../../src/contracts.ts"

export const websiteRetryDelay=15*60000

async function recentResult(tx:Executor,service:string,line:string,now:number){
  const from=slotOf(now-3600000)
  const [sample]=await tx.rows<{measured_at:number,payload:string}>(
    "SELECT m.measured_at,m.payload FROM measurements m LEFT JOIN target_history h ON h.service_id=m.service_id AND h.group_id='' AND h.model_id='' WHERE m.line_id=? AND m.measured_at>=? AND m.service_id=? AND m.group_id='' AND m.model_id='' AND (h.valid_from IS NULL OR m.measured_at>=h.valid_from) ORDER BY m.measured_at DESC LIMIT 1",[line,from,service])
  if(!sample)return
  const result:WebReading={...JSON.parse(sample.payload),time:Number(sample.measured_at)}
  if((result.checkedAt??result.time)>now-3600000)return normalizeWebsite(result)
}

async function approvedSite(tx:Executor,id:string,lock=false){
  const [row]=await tx.rows<{domain:string,profile:string}>("SELECT domain,profile FROM services WHERE active=1 AND service_id=?"+(lock&&tx.driver==="mysql"?" FOR UPDATE":""),[id])
  if(!row||JSON.parse(row.profile).simulated||!hostname.safeParse(row.domain).success)throw new AppError(404,"官网暂未开放检测")
  return row.domain
}

const inFlight=new WeakMap<Database,Map<string,Promise<WebReading|null>>>()

export async function readWebsite(db:Database,service:string,domain:string,signal:AbortSignal,recheck=false){
  const jobs=inFlight.get(db)??new Map<string,Promise<WebReading|null>>()
  inFlight.set(db,jobs)
  const key=service+"/"+domain
  const busy=jobs.get(key)
  if(busy)return busy
  async function check(){
    if(await approvedSite(db,service)!==domain)throw new AppError(409,"官网已变更，请刷新页面")
    const {settings}=await configuration(db)
    const line=settings.lines[0].id
    const now=Date.now()
    const prior=await recentResult(db,service,line,now)
    // Keep the failed measurement. A manual retry uses a later slot and
    // the same stored timestamp across visitors, processes and restarts.
    const revisit=recheck&&prior&&prior.time<slotOf(now)&&(
      prior.status==="down"&&(prior.checkedAt??prior.time)<=now-websiteRetryDelay||
      prior.code==="200"&&!prior.latencyMs)
    if(prior&&!revisit)return prior
    const time=Date.now()
    const result=await websiteStatus(domain,{WEB_PROBE_ORIGINS:"https://"+domain},signal)
    signal.throwIfAborted()
    return db.transaction(async tx=>{
      if(await approvedSite(tx,service,true)!==domain)throw new AppError(409,"官网已变更，请刷新页面")
      const saved=await recentResult(tx,service,line,time)
      if(saved&&(!revisit||saved.time!==prior?.time))return saved
      const [changed]=await tx.rows("SELECT 1 FROM target_history WHERE service_id=? AND group_id='' AND model_id='' AND valid_from>?",[service,slotOf(time)])
      if(changed)throw new AppError(409,"官网刚刚变更，请在下个时段再试")
      await writeSample(tx,{target:"web",service,line,time,checkedAt:time,...result})
      return await recentResult(tx,service,line,time)??null
    })
  }
  const task=check().finally(()=>jobs.delete(key))
  jobs.set(key,task)
  return task
}

export function registerDirectoryWeb(app:FastifyInstance,db:Database,env:NodeJS.ProcessEnv){
  const jobs=new Map<string,Promise<WebReading|null>>()
  const closing=new AbortController()
  const cooldown=new Map<string,number>()
  app.addHook("onClose",async()=>{closing.abort();await Promise.allSettled(jobs.values())})
  app.post("/api/v1/web-status",{onRequest:app.csrfProtection,config:rate(40),bodyLimit:256},async req=>{
    const {service,recheck}=z.object({service:serviceId,recheck:z.boolean().optional()}).strict().parse(req.body)
    if(env.DIRECTORY_WEB_CHECKS!=="1"||env.DATA_MODE!=="live")return null
    const domain=await approvedSite(db,service)
    const key=service+"/"+domain
    const existing=jobs.get(key)
    if(existing)return existing
    if(jobs.size>=5)throw new AppError(429,"正在检查其他官网，请稍后再试")
    async function refresh(){
      if((cooldown.get(key)??0)>Date.now())throw new AppError(429,"请稍后重试官网检测")
      try{return await readWebsite(db,service,domain,closing.signal,recheck)}
      catch(error){
        cooldown.set(key,Date.now()+30000)
        for(const [id,until] of cooldown)if(until<=Date.now())cooldown.delete(id)
        throw error
      }
    }
    const pending=refresh().finally(()=>jobs.delete(key))
    jobs.set(key,pending)
    return pending
  })
}
