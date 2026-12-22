import {createHash} from "node:crypto"
import type {Executor,Database} from "./database.ts"
import {discoverDirectory,readNoticePage,readPublishedNotices,readPublic} from "./detect.ts"
import {announcementFeed,noticeArchive,publicPayload,publicSettings,publicPaymentMethods,publicRechargeRatio,type NoticeIssue} from "./public-metadata.ts"
import {cacheDirectoryMetadata} from "./directory-cache.ts"
import {supplementModels} from "./directory-models.ts"
import {getModels,getServices,saveService} from "./repository.ts"
import {publicHost} from "./network.ts"
import {getSuites} from "./suites.ts"
import {AppError,group} from "./validation.ts"
import type {GroupRecord,ServiceRecord} from "../src/contracts.ts"
import type {DeclaredModels,Detection,SiteNotice} from "../src/community.ts"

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
export async function applyDiscovery(tx:Executor,id:string,data:Detection,archive?:SiteNotice[],declarations?:DeclaredModels[],noticeIssue?:NoticeIssue){
  const [site]=await getServices(tx,true,id)
  if(!site?.active||site.simulated||site.domain!==data.domain)throw new AppError(409,"官网已变更，请刷新页面")
  await cacheDirectoryMetadata(tx,site,data,archive,noticeIssue)
  const [previous]=await tx.rows<{auto_groups:string,domain:string}>("SELECT domain,auto_groups FROM directory_imports WHERE service_id=?",[id])
  const auto:Record<string,string>=previous?.domain===data.domain?JSON.parse(previous.auto_groups):{}
  const locked=new Set((await tx.rows<{group_id:string}>("SELECT group_id FROM supplier_consent WHERE service_id=? AND revoked_at IS NULL",[id])).map(row=>row.group_id))
  const updated:Record<string,string>={}
  const automatic=site.groups.filter(g=>!locked.has(g.id)&&auto[g.id]===signature(g))
  const fixed=site.groups.filter(g=>!automatic.includes(g))
  const approved=await supplementModels(tx,site,fixed,locked,data,declarations)
  const incoming=data.groups.flatMap(raw=>{
    const parsed=group.safeParse(raw)
    return parsed.success?[parsed.data]:[]
  })
  // An upstream price list can arrive in a different order on every request.
  // Keep each existing group in its slot and retain the order of surviving models.
  const groups=site.groups.map(g=>{
    const selection=approved.find(row=>row.id===g.id)
    if(selection){
      if(auto[g.id]===signature(g))updated[g.id]=auto[g.id]
      return selection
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
    if(groups.length>=40)break
    if(groups.some(g=>g.id===entry.id||g.name===entry.name))continue
    groups.push(entry)
    updated[entry.id]=signature(entry)
  }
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
  }else await tx.run("UPDATE directory_imports SET auto_groups=? WHERE service_id=?",[JSON.stringify(updated),id])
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
