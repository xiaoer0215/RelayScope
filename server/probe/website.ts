import {verySlowWebsiteMs} from "../../src/sample-series.ts"
import {publicLanding} from "../public-landing.ts"
import {AppError} from "../validation.ts"
import {monitorRequest,publicHost} from "../network.ts"
import type {Executor} from "../database.ts"

export function webAllowed(domain:string,env:NodeJS.ProcessEnv){
  return (env.WEB_PROBE_ORIGINS??"").split(",").some(v=>v.trim()==="https://"+domain)
}

export async function approveWebsite(tx:Executor,grant:string,service:string,domain:string,specified:string|undefined,env:NodeJS.ProcessEnv){
  if(!specified)return
  if(specified!==domain||!webAllowed(domain,env))throw new AppError(409,"该官网地址未获部署方授权或已变更，请重新核对")
  if((await tx.rows("SELECT 1 FROM website_probes WHERE service_id=?",[service])).length)throw new AppError(409,"该站已有官网检测授权，无需重复勾选")
  await tx.run("INSERT INTO website_probes(service_id,grant_id,domain) VALUES(?,?,?)",[service,grant,domain])
}

type WebResult={code:number|"timeout"|"dns"|"network"|"interrupted",nonempty:boolean,latencyMs?:number}
// A separate, credential-free request to the approved HTTPS root. No cookies or cross-domain redirects.
export async function websiteStatus(domain:string,env:NodeJS.ProcessEnv,parent:AbortSignal):Promise<WebResult>{
  if(!webAllowed(domain,env))throw new AppError(403,"官网检测未获部署方授权")
  const signal=AbortSignal.any([parent,AbortSignal.timeout(verySlowWebsiteMs)])
  const timeout:WebResult={code:"timeout",nonempty:false}
  try{
    const {page}=await monitorRequest(async()=>publicLanding(await publicHost(domain,signal),signal,true))
    parent.throwIfAborted()
    if(signal.aborted)return timeout
    if(!page.body?.length)return {code:page.code,nonempty:false}
    return {code:page.code,nonempty:true,latencyMs:page.latencyMs}
  }catch(error){
    if(parent.aborted)throw parent.reason
    if(error instanceof AppError&&error.statusCode===400)throw error
    if(signal.aborted)return timeout
    if(error instanceof AppError&&[422,502].includes(error.statusCode))return {code:"dns",nonempty:false}
    throw error
  }
}
