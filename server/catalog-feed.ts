import {createHash} from "node:crypto"
import {z} from "zod"
import {catalogAddress,validCatalogPath,type CatalogFeed,type CatalogSignature} from "../src/api-catalog.ts"
import {preferredProtocol,protocols,type Model,type Protocol} from "../src/data.ts"
import type {Executor} from "./database.ts"
import {modelLookup} from "./directory-identifiers.ts"
import {discoverModels,extractModelCatalog,ModelCatalogError,requestCatalogJson,requestCatalogText} from "./probe/models.ts"
import {getModels} from "./repository.ts"
import {getSuites} from "./suites.ts"
import {AppError} from "./validation.ts"
import {aliasPattern,inferBrand,selectProtocol} from "../src/endpoint.ts"

const fieldPath=z.string().trim().max(120).refine(validCatalogPath,"请核对 JSON 字段路径")
const customFeed=z.object({method:z.enum(["GET","POST"]),listPath:fieldPath,idPath:fieldPath}).strict()
const legacySignature=z.object({algorithm:z.literal("md5"),timestampHeader:z.string().regex(/^[A-Za-z][A-Za-z0-9-]{0,40}$/),signatureHeader:z.string().regex(/^[A-Za-z][A-Za-z0-9-]{0,40}$/),suffix:z.string().min(1).max(120)}).strict()
const autoFeed=z.object({kind:z.literal("auto"),method:z.enum(["auto","GET","POST"]),listPath:fieldPath,idPath:fieldPath,
  allowPublicSignature:z.boolean().optional(),groupByVendor:z.boolean().optional(),
  vendorGroups:z.array(z.object({groupId:z.string().regex(/^[a-z0-9][a-z0-9_-]{0,31}$/),name:z.string().trim().min(1).max(32),protocol:z.enum(["openai","responses","anthropic","google"])}).strict()).max(40).optional(),
  signature:legacySignature.optional()}).strict()
export const catalogFeed=z.union([customFeed,autoFeed])

export type CatalogMeta={source:"auto",method:"GET"|"POST",listPath:string,idPath:string,
  groups:{name:string,discount:number|null}[],models:{id:string,groups:string[],prices:Record<string,number>}[]}
export type CatalogGroupSuggestion={name:string,protocol:Protocol,modelIds:string[]}
const isAutoFeed=(feed:CatalogFeed):feed is import("../src/api-catalog.ts").AutoCatalogFeed=>"kind" in feed&&feed.kind==="auto"

function field(value:unknown,path:string){
  if(!path)return value
  for(const key of path.split(".")){
    if(!value||typeof value!=="object"||!Object.hasOwn(value,key))return
    value=(value as Record<string,unknown>)[key]
  }
  return value
}

// Only data paths are configurable. No scripts, custom headers or request
// templates. The same public IP checks and response limits apply to both modes.
export async function readCatalog(address:string,protocol:Protocol,token:string,signal:AbortSignal,feed?:CatalogFeed){
  if(!feed)return discoverModels(address,protocol,token,signal)
  const exact=catalogAddress(address,protocol,true)
  if(!exact)throw new AppError(400,"请填写有效的 HTTPS API 根地址")
  const url=new URL(exact)
  if(isAutoFeed(feed))return readAutomaticCatalog(url,protocol,token,signal,feed)
  const custom=feed
  const body=await requestCatalogJson(url,url.pathname,custom.method,protocol,token,signal)
  const list=field(body,custom.listPath)
  if(!Array.isArray(list))throw new ModelCatalogError(200,"请核对 JSON 字段路径")
  return catalogResult(list,custom.idPath,protocol,token)
}

type JsonRecord=Record<string,unknown>
type ArrayCandidate={path:string,value:unknown[]}
type ModelList={path:string,idPath:string,list:unknown[],score:number}

function isRecord(value:unknown):value is JsonRecord{
  return !!value&&typeof value==="object"&&!Array.isArray(value)
}

function numberValue(value:unknown){
  if(typeof value==="number"&&Number.isFinite(value)&&Math.abs(value)<=1000000000)return value
  if(typeof value==="string"&&value.trim()&&/^-?(?:\d+\.?\d*|\.\d+)$/.test(value.trim())){
    const number=Number(value)
    if(Number.isFinite(number)&&Math.abs(number)<=1000000000)return number
  }
}

function keyWeight(key:string){
  const normalized=key.toLowerCase().replace(/[-_]/g,"")
  if(normalized==="model"||normalized==="modelname"||normalized==="modelid")return 12
  if(normalized==="id"||normalized==="slug")return 9
  if(normalized.includes("model"))return 10
  if(normalized==="name")return 2
  return 0
}

function scalarPaths(value:unknown,prefix="",depth=0,result:{path:string,value:string,weight:number}[]=[]){
  if(depth>2||result.length>40)return result
  if(typeof value==="string"&&value.length<=80&&aliasPattern.test(value)){
    const key=prefix.split(".").at(-1)??""
    result.push({path:prefix,value,weight:keyWeight(key)})
    return result
  }
  if(!isRecord(value))return result
  for(const [key,next] of Object.entries(value)){
    if(key.length>80)continue
    scalarPaths(next,prefix?prefix+"."+key:key,depth+1,result)
  }
  return result
}

function collectArrays(value:unknown,path="",depth=0,result:ArrayCandidate[]=[]){
  if(depth>6||result.length>160)return result
  if(Array.isArray(value)){
    result.push({path,value})
    for(const item of value.slice(0,12))collectArrays(item,path,depth+1,result)
    return result
  }
  if(!isRecord(value))return result
  for(const [key,next] of Object.entries(value)){
    if(key.length>80)continue
    collectArrays(next,path?path+"."+key:key,depth+1,result)
  }
  return result
}

function chooseModelList(body:unknown){
  let best:ModelList|undefined
  for(const candidate of collectArrays(body)){
    const rows=candidate.value.slice(0,500)
    if(!rows.length)continue
    const counts=new Map<string,{count:number,weight:number,values:Set<string>}>()
    for(const row of rows){
      if(typeof row==="string"){
        if(aliasPattern.test(row)){
          const current=counts.get("")??{count:0,weight:1,values:new Set<string>()}
          current.count++
          current.values.add(row)
          counts.set("",current)
        }
        continue
      }
      for(const item of scalarPaths(row)){
        const current=counts.get(item.path)??{count:0,weight:item.weight,values:new Set<string>()}
        current.count++
        current.weight=Math.max(current.weight,item.weight)
        current.values.add(item.value)
        counts.set(item.path,current)
      }
    }
    const selected=[...counts.entries()].sort((a,b)=>
      (b[1].count*100+b[1].weight*10+b[1].values.size)-(a[1].count*100+a[1].weight*10+a[1].values.size))[0]
    if(!selected||selected[1].count<1)continue
    const score=selected[1].count*100+selected[1].weight*10+Math.min(rows.length,500)
    if(!best||score>best.score)best={path:candidate.path,idPath:selected[0],list:candidate.value,score}
  }
  return best
}

function groupName(value:unknown){
  if(typeof value==="string"&&value.trim().length<=80)return value.trim()
  if(!isRecord(value))return
  for(const key of ["name","label","group_name","id"]){
    if(typeof value[key]==="string"&&value[key].trim().length<=80)return value[key].trim()
  }
}

function collectGroupValues(row:JsonRecord,groups:Map<string,number|null>,rowGroups?:Set<string>){
  for(const [key,value] of Object.entries(row)){
    if(!/group/i.test(key))continue
    const values=Array.isArray(value)?value:[value]
    for(const item of values){
      const name=groupName(item)
      if(!name)continue
      let discount:null|number=null
      if(isRecord(item))for(const [fieldName,fieldValue] of Object.entries(item)){
        if(/discount|ratio|rate/i.test(fieldName)){const number=numberValue(fieldValue);if(number!==undefined){discount=number;break}}
      }
      if(!groups.has(name)||discount!==null)groups.set(name,discount)
      rowGroups?.add(name)
    }
  }
}

function collectGroupRatios(value:unknown,groups:Map<string,number|null>,depth=0){
  if(depth>6||!isRecord(value))return
  for(const [key,next] of Object.entries(value)){
    if(/^group[_-]?ratios?$/i.test(key)&&isRecord(next)){
      for(const [rawName,rawRatio] of Object.entries(next)){
        const name=rawName.trim()
        if(!name||name.length>80)continue
        let ratio=numberValue(rawRatio)
        if(ratio===undefined&&isRecord(rawRatio))for(const [fieldName,fieldValue] of Object.entries(rawRatio)){
          if(/discount|ratio|rate/i.test(fieldName)){ratio=numberValue(fieldValue);if(ratio!==undefined)break}
        }
        if(ratio!==undefined)groups.set(name,ratio)
      }
      continue
    }
    collectGroupRatios(next,groups,depth+1)
  }
}

function collectPriceFields(row:JsonRecord){
  const prices:Record<string,number>={}
  for(const [key,value] of Object.entries(row)){
    if(!/price|ratio|discount|cost|input|output|prompt|completion|cache|token|rate/i.test(key)||/max|limit|context/i.test(key))continue
    const number=numberValue(value)
    if(number!==undefined)prices[key]=number
  }
  return prices
}

function catalogResult(list:unknown[],idPath:string,protocol:Protocol,token:string){
  const data=list.slice(0,500).map(item=>{
    if(!idPath||typeof item==="string")return item
    return {id:field(item,idPath),supported_endpoint_types:field(item,"supported_endpoint_types")}
  })
  const {entries}=extractModelCatalog({models:data},protocol)
  if(list.length&&!entries.length)throw new ModelCatalogError(200,"无法从接口返回中识别型号，请检查 API 软件接口")
  const found=new Map<string,Set<Protocol>>()
  for(const {id,protocols} of entries){
    if(id===token||token.length>=8&&id.includes(token))continue
    const routes=found.get(id)??new Set<Protocol>()
    for(const route of protocols)routes.add(route)
    found.set(id,routes)
    if(found.size>=500)break
  }
  return {models:[...found.keys()],protocols:Object.fromEntries([...found].filter(([,routes])=>routes.size).map(([id,routes])=>[id,[...routes]]))}
}

function catalogGroupName(model:Model|undefined,brand:string,protocol:Protocol){
  let name:string
  if(brand==="openai")name=protocol==="openai"?"OpenAI Chat":"OpenAI"
  else if(brand==="claude"||brand==="anthropic")name="Claude"
  else if(brand==="gemini"||brand==="google")name="Gemini"
  else name=model?.family||model?.vendor||brand
  return protocol===preferredProtocol(brand)?name:name+" "+protocols[protocol].name
}

/**
 * Group discovered models by vendor and runnable protocol. Upstream group
 * names are display-only and never determine these local sync targets.
 * Model IDs are resolved against the local catalog, and the route is selected
 * from the upstream declaration before falling back to the model's native
 * protocol. Unknown upstream models stay in the discovery result and are not
 * silently written as unsupported local IDs.
 */
export function catalogGroupSuggestions(result:{models:string[],protocols:Record<string,Protocol[]>},models:Model[],aliases=new Map<string,string>()):CatalogGroupSuggestion[]{
  const lookup=modelLookup(models,aliases)
  const groups=new Map<string,CatalogGroupSuggestion>()
  for(const sourceModel of result.models){
    const modelId=lookup(sourceModel)
    const model=modelId?models.find(item=>item.id===modelId):undefined
    const brand=model?.brand??inferBrand(sourceModel)
    if(!model&&brand==="other")continue
    const declared=result.protocols[sourceModel]??[]
    const route=selectProtocol("",model?.alias??sourceModel,brand,declared)
    const name=catalogGroupName(model,brand,route.protocol)
    const key=name+"/"+route.protocol
    const group:CatalogGroupSuggestion=groups.get(key)??{name,protocol:route.protocol,modelIds:[]}
    if(modelId&&!group.modelIds.includes(modelId)&&group.modelIds.length<80)group.modelIds.push(modelId)
    groups.set(key,group)
  }
  return [...groups.values()]
}

function publicSignatureSuffixes(html:string){
  const suffixes=new Set<string>()
  const add=(value:string)=>{
    const normalized=value.trim().replace(/[^A-Za-z0-9._-]/g,"")
    if(normalized.length>=2&&normalized.length<=80)suffixes.add(normalized)
  }
  for(const match of html.matchAll(/localStorage\.getItem\(\s*["'`]([A-Za-z0-9._-]{2,70})-user-login["'`]\s*\)/g))
    add(match[1]+"-web")
  for(const match of html.matchAll(/(?:signature[-_ ]?suffix|data-signature-suffix)\s*[=:]\s*["'`]([A-Za-z0-9._-]{2,80})["'`]/gi))
    add(match[1])
  return [...suffixes].slice(0,2)
}

function signedHeaders(signature:CatalogSignature){
  const timestamp=Math.floor(Date.now()/1000).toString()
  const digest=createHash("md5").update("{}_"+timestamp+"_"+signature.suffix).digest("hex")
  return {[signature.timestampHeader]:timestamp,[signature.signatureHeader]:digest}
}

function publicSignatureCandidates(suffix:string):CatalogSignature[]{
  return [["T","S"],["X-Timestamp","X-Signature"],["Timestamp","Signature"]]
    .map(([timestampHeader,signatureHeader])=>({algorithm:"md5" as const,timestampHeader,signatureHeader,suffix}))
}

async function discoverPublicSignature(url:URL,protocol:Protocol,token:string,signal:AbortSignal){
  let html:string
  try{html=await requestCatalogText(url,"/",signal)}catch(error){
    if(error instanceof ModelCatalogError)return
    throw error
  }
  let attempts=0
  for(const suffix of publicSignatureSuffixes(html))for(const signature of publicSignatureCandidates(suffix)){
    if(attempts++>=6)return
    try{
      return {body:await requestCatalogJson(url,url.pathname,"POST",protocol,token,signal,false,signedHeaders(signature)),
        method:"POST" as const,signature}
    }catch(error){
      if(!(error instanceof ModelCatalogError)||![401,403].includes(error.upstreamStatus??0))throw error
    }
  }
}

async function automaticRequest(url:URL,protocol:Protocol,token:string,signal:AbortSignal,method:"auto"|"GET"|"POST",
  allowPublicSignature:boolean,configured?:CatalogSignature){
  const methods:("GET"|"POST")[]=method==="auto"?["GET","POST"]:[method]
  let lastError:unknown
  let lastMethod:"GET"|"POST"|undefined
  for(const current of methods){
    try{
      lastMethod=current
      if(current==="POST"&&configured&&allowPublicSignature){
        return {body:await requestCatalogJson(url,url.pathname,current,protocol,token,signal,false,signedHeaders(configured)),
          method:current,signature:configured}
      }
      return {body:await requestCatalogJson(url,url.pathname,current,protocol,token,signal),method:current}
    }
    catch(error){
      lastError=error
      if(method!=="auto"||!(error instanceof ModelCatalogError)||![404,405,415].includes(error.upstreamStatus??0)||current!==methods[0])break
    }
  }
  if(allowPublicSignature&&lastMethod==="POST"&&lastError instanceof ModelCatalogError&&[401,403].includes(lastError.upstreamStatus??0)){
    try{
      const signed=await discoverPublicSignature(url,protocol,token,signal)
      if(signed)return signed
    }catch(error){if(!(error instanceof ModelCatalogError)||![401,403].includes(error.upstreamStatus??0))throw error}
  }
  if(lastError)throw lastError
  throw new ModelCatalogError(null,"无法读取 API 软件接口")
}

async function readAutomaticCatalog(url:URL,protocol:Protocol,token:string,signal:AbortSignal,feed:import("../src/api-catalog.ts").AutoCatalogFeed){
  const allowPublicSignature=feed.allowPublicSignature!==false
  const request=await automaticRequest(url,protocol,token,signal,feed.method,allowPublicSignature,feed.signature)
  const inferred=chooseModelList(request.body)
  const listPath=feed.listPath||inferred?.path||""
  const idPath=feed.idPath||inferred?.idPath||""
  const list=field(request.body,listPath)
  if(!Array.isArray(list))throw new ModelCatalogError(200,"自动识别失败，请确认接口返回 JSON 型号列表")
  const result=catalogResult(list,idPath,protocol,token)
  const groups=new Map<string,number|null>()
  const models=list.slice(0,500).flatMap(item=>{
    if(!isRecord(item))return []
    const id=typeof field(item,idPath)==="string"?String(field(item,idPath)).trim():""
    if(!id||!result.models.includes(id))return []
    const rowGroups=new Set<string>()
    collectGroupValues(item,groups,rowGroups)
    return [{id,groups:[...rowGroups].slice(0,40),prices:collectPriceFields(item)}]
  })
  collectGroupRatios(request.body,groups)
  const meta={source:"auto",method:request.method,listPath,idPath,groups:[...groups].slice(0,80).map(([name,discount])=>({name,discount})),models} satisfies CatalogMeta
  return {...result,feed:{kind:"auto",method:request.method,listPath,idPath,
    allowPublicSignature,...feed.groupByVendor?{groupByVendor:true,vendorGroups:feed.vendorGroups}: {},
    ...request.signature?{signature:request.signature}:{}} as const,meta}
}

export async function matchCatalog(tx:Executor,result:Awaited<ReturnType<typeof discoverModels>>,protocol:Protocol){
  const models=await getModels(tx)
  const aliases=new Map((await getSuites(tx,models)).flatMap(suite=>(suite.aliases??[]).map(alias=>[alias,suite.model] as const)))
  const lookup=modelLookup(models,aliases)
  const knownModels:string[]=[],unknownModels:string[]=[],modelIds=new Set<string>()
  for(const name of result.models){
    const id=lookup(name)
    if(!id){unknownModels.push(name);continue}
    knownModels.push(name)
    if(!Object.hasOwn(result.protocols,name)||result.protocols[name].includes(protocol))modelIds.add(id)
  }
  return {knownModels,unknownModels,modelIds:[...modelIds],catalogGroups:catalogGroupSuggestions(result,models,aliases)}
}
