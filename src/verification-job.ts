import {get,post,RequestError} from "./api"
import type {VerificationJob,VerificationProgress} from "./endpoint"
import {tr} from "./i18n"

type Submission={
  path:"verification/jobs"|"verification/home-jobs"
  payload:{progressId:string,token:string}
  signal:AbortSignal
  onDispatch:()=>void
  progress:(value:VerificationProgress)=>void
  reconnect:(offline:boolean)=>void
}

async function readJob(id:string,signal:AbortSignal,reconnect:Submission["reconnect"],recovering=false){
  for(let attempt=0;;attempt++){
    signal.throwIfAborted()
    try{
      const job=await get<VerificationJob>("verification/jobs/"+id,signal)
      reconnect(false)
      return job
    }catch(error){
      // A lost POST response can race job registration. Allow a brief window for that job to appear.
      const waiting=error instanceof RequestError&&error.status===404&&recovering&&attempt<2
      if(signal.aborted||attempt>=8||error instanceof RequestError&&error.status<500&&!waiting&&![408,429].includes(error.status))throw error
      reconnect(true)
      await new Promise(resolve=>window.setTimeout(resolve,Math.min(5000,1000+attempt*500)))
    }
  }
}

// After dispatch only look up the known ID. Never retry a billable POST.
export async function runVerification({path,payload,signal,onDispatch,progress,reconnect}:Submission){
  const {progressId}=payload
  let sent=false,job:VerificationJob
  try{
    job=await post<VerificationJob>(path,payload,signal,()=>{sent=true;onDispatch()})
  }catch(error){
    if(!sent||signal.aborted||error instanceof RequestError&&error.status<500)throw error
    reconnect(true)
    try{job=await readJob(progressId,signal,reconnect,true)}
    catch(cause){throw cause instanceof RequestError&&cause.status===404?error:cause}
  }finally{payload.token=""}
  while(!signal.aborted){
    progress(job.progress)
    if(job.reportId)return job.reportId
    if(job.progress.status==="cancelled")return
    if(job.progress.status==="failed")throw new RequestError(job.error??tr("检测未完成，请检查接口后重试"),502)
    await new Promise(resolve=>window.setTimeout(resolve,900))
    job=await readJob(progressId,signal,reconnect)
  }
}
