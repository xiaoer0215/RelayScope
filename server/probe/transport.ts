import https from "node:https"
import {StringDecoder} from "node:string_decoder"
import type {IncomingMessage} from "node:http"
import {capacityError,quotaExhausted} from "./capacity.ts"
import {publicHost} from "../network.ts"
import {baseAddress} from "../../src/endpoint.ts"
import {toolBody} from "./tool-protocol.ts"
import {requestFor,streamReader,type GenerationOptions,type Output} from "./protocol.ts"
import {AppError} from "../validation.ts"
import type {Protocol} from "../../src/data.ts"

export const illustrationTimeoutMs=180000
export class ProbeFailure extends AppError{
  code:number|"timeout"
  reason?:"network"|"interrupted"|"oversize"|"capacity"
  quotaExhausted:boolean
  stopsRun:boolean
  usage?:Output["usage"]
  constructor(code:number|"timeout",message:string,blocked=false,usage?:Output["usage"],reason?:ProbeFailure["reason"],quota=false){
    super(502,message)
    this.code=code
    this.reason=blocked?"capacity":reason
    this.stopsRun=blocked||code===401||code===402||code===403||code===429
    this.quotaExhausted=quota||code===402
    this.usage=usage
  }
}
const unavailable="上游暂时没有可用渠道或额度，请稍后重试。"

// Bound non-success responses independently. Never return or log their content.
export function rejectUpstream(res:IncomingMessage,reject:(cause:ProbeFailure)=>void,code:number,onParameterError?:GenerationOptions["onParameterError"]){
  const generic=code===401||code===403?"接口鉴权失败，请检查令牌权限":code===402?"上游余额不足或计费受限，已停止检测。":code===429?"上游限流或额度不足，请稍后重试":"接口未返回成功状态，HTTP "+code
  if(![400,403,422,429,502,503].includes(code)){
    reject(new ProbeFailure(code,generic))
    res.destroy()
    return
  }
  let length=0,done=false
  const chunks:Buffer[]=[]
  const finish=(blocked=false,quota=false)=>{
    if(done)return
    done=true
    clearTimeout(timer)
    chunks.length=0
    reject(new ProbeFailure(code,blocked?unavailable:generic,blocked,undefined,undefined,quota))
    res.destroy()
  }
  const timer=setTimeout(()=>finish(),1200)
  res.on("error",()=>finish())
  res.on("aborted",()=>finish())
  res.on("data",(part:Buffer)=>{
    if(done)return
    length+=part.length
    if(length>8192){finish();return}
    chunks.push(part)
  })
  res.on("end",()=>{
    if(done)return
    const body=Buffer.concat(chunks).toString("utf8").trim()
    if(body.startsWith("{")){
      let obj
      try{obj=JSON.parse(body)}catch{finish();return}
      const quota=quotaExhausted(obj.error??obj)
      const blocked=quota||capacityError(obj.error??obj)
      const message=obj.error?.message
      // Only the in-memory parameter classifier sees a bounded error message.
      // Never attach it, or a classifier exception, to a report or rejection.
      if(!blocked&&onParameterError&&(code===400||code===422)&&typeof message==="string"&&message.trim()){
        try{onParameterError(message)}catch{finish();return}
      }
      finish(blocked,quota)
    }else finish(!body.startsWith("<")&&capacityError(body),!body.startsWith("<")&&quotaExhausted(body))
  })
}
export type AskOptions=GenerationOptions&{timeoutMs?:number}
export type Ask=(prompt:string,options?:number|AskOptions)=>Promise<Output>
export async function singleUseClient(address:string,alias:string,protocol:Protocol,token:string,signal:AbortSignal,illustration=false,timeoutMs=25000):Promise<Ask>{
  const base=baseAddress(address,protocol)
  if(!base)throw new AppError(400,"请使用有效的 HTTPS 接口根地址")
  const target=new URL(base),pinned=await publicHost(target.hostname,signal)
  return async(prompt,override)=>{
    if(signal.aborted)throw new ProbeFailure("timeout","本次检测已取消或超时")
    const options=typeof override==="number"?{timeoutMs:override}:override??{}
    const {path,headers,body}=requestFor(protocol,alias,prompt,token,illustration,options)
    const serialized=JSON.stringify(options.tool?toolBody(protocol,body,prompt,options.tool):body)
    return new Promise<Output>((resolve,reject)=>{
      const startedAt=performance.now()
      const receiver=streamReader(protocol,!!options.tool),decoder=new StringDecoder("utf8")
      const deadline=AbortSignal.timeout(illustration?illustrationTimeoutMs:Math.min(300000,Math.max(1000,options.timeoutMs??timeoutMs)))
      const fail=(message:string,reason:ProbeFailure["reason"])=>reject(deadline.aborted?new ProbeFailure("timeout",illustration?"绘图等待超时，上游未返回完整图形。":"接口响应超时",false,receiver.usage):
        signal.aborted?new ProbeFailure("timeout","本次检测已取消或超时",false,receiver.usage):new ProbeFailure(502,message,false,receiver.usage,reason))
      const client=https.request({
        ...pinned,method:"POST",signal:AbortSignal.any([signal,deadline]),
        path:target.pathname.replace(/\/$/,"")+path,
        headers:{...headers,Host:target.hostname,Accept:"text/event-stream, application/json","Content-Type":"application/json","Content-Length":Buffer.byteLength(serialized)}
      },res=>{
        if(!res.statusCode){
          fail("响应中断，请稍后重试","interrupted")
          res.destroy()
          return
        }
        if(res.statusCode!==200){
          rejectUpstream(res,reject,res.statusCode,options.onParameterError)
          return
        }
        let bytes=0,done=false,format:"sse"|"json"|undefined,raw=""
        const sse=res.headers?.["content-type"]?.split(";")[0]?.trim().toLowerCase()==="text/event-stream"
        const finish=()=>{
          if(done)return
          done=true
          if(format==="json")receiver.json(raw+decoder.end())
          else receiver.push(decoder.end())
          const output=receiver.finish()
          if(receiver.capacityBlocked||receiver.quotaBlocked){reject(new ProbeFailure(200,unavailable,true,output.usage,undefined,receiver.quotaBlocked));return}
          resolve({...output,elapsedMs:Math.floor(performance.now()-startedAt),sse:sse&&format==="sse"})
        }
        res.on("data",(part:Buffer)=>{
          if(done)return
          bytes+=part.length
          // Responses SSE repeats IDs and event metadata for each token. Bound
          // wire data independently from decoded text and unfinished frames.
          const streamBudget=illustration?24*1024*1024:(options.maxOutputTokens??0)>=1024?8*1024*1024:512000
          if(bytes>(format==="json"?Math.min(streamBudget,2*1024*1024):streamBudget)){
            done=true
            fail("响应过大，已停止接收","oversize")
            res.destroy()
            return
          }
          const chunk=decoder.write(part)
          if(!format&&!chunk.trim())return
          if(!format)format=chunk.trimStart().startsWith("{")?"json":"sse"
          if(format==="json"&&bytes>2*1024*1024){
            done=true;fail("响应过大，已停止接收","oversize");res.destroy();return
          }
          if(format==="json"){raw+=chunk.replace(/^\uFEFF/,"");return}
          receiver.push(chunk)
          if(receiver.textLength>262144||receiver.frameLength>512000){
            done=true;fail("响应过大，已停止接收","oversize");res.destroy();return
          }
          // Some gateways leave their SSE connection open after the final
          // event. Chat usage may arrive after finish_reason, before [DONE].
          if(receiver.terminal){finish();res.destroy?.()}
        })
        res.on("end",finish)
        res.on("aborted",()=>fail("响应中断，请稍后重试","interrupted"))
        res.on("error",()=>fail("响应不完整，请稍后重试","interrupted"))
      })
      client.on("error",(error:NodeJS.ErrnoException)=>{
        if(error.code==="ETIMEDOUT"||error.code==="ESOCKETTIMEDOUT"){
          reject(new ProbeFailure("timeout","接口响应超时",false,receiver.usage))
          return
        }
        fail("无法连接到接口，请检查接口地址和网络。","network")
      })
      if(illustration)client.setTimeout?.(150000,()=>{
        reject(new ProbeFailure("timeout","绘图长时间没有新数据，请稍后重试。",false,receiver.usage))
        client.destroy()
      })
      client.end(serialized)
    })
  }
}
