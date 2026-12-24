import https from "node:https"
import {createHash,randomUUID} from "node:crypto"
import type {FastifyInstance} from "fastify"
import {z} from "zod"
import {publicLanding} from "./public-landing.ts"
import {monitorRequest,publicHost} from "./network.ts"
import {iconByteLimit,iconCandidates,iconPng} from "./site-icon.ts"
import {AppError,hostname} from "./validation.ts"
import {safeContent} from "./text.ts"
import type {Database,Executor} from "./database.ts"
import {getModels,recordChange} from "./repository.ts"
import {dedicatedAccount,readApplicationAccount} from "./probe/accounts.ts"
import {discoveredGroupId,modelLookup,type PublicDeclaration} from "./directory-identifiers.ts"
import {getSuites} from "./suites.ts"
import {rate,operator} from "./auth.ts"
import type {Model,Protocol} from "../src/data.ts"
import type {Detection} from "../src/community.ts"
import type {GroupRecord} from "../src/contracts.ts"
import {aliasPattern,baseAddress,protocolOf} from "../src/endpoint.ts"
import {announcementFeed,deniedNotices,noticeArchive,previewNotices,privateNotices,publicPayload,publicPaymentMethods,publicRechargeRatio} from "./public-metadata.ts"

type Dict=Record<string,unknown>
const object=(data:unknown):Dict=>typeof data==="object"&&data!==null&&!Array.isArray(data)?data as Dict:{}
const array=(data:unknown):unknown[]=>Array.isArray(data)?data:[]
const text=(value:unknown,n=80)=>typeof value==="string"?value.replace(/<[^>]{0,200}>|[\u0000-\u001f\u007f]/g," ").trim().slice(0,n):""
const factor=(raw:unknown)=>{
  if(typeof raw!=="number"&&(typeof raw!=="string"||!/^\d+(?:\.\d+)?$/.test(raw)))return null
  const n=Number(raw)
  return Number.isFinite(n)&&n>=0&&n<=999?n:null
}

export type PublicData={iconDomain?:string,subSettings?:unknown,notice?:unknown,plaza?:unknown,status?:unknown,pricing?:unknown,html?:string}
export {publicAnnouncements,publicRechargeRatio,publicPaymentMethods} from "./public-metadata.ts"

export function recognize(domain:string,docs:PublicData,models:Model[],aliases=new Map<string,string>()){
  const status=object(publicPayload(docs.status))
  const config=object(publicPayload(docs.subSettings))
  const source=object(docs.pricing)
  const pricing=Array.isArray(object(source.data).data)?object(source.data):source
  const plaza=object(publicPayload(docs.plaza))
  const isSub=!!config.site_name||config.model_plaza_enabled!==undefined||Array.isArray(plaza.groups)
  const platform:Detection["platform"]=isSub?"Sub2API":status.system_name||pricing.group_ratio||pricing.usable_group?"New API":"未识别"
  const rawName=text(config.site_name||status.system_name,36)
  const title=docs.html?.match(/<title\b[^>]*>([^<]{1,150})<\/title>/i)?.[1].split(/[|｜—]/)[0]
  const name=rawName||text(title,36)||domain.split(".")[0].slice(0,36)
  const lookup=modelLookup(models,aliases)
  const unknown=new Set<string>()
  const unlinked=new Map<string,Map<string,Set<Protocol>>>()
  const found=new Map<string,GroupRecord>()
  const info:string[]=[]
  const identity=new Set<string>()
  let shortened=false
  function add(label:string,rate:unknown,protocol:Protocol|undefined,modelName:string,description:string){
    if(!modelName||!label)return
    const model=lookup(modelName)
    if(!model||!protocol){
      if(!model&&unknown.size<80)unknown.add(modelName)
      if(aliasPattern.test(modelName)&&!/^sk[-_]|^bearer/i.test(modelName)){
        const aliases=unlinked.get(label)??new Map<string,Set<Protocol>>()
        if((unlinked.size<80||unlinked.has(label))&&(aliases.size<200||aliases.has(modelName))){
          const endpoints=aliases.get(modelName)??new Set<Protocol>()
          if(protocol)endpoints.add(protocol)
          aliases.set(modelName,endpoints)
          unlinked.set(label,aliases)
        }
      }
      return
    }
    const key=label+"/"+protocol
    let group=found.get(key)
    if(!group){
      if(found.size>=40){shortened=true;return}
      let display=label.slice(0,32)
      if(identity.has(display))display=label.slice(0,18)+" · "+protocol
      if(identity.has(display))display=label.slice(0,22)+" · "+(found.size+1)
      identity.add(display)
      group={id:discoveredGroupId(label,protocol),name:display,ratio:factor(rate),protocol,
        use:description||label,modelIds:[],concurrency:null,rpm:null}
      found.set(key,group)
    }
    if(!group.modelIds.includes(model)&&group.modelIds.length<80)group.modelIds.push(model)
  }
  if(isSub){
    const rawGroups=plaza.groups??plaza.items
    const plazaGroups=Array.isArray(rawGroups)?rawGroups:Object.values(object(rawGroups))
    for(const item of plazaGroups.slice(0,400)){
      const group=object(item)
      if(group.is_exclusive===true)continue
      const groupName=text(group.name||group.group_name,50)
      const rawModels=group.models??group.model_list??group.model_ids??group.items
      for(const row of array(rawModels).slice(0,2000)){
        const m=object(row)
        const protocol=protocolOf(text(m.platform)||text(m.protocol)||text(group.platform))
        add(groupName,group.rate_multiplier??group.ratio??group.rate,protocol,text(m.name||m.id||row),text(group.description||group.desc,120))
      }
    }
    if(config.model_plaza_require_auth===true&&!docs.plaza)info.push("站方要求登录后查看模型广场，未读取非公开内容。")
    if(config.model_plaza_enabled===false)info.push("站方未开放模型广场。")
  }else{
    const ratios=object(pricing.group_ratio),visible=object(pricing.usable_group)
    const names=object(pricing.user_group_display_names)
    const keys=Object.keys(visible).length?Object.keys(visible):Object.keys(ratios)
    for(const row of array(pricing.data).slice(0,5000)){
      const model=object(row)
      const available=array(model.enable_groups).map(a=>text(a)).filter(Boolean)
      const groups=available.includes("all")?keys:available.filter(k=>!Object.keys(visible).length||Object.hasOwn(visible,k))
      const endpoints=array(model.supported_endpoint_types)
      for(const key of groups.slice(0,60)){
        const protocols=new Set((endpoints.length?endpoints:["openai"]).slice(0,8).map(ep=>protocolOf(text(ep))).filter(Boolean))
        if(!protocols.size)protocols.add(undefined)
        for(const protocol of protocols)add(text(names[key],50)||key,ratios[key],protocol,text(model.model_name),text(visible[key],120))
      }
    }
  }
  const groups=Array.from(found.values())
  if(platform==="未识别")info.push("未识别到系统，网站可能采用自研方案，请手动填写信息。")
  else if(!groups.length&&!unknown.size)info.push("未读取到可关联的公开分组，提交后由管理人员核对。")
  if(shortened)info.push("公开分组较多，已选取前 40 组供审核。")
  if(unknown.size)info.push("部分标识尚未关联模型目录，待审核时核对。")
  if(groups.some(g=>g.ratio===null))info.push("未公开的倍率保留为空，不推测为 1 倍。")
  const base=baseAddress(text(config.api_base_url,260),"openai")
  const root="https://"+domain
  const access=base&&new URL(base).hostname===domain?base:root
  if(base&&base!==access)info.push("站方公布了不同域名的 API 地址，请管理人员核对后设置。")
  const summary=text(config.site_subtitle||status.system_notice,240)||name+" 提供 AI 模型 API 接入服务。"
  const {archive,noticeIssue}=noticeArchive(status,config,docs.notice)
  const preview=previewNotices(archive??announcementFeed(status,config,undefined))
  const data:Detection={domain,name,summary,access,platform,groups,unmatched:[...unknown],info,announcements:preview.map(entry=>entry.text)}
  if(preview.some(entry=>entry.publishedAt))data.announcementTimes=preview.map(item=>item.publishedAt??null)
  const paymentMethods=platform==="未识别"?undefined:publicPaymentMethods(status,config)
  if(paymentMethods)data.paymentMethods=paymentMethods
  const rechargeRatio=platform==="New API"?publicRechargeRatio(docs.status):undefined
  if(rechargeRatio!==undefined)data.rechargeRatio=rechargeRatio
  const icons=iconCandidates(docs.iconDomain??domain,docs.html,[
    config.site_favicon,config.favicon,status.favicon,status.site_favicon,config.site_logo,status.logo
  ])
  // This is deliberately separate from a submission or dedicated-account preview.
  const declarations:PublicDeclaration[]|undefined=groups.length||unlinked.size?[...unlinked].map(([name,entries])=>{
    const aliases=[...entries.keys()].sort()
    const protocols:NonNullable<PublicDeclaration["protocols"]>={}
    for(const alias of aliases)for(const protocol of entries.get(alias)!)(protocols[protocol]??=[]).push(alias)
    return {name,aliases,protocols}
  }):undefined
  return {data,icons,archive,noticeIssue,declarations}
}

export function offlineDirectory(domain:string):PublicData{
  if(domain.startsWith("empty."))return {}
  const name=domain.split(".")[0].slice(0,27)+" API"
  const logo="data:image/png;base64,"+(domain.startsWith("sub")?"iVBORw0KGgoAAAANSUhEUgAAAEAAAABACAYAAACqaXHeAAABoUlEQVR4nO2bTW6EMAyFnafuy9W67ppjoCL1Fp11171abkDFAgmhYZKQPyePbzWaGDHPz9igIWZZFnExPGZ3kELsOBtXjHmVgFaFhyTCPEtAL8J9EgEW8Wfa4ArojaNGnC30zF4rhBywub+xaYaQY95/vujc3wMhB0IOhBwIORBy3nKfwI5zUPzwCItXXQFWufgV+ksAzO4X6QGxTJ8f3rHfv386KsAmcj+3+JW7Bwix+9UroFbjy5YAG+j+GaXcT5qAVsae+iY4FXQ/WQJaa3yqK6A0YHa/eAVoaXzJEmAbHHvJEmAbHXvqmuBU0f3LCajh/pn42MsQ0oj7r8THJAFXT9rq2CtaAUPGxnc04moVIOakV9HiftYKKOm+6/skCbAdup+tAmq477tedQxOke77igtJAiQx2sfe5T9Ghsr38qGlvcb7/GZIAbS6r+JhKOcE8jkOQux+ExUQe//hOt7kfE9Qu/sr94uSQg6EHAg5EHLgs7WsV+w4m7sCxHODYW9smiHkYPvAVAV7rThb6JWjRrgCeuKZNnNvnl64t8//Axjr1GJdA7pZAAAAAElFTkSuQmCC":"iVBORw0KGgoAAAANSUhEUgAAAEAAAABACAYAAACqaXHeAAABnklEQVR4nO2b3Y2DMBCE16M0QB1HV/d2EdVEPF5XruMogRMPSAiF2OC/tYfvKQqOyMwsu0TBZp5ncdE/J/cihdixM6415pMBtQo/Y4R5Z0Arwn2MAIv4I21wLWiNvUYcHWiZrVYIOWBLf2XVDCHHfP380aW/BUIOhBwIORByIOQ8Up/Ajt2p9f1zkmYqwCoXv0B/CYA5/Sw9IJTh29/I1++kowJspPRTi1+4e4AQp1+8Ako1vmQG2JPpH5Er/agG1DL21DfBIWP60QyorfGproDcgDn97BWgpfFFM8BWOPaiGWArHXvqmuBQMP3LBpRI/0h86GUIqST9T+JDTMDVk9Y69rJWQJ+w8e2DuFoFCDnpVbSkn7QCcqbvej+KAbbB9JNVQIn0fY8XHYNDYPq+4s6YAImM9rF3+Y+RvvC9/NnSXtb7fGdIBrSmr+LHUMoJ5PM5CHH6VVRA6P2H6/Mm5XOC2tNfuB+UFHIg5EDIgZADn61lrWLHztwVIJ4bDFtj1QwhB+sLpirYasXRgVbZa4RrQUu802buzdMz9/b5f5tQ0B4KJCKpAAAAAElFTkSuQmCC")
  if(domain.startsWith("sub"))return {subSettings:{data:{site_name:name,site_logo:logo}},plaza:{data:{groups:[
    {name:"通用对话",platform:"openai",rate_multiplier:0.85,models:[{name:"gpt-5.2"},{name:"gpt-5-mini"}]},
    {name:"开发工具",platform:"anthropic",rate_multiplier:1.15,models:[{name:"claude-sonnet-4-5"},{name:"claude-opus-4-5"}]}
  ]}}}
  return {status:{data:{system_name:name,logo}},pricing:{usable_group:{standard:"通用接口",pro:"开发工具",media:"多模态"},
    user_group_display_names:{standard:"标准组",pro:"编程组",media:"多模态组"},group_ratio:{standard:1,pro:1.2,media:0.9},
    data:[{model_name:"gpt-5.2",enable_groups:["standard"],supported_endpoint_types:["openai"]},
      {model_name:"gpt-5-mini",enable_groups:["standard"],supported_endpoint_types:["openai"]},
      {model_name:"claude-sonnet-4-5",enable_groups:["pro"],supported_endpoint_types:["anthropic"]},
      {model_name:"gemini-3-pro",enable_groups:["media"],supported_endpoint_types:["gemini"]}]}}
}

type Host=Awaited<ReturnType<typeof publicHost>>
export async function readPublic(host:Host,path:string,signal:AbortSignal,maxBytes=1024*1024,onStatus?:(code:number)=>void){
  // Standalone metadata refreshes also use the anonymous monitoring route.
  // Ownership proofs and signed-in requests retain the original pinned connection.
  if(process.env.RS_MONITOR_PROXY&&host.agent===false&&/^\/api\/(?:status|notice|v1\/(?:settings\/public|announcements))(?:\?|$)/.test(path))
    host=await monitorRequest(()=>publicHost(host.servername,signal))
  return new Promise<Buffer|null>((resolve)=>{
    const request=https.request({...host,path,method:"GET",signal,headers:{Host:host.servername,Accept:"application/json,text/html,image/*,text/plain","User-Agent":"RelayScope/1.0 Public directory"}},res=>{
      onStatus?.(res.statusCode??0)
      if(res.statusCode!==200){res.destroy();resolve(null);return}
      const chunks:Buffer[]=[]
      let size=0
      res.on("data",(data:Buffer)=>{
        size+=data.length
        if(size>maxBytes){res.destroy();resolve(null);return}
        chunks.push(data)
      })
      res.on("end",()=>resolve(Buffer.concat(chunks)))
      res.on("error",()=>resolve(null))
      res.on("aborted",()=>resolve(null))
    })
    request.on("error",()=>resolve(null))
    request.end()
  })
}
type HttpResult={status:number,headers:import("node:http").IncomingHttpHeaders,body:Buffer}
function requestPublic(host:Host,path:string,method:"GET"|"POST",signal:AbortSignal,payload?:Record<string,string>,extraHeaders:Record<string,string>={}):Promise<HttpResult>{
  return new Promise((resolve,reject)=>{
    const headers:Record<string,string>={Host:host.servername,Accept:"application/json", "User-Agent":"RelayScope/1.0 Public directory",...extraHeaders}
    if(payload)headers["Content-Type"]="application/json"
    const request=https.request({...host,path,method,signal,headers},response=>{
      const chunks:Buffer[]=[]
      let size=0
      response.on("data",(chunk:Buffer)=>{
        size+=chunk.length
        if(size>512000){response.destroy();reject(new AppError(502,"目标站点响应过大"));return}
        chunks.push(chunk)
      })
      response.on("end",()=>resolve({status:response.statusCode??0,headers:response.headers,body:Buffer.concat(chunks)}))
      response.on("error",()=>reject(new AppError(502,"暂时无法读取目标站点")))
      response.on("aborted",()=>reject(new AppError(502,"目标站点提前结束了响应")))
    })
    request.on("error",()=>reject(new AppError(502,"暂时无法连接目标站点")))
    request.end(payload?JSON.stringify(payload):undefined)
  })
}
function responseBody(result:HttpResult):unknown{
  try{return JSON.parse(result.body.toString("utf8"))}catch{return undefined}
}
const responseObject=(result:HttpResult)=>object(responseBody(result))
function responseData(result:HttpResult){
  const root=responseObject(result)
  if(root.success===false||result.status<200||result.status>=300)throw new AppError(422,"目标网站无法验证账号，可能需要验证码、二次验证或检查账号密码")
  return object(root.data??root)
}
function groupMetadata(raw:unknown){
  const root=object(raw)
  if(root.success===false)return []
  const payload=object(root.data??root)
  const source=Array.isArray(raw)?raw:Array.isArray(root.data)?root.data:payload.groups??payload.items??payload
  const result:{id:string,name:string,ratio:number|null,use:string,models:string[],protocol?:Protocol}[]=[]
  const modelNames=(row:Dict)=>array(row.models??row.model_list??row.model_ids).slice(0,1500)
    .map(m=>text(object(m).name??object(m).id??object(m).model_name??m)).filter(m=>aliasPattern.test(m)&&!/^sk[-_]|^bearer/i.test(m))
  const idOf=(value:unknown)=>typeof value==="number"&&Number.isSafeInteger(value)?String(value):text(value,80)
  if(Array.isArray(source)){
    for(const rawItem of source.slice(0,200)){
      const item=object(rawItem)
      const name=text(item.name||item.group||item.key,50)
      if(name)result.push({id:idOf(item.id??item.key)||name,models:modelNames(item),protocol:protocolOf(item.platform??item.protocol),name,ratio:factor(item.ratio??item.group_ratio??item.rate??item.rate_multiplier),use:text(item.description||item.desc||item.display_name,120)})
    }
  }else{
    for(const [name,rawItem] of Object.entries(object(source)).slice(0,200)){
      const item=object(rawItem)
      const label=text(item.name||item.display_name||name,50)
      result.push({id:idOf(item.id??item.key)||name,models:modelNames(item),protocol:protocolOf(item.platform??item.protocol),name:label,ratio:factor(item.ratio??item.group_ratio??item.rate??item.rate_multiplier??rawItem),use:text(item.description||item.desc||item.display_name,120)})
    }
  }
  return result.filter(item=>item.name)
}

// Sub2API's groups endpoint intentionally returns group identity and
// multipliers. Models the account can actually use are exposed by the
// authenticated channels endpoint under each platform section.
function channelAvailableModels(raw:unknown,groups:ReturnType<typeof groupMetadata>){
  const root=object(raw)
  const payload=publicPayload(raw)
  const payloadObject=object(payload)
  const channels=Array.isArray(payload)?payload:Array.isArray(payloadObject.channels)?payloadObject.channels:Array.isArray(root.channels)?root.channels:[]
  const byId=new Map(groups.map(group=>[group.id,group]))
  const byName=new Map(groups.map(group=>[group.name.toLowerCase(),group]))
  let returned=false
  for(const channelRaw of channels){
    const channel=object(channelRaw)
    for(const platformRaw of array(channel.platforms)){
      const platform=object(platformRaw)
      const protocol=protocolOf(text(platform.platform))
      if(!protocol)continue
      const models=array(platform.supported_models).map(row=>text(object(row).name||object(row).model_name||row,160)).filter(Boolean)
      for(const groupRaw of array(platform.groups)){
        const entry=object(groupRaw)
        const id=typeof entry.id==="number"&&Number.isSafeInteger(entry.id)?String(entry.id):text(entry.id,80)
        const name=text(entry.name,50).toLowerCase()
        const group=(id&&byId.get(id))||byName.get(name)
        if(!group)continue
        returned=true
        if(!group.protocol)group.protocol=protocol
        for(const model of models)if(!group.models.includes(model)&&group.models.length<1500)group.models.push(model)
      }
    }
  }
  return returned
}
function applyAccountGroups(profile:Detection,privateGroups:ReturnType<typeof groupMetadata>,pricing?:unknown){
  const ratios=object(object(pricing).group_ratio)
  const names=object(object(pricing).user_group_display_names)
  const linked=new Set<string>()
  const groups=profile.groups.map(group=>{
    const name=group.name.replace(/ · (openai|responses|anthropic|google)$/,"").toLowerCase()
    const privateGroup=privateGroups.find(item=>{
      if(discoveredGroupId(item.name,group.protocol)===group.id||[item.name,item.id].some(v=>v.toLowerCase()===name))return true
      const key=Object.keys(ratios).find(name=>[item.name,item.id].some(v=>v.toLowerCase()===name.toLowerCase()))
      return !!key&&text(names[key],50).toLowerCase()===name
    })
    if(privateGroup)linked.add(privateGroup.id)
    const key=Object.keys(ratios).find(name=>name.toLowerCase()===group.name.toLowerCase())
    const ratio=privateGroup?.ratio??(key?factor(ratios[key]):null)
    return {...group,ratio:ratio??group.ratio,use:privateGroup?.use||group.use}
  })
  const rates=privateGroups.filter(g=>g.ratio!==null).length
  // Keep groups that lack models or a known protocol visible for review without
  // turning them into callable routes or guessing a default model.
  const unlinked=privateGroups.filter(g=>!linked.has(g.id)).map(({name,ratio,models,protocol})=>({
    name,ratio,models:models.slice(0,80),
    reason:!models.length?"models-unavailable" as const:!protocol?"protocol-unavailable" as const:"models-unmatched" as const
  }))
  for(const entry of unlinked)safeContent(entry.name,true)
  const info=privateGroups.length?profile.info.filter(message=>message!=="未读取到可关联的公开分组，提交后由管理人员核对。"):profile.info
  return {...profile,groups,info,accountRead:{at:Date.now(),groups:privateGroups.length,rates,unlinked}}
}
async function authenticatedProfile(db:Database,domain:string,username:string,password:string,readNotices:boolean){
  const signal=AbortSignal.timeout(12000)
  const {host,docs}=await fetchPublic(domain,signal,false,readNotices)
  const origin="https://"+host.servername
  const originHeaders={Origin:origin,Referer:origin+"/"}
  const models=await getModels(db)
  const aliases=new Map((await getSuites(db,models)).flatMap(s=>(s.aliases??[]).map(a=>[a,s.model] as [string,string])))
  const {data:publicProfile,icons,archive,noticeIssue}=recognize(domain,docs,models,aliases)
  publicProfile.logoId=await storeLogo(db,icons,signal,host)
  const platform=publicProfile.platform
  if(platform==="New API"){
    const login=responseData(await requestPublic(host,"/api/user/login","POST",signal,{username,password},originHeaders))
    const token=text(login.access_token,4096)
    const user=object(login.user)
    const userId=Number(user.id??login.id)
    if(!token||!Number.isSafeInteger(userId)||userId<1||login.requires_2fa===true||login.require_2fa===true)throw new AppError(422,"目标网站要求额外验证或未返回可用的临时登录会话")
    const auth={Authorization:"Bearer "+token,"New-Api-User":String(userId)}
    const [groupsResponse,pricingResponse]=await Promise.all([
      requestPublic(host,"/api/user/self/groups","GET",signal,undefined,auth),
      requestPublic(host,"/api/pricing","GET",signal,undefined,auth)
    ])
    const privateGroups=groupsResponse.status>=200&&groupsResponse.status<300?groupMetadata(responseBody(groupsResponse)):[]
    const rawPricing=pricingResponse.status===200?responseObject(pricingResponse):object(docs.pricing)
    const pricing=Array.isArray(object(rawPricing.data).data)?object(rawPricing.data):rawPricing
    const linked=privateGroups.filter(g=>g.models.length)
    const names=object(pricing.user_group_display_names)
    const catalogRows=array(pricing.data)
    const protocolsByModel=new Map(catalogRows.map(row=>[text(object(row).model_name),object(row).supported_endpoint_types]))
    const enrichedPricing=linked.length?{
      ...pricing,
      usable_group:{...object(pricing.usable_group),...Object.fromEntries(linked.map(g=>[g.id,g.use]))},
      group_ratio:{...object(pricing.group_ratio),...Object.fromEntries(linked.map(g=>[g.id,g.ratio??object(pricing.group_ratio)[g.id]]))},
      user_group_display_names:{...names,...Object.fromEntries(linked.map(g=>[g.id,text(names[g.id])||g.name]))},
      data:[...catalogRows,...linked.flatMap(g=>g.models.map(model_name=>({model_name,enable_groups:[g.id],supported_endpoint_types:protocolsByModel.get(model_name)})))]
    }:pricing
    const personal=recognize(domain,{...docs,pricing:enrichedPricing},models,aliases).data
    const enriched=personal?.groups.length?{...personal,announcements:publicProfile.announcements,logoId:publicProfile.logoId}:publicProfile
    const profile=applyAccountGroups(enriched,privateGroups,enrichedPricing)
    if(JSON.stringify(profile).includes(token))throw new AppError(422,"返回资料包含临时凭据，无法导入")
    return {profile,archive,noticeIssue}
  }
  if(platform==="Sub2API"){
    const login=responseData(await requestPublic(host,"/api/v1/auth/login","POST",signal,{email:username,password},originHeaders))
    const token=text(login.access_token,4096)
    if(!token||login.requires_2fa===true)throw new AppError(422,"目标网站要求额外验证或未返回可用的临时登录会话")
    const auth={Authorization:"Bearer "+token}
    const [groupsResponse,ratesResponse]=await Promise.all([
      requestPublic(host,"/api/v1/groups/available","GET",signal,undefined,auth),
      requestPublic(host,"/api/v1/groups/rates","GET",signal,undefined,auth).catch(error=>{
        if(error instanceof AppError)return undefined
        throw error
      })
    ])
    const groupsBody=responseBody(groupsResponse)
    if(groupsResponse.status<200||groupsResponse.status>=300||publicPayload(groupsBody)===undefined)
      throw new AppError(422,"账号已登录，但分组读取失败。请稍后重试或确认该账号的分组权限。")
    const privateGroups=groupMetadata(groupsBody)
    const rates=ratesResponse&&ratesResponse.status>=200&&ratesResponse.status<300?publicPayload(responseBody(ratesResponse)):undefined
    const rateMap=object(object(rates).rates??object(rates).group_rates??rates)
    for(const group of privateGroups){
      const key=Object.keys(rateMap).find(name=>name===group.id||name.toLowerCase()===group.name.toLowerCase())
      if(key)group.ratio=factor(rateMap[key])??group.ratio
    }
    const settings=object(publicPayload(docs.subSettings))
    // Anonymous visibility can omit groups granted to this account. Always read
    // the authenticated plaza, even when an anonymous snapshot was available.
    const plazaResponse=settings.model_plaza_enabled!==false?await requestPublic(host,"/api/v1/model-plaza","GET",signal,undefined,auth).catch(error=>{
      if(error instanceof AppError)return undefined
      throw error
    }):undefined
    const plazaBody=plazaResponse?responseObject(plazaResponse):undefined
    const plazaPayload=object(publicPayload(plazaBody))
    const plazaContents=plazaPayload.groups??plazaPayload.items
    const plazaAvailable=!!plazaResponse&&plazaResponse.status>=200&&plazaResponse.status<300&&
      (Array.isArray(plazaContents)||plazaContents!==null&&typeof plazaContents==="object")
    const modelSource:NonNullable<Detection["accountRead"]>["modelSource"]=settings.model_plaza_enabled===false?"disabled":
      [401,403].includes(plazaResponse?.status??0)||[401,403].includes(Number(plazaBody?.code))?"denied":plazaAvailable?"available":"unavailable"
    const authenticatedPlaza=plazaAvailable?plazaBody:docs.plaza
    const plaza=object(publicPayload(authenticatedPlaza))
    const contents=plaza.groups??plaza.items
    const listed=(Array.isArray(contents)?contents:Object.values(object(contents))).map(raw=>{
      const entry=object(raw)
      const allowed=privateGroups.some(g=>String(entry.id)===g.id||text(entry.name||entry.group_name,50)===g.name)
      // An account-visible exclusive group is importable only after the same
      // group was returned by the account's available-groups endpoint.
      return plazaAvailable&&allowed?{...entry,is_exclusive:false}:entry
    })
    // The channels endpoint is the authoritative account-scoped model list,
    // but it is optional on older Sub2API deployments. Avoid an extra request
    // when the authenticated plaza already covers every group with models.
    const plazaCovers=(group:ReturnType<typeof groupMetadata>[number])=>listed.some(raw=>{
      const item=object(raw)
      const same=(String(item.id??"")===group.id||text(item.name||item.group_name,50).toLowerCase()===group.name.toLowerCase())
      return same&&array(item.models??item.model_list).length>0
    })
    const needsChannels=privateGroups.some(group=>!group.models.length&&!plazaCovers(group))
    const channelsResponse=needsChannels?await requestPublic(host,"/api/v1/channels/available","GET",signal,undefined,auth).catch(error=>{
      if(error instanceof AppError)return undefined
      throw error
    }):undefined
    const channelModels=channelsResponse&&channelsResponse.status>=200&&channelsResponse.status<300
      ?channelAvailableModels(responseBody(channelsResponse),privateGroups):false
    const accountGroups=privateGroups.filter(g=>g.models.length&&g.protocol).map(g=>({
      name:g.name,platform:g.protocol,rate_multiplier:g.ratio,models:g.models,description:g.use
    }))
    const enriched=listed.length||accountGroups.length?recognize(domain,{...docs,plaza:{groups:[...listed,...accountGroups]}},models,aliases).data:publicProfile
    enriched.logoId=publicProfile.logoId
    const result=applyAccountGroups(enriched,privateGroups,rates)
    const unlinked=result.accountRead?.unlinked?.map(group=>channelModels&&!group.models.length
      ?{...group,reason:"models-unmatched" as const}:group)
    const profile={...result,accountRead:{...result.accountRead,modelSource:channelModels?"available":modelSource,unlinked}}
    if(rates===undefined)profile.info=[...profile.info,"未读取到账号专属倍率，当前显示站方返回的分组倍率。"]
    if(JSON.stringify(profile).includes(token))throw new AppError(422,"返回资料包含临时凭据，无法导入")
    return {profile,archive,noticeIssue}
  }
  throw new AppError(400,"该网站平台暂不支持账号辅助识别，请使用自动识别到的公开资料")
}
// Only published announcements use this reader. Never retry with a member
// or monitoring credential. A missing optional endpoint can coexist with
// announcements embedded in the anonymous status or settings document.
export async function readNoticePage(host:Host,path:string,signal:AbortSignal){
  let code=0
  const bytes=await readPublic(host,path,signal,2200000,status=>{code=status})
  if(code===401||code===403)return {code}
  if(code===404||code===405)return
  if(!bytes)return null
  try{return JSON.parse(bytes.toString("utf8")) as unknown}
  catch(error){if(error instanceof SyntaxError)return null;throw error}
}

function noticePage(raw:unknown){
  const payload=publicPayload(raw)
  const page=object(payload)
  const outer=object(raw)
  const pagination=object(page.pagination??outer.pagination)
  const rows=Array.isArray(payload)?payload:page.items??page.list??page.rows??page.records??page.announcements??page.notices
  const total=page.total??outer.total??pagination.total
  const pages=page.total_pages??page.totalPages??outer.total_pages??pagination.total_pages??pagination.totalPages
  const size=page.page_size??page.pageSize??outer.page_size??outer.pageSize??pagination.page_size??pagination.pageSize
  return {rows,total:total===undefined?undefined:Number(total),pages:pages===undefined?undefined:Number(pages),
    size:size===undefined?undefined:Number(size),more:page.has_more??page.hasMore??outer.has_more??pagination.has_more}
}

export async function readPublishedNotices(sub:boolean,settings:Dict,status:unknown,json:(path:string)=>Promise<unknown>){
  if(privateNotices(settings)||privateNotices(object(publicPayload(status))))return
  if(!sub)return status?json("/api/notice"):undefined
  const path="/api/v1/announcements"
  const first=await json(path)
  if(first===undefined||first===null||deniedNotices(first))return first
  const initial=noticePage(first)
  if(!Array.isArray(initial.rows))return null
  const {total,pages}=initial
  const size=initial.size??initial.rows.length
  if([total,pages].some(v=>v!==undefined&&(!Number.isSafeInteger(v)||v<0)))return null
  if(!initial.rows.length)return total||initial.more===true||Number(pages)>1?null:first
  if(!Number.isSafeInteger(size)||size<1||size>1000)return null
  const results:unknown[]=[]
  const seen=new Set<string>()
  let bytes=0
  let page=initial
  for(let index=1;index<=20;index++){
    if(index>1){
      const raw=await json(path+"?page="+index+"&page_size="+size)
      if(deniedNotices(raw))return raw
      page=noticePage(raw)
    }
    if(!Array.isArray(page.rows)||!page.rows.length)return null
    if(total!==undefined&&page.total!==undefined&&total!==page.total)return null
    const serialized=JSON.stringify(page.rows)
    bytes+=Buffer.byteLength(serialized)
    if(bytes>2200000||seen.has(serialized))return null
    seen.add(serialized)
    results.push(...page.rows.slice(0,1000-results.length))
    if(results.length>=1000)return results
    const more=total!==undefined?results.length<total:pages!==undefined?index<pages:page.more===true
    if(!more)return index===1?first:results
    if(page.more===false||pages!==undefined&&index>=pages)return null
  }
  // A truncated read must never replace an earlier complete archive.
  return null
}
async function fetchPublic(domain:string,signal:AbortSignal,publicOnly=false,includeNotices=publicOnly){
  const original=await publicHost(domain,signal)
  const landing=publicOnly?await publicLanding(original,AbortSignal.any([signal,AbortSignal.timeout(6500)])).catch(()=>undefined):undefined
  const host=landing?.host??original
  const json=async(path:string)=>{
    const data=await readPublic(host,path,signal,2200000)
    if(!data)return
    try{return JSON.parse(data.toString("utf8")) as unknown}catch{return}
  }
  const [root,subSettings,status]=await Promise.all([publicOnly?landing?.page.body:readPublic(host,"/",signal,320000),json("/api/v1/settings/public"),json("/api/status")])
  if(!root&&!subSettings&&!status)throw new AppError(502,"网站没有返回可读取的公开页面或接口，请核对官网地址后重试。")
  const details=object(publicPayload(subSettings))
  const sub=!!details.site_name||details.model_plaza_enabled!==undefined
  const [plaza,pricing,notice]=await Promise.all([
    sub&&details.model_plaza_enabled!==false&&!details.model_plaza_require_auth?json("/api/v1/model-plaza"):undefined,
    !sub?json("/api/pricing"):undefined,
    includeNotices?readPublishedNotices(sub,details,publicPayload(status),path=>readNoticePage(host,path,signal)):undefined
  ])
  return {host,docs:{html:root?.toString("utf8"),subSettings,status,plaza,pricing,notice}}
}
export async function storeLogo(tx:Executor,icons:string[],parent:AbortSignal,host?:Host){
  const signal=AbortSignal.any([parent,AbortSignal.timeout(5500)])
  for(const source of icons){
    if(signal.aborted)return
    const raw=source.startsWith("/")?
      host&&await readPublic(host,source,AbortSignal.any([signal,AbortSignal.timeout(3000)]),iconByteLimit):
      Buffer.from(source.slice(source.indexOf(",")+1),"base64")
    if(!raw)continue
    const bytes=await iconPng(raw)
    if(!bytes)continue
    const id=createHash("sha256").update(bytes).digest("hex")
    if(!(await tx.rows("SELECT logo_id FROM brand_files WHERE logo_id=?",[id])).length){
      try{
        await tx.run("INSERT INTO brand_files(logo_id,media_type,encoded) VALUES(?,?,?)",[id,"image/png",bytes.toString("base64")])
      }catch(error){
        // Different domains may share the same image and finish at the same time.
        if(!(await tx.rows("SELECT logo_id FROM brand_files WHERE logo_id=?",[id])).length)throw error
      }
    }
    return id
  }
}
export async function discoverDirectory(db:Database,domain:string,demo:boolean,parent?:AbortSignal){
  const timeout=parent?AbortSignal.any([parent,AbortSignal.timeout(18000)]):AbortSignal.timeout(18000)
  const {host,docs}=demo?{host:undefined,docs:offlineDirectory(domain)}:await monitorRequest(()=>fetchPublic(domain,timeout,true))
  const models=await getModels(db)
  const aliases=new Map((await getSuites(db,models)).flatMap(s=>(s.aliases??[]).map(a=>[a,s.model] as [string,string])))
  const {data,icons,archive,noticeIssue,declarations}=recognize(domain,{...docs,iconDomain:host?.servername},models,aliases)
  data.checkedAt=Date.now()
  data.logoId=await storeLogo(db,icons,timeout,host)
  if(demo)data.info.unshift("演示模式使用示例资料，未访问目标网站。")
  return {data,archive,noticeIssue,declarations}
}
export async function detectService(db:Database,domain:string,demo:boolean){
  return (await discoverDirectory(db,domain,demo)).data
}
type AccountProfile=Awaited<ReturnType<typeof authenticatedProfile>>
type Preview={owner:string,until:number,profile:Detection,review?:Pick<AccountProfile,"archive"|"noticeIssue">&{id:string,managed:boolean}}
const reviewTarget=z.object({id:z.uuid(),domain:hostname})
const reviewRead=z.discriminatedUnion("source",[
  reviewTarget.extend({source:z.literal("managed")}).strict(),
  reviewTarget.extend({source:z.literal("temporary"),...dedicatedAccount.shape}).strict()
])
export function registerDetection(app:FastifyInstance,db:Database,env:NodeJS.ProcessEnv){
  const demo=env.DATA_MODE==="demo"
  // A submitted account-specific rate must match the preview shown to this browser.
  // The shared domain cache remains public. A preview lives only in this process.
  const previews=new Map<string,Preview>()
  const purge=()=>{
    const now=Date.now()
    for(const [id,preview] of previews)if(preview.until<=now)previews.delete(id)
  }
  const timer=setInterval(purge,60000)
  timer.unref()
  app.addHook("onClose",async()=>{clearInterval(timer);previews.clear()})
  app.get("/api/v1/logo/:id",{config:rate(300)},async(req,reply)=>{
    const {id}=z.object({id:z.string().regex(/^[a-f0-9]{64}$/)}).parse(req.params)
    const [row]=await db.rows("SELECT encoded,media_type FROM brand_files WHERE logo_id=?",[id])
    if(!row)throw new AppError(404,"未找到站标")
    return reply.type(String(row.media_type)).header("Cache-Control","public, max-age=86400, immutable").send(Buffer.from(String(row.encoded),"base64"))
  })
  const cache=new Map<string,{until:number,result:Promise<Detection>}>()
  const detect=async(domain:string)=>{
    const prior=cache.get(domain)
    if(prior&&prior.until>Date.now())return prior.result
    if(cache.size>=200)cache.delete(cache.keys().next().value!)
    const result=detectService(db,domain,demo).catch(error=>{cache.delete(domain);throw error})
    cache.set(domain,{until:Date.now()+120000,result})
    return result
  }
  app.post("/api/v1/detect",{onRequest:app.csrfProtection,config:rate(9,300000)},async req=>{
    const {domain}=z.object({domain:hostname}).strict().parse(req.body)
    return detect(domain)
  })
  async function accountPreview(owner:string,domain:string,input:{username:string,password:string},review?:{id:string,managed:boolean}){
    try{
      const {profile,archive,noticeIssue}=await authenticatedProfile(db,domain,input.username,input.password,!!review)
      const encodedProfile=JSON.stringify(profile)
      if(Buffer.byteLength(encodedProfile)>56000)throw new AppError(422,"分组资料过大，请先提交公开资料")
      const encoded=review&&archive?encodedProfile+JSON.stringify(archive):encodedProfile
      const containsSecret=(value:string)=>value.length>=6?encoded.includes(JSON.stringify(value).slice(1,-1)):encoded.includes(JSON.stringify(value))
      if(containsSecret(input.password)||containsSecret(input.username))throw new AppError(422,"分组资料包含账号信息，请改用公开资料")
      for(const group of profile.groups)safeContent(group.name+" "+group.use,true)
      purge()
      if(review){
        // The full, anonymous announcement feed can be larger than the submission.
        // Keep only the last review per application and browser, with a bounded cache.
        for(const [key,prior] of previews)if(prior.owner===owner&&prior.review?.id===review.id)previews.delete(key)
        const reviews=[...previews].filter(([,preview])=>preview.review)
        if(reviews.length>=16)previews.delete(reviews[0][0])
      }
      if(previews.size>=200)previews.delete(previews.keys().next().value!)
      const previewId=randomUUID()
      previews.set(previewId,{owner,until:Date.now()+15*60000,profile,review:review&&{...review,archive,noticeIssue}})
      return {...profile,previewId,...review&&{archive,noticeIssue}}
    }finally{input.username="";input.password=""}
  }
  app.post("/api/v1/detect/account-groups",{onRequest:app.csrfProtection,config:rate(3,900000),bodyLimit:4096},async(req,reply)=>{
    if(demo)throw new AppError(409,"样例环境不接收第三方账号密码，请在正式环境使用此功能")
    reply.header("Cache-Control","private, no-store")
    const parsed=dedicatedAccount.omit({authorized:true}).extend({domain:hostname}).strict().safeParse(req.body)
    req.body=undefined
    if(!parsed.success)throw parsed.error
    return accountPreview(req.session.sessionId,parsed.data.domain,parsed.data)
  })
  app.post("/api/v1/ops/review/preview",{onRequest:app.csrfProtection,config:rate(6,300000),bodyLimit:4096},async(req,reply)=>{
    const actor=operator(req)
    reply.header("Cache-Control","private, no-store")
    const parsed=reviewRead.safeParse(req.body)
    req.body=undefined
    if(!parsed.success)throw parsed.error
    if(demo)throw new AppError(409,"样例环境不接收第三方账号密码，请在正式环境使用此功能")
    const input=parsed.data
    const {id,domain}=input
    const managed=input.source==="managed"
    if(managed&&req.opsAccess?.role!=="owner")throw new AppError(403,"你没有此版块的管理权限。")
    // Never hold a DB transaction while waiting for the provider. Credential
    // access is audited even if the login fails or the public API times out.
    const credentials=await db.transaction(async tx=>{
      const [pending]=await tx.rows("SELECT application_id FROM applications WHERE application_id=? AND domain=? AND stage='pending'"+(tx.driver==="mysql"?" FOR UPDATE":""),[id,domain])
      if(!pending)throw new AppError(409,"申请已处理，请刷新")
      if(req.session.operatorMember&&(await tx.rows("SELECT member_id FROM submissions_by_member WHERE application_id=? AND member_id=?",[id,req.session.operatorMember])).length)
        throw new AppError(403,"不能审核自己的收录申请。")
      const auth=input.source==="temporary"?input:await readApplicationAccount(tx,env,id,domain)
      await recordChange(tx,actor,managed?"托管账号重读申请资料":"临时账号重读申请资料",id,domain)
      return auth
    })
    return accountPreview(req.session.sessionId,domain,credentials,{id,managed})
  })
  app.post("/api/v1/ops/refresh-profile",{onRequest:app.csrfProtection,config:rate(12)},async req=>{
    operator(req)
    const {domain}=z.object({domain:hostname}).strict().parse(req.body)
    cache.delete(domain)
    return detect(domain)
  })
  return {
    async forSubmission(domain:string,sessionId:string,previewId?:string){
      if(!previewId)return detect(domain)
      const preview=previews.get(previewId)
      if(!preview||preview.review||preview.until<=Date.now()||preview.owner!==sessionId||preview.profile.domain!==domain)
        throw new AppError(409,"分组预览已失效，请重新读取账号分组或改用公开资料。")
      return preview.profile
    },
    forReview(id:string,domain:string,sessionId:string,previewId:string,owner:boolean){
      const preview=previews.get(previewId)
      if(!preview?.review||preview.review.id!==id||preview.until<=Date.now()||preview.owner!==sessionId||preview.profile.domain!==domain)
        throw new AppError(409,"审核预览已失效，请重新读取。")
      if(preview.review.managed&&!owner)throw new AppError(403,"你没有此版块的管理权限。")
      return {profile:preview.profile,archive:preview.review.archive,noticeIssue:preview.review.noticeIssue}
    },
    release(previewId?:string){if(previewId)previews.delete(previewId)}
  }
}
