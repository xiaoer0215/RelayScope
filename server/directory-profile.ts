import {createHash} from "node:crypto"
import type {Executor,Database} from "./database.ts"
import {discoverDirectory,readNoticePage,readPublishedNotices,readPublic} from "./detect.ts"
import {announcementFeed,noticeArchive,publicPayload,publicSettings,publicPaymentMethods,publicRechargeRatio,type NoticeIssue} from "./public-metadata.ts"
import {cacheDirectoryMetadata} from "./directory-cache.ts"
import {supplementModels} from "./directory-models.ts"
import {planRoutes} from "./group-visibility.ts"
import {getModels,getServices,saveService} from "./repository.ts"
import {publicHost} from "./network.ts"
import {getSuites} from "./suites.ts"
import {AppError,group} from "./validation.ts"
import type {GroupRecord,ServiceRecord} from "../src/contracts.ts"
import type {Detection,SiteNotice} from "../src/community.ts"
import {discoveredGroupId,modelLookup,type PublicDeclaration} from "./directory-identifiers.ts"

function signature(input:GroupRecord){
  const {hidden,...discovery}=input
  return createHash("sha256").update(JSON.stringify(discovery)).digest("hex")
}

// Early imports copied the first 500 characters into the general site note.
// Remove only an exact copy when a new public snapshot replaces it.
function copiedNotice(note:string,texts?:string[]){
  return !!texts?.length&&[texts.join("\n\n").slice(0,500),texts.join("\n").slice(0,500)].includes(note)
}

// Preserve manually edited groups and groups with active credentials. A public
// directory lookup is never authority to repoint a credential or publish a score.
export async function applyDiscovery(tx:Executor,id:string,data:Detection,archive?:SiteNotice[],declarations?:PublicDeclaration[],noticeIssue?:NoticeIssue){
  const [site]=await getServices(tx,true,id)
  if(!site?.active||site.simulated||site.domain!==data.domain)throw new AppError(409,"官网已变更，请刷新页面")
  await cacheDirectoryMetadata(tx,site,data,archive,noticeIssue)
  const [previous]=await tx.rows<{auto_groups:string,domain:string}>("SELECT domain,auto_groups FROM directory_imports WHERE service_id=?",[id])
  const auto:Record<string,string>=previous?.domain===data.domain?JSON.parse(previous.auto_groups):{}
  const locked=new Set((await tx.rows<{group_id:string}>("SELECT group_id FROM supplier_consent WHERE service_id=? AND revoked_at IS NULL AND agreed_at IS NOT NULL",[id])).map(row=>row.group_id))
  const updated:Record<string,string>={}
  const automatic=site.groups.filter(g=>!locked.has(g.id)&&auto[g.id]===signature(g))
  const incoming=data.groups.flatMap(raw=>{
    const parsed=group.safeParse(raw)
    if(!parsed.success)return []
    const entry=parsed.data
    const existing=site.groups.find(g=>g.id===entry.id&&g.protocol===entry.protocol)
    // New API can reverse the endpoint order between two responses. Match
    // the original name and route, not which protocol got a display suffix.
    if(existing&&existing.name!==entry.name){
      const suffix=" · "+entry.protocol
      const name=entry.name.endsWith(suffix)?existing.name:entry.name
      if(discoveredGroupId(name,entry.protocol)===entry.id&&
        [name,name.slice(0,18)+suffix].includes(existing.name))entry.name=existing.name
    }
    return [entry]
  })
  // An upstream price list can arrive in a different order on every request.
  // Keep each existing group in its slot and retain the order of surviving models.
  const merged=site.groups.map(g=>{
    if(!automatic.includes(g)){
      if(auto[g.id]===signature(g))updated[g.id]=auto[g.id]
      return g
    }
    const entry=incoming.find(v=>v.id===g.id&&v.name===g.name&&v.protocol===g.protocol)
    const next=entry?{...entry,modelIds:[
      ...g.modelIds.filter(id=>entry.modelIds.includes(id)),
      ...entry.modelIds.filter(id=>!g.modelIds.includes(id))
    ],hidden:g.hidden}:g
    updated[g.id]=signature(next)
    return next
  })
  for(const entry of incoming){
    if(merged.length>=40)break
    if(merged.some(g=>g.id===entry.id||g.name===entry.name))continue
    merged.push(entry)
    updated[entry.id]=signature(entry)
  }
  if(site.groups.some(g=>g.hidden)&&merged.length>site.groups.length){
    // A newly discovered protocol for an already hidden offer inherits its
    // visibility. Never copy this preference to a differently priced plan.
    const routes=planRoutes(merged,true)
    const prior=routes.slice(0,site.groups.length)
    for(const [index,route] of routes.entries()){
      if(index<site.groups.length)continue
      const siblings=prior.filter(row=>(row.planId??row.id)===(route.planId??route.id))
      if(siblings.length&&siblings.every(row=>row.hidden))merged[index]={...merged[index],hidden:true}
    }
  }
  const groups=incoming.length||declarations!==undefined?
    await supplementModels(tx,site,merged,locked,{...data,groups:incoming},declarations,auto,updated):merged
  const listing=site.listing?await refreshListing(tx,site.listing,groups):undefined
  const next={...site,groups,logoId:site.merchantLogo?site.logoId:data.logoId??site.logoId,platform:data.platform==="未识别"?site.platform:data.platform}
  if(archive&&site.announcements?.length){
    if(copiedNotice(site.notice,site.announcements))next.notice="具体接入要求与可用范围请向服务商确认。"
    next.announcements=[]
  }
  else if(!archive&&!noticeIssue&&data.announcements?.length)next.announcements=data.announcements
  if(!previous||previous.domain!==site.domain){
    if(previous)await tx.run("DELETE FROM directory_imports WHERE service_id=?",[id])
    await tx.run("INSERT INTO directory_imports(service_id,domain,previous_profile,auto_groups) SELECT service_id,domain,profile,? FROM services WHERE service_id=?",[JSON.stringify(updated),id])
  }else if(incoming.length)await tx.run("UPDATE directory_imports SET auto_groups=? WHERE service_id=?",[JSON.stringify(updated),id])
  if(next.logoId!==site.logoId||JSON.stringify(groups)!==JSON.stringify(site.groups)||JSON.stringify(next.announcements)!==JSON.stringify(site.announcements)||next.platform!==site.platform||JSON.stringify(listing)!==JSON.stringify(site.listing)){
    await saveService(tx,next,"公开资料识别",listing)
  }
  const [saved]=!archive||noticeIssue==="incomplete"?await tx.rows<{notice_count:number|null}>("SELECT notice_count FROM directory_metadata WHERE service_id=? AND domain=?",[id,site.domain]):[]
  return {logo:!!data.logoId,announcements:saved?.notice_count??archive?.length??next.announcements?.length??0,noticeIssue,groups:data.groups.length,ratios:data.groups.filter(g=>g.ratio!==null).length,
    models:new Set(data.groups.flatMap(g=>g.modelIds)).size,unmatched:data.unmatched.length,platform:data.platform,
    outcome:data.groups.length?"updated":data.logoId?"icon":"unchanged"}
}

async function refreshListing(tx:Executor,listing:NonNullable<ServiceRecord["listing"]>,groups:GroupRecord[]){
  const models=await getModels(tx)
  const suites=await getSuites(tx,models)
  const aliases=new Map<string,string>()
  for(const m of models){
    aliases.set(m.name.toLowerCase(),m.id)
    aliases.set(m.alias.toLowerCase(),m.id)
  }
  for(const s of suites)for(const name of s.aliases??[])aliases.set(name.toLowerCase(),s.model)
  const ids=new Set(listing.modelIds)
  const brands=new Set(listing.brands)
  for(const plan of listing.plans)for(const alias of plan.models){
    const id=aliases.get(alias.toLowerCase())
    if(id)ids.add(id)
  }
  for(const g of groups)for(const id of g.modelIds)ids.add(id)
  for(const model of models)if(ids.has(model.id))brands.add(model.brand)
  const plans=listing.plans.map(plan=>{
    const g=groups.find(row=>row.name===plan.name||row.id===plan.groupId)
    return g?{...plan,groupId:g.id,ratio:g.ratio??plan.ratio}:plan
  })
  return {...listing,plans,brands:[...brands],modelIds:[...ids]}
}

export async function refreshProfile(db:Database,id:string,domain:string,signal?:AbortSignal){
  const {data,archive,noticeIssue,declarations}=await discoverDirectory(db,domain,false,signal)
  signal?.throwIfAborted()
  return db.transaction(tx=>applyDiscovery(tx,id,data,archive,declarations,noticeIssue))
}

// Reuse only anonymous, protocol-specific declarations. Missing protocol
// information in an old snapshot requires a fresh reading, not a guess.
export async function matchCatalogEntries(tx:Executor,modelId:string){
  const snapshots=await tx.rows<{service_id:string,unlinked:string,checked_at:number}>(
    "SELECT m.service_id,m.unlinked,m.checked_at FROM directory_model_lists m JOIN services s ON s.service_id=m.service_id AND s.domain=m.domain "+
    "WHERE s.active=1 AND m.unlinked IS NOT NULL AND m.unlinked<>'[]' ORDER BY m.service_id")
  if(!snapshots.length)return
  const models=await getModels(tx)
  const aliases=new Map((await getSuites(tx,models)).flatMap(s=>(s.aliases??[]).map(a=>[a,s.model] as [string,string])))
  const lookup=modelLookup(models,aliases)
  for(const record of snapshots){
    const declarations=JSON.parse(record.unlinked) as PublicDeclaration[]
    if(!declarations.some(d=>d.aliases.some(alias=>lookup(alias)===modelId)))continue
    const [site]=await getServices(tx,false,record.service_id)
    if(!site||site.simulated)continue
    const candidates=new Map<string,GroupRecord>()
    const matched=new Map<PublicDeclaration,string[]>()
    for(const entry of declarations){
      for(const group of site.groups){
        if(discoveredGroupId(entry.name,group.protocol)!==group.id||
          !entry.protocols?.[group.protocol]?.some(alias=>lookup(alias)===modelId))continue
        const ids=matched.get(entry)??[]
        ids.push(group.id)
        matched.set(entry,ids)
        if(group.modelIds.length<80&&!group.modelIds.includes(modelId))
          candidates.set(group.id,{...group,modelIds:[...group.modelIds,modelId]})
      }
    }
    if(!matched.size||record.checked_at<Date.now()-24*3600000||record.checked_at>Date.now()){
      await tx.run("UPDATE directory_jobs SET due_at=1 WHERE service_id=? AND domain=? AND job_kind='profile' AND lease_until<=? AND due_at=0",
        [site.id,site.domain,Date.now()])
      continue
    }
    // Recheck under the same lock used by ordinary refreshes. An older
    // snapshot cannot overwrite a newer sync or a manually edited selection.
    const [current]=await tx.rows<{checked_at:number,unlinked:string}>("SELECT checked_at,unlinked FROM directory_model_lists WHERE service_id=? AND domain=?"+(tx.driver==="mysql"?" FOR UPDATE":""),[site.id,site.domain])
    if(!current||current.checked_at!==record.checked_at||current.unlinked!==record.unlinked)continue
    if(candidates.size)await applyDiscovery(tx,site.id,{
      domain:site.domain,name:site.name,platform:"未识别",summary:site.summary,access:site.access,
      groups:[...candidates.values()],checkedAt:record.checked_at,unmatched:[],info:[],announcements:[]
    })
    const [saved]=await getServices(tx,false,site.id)
    const pending=declarations.flatMap(d=>{
      if(!matched.get(d)?.every(id=>saved.groups.some(g=>g.id===id&&g.modelIds.includes(modelId))))return [d]
      const keep=(alias:string)=>lookup(alias)!==modelId
      const aliases=d.aliases.filter(keep)
      const protocols=Object.fromEntries(Object.entries(d.protocols??{}).map(([key,values])=>[key,values.filter(keep)]))
      return aliases.length?[{name:d.name,aliases,protocols}]:[]
    })
    await tx.run("UPDATE directory_model_lists SET unlinked=? WHERE service_id=? AND domain=?",[JSON.stringify(pending),site.id,site.domain])
  }
}

// A notice-only refresh reuses the public status response for pricing and
// payment metadata, but cannot change the member's routes or service logo.
export async function refreshNotices(db:Database,id:string){
  const [site]=await getServices(db,false,id)
  if(!site||site.simulated||!site.active)return "skipped"
  let entries:SiteNotice[]|undefined
  let issue:NoticeIssue|undefined
  let resolved=false
  const detected:Pick<Detection,"domain"|"checkedAt"|"rechargeRatio"|"paymentMethods">={domain:site.domain}
  try{
    const signal=AbortSignal.timeout(10000)
    const host=await publicHost(site.domain,signal)
    async function read(path:string){
      const bytes=await readPublic(host,path,signal,2200000)
      if(!bytes)return
      try{
        const payload=JSON.parse(bytes.toString("utf8"))
        if(publicPayload(payload)!==undefined){resolved=true;return payload}
      }catch(error){if(!(error instanceof SyntaxError))throw error}
    }
    const sub=site.platform==="Sub2API"
    const [status,config]=await Promise.all([read("/api/status"),sub?read("/api/v1/settings/public"):undefined])
    const settings=publicSettings(config)
    const api=publicSettings(status)
    const notice=await readPublishedNotices(sub,settings,status,path=>readNoticePage(host,path,signal))
    const result=noticeArchive(api,settings,notice)
    entries=result.archive
    issue=result.noticeIssue
    detected.checkedAt=Date.now()
    if(!site.commerce?.methods.length)detected.paymentMethods=publicPaymentMethods(api,settings)
    if(!sub&&!site.commerce?.rechargeRatio)detected.rechargeRatio=publicRechargeRatio(status)
  }catch(error){
    if(!(error instanceof AppError)&&!(error instanceof Error&&error.name==="TimeoutError"))throw error
    issue="incomplete"
  }
  const [application]=await db.rows("SELECT profile FROM applications WHERE domain=? AND stage='approved' ORDER BY updated_at DESC LIMIT 1",[site.domain])
  const previous:Detection|undefined=application?JSON.parse(String(application.profile)).detected:undefined
  const texts=previous?.announcements??[]
  if(!issue&&!entries&&!site.announcements?.length&&texts.length&&!(await db.rows("SELECT service_id FROM directory_metadata WHERE service_id=? AND domain=? AND notices IS NOT NULL",[id,site.domain])).length){
    const restored=texts.map((content,index)=>({content,published_at:previous?.announcementTimes?.[index]}))
    entries=announcementFeed({announcements:restored},{},undefined)
  }
  if(!entries&&!detected.paymentMethods&&!detected.rechargeRatio&&!issue)return resolved?"empty":"unavailable"
  return db.transaction(async tx=>{
    const [latest]=await getServices(tx,false,id)
    if(!latest?.active||latest.simulated||site.domain!==latest.domain)return "skipped"
    const changed=await cacheDirectoryMetadata(tx,latest,detected,entries,issue)
    if(issue==="incomplete"&&!entries?.length)return "unavailable"
    const legacy=copiedNotice(latest.notice,texts)||copiedNotice(latest.notice,latest.announcements)
    if(entries&&(legacy||latest.announcements?.length)){
      if(legacy)latest.notice="具体接入要求与可用范围请向服务商确认。"
      await saveService(tx,{...latest,announcements:[]},"同步官网公告")
      return issue==="incomplete"?"unavailable":"updated"
    }
    if(issue==="incomplete")return "unavailable"
    return changed?"updated":"unchanged"
  })
}
