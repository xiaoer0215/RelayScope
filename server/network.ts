import {lookup} from "node:dns/promises"
import {isIP} from "node:net"
import https from "node:https"
import {AsyncLocalStorage} from "node:async_hooks"
import {AppError} from "./validation.ts"

export function publicIp(address:string){
  if(isIP(address)!==4)return false
  const [a,b,c]=address.split(".").map(Number)
  return a!==0&&a!==10&&a!==127&&a<224&&!(a===100&&b>=64&&b<=127)&&
    !(a===169&&b===254)&&!(a===172&&b>=16&&b<=31)&&!(a===192&&(b===168||b===0||b===88))&&
    !(a===198&&(b===18||b===19||b===51&&c===100))&&!(a===203&&b===0&&c===113)
}
// Scope this opt-in egress to anonymous website requests, including a validated
// www/apex redirect. Authenticated API calls must never inherit a global agent.
const monitoring=new AsyncLocalStorage<boolean>()
export const monitorRequest=<T>(read:()=>Promise<T>)=>monitoring.run(true,read)
function monitorProxy(){
  const raw=process.env.RS_MONITOR_PROXY
  if(!raw||!monitoring.getStore())return
  const port=/^http:\/\/127\.0\.0\.1:([1-9]\d{0,4})\/?$/.exec(raw)?.[1]
  if(!port||Number(port)>65535||process.env.RS_PUBLIC_DNS!=="1")throw new AppError(503,"官网监测线路配置无效，请联系平台管理员。")
  return "http://127.0.0.1:"+port
}

function monitorAgent(proxy:string){
  // The agent also needs the signal while CONNECT and the TLS handshake are pending.
  const options:https.AgentOptions & {proxyEnv?:Record<string,string>}={keepAlive:false,maxCachedSessions:0,proxyEnv:{HTTPS_PROXY:proxy}}
  return new https.Agent(options)
}

const resolvers=[
  {endpoint:"https://dns.google/resolve",ip:"8.8.8.8"},
  {endpoint:"https://cloudflare-dns.com/dns-query",ip:"1.1.1.1"}
]
async function resolverJson(endpoint:string,name:string,ip:string,signal:AbortSignal,proxy?:string){
  if(proxy){
    // Pin the resolver itself. The proxy gets only a CONNECT to an IP, never
    // the site's address, request path or headers to resolve on our behalf.
    const url=new URL(endpoint)
    const reply=await new Promise<import("node:http").IncomingMessage>((resolve,reject)=>{
      const req=https.get({host:ip,servername:url.hostname,agent:monitorAgent(proxy),rejectUnauthorized:true,signal,
        path:url.pathname+"?type=A&name="+encodeURIComponent(name),headers:{Host:url.hostname,Accept:"application/dns-json"}},resolve)
      req.on("error",reject)
    })
    if(reply.statusCode!==200||Number(reply.headers["content-length"])>65536){reply.destroy();return}
    const chunks:Buffer[]=[]
    let size=0
    for await(const chunk of reply){
      size+=chunk.length
      if(size>65536)return
      chunks.push(chunk)
    }
    return JSON.parse(Buffer.concat(chunks).toString("utf8"))
  }
  const reply=await fetch(endpoint+"?type=A&name="+encodeURIComponent(name),{
    headers:{accept:"application/dns-json"},redirect:"error",credentials:"omit",signal
  })
  if(!reply.ok||Number(reply.headers.get("content-length"))>65536){await reply.body?.cancel();return}
  const decoder=new TextDecoder()
  let json=""
  if(!reply.body)return
  const reader=reply.body.getReader()
  let size=0
  try{
    for(;;){
      const {done,value}=await reader.read()
      if(done)break
      size+=value.byteLength
      if(size>65536){await reader.cancel();return}
      json+=decoder.decode(value,{stream:true})
    }
  }finally{reader.releaseLock()}
  return JSON.parse(json+decoder.decode())
}
// The resolver receives only the public hostname, without URL, cookies or request headers.
async function resolverAnswer(endpoint:string,name:string,ip:string,parent:AbortSignal,proxy?:string){
  const signal=AbortSignal.any([parent,AbortSignal.timeout(4500)])
  const answer=await resolverJson(endpoint,name,ip,signal,proxy)
  if(!answer)return
  const normalized=(v:unknown)=>typeof v==="string"?v.toLowerCase().replace(/\.$/,""):""
  const question=Array.isArray(answer.Question)?answer.Question[0]:answer.Question
  if(answer.Status!==0||normalized(question?.name)!==name||question?.type!==1||!Array.isArray(answer.Answer))return
  let host=name
  for(let depth=0;depth<8;depth++){
    const records=answer.Answer.filter((r:{name:string})=>normalized(r?.name)===host)
    const addresses=records.filter((r:{type:number})=>r.type===1)
    if(addresses.length)return addresses.every((r:{data:string})=>typeof r.data==="string"&&publicIp(r.data))?addresses[0].data as string:undefined
    host=normalized(records.find((r:{type:number})=>r.type===5)?.data)
    if(!host)return
  }
}
async function publicAnswer(name:string,parent:AbortSignal,proxy?:string){
  const controller=new AbortController(),signal=AbortSignal.any([parent,controller.signal])
  try{
    return await Promise.any(resolvers.map(async({endpoint,ip})=>{
      const address=await resolverAnswer(endpoint,name,ip,signal,proxy)
      if(!address)throw Error("No verified public A record")
      return address
    }))
  }finally{controller.abort()}
}
// Resolve once for a batch, pin the verified address and retain the original TLS server name.
export async function publicHost(hostname:string,signal:AbortSignal){
  signal.throwIfAborted()
  const proxy=monitorProxy()
  let addresses:string[]
  try{
    const resolved=await lookup(hostname,{family:4,all:true})
    addresses=(Array.isArray(resolved)?resolved:[resolved]).map(row=>row.address)
    if(!addresses.length)throw Error("No IPv4 address")
  }catch{signal.throwIfAborted();throw new AppError(502,"无法解析接口域名，请检查地址")}
  signal.throwIfAborted()
  const synthetic=addresses.every(ip=>/^198\.(?:18|19)\./.test(ip))
  if(!synthetic&&!addresses.every(publicIp))throw new AppError(400,"域名解析到了内网或保留地址，无法从公网读取该网站。")
  let address=addresses[0]
  if(synthetic||proxy){
    const name=hostname.toLowerCase()
    const external=process.env.RS_PUBLIC_DNS==="1"&&/^(?:[a-z0-9-]+\.)+[a-z]{2,63}$/.test(name)&&!/\.(?:internal|local|home|intranet|invalid|example|arpa|lan|onion|localhost|test)$/.test(name)
    let resolved:string|undefined
    if(external){
      try{resolved=await publicAnswer(name,signal,proxy)}
      catch{signal.throwIfAborted()}
    }
    if(!resolved)throw new AppError(422,synthetic?"域名解析到了保留的测试地址，未能确认官网的公网地址。请检查代理或 DNS 设置。":"无法确认官网的公网地址，请检查监测线路和 DNS。")
    address=resolved
  }
  if(!publicIp(address))throw new AppError(400,"域名解析到了内网或保留地址，无法从公网读取该网站。")
  return {host:address,servername:hostname,agent:proxy?monitorAgent(proxy):false as const,rejectUnauthorized:true}
}
