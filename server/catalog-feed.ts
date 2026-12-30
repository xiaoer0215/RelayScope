import {createHash} from "node:crypto"
import {z} from "zod"
import {catalogAddress,validCatalogPath,type CatalogFeed} from "../src/api-catalog.ts"
import type {Protocol} from "../src/data.ts"
import type {Executor} from "./database.ts"
import {modelLookup} from "./directory-identifiers.ts"
import {discoverModels,extractModelCatalog,ModelCatalogError,requestCatalogJson} from "./probe/models.ts"
import {getModels} from "./repository.ts"
import {getSuites} from "./suites.ts"
import {AppError} from "./validation.ts"

const fieldPath=z.string().trim().max(120).refine(validCatalogPath,"请核对 JSON 字段路径")
const customFeed=z.object({method:z.enum(["GET","POST"]),listPath:fieldPath,idPath:fieldPath}).strict()
const picodeFeed=z.object({kind:z.literal("picode-pricing")}).strict()
export const catalogFeed=z.union([customFeed,picodeFeed])

export type CatalogMeta={source:"picode-pricing",groups:{name:string,discount:number}[],models:{id:string,groups:string[],modelRatio:number|null,completionRatio:number|null,modelPrice:number|null}[]}
const isCustomFeed=(feed:CatalogFeed):feed is import("../src/api-catalog.ts").CustomCatalogFeed=>("kind" in feed)===false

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
  if(!isCustomFeed(feed)){
    if(feed.kind!=="picode-pricing")throw new AppError(400,"不支持的 API 目录格式")
    if(url.pathname!=="/api/app_admin/models/pricing")throw new AppError(400,"Picode 价格接口地址必须是 /api/app_admin/models/pricing")
    return readPicodePricing(url,signal)
  }
  const custom=feed
  const body=await requestCatalogJson(url,url.pathname,custom.method,protocol,token,signal)
  const list=field(body,custom.listPath)
  if(!Array.isArray(list))throw new ModelCatalogError(200,"请核对 JSON 字段路径")
  const data=list.map(item=>{
    if(!custom.idPath||typeof item==="string")return item
    return {id:field(item,custom.idPath),supported_endpoint_types:field(item,"supported_endpoint_types")}
  })
  const {entries}=extractModelCatalog({models:data},protocol)
  if(list.length&&!entries.length)throw new ModelCatalogError(200,"请核对 JSON 字段路径")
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

function signedPicodeHeaders(body="{}"){
  const timestamp=Math.floor(Date.now()/1000).toString()
  const signature=createHash("md5").update(body+"_"+timestamp+"_pingcode-web").digest("hex")
  return {T:timestamp,S:signature}
}

function finiteRatio(value:unknown){
  return typeof value==="number"&&Number.isFinite(value)&&value>=0&&value<=1000000?value:null
}

async function readPicodePricing(url:URL,signal:AbortSignal){
  const body="{}",headers=signedPicodeHeaders(body)
  const [pricing,groups]=await Promise.all([
    requestCatalogJson(url,"/api/app_admin/models/pricing","POST","openai","",signal,false,headers),
    requestCatalogJson(url,"/api/web/group/list","POST","openai","",signal,false,headers)
  ])
  const payload=pricing&&typeof pricing.data==="object"&&pricing.data!==null&&!Array.isArray(pricing.data)?pricing.data as Record<string,unknown>:null
  const list=payload?.data
  if(!Array.isArray(list))throw new ModelCatalogError(200,"Picode 价格接口没有返回有效的型号列表")
  const rows=list.slice(0,500).filter(item=>item&&typeof item==="object"&&!Array.isArray(item)) as Record<string,unknown>[]
  const entries=rows.map(row=>({
    id:typeof row.model_name==="string"?row.model_name:"",
    supported_endpoint_types:Array.isArray(row.supported_endpoint_types)?row.supported_endpoint_types:[]
  }))
  const {entries:parsed}=extractModelCatalog({models:entries},"openai")
  if(list.length&&!parsed.length)throw new ModelCatalogError(200,"Picode 价格接口没有返回可识别型号")
  const found=new Map<string,Set<Protocol>>()
  for(const {id,protocols} of parsed){
    const routes=found.get(id)??new Set<Protocol>()
    for(const route of protocols)routes.add(route)
    found.set(id,routes)
  }
  const groupPayload=groups&&typeof groups.data==="object"&&groups.data!==null&&!Array.isArray(groups.data)?groups.data as Record<string,unknown>:null
  const groupRows=groupPayload?.rows
  if(!Array.isArray(groupRows))throw new ModelCatalogError(200,"Picode 分组接口没有返回有效数据")
  const groupList=groupRows.slice(0,80).flatMap(item=>{
    if(!item||typeof item!=="object"||Array.isArray(item))return []
    const row=item as Record<string,unknown>
    const name=typeof row.name==="string"?row.name.trim().slice(0,80):""
    const discount=finiteRatio(row.discount)
    return name&&discount!==null?[{name,discount}]:[]
  })
  const metadataModels=rows.flatMap(row=>{
    const id=typeof row.model_name==="string"?row.model_name.trim():""
    if(!id||!found.has(id))return []
    const groups=Array.isArray(row.enable_groups)?row.enable_groups.filter((value):value is string=>typeof value==="string").slice(0,40):[]
    return [{id,groups,modelRatio:finiteRatio(row.model_ratio),completionRatio:finiteRatio(row.completion_ratio),modelPrice:finiteRatio(row.model_price)}]
  })
  return {models:[...found.keys()],protocols:Object.fromEntries([...found].filter(([,routes])=>routes.size).map(([id,routes])=>[id,[...routes]])),meta:{source:"picode-pricing",groups:groupList,models:metadataModels} satisfies CatalogMeta}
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
  return {knownModels,unknownModels,modelIds:[...modelIds]}
}
