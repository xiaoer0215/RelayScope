import {randomUUID} from "node:crypto"
import {AppError} from "../validation.ts"
import type {VerificationProgress} from "../../src/endpoint.ts"

export type VerificationJob={id:string,progress:VerificationProgress,reportId?:string,error?:string}
type StoredJob=VerificationJob&{owner:string,controller:AbortController,finish:AbortController,done?:Promise<void>,errorStatus?:number}
type Perform=(signal:AbortSignal,progress:(value:VerificationProgress)=>void,cancel:AbortSignal)=>Promise<{id:string,partial?:boolean}>
export class VerificationJobs{
  private entries=new Map<string,StoredJob>()
  private timer:ReturnType<typeof setInterval>
  private timeoutMs:number
  constructor(timeoutMs=600000){
    this.timeoutMs=timeoutMs
    this.timer=setInterval(()=>this.cleanup(),60000)
    this.timer.unref()
  }
  start(owner:string,perform:Perform,id:string=randomUUID()){
    this.cleanup()
    const active=[...this.entries.values()].filter(job=>!job.progress.finishedAt)
    if(active.length>=4)throw new AppError(429,"检测队列已满，请稍后重试")
    if(active.some(job=>job.owner===owner))throw new AppError(429,"已有检测正在进行，请等待完成或先取消")
    if(this.entries.has(id))throw new AppError(409,"检测已发起")
    const job:StoredJob={id,owner,controller:new AbortController(),finish:new AbortController(),progress:{
      status:"queued",percent:0,completed:0,total:1,currentDetector:"access",currentLabel:"准备检测方案",
      detectors:[],requestCount:0,requestTotal:1,startedAt:Date.now()
    }}
    this.entries.set(id,job)
    job.done=this.perform(job,perform)
    return this.publicJob(job)
  }
  private publicJob(job:StoredJob):VerificationJob{
    return {id:job.id,progress:{...job.progress,detectors:job.progress.detectors.map(row=>({...row})),tasks:job.progress.tasks?.map(row=>({...row}))},reportId:job.reportId,error:job.error}
  }
  read(owner:string,id:string){
    const job=this.entries.get(id)
    if(!job||job.owner!==owner)return
    return this.publicJob(job)
  }
  cancel(owner:string,id:string){
    const job=this.entries.get(id)
    if(!job||job.owner!==owner)throw new AppError(404,"检测任务不存在或已过期")
    if(!job.progress.finishedAt)job.controller.abort()
    return this.publicJob(job)
  }
  finish(owner:string,id:string){
    const job=this.entries.get(id)
    if(!job||job.owner!==owner)throw new AppError(404,"检测任务不存在或已过期")
    if(!job.progress.finishedAt){
      if(!job.progress.completed)throw new AppError(409,"至少完成一次请求后才能生成报告。")
      job.finish.abort("finish")
    }
    return this.publicJob(job)
  }
  async wait(owner:string,id:string){
    const job=this.entries.get(id)
    if(!job||job.owner!==owner)throw new AppError(404,"检测任务不存在或已过期")
    await job.done
    if(!job.reportId)throw new AppError(job.errorStatus??502,job.error??"检测未完成")
    return {id:job.reportId}
  }
  private async perform(job:StoredJob,perform:Perform){
    const timeout=AbortSignal.timeout(this.timeoutMs)
    const signal=AbortSignal.any([job.controller.signal,job.finish.signal,timeout])
    try{
      const result=await perform(signal,value=>{
        if(!job.progress.finishedAt)job.progress={...value,percent:Math.min(99,Math.max(job.progress.percent,value.percent)),status:"running"}
      },job.controller.signal)
      // A returned id is a committed report. Cancellation can only roll back before commit.
      job.reportId=result.id
      job.progress={...job.progress,status:"completed",percent:100,currentDetector:"report",currentLabel:result.partial?"已保存部分结果":"检测完成",finishedAt:Date.now(),
        tasks:job.progress.tasks?.map(row=>row.status==="waiting"||row.status==="running"?{...row,status:"skipped",finishedAt:Date.now()}:row),
        detectors:job.progress.detectors.map(row=>row.status==="waiting"||row.status==="running"?{...row,status:row.completed?"insufficient":"skipped",summary:"本次未完成",finishedAt:Date.now()}:row)}
    }catch(cause){
      const cancelled=job.controller.signal.aborted
      job.errorStatus=cancelled?408:cause instanceof AppError?cause.statusCode:502
      job.error=cancelled?"检测已取消":timeout.aborted?"检测超时，未取得有效响应。":cause instanceof AppError?cause.message:"检测未完成，请检查接口后重试"
      job.progress={...job.progress,status:cancelled?"cancelled":"failed",currentLabel:job.error,finishedAt:Date.now(),
        tasks:job.progress.tasks?.map(row=>row.status==="running"?{...row,status:cancelled?"skipped":"failed",finishedAt:Date.now()}:
          row.status==="waiting"?{...row,status:"skipped"}:row),
        detectors:job.progress.detectors.map(row=>row.status==="running"?{...row,status:row.completed?"insufficient":"skipped",summary:job.error}:
          row.status==="waiting"?{...row,status:"skipped",summary:"前置检测未完成"}:row)}
    }
  }
  cleanup(now=Date.now()){
    for(const [id,job] of this.entries)if(job.progress.finishedAt&&now-job.progress.finishedAt>300000)this.entries.delete(id)
  }
  async close(){
    clearInterval(this.timer)
    const active=[...this.entries.values()].filter(job=>!job.progress.finishedAt)
    for(const job of active)job.controller.abort()
    await Promise.allSettled(active.map(job=>job.done))
    this.entries.clear()
  }
}
