import {createCipheriv,createDecipheriv,hkdfSync,randomBytes} from "node:crypto"
import type {FastifyInstance} from "fastify"
import {z} from "zod"
import {addCatalogModels,catalogAddress,catalogIntervals,type ApiCatalogSettings,type CatalogResult,type CatalogStatus} from "../src/api-catalog.ts"
import type {ServiceRecord} from "../src/contracts.ts"
import type {Protocol} from "../src/data.ts"
import {operator,rate} from "./auth.ts"
import {catalogFeed,matchCatalog,readCatalog} from "./catalog-feed.ts"
import {secret,type Database,type Executor} from "./database.ts"
import {ModelCatalogError} from "./probe/models.ts"
import {getServices,recordChange,saveService} from "./repository.ts"
import {AppError,ephemeralToken,protocolKey,serviceId,shortId} from "./validation.ts"

const hour=3600000
const enabledSource=z.object({
  enabled:z.literal(true),address:z.string().trim().min(1).max(280),protocol:protocolKey,
  groupIds:z.array(shortId).min(1).max(40).refine(ids=>new Set(ids).size===ids.length,"请选择同协议的同步分组"),
  token:z.union([ephemeralToken,z.literal("")]).optional(),feed:catalogFeed.optional(),
  intervalHours:z.literal(catalogIntervals)
}).strict()
export const apiCatalogConfig=z.discriminatedUnion("enabled",[enabledSource,z.object({enabled:z.literal(false)}).strict()])
type Source=z.infer<typeof apiCatalogConfig>
type Stored={
  service_id:string,domain:string,address:string,protocol_name:Protocol,group_ids:string,feed_settings:string|null,
  interval_hours:ApiCatalogSettings["intervalHours"],version_id:string,ciphertext:string,
  next_run:number,lease_until:number,last_run:number|null,last_result:string|null
}
function isVendorCatalogFeed(feed:ApiCatalogSettings["feed"]):feed is Extract<NonNullable<ApiCatalogSettings["feed"]>,{kind:"auto"}>&{groupByVendor:true}{
  return !!feed&&"kind" in feed&&feed.kind==="auto"&&feed.groupByVendor===true
}

function settings(row:Stored):ApiCatalogSettings{
  return {address:row.address,protocol:row.protocol_name,groupIds:JSON.parse(row.group_ids),
    intervalHours:row.interval_hours,feed:row.feed_settings?catalogFeed.parse(JSON.parse(row.feed_settings)):undefined}
}

function sameCatalogRequestFeed(left?:ApiCatalogSettings["feed"],right?:ApiCatalogSettings["feed"]){
  const requestShape=(feed:ApiCatalogSettings["feed"])=>(feed&&"kind" in feed&&feed.kind==="auto"?
    {...feed,groupByVendor:undefined,vendorGroups:undefined}:feed)
  return JSON.stringify(requestShape(left))===JSON.stringify(requestShape(right))
}

// Bind each credential to the exact outbound request and the approved scope.
// Changing the destination must never forward a previously saved API key.
function envelope(env:NodeJS.ProcessEnv,row:Omit<Stored,"ciphertext"|"last_run"|"last_result"|"next_run"|"lease_until">){
  const raw=secret(env,"SUPPLIER_KEY")
  if(!/^[0-9a-f]{64}$/i.test(raw)||["SESSION_SECRET","AUTH_KEY","COMPANY_KEY","OFFER_KEY","PAYMENT_SECRET","COLLECTOR_SECRET","VISIT_SECRET"]
    .some(name=>secret(env,name).toLowerCase()===raw.toLowerCase()))
    throw new AppError(503,"尚未配置独立的供应商托管密钥")
  const binding=Buffer.from(JSON.stringify([row.service_id,row.domain,row.version_id,row.address,row.protocol_name,row.group_ids,row.feed_settings,row.interval_hours]))
  const key=Buffer.from(hkdfSync("sha256",Buffer.from(raw,"hex"),"relayscope/api-catalog/v1",binding,32))
  return {key,binding}
}
function seal(env:NodeJS.ProcessEnv,row:Parameters<typeof envelope>[1],token:string){
  if(!token)return ""
  const {key,binding}=envelope(env,row)
  try{
    const iv=randomBytes(12),cipher=createCipheriv("aes-256-gcm",key,iv)
    cipher.setAAD(binding)
    const body=Buffer.concat([cipher.update(token,"utf8"),cipher.final()])
    return Buffer.concat([iv,cipher.getAuthTag(),body]).toString("base64url")
  }finally{key.fill(0)}
}
function open(env:NodeJS.ProcessEnv,row:Stored){
  if(!row.ciphertext)return ""
  const {key,binding}=envelope(env,row)
  try{
    const value=Buffer.from(row.ciphertext,"base64url"),decipher=createDecipheriv("aes-256-gcm",key,value.subarray(0,12))
    decipher.setAuthTag(value.subarray(12,28))
    decipher.setAAD(binding)
    const plain=Buffer.concat([decipher.update(value.subarray(28)),decipher.final()])
    try{return plain.toString("utf8")}finally{plain.fill(0)}
  }catch{throw new AppError(409,"托管令牌已失效，请重新提交")}
  finally{key.fill(0)}
}

function checkGroups(site:ServiceRecord,source:ApiCatalogSettings){
  const selected=site.groups.filter(group=>source.groupIds.includes(group.id))
  if(!source.groupIds.length||selected.length!==source.groupIds.length)
    throw new AppError(400,"请选择同协议的同步分组")
  const vendorFeed=isVendorCatalogFeed(source.feed)?source.feed:undefined
  if(!vendorFeed&&selected.some(group=>group.protocol!==source.protocol))throw new AppError(400,"请选择同协议的同步分组")
  if(vendorFeed){
    const routes=vendorFeed.vendorGroups??[]
    const activeRoutes=routes.filter(route=>site.groups.some(group=>group.id===route.groupId))
    if(selected.some(group=>!activeRoutes.some(route=>route.groupId===group.id))||activeRoutes.some(route=>{
      const group=site.groups.find(item=>item.id===route.groupId)
      return !group||group.protocol!==route.protocol||route.name.length>32
    })||new Set(activeRoutes.map(route=>route.groupId)).size!==activeRoutes.length)
      throw new AppError(400,"自动分组配置已变化，请重新读取型号")
  }
}

export async function savedCatalogKey(db:Database,env:NodeJS.ProcessEnv,service:string,actor:string,
  request:Pick<ApiCatalogSettings,"address"|"protocol"|"feed">){
  const [row]=await db.rows<Stored>("SELECT c.* FROM api_catalog_sources c JOIN services s ON s.service_id=c.service_id AND s.domain=c.domain WHERE c.service_id=? AND s.active=1",[service])
  if(!row?.ciphertext||request.protocol!==row.protocol_name||
    catalogAddress(request.address,request.protocol,!!request.feed)!==row.address||
    !sameCatalogRequestFeed(request.feed,row.feed_settings?catalogFeed.parse(JSON.parse(row.feed_settings)):undefined))
    throw new AppError(409,"接口配置已变更，请重新填写 API Key 或选择公开接口。")
  await recordChange(db,actor,"读取托管 API 型号",service,row.domain)
  return open(env,row)
}

export async function saveApiCatalogSource(tx:Executor,env:NodeJS.ProcessEnv,site:ServiceRecord,input:Source,actor:string){
  if(env.DATA_MODE!=="live"||site.simulated)throw new AppError(409,"仅正式模式可用")
  const [old]=await tx.rows<Stored>("SELECT * FROM api_catalog_sources WHERE service_id=?"+(tx.driver==="mysql"?" FOR UPDATE":""),[site.id])
  if(!input.enabled){
    if(old){
      await tx.run("DELETE FROM api_catalog_sources WHERE service_id=?",[site.id])
      await recordChange(tx,actor,"停用 API 型号同步",site.id,site.domain)
    }
    return
  }
  if(!site.active)throw new AppError(409,"请先保存并确认服务商域名")
  checkGroups(site,input)
  const address=catalogAddress(input.address,input.protocol,!!input.feed)
  if(!address||input.token&&input.token.length>=8&&address.includes(input.token))throw new AppError(400,"请填写有效的 HTTPS API 根地址")
  const scope={service_id:site.id,domain:site.domain,version_id:randomBytes(16).toString("hex"),
    address,protocol_name:input.protocol,group_ids:JSON.stringify(input.groupIds),interval_hours:input.intervalHours,
    feed_settings:input.feed?JSON.stringify(input.feed):null}
  // An omitted key preserves an existing secret only for an unchanged request.
  // The empty string explicitly selects a public, unauthenticated catalog.
  let token=input.token
  if(token===undefined&&old?.ciphertext){
    if(old.domain!==scope.domain||old.address!==address||old.protocol_name!==scope.protocol_name||
      !sameCatalogRequestFeed(old.feed_settings?catalogFeed.parse(JSON.parse(old.feed_settings)):undefined,input.feed))
      throw new AppError(409,"接口配置已变更，请重新填写 API Key 或选择公开接口。")
    token=open(env,old)
  }
  const ciphertext=seal(env,scope,token??"")
  const values=[site.domain,address,scope.protocol_name,scope.group_ids,scope.feed_settings,scope.interval_hours,scope.version_id,ciphertext,Date.now(),site.id]
  if(old)await tx.run("UPDATE api_catalog_sources SET domain=?,address=?,protocol_name=?,group_ids=?,feed_settings=?,interval_hours=?,version_id=?,ciphertext=?,next_run=?,lease_until=0,last_run=NULL,last_result=NULL WHERE service_id=?",values)
  else await tx.run("INSERT INTO api_catalog_sources(domain,address,protocol_name,group_ids,feed_settings,interval_hours,version_id,ciphertext,next_run,service_id,lease_until) VALUES(?,?,?,?,?,?,?,?,?,?,0)",values)
  await recordChange(tx,actor,"配置 API 型号同步",site.id,site.domain+" · "+scope.protocol_name+" · "+input.groupIds.length+" · "+input.intervalHours+"h")
}

function failure(error:unknown,timeout:boolean):CatalogResult{
  if(error instanceof ModelCatalogError&&error.upstreamStatus&&error.upstreamStatus!==200)
    return {outcome:"failed",reason:"上游响应",upstreamStatus:error.upstreamStatus}
  const reason=timeout?"没有在规定时间内收到响应。":error instanceof AppError?error.message:"读取失败"
  return {outcome:"failed",reason}
}

async function runSource(db:Database,env:NodeJS.ProcessEnv,row:Stored,signal:AbortSignal){
  const now=Date.now(),lease=now+90000
  const key=[row.service_id,row.version_id,lease]
  const guard=" WHERE service_id=? AND version_id=? AND lease_until=?"
  if(signal.aborted||!await db.run("UPDATE api_catalog_sources SET lease_until=? WHERE service_id=? AND version_id=? AND next_run<=? AND lease_until<=?",
    [lease,row.service_id,row.version_id,now,now]))return
  const timeout=AbortSignal.timeout(18000)
  try{
    const source=settings(row)
    const [site]=await getServices(db,false,row.service_id)
    if(!site||site.simulated||site.domain!==row.domain)throw new AppError(409,"官网已变更，请刷新页面")
    checkGroups(site,source)
    if(!(await db.rows("SELECT 1 FROM api_catalog_sources"+guard,key)).length)return
    const result=await readCatalog(source.address,source.protocol,open(env,row),AbortSignal.any([signal,timeout]),source.feed)
    signal.throwIfAborted()
    await db.transaction(async tx=>{
      const lock=tx.driver==="mysql"?" FOR UPDATE":""
      // Use the same lock order as the service editor. Never hold either lock
      // during the network request, or accept a result after revocation.
      if(lock)await tx.rows("SELECT service_id FROM services WHERE service_id=?"+lock,[row.service_id])
      if(!(await tx.rows("SELECT 1 FROM api_catalog_sources"+guard+lock,key)).length)return
      const [current]=await getServices(tx,false,row.service_id)
      if(!current||current.simulated||current.domain!==row.domain)throw new AppError(409,"官网已变更，请刷新页面")
      checkGroups(current,source)
      const matched=await matchCatalog(tx,result,source.protocol)
      let added=0,limited=false
      const vendorFeed=isVendorCatalogFeed(source.feed)?source.feed:undefined
      const catalogGroups=vendorFeed?matched.catalogGroups:[]
      const groups=current.groups.map(group=>{
        if(!source.groupIds.includes(group.id))return group
        const route=vendorFeed?.vendorGroups?.find(item=>item.groupId===group.id)
        const target=route&&catalogGroups.find(item=>item.name===route.name&&item.protocol===route.protocol)
        const modelIds=vendorFeed?(target?.modelIds??[]):matched.modelIds
        const next=addCatalogModels(group.modelIds,modelIds)
        added+=next.modelIds.length-group.modelIds.length
        limited||=next.limited
        return {...group,modelIds:next.modelIds}
      })
      signal.throwIfAborted()
      if(added)await saveService(tx,{...current,groups},"API 型号同步")
      const time=Date.now()
      const known=vendorFeed?new Set((vendorFeed.vendorGroups??[]).filter(route=>source.groupIds.includes(route.groupId)).flatMap(route=>
        catalogGroups.find(group=>group.name===route.name&&group.protocol===route.protocol)?.modelIds??[])).size:matched.modelIds.length
      const summary:CatalogResult={outcome:"ok",models:result.models.length,known,added,limited}
      await tx.run("UPDATE api_catalog_sources SET next_run=?,last_run=?,last_result=?,lease_until=0"+guard,
        [time+source.intervalHours*hour,time,JSON.stringify(summary),...key])
    })
  }catch(error){
    if(signal.aborted){
      await db.run("UPDATE api_catalog_sources SET lease_until=0"+guard,key)
      return
    }
    const time=Date.now()
    await db.run("UPDATE api_catalog_sources SET next_run=?,last_run=?,last_result=?,lease_until=0"+guard,
      [time+hour,time,JSON.stringify(failure(error,timeout.aborted)),...key])
  }
}

export async function runApiCatalogJobs(db:Database,env:NodeJS.ProcessEnv,signal:AbortSignal){
  if(env.DATA_MODE!=="live"||signal.aborted)return
  const now=Date.now()
  const due=await db.rows<Stored>("SELECT c.* FROM api_catalog_sources c JOIN services s ON s.service_id=c.service_id AND s.domain=c.domain "+
    "WHERE s.active=1 AND c.next_run<=? AND c.lease_until<=? ORDER BY c.next_run,c.service_id LIMIT 2",[now,now])
  const results=await Promise.allSettled(due.map(row=>runSource(db,env,row,signal)))
  for(const result of results)if(result.status==="rejected")throw result.reason
}

export function registerApiCatalogJobs(app:FastifyInstance,db:Database,env:NodeJS.ProcessEnv,worker:boolean){
  if(env.DATA_MODE!=="live")return
  app.get("/api/v1/ops/service/api-catalog",{config:rate(60)},async(req,reply)=>{
    operator(req)
    reply.header("Cache-Control","private, no-store")
    const {service}=z.object({service:serviceId}).strict().parse(req.query)
    const [row]=await db.rows<Stored>("SELECT c.* FROM api_catalog_sources c JOIN services s ON s.service_id=c.service_id AND s.domain=c.domain WHERE c.service_id=? AND s.active=1",[service])
    const source:CatalogStatus|null=row?{...settings(row),hasToken:!!row.ciphertext,running:row.lease_until>Date.now(),
      lastRun:row.last_run===null?null:Number(row.last_run),nextRun:Number(row.next_run),result:row.last_result?JSON.parse(row.last_result):null}:null
    return {source}
  })
  if(!worker)return
  const stop=new AbortController()
  let running:Promise<void>|undefined
  const tick=()=>{
    if(stop.signal.aborted||running)return
    running=runApiCatalogJobs(db,env,stop.signal).catch(()=>console.error("无法执行 API 型号同步")).finally(()=>{running=undefined})
  }
  const timer=setInterval(tick,30000)
  timer.unref()
  app.addHook("onReady",async()=>{tick()})
  app.addHook("onClose",async()=>{clearInterval(timer);stop.abort();await running})
}
