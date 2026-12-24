import type {FastifyInstance} from "fastify"
import {z} from "zod"
import type {Database,Executor} from "../database.ts"
import type {ProbePolicy} from "../../src/contracts.ts"
import type {ScheduledPreset} from "../../src/verification-plan.ts"
import {operator,rate} from "../auth.ts"
import {recordChange} from "../repository.ts"
import {AppError} from "../validation.ts"

const input=z.object({hours:z.number().int().min(1).max(168),revision:z.number().int().positive()}).strict()

export async function getPolicy(tx:Executor,lock=false){
  const [policy]=await tx.rows<ProbePolicy>("SELECT interval_hours AS hours,revision FROM probe_policy WHERE slot=1"+(lock&&tx.driver==="mysql"?" FOR UPDATE":""))
  if(!policy)throw new AppError(503,"无法读取全局探测频率")
  return policy
}

// Keep the original phase after a late wake-up. Never enqueue a burst of missed runs.
export function nextTick(first:number,now:number,hours:number){
  const step=hours*3600000
  return first+(Math.floor((now-first)/step)+1)*step
}
export async function addSchedule(tx:Executor,id:string,source:"merchant"|"supplier"|"operator",repeatSuite:boolean,website?:string,preset:ScheduledPreset="model"){
  await tx.run("INSERT INTO probe_schedule(grant_id,source_name,repeat_suite,has_website,preset_name) VALUES(?,?,?,?,?)",[id,source,+repeatSuite,website?1:0,preset])
}
export function registerSchedule(app:FastifyInstance,db:Database){
  app.post("/api/v1/ops/probe-policy",{onRequest:app.csrfProtection,config:rate(10)},async req=>{
    const actor=operator(req)
    const {hours,revision}=input.parse(req.body)
    return db.transaction(async tx=>{
      const current=await getPolicy(tx,true)
      if(revision!==current.revision)throw new AppError(409,"全局频率已更新，请刷新后再试")
      if(hours===current.hours)return current
      const now=Date.now()
      await tx.run("UPDATE probe_policy SET interval_hours=?,revision=revision+1 WHERE slot=1",[hours])
      await tx.run("INSERT INTO probe_periods(revision,active_from,interval_hours) VALUES(?,?,?)",[revision+1,now,hours])
      const rows=await tx.rows<{id:string,firstRun:number,repeatSuite:number}>("SELECT p.grant_id AS id,p.first_run AS firstRun,p.repeat_suite AS repeatSuite FROM probe_schedule p JOIN supplier_consent s ON s.grant_id=p.grant_id WHERE s.revoked_at IS NULL AND p.first_run IS NOT NULL")
      for(const row of rows){
        const next=nextTick(row.firstRun,now,hours)
        await tx.run("UPDATE supplier_consent SET next_run=? WHERE grant_id=? AND revoked_at IS NULL",[next,row.id])
        if(row.repeatSuite)await tx.run("UPDATE grant_access SET next_suite=? WHERE grant_id=? AND suite_enabled=1",[next,row.id])
      }
      await recordChange(tx,actor,"更新全局探测频率","平台配置","从 "+current.hours+" 小时调整至 "+hours+" 小时",true)
      return {hours,revision:revision+1}
    })
  })
}
