import https from "node:https"
import {publicHost} from "../network.ts"
import {AppError,ephemeralToken,protocolKey} from "../validation.ts"
import {aliasPattern,baseAddress,inferProtocol,protocolOf} from "../../src/endpoint.ts"
import {claudeHiReference} from "../../src/chanshui-claude.ts"
import type {Protocol} from "../../src/data.ts"
import {rejectUpstream} from "./transport.ts"

// Keep gateway HTTP responses separate from this application's session and rate-limit errors.
export class ModelCatalogError extends AppError{
  upstreamStatus:number|null
  constructor(upstreamStatus:number|null,message:string){
    super(502,message)
    this.upstreamStatus=upstreamStatus
  }
}

type ModelResponse={data?:unknown,models?:unknown,nextPageToken?:unknown,has_more?:unknown,last_id?:unknown,id?:unknown,type?:unknown,max_tokens?:unknown}

function credentials(protocol:Protocol,token:string){
  if(!token)return protocol==="anthropic"?{"anthropic-version":"2023-06-01"}:{}
  if(protocol==="anthropic")return {"x-api-key":token,"anthropic-version":"2023-06-01"}
  if(protocol==="google")return {"x-goog-api-key":token}
  return {Authorization:"Bearer "+token}
}

export function extractModelCatalog(body:ModelResponse,protocol:Protocol){
  if(!body||typeof body!=="object")throw new ModelCatalogError(200,"型号列表不是有效的 JSON")
  const list=protocol==="google"?body.models:body.data??body.models
  if(!Array.isArray(list))throw new ModelCatalogError(200,"无法获取型号，请核对厂商、协议和 API Key")
  const entries:{id:string,protocols:Protocol[]}[]=[]
  for(const row of list){
    const value=typeof row==="string"?row:row?.id??row?.name
    if(typeof value!=="string")continue
    const id=protocol==="google"&&value.startsWith("models/")?value.slice(7):value
    if(id.length>80||!aliasPattern.test(id)||/^(?:sk[-_]|bearer)/i.test(id))continue
    const names=Array.isArray(row?.supported_endpoint_types)?row.supported_endpoint_types.slice(0,20):[]
    const protocols:Protocol[]=names.map(protocolOf).filter(Boolean)
    if(protocol==="google"&&Array.isArray(row?.supportedGenerationMethods)&&row.supportedGenerationMethods.includes("generateContent"))
      protocols.push("google")
    entries.push({id,protocols})
  }
  const cursor=protocol==="google"?body.nextPageToken:
    protocol==="anthropic"&&body.has_more===true?body.last_id:undefined
  const next=typeof cursor==="string"&&/^[\x21-\x7e]{1,500}$/.test(cursor)?cursor:""
  return {entries,next}
}

export async function requestModelPage(base:string,protocol:Protocol,token:string,pageToken:string|undefined,signal:AbortSignal,modelId?:string){
  const root=new URL(base)
  const pathname=root.pathname.replace(/\/$/,"")
  const google=protocol==="google"
  const endpoint=google?"/v1beta/models":"/v1/models"
  const query=pageToken?(google?"?pageToken=":"?after_id=")+encodeURIComponent(pageToken):""
  const path=pathname+endpoint+(modelId?"/"+encodeURIComponent(modelId):query)
  return requestCatalogJson(root,path,"GET",protocol,token,signal,!!modelId)
}

export async function requestCatalogJson(root:URL,path:string,method:"GET"|"POST",protocol:Protocol,token:string,signal:AbortSignal,modelInfo=false,extraHeaders:Record<string,string>={}){
  const pinned=await publicHost(root.hostname,signal)
  return new Promise<ModelResponse>((resolve,reject)=>{
    const request=https.request({...pinned,method,path,signal,headers:{
      ...method==="POST"&&{"Content-Type":"application/json","Content-Length":2},
      ...credentials(protocol,token),...extraHeaders,Host:root.hostname,Accept:"application/json","User-Agent":"RelayScope/1.0 Model catalog"
    }},response=>{
      if(response.statusCode!==200){
        if(modelInfo&&response.statusCode){
          rejectUpstream(response,reject,response.statusCode)
          return
        }
        response.destroy()
        // Do not read, store or forward upstream error bodies. They can echo API keys.
        reject(new ModelCatalogError(response.statusCode??null,"无法获取型号，请核对厂商、协议和 API Key"))
        return
      }
      const chunks:Buffer[]=[]
      let size=0,settled=false
      const fail=()=>{
        if(settled)return
        settled=true
        response.destroy()
        reject(new ModelCatalogError(200,"型号列表响应无效或超过大小限制"))
      }
      response.on("data",(chunk:Buffer)=>{
        size+=chunk.length
        if(size>300000){fail();return}
        chunks.push(chunk)
      })
      response.on("end",()=>{
        if(settled)return
        settled=true
        try{resolve(JSON.parse(Buffer.concat(chunks).toString("utf8")) as ModelResponse)}
        catch{reject(new ModelCatalogError(200,"型号列表不是有效的 JSON"))}
      })
      response.on("error",fail)
      response.on("aborted",fail)
    })
    request.on("error",()=>reject(new ModelCatalogError(null,"无法连接型号列表，请检查官网地址和网络")))
    request.end(method==="POST"?"{}":undefined)
  })
}

// Read a small same-origin public document for generic API capability discovery.
// The caller must still validate the exact HTTPS origin and never forwards the
// response body or credentials to the client.
export async function requestCatalogText(root:URL,path:string,signal:AbortSignal){
  const pinned=await publicHost(root.hostname,signal)
  return new Promise<string>((resolve,reject)=>{
    const request=https.request({...pinned,method:"GET",path,signal,headers:{Host:root.hostname,Accept:"text/html,application/javascript;q=0.9,*/*;q=0.1","User-Agent":"RelayScope/1.0 API discovery"}},response=>{
      if(response.statusCode!==200){response.destroy();reject(new ModelCatalogError(response.statusCode??null,"无法读取接口公开配置"));return}
      const chunks:Buffer[]=[]
      let size=0,settled=false
      const fail=()=>{if(settled)return;settled=true;response.destroy();reject(new ModelCatalogError(200,"接口公开配置响应无效或超过大小限制"))}
      response.on("data",(chunk:Buffer)=>{size+=chunk.length;if(size>400000){fail();return}chunks.push(chunk)})
      response.on("end",()=>{if(settled)return;settled=true;resolve(Buffer.concat(chunks).toString("utf8"))})
      response.on("error",fail)
      response.on("aborted",fail)
    })
    request.on("error",()=>reject(new ModelCatalogError(null,"无法读取接口公开配置")))
    request.end()
  })
}

// Anthropic ModelInfo.max_tokens is a declaration, never a measured output.
// Do not retain the gateway's model record or perform a large generation.
export async function claudeDeclaredLimit(address:string,alias:string,token:string,signal:AbortSignal){
  const base=baseAddress(address,"anthropic")
  const expected=claudeHiReference(alias)
  if(!base||!expected||alias.length>80||!aliasPattern.test(alias)||alias===token||token.length>=8&&alias.includes(token))return
  const body=await requestModelPage(base,"anthropic",token,undefined,signal,alias)
  if(!body||body.type!==undefined&&body.type!=="model"||typeof body.id!=="string"||body.id.length>80||
    !aliasPattern.test(body.id)||claudeHiReference(body.id)?.model!==expected.model)return
  const value=body.max_tokens
  if(typeof value==="number"&&Number.isSafeInteger(value)&&value>0&&value<=0x7fffffff)return value
}

export async function discoverModels(address:string,protocol:Protocol,token:string,signal:AbortSignal){
  const base=baseAddress(address,protocol)
  if(!base)throw new AppError(400,"请填写有效的 HTTPS API 根地址")
  const found=new Map<string,Set<Protocol>>()
  const seenCursors=new Set<string>()
  let pageToken:string|undefined
  for(let page=0;page<5;page++){
    signal.throwIfAborted()
    const body=await requestModelPage(base,protocol,token,pageToken,signal)
    const parsed=extractModelCatalog(body,protocol)
    for(const {id,protocols} of parsed.entries){
      if(id===token||token.length>=8&&id.includes(token))continue
      const routes=found.get(id)??new Set<Protocol>()
      for(const protocol of protocols)routes.add(protocol)
      found.set(id,routes)
      if(found.size>=500)break
    }
    if(found.size>=500||!parsed.next||seenCursors.has(parsed.next)||token&&parsed.next.includes(token))break
    seenCursors.add(parsed.next)
    pageToken=parsed.next
  }
  return {models:[...found.keys()].sort((a,b)=>a.localeCompare(b,"en")),
    protocols:Object.fromEntries([...found].filter(([,values])=>values.size).map(([id,values])=>[id,[...values]]))}
}

// Chat, Responses and Messages share the model-list path. A successful GET
// does not identify the inference protocol or prove that a model can run.
export async function discoverModelsAcrossProtocols(address:string,token:string,signal:AbortSignal,preferred?:Protocol){
  const protocol=preferred??inferProtocol(address)
  const base=baseAddress(address,protocol)
  if(!base)throw new AppError(400,"请填写有效的 HTTPS API 根地址")
  const root=new URL(base)
  // A public page URL can refer to the website rather than an API prefix.
  // Never redirect a supplied key, or retry denied/rate-limited requests.
  const automatic=!preferred&&!token&&protocol==="openai"&&!/\/v1(?:\/|$)/i.test(new URL(address.includes("://")?address:"https://"+address).pathname)
  const candidates=[{address,base,protocol}]
  if(automatic){
    if(root.pathname!=="/")candidates.push({address:root.origin,base:root.origin,protocol:"openai"})
    candidates.push({address:root.origin,base:root.origin,protocol:"google"})
  }
  for(const candidate of candidates){
    try{
      const result=await discoverModels(candidate.address,candidate.protocol,token,signal)
      return {...result,base:candidate.base,protocol:candidate.protocol}
    }catch(error){
      if(signal.aborted||candidate===candidates.at(-1)||!(error instanceof ModelCatalogError)||
        ![200,404,405,501].includes(error.upstreamStatus??0))throw error
    }
  }
  throw new ModelCatalogError(null,"无法获取型号，请核对厂商、协议和 API Key")
}

export const modelDiscoveryInput={address:undefined,protocol:protocolKey,token:ephemeralToken}
