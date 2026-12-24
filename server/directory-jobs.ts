import {z} from "zod"
import type {FastifyInstance} from "fastify"
import type {Database,Executor} from "./database.ts"
import {operator,rate} from "./auth.ts"
import {configuration,recordChange} from "./repository.ts"
import {AppError,hostname,serviceId} from "./validation.ts"
import {refreshProfile} from "./directory-profile.ts"
import {readWebsite} from "./probe/directory-web.ts"
import {serviceNotices} from "./directory-cache.ts"

type Kind="profile"|"web"
type Job={service_id:string,domain:string,job_kind:Kind}
const hour=3600000
const profileInterval=6*hour

// The directory owns the hostname. Only active, non-demo records enter this queue.
export async function scheduleDirectory(db:Database,kind:Kind,actor:string,only?:string,force=false,periodic=false){
  return db.transaction(async tx=>{
    if(tx.driver==="mysql")await tx.rows("SELECT config_id FROM app_config WHERE config_id=1 FOR UPDATE")
    if((await configuration(tx)).mode!=="live")throw new AppError(409,"仅正式模式可用")
    const rows=await tx.rows<{service_id:string,domain:string,profile:string,prior:string,lease_until:number,due_at:number,completed_at:number,last_result:string|null}>(
      "SELECT s.service_id,s.domain,s.profile,j.domain AS prior,j.lease_until,j.due_at,j.completed_at,j.last_result FROM services s LEFT JOIN directory_jobs j ON j.service_id=s.service_id AND j.job_kind=? WHERE s.active=1"+(only?" AND s.service_id=?":""),only?[kind,only]:[kind])
    let added=0
    const now=Date.now()
    for(const row of rows){
      if(JSON.parse(row.profile).simulated||!hostname.safeParse(row.domain).success)continue
      const interval=kind==="profile"&&row.last_result&&JSON.parse(row.last_result).outcome==="failed"?hour:profileInterval
      // A website job never finishes permanently. Repair stopped legacy rows
      // and out-of-range schedules without breaking another worker's lease.
      const needsWebSchedule=kind==="web"&&(!row.due_at||row.due_at>now+hour)
      const profileDue=periodic&&kind==="profile"&&Number(row.completed_at)<=now-interval
      if(!row.prior){
        await tx.run("INSERT INTO directory_jobs(service_id,domain,job_kind,due_at,lease_until) VALUES(?,?,?,?,0)",[row.service_id,row.domain,kind,1])
      }else if(row.domain!==row.prior){
        await tx.run("UPDATE directory_jobs SET domain=?,due_at=1,lease_until=0,last_result=NULL,completed_at=NULL WHERE service_id=? AND job_kind=?",[row.domain,row.service_id,kind])
      }else if((force||needsWebSchedule||profileDue)&&row.lease_until<=now&&(!row.due_at||row.due_at>now)){
        await tx.run("UPDATE directory_jobs SET due_at=1 WHERE service_id=? AND job_kind=? AND lease_until<=?",[row.service_id,kind,now])
      }else continue
      added++
    }
    if(kind==="profile"&&(!periodic||added))await recordChange(tx,actor,"刷新公开资料",only??"目录",String(added))
    return added
  })
}

async function claimJob(db:Database,job:Job,lease:number,now:number){
  const {service_id:id,domain,job_kind:kind}=job
  const count=await db.run("UPDATE directory_jobs SET lease_until=? WHERE service_id=? AND domain=? AND job_kind=? AND due_at>0 AND due_at<=? AND lease_until<=?",[lease,id,domain,kind,now,now])
  if(!count)return false
  const [row]=await db.rows("SELECT profile FROM services WHERE service_id=? AND active=1 AND domain=?",[id,domain])
  if(row&&!JSON.parse(String(row.profile)).simulated)return true
  await db.run("UPDATE directory_jobs SET lease_until=0 WHERE service_id=? AND job_kind=? AND lease_until=?",[id,kind,lease])
  return false
}

export async function runDirectory(db:Database,kind:Kind,signal:AbortSignal,only?:string,recheck=false){
  const now=Date.now()
  const jobs=await db.rows<Job>("SELECT j.service_id,j.domain,j.job_kind FROM directory_jobs j JOIN services s ON s.service_id=j.service_id AND s.active=1 AND s.domain=j.domain WHERE j.job_kind=? AND j.due_at>0 AND j.due_at<=? AND j.lease_until<=?"+(only?" AND j.service_id=?":"")+" ORDER BY j.due_at,j.service_id",only?[kind,now,now,only]:[kind,now,now])
  let next=0,done=0
  const consume=async()=>{
    while(!signal.aborted&&next<jobs.length){
      const job=jobs[next++]
      const {service_id:id,domain}=job
      const started=Date.now()
      const lease=started+90000
      if(!await claimJob(db,job,lease,started))continue
      let result:unknown
      let due=kind==="web"?started+hour:0
      try{
        if(kind==="profile")result=await refreshProfile(db,id,domain,signal)
        else{
          const reading=await readWebsite(db,id,domain,signal,recheck)
          // Manual retries and the worker share the same one-hour cooldown.
          if(reading)due=(reading.checkedAt??reading.time)+hour
          result=reading
        }
      }catch(error){
        if(signal.aborted){await db.run("UPDATE directory_jobs SET lease_until=0 WHERE service_id=? AND job_kind=? AND lease_until=?",[id,kind,lease]);return}
        const reason=error instanceof AppError?error.message:signal.aborted?"cancelled":error instanceof Error&&error.name==="TimeoutError"?"timeout":"unavailable"
        result={outcome:"failed",reason}
        if(reason==="unavailable")console.error("公开资料任务异常",id,kind,error instanceof Error?error.name:"Error")
      }
      const completed=Date.now()
      await db.run("UPDATE directory_jobs SET due_at=?,lease_until=0,completed_at=?,last_result=? WHERE service_id=? AND domain=? AND job_kind=? AND lease_until=?",
        [due,completed,JSON.stringify(result),id,domain,kind,lease])
      done++
    }
  }
  const results=await Promise.allSettled(Array.from({length:Math.min(jobs.length,kind==="web"?5:4)},consume))
  for(const result of results)if(result.status==="rejected")throw result.reason
  return done
}

export async function directoryProgress(tx:Executor){
  const rows=await tx.rows<{service_id:string,domain:string,job_kind:Kind,due_at:number,lease_until:number,completed_at:number,last_result:string}>(
    "SELECT j.* FROM directory_jobs j JOIN services s ON s.service_id=j.service_id AND s.domain=j.domain AND s.active=1 ORDER BY j.completed_at DESC,j.service_id")
  return rows.map(r=>({id:r.service_id,domain:r.domain,kind:r.job_kind,next:Number(r.due_at),busy:Number(r.lease_until)>Date.now(),completed:Number(r.completed_at),result:r.last_result?JSON.parse(r.last_result):null}))
}

export function registerDirectoryJobs(app:FastifyInstance,db:Database,env:NodeJS.ProcessEnv,worker:boolean|"web"){
  const stop=new AbortController()
  const enabled=env.DATA_MODE==="live"
  const web=enabled&&worker!==false&&env.DIRECTORY_WEB_CHECKS==="1"
  let indexed=0,profileIndexed=0
  const running=new Map<Kind,Promise<void>>()
  function launch(kind:Kind){
    if(stop.signal.aborted||running.has(kind))return
    const task=async()=>{
      if(kind==="web"&&(!indexed||Date.now()-indexed>=300000)){
        await scheduleDirectory(db,"web","系统")
        indexed=Date.now()
      }
      if(web&&kind==="profile"&&(!profileIndexed||Date.now()-profileIndexed>=300000)){
        await scheduleDirectory(db,"profile","系统",undefined,false,true)
        profileIndexed=Date.now()
      }
      await runDirectory(db,kind,stop.signal)
    }
    running.set(kind,task().catch(()=>console.error("无法执行目录任务",kind)).finally(()=>running.delete(kind)))
  }
  app.get("/api/v1/services/:id/notices",{config:rate(60)},async req=>{
    const {id}=z.object({id:serviceId}).parse(req.params)
    const result=await serviceNotices(db,id,env.DATA_MODE==="demo")
    return (req.query as {detail?:string}).detail==="1"?result:result.items
  })
  app.get("/api/v1/ops/directory-jobs",async req=>{
    operator(req)
    return directoryProgress(db)
  })
  app.post("/api/v1/ops/directory-jobs",{onRequest:app.csrfProtection,config:rate(8,60000)},async req=>{
    const actor=operator(req)
    const {service}=z.object({service:serviceId.optional()}).strict().parse(req.body)
    const added=await scheduleDirectory(db,"profile",actor,service,true)
    launch("profile")
    return {added}
  })
  if(web||enabled&&worker===true){
    const tick=()=>{
      if(web)launch("web")
      if(worker===true)launch("profile")
    }
    const timer=setInterval(tick,20000)
    timer.unref()
    app.addHook("onReady",async()=>{tick()})
    app.addHook("onClose",async()=>{clearInterval(timer);stop.abort()})
  }
  app.addHook("onClose",async()=>{stop.abort();await Promise.allSettled(running.values())})
}
