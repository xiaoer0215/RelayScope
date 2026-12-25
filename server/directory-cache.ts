import type {Detection,SiteNotice} from "../src/community.ts"
import type {ServiceRecord} from "../src/contracts.ts"
import type {Executor} from "./database.ts"
import {AppError} from "./validation.ts"
import {validRechargeRatio} from "../src/commerce.ts"
import type {NoticeIssue} from "./public-metadata.ts"

type Stored={service_id:string,domain:string,notice_count:number|null,payment_methods:string|null,methods_at:number|null,notices:string|null,checked_at:number}
const day=24*3600000

// Only a public, domain-bound reading is cached. Manual rates stay in the profile.
export async function recordPublicRate(tx:Executor,id:string,domain:string,price:number,now=Date.now()){
  if(!validRechargeRatio(price))return
  const base="INSERT INTO public_recharge_rates(service_id,domain,price,checked_at) VALUES(?,?,?,?)"
  await tx.run(base+(tx.driver==="mysql"?
    " ON DUPLICATE KEY UPDATE domain=IF(checked_at<=VALUES(checked_at),VALUES(domain),domain),price=IF(checked_at<=VALUES(checked_at),VALUES(price),price),checked_at=GREATEST(checked_at,VALUES(checked_at))":
    " ON CONFLICT(service_id) DO UPDATE SET domain=excluded.domain,price=excluded.price,checked_at=excluded.checked_at WHERE checked_at<=excluded.checked_at"),[id,domain,price,now])
}

// Full notices can be larger than services.profile. Keep them off both the
// catalog response and editor payloads. Only a service's current domain qualifies.
export async function projectDirectoryMetadata(tx:Executor,sites:ServiceRecord[],now=Date.now()){
  if(!sites.length)return
  const scope=sites.length===1?[sites[0].id]:[]
  const summaries=await tx.rows<Stored>("SELECT service_id,domain,notice_count,payment_methods,methods_at FROM directory_metadata"+(scope.length?" WHERE service_id=?":""),scope)
  const byId=new Map(summaries.map(summary=>[summary.service_id,summary]))
  for(const site of sites){
    const row=byId.get(site.id)
    if(!row||row.domain!==site.domain||site.simulated)continue
    if(row.notice_count!==null){
      site.publicNoticeCount=Number(row.notice_count)
      delete site.announcements
    }
    if(!site.commerce?.methods.length&&row.payment_methods&&row.methods_at&&row.methods_at>=now-day&&row.methods_at<=now)
      site.publicPaymentMethods=JSON.parse(row.payment_methods)
  }
}

type NoticeResult={items:SiteNotice[],issue?:NoticeIssue}
function archivedNotices(raw:string|null,fallback?:string[]):NoticeResult{
  if(!raw)return {items:(fallback??[]).map(text=>({text}))}
  const parsed:SiteNotice[]|NoticeResult=JSON.parse(raw)
  return Array.isArray(parsed)?{items:parsed}:parsed
}

export async function serviceNotices(tx:Executor,id:string,demo:boolean):Promise<NoticeResult>{
  const [site]=await tx.rows<{profile:string,notices:string|null,checked_at:number|null,completed_at:number|null,last_result:string|null}>(
    "SELECT s.profile,d.notices,d.checked_at,j.completed_at,j.last_result FROM services s "+
    "LEFT JOIN directory_metadata d ON d.service_id=s.service_id AND d.domain=s.domain "+
    "LEFT JOIN directory_jobs j ON j.service_id=s.service_id AND j.domain=s.domain AND j.job_kind='profile' "+
    "WHERE s.active=1 AND s.service_id=?",[id])
  if(!site)throw new AppError(404,"未找到服务商")
  const profile=JSON.parse(site.profile) as ServiceRecord
  if(profile.simulated&&!demo)throw new AppError(404,"未找到服务商")
  const result=archivedNotices(site.notices,profile.announcements)
  if(!result.issue&&site.last_result&&Number(site.completed_at)>=Number(site.checked_at)&&JSON.parse(site.last_result)?.outcome==="failed")
    result.issue="incomplete"
  return result
}

// Call in the same transaction as service approval or the directory refresh.
// Unknown means the endpoint failed. An explicit empty list removes old data.
export async function cacheDirectoryMetadata(tx:Executor,site:ServiceRecord,data:Pick<Detection,"domain"|"announcements"|"announcementTimes"|"paymentMethods"|"checkedAt"|"rechargeRatio">,archive?:SiteNotice[],issue?:NoticeIssue){
  if(!site.active||site.simulated||site.domain!==data.domain)return false
  const checked=data.checkedAt??Date.now()
  const manual=site.commerce
  if(!validRechargeRatio(manual?.rechargeRatio)&&validRechargeRatio(data.rechargeRatio))
    await recordPublicRate(tx,site.id,site.domain,data.rechargeRatio,checked)
  const preview=data.announcements?.length?data.announcements.map((text,index)=>({text,publishedAt:data.announcementTimes?.[index]??undefined})):undefined
  const methods=manual?.methods.length?undefined:data.paymentMethods
  if(!archive&&!preview&&!methods&&!issue)return false
  const [old]=await tx.rows<Stored>("SELECT * FROM directory_metadata WHERE service_id=?"+(tx.driver==="mysql"?" FOR UPDATE":""),[site.id])
  const prior=old?.domain===site.domain?old:undefined
  if(prior&&prior.checked_at>checked)return false
  // A submission preview can seed an empty record, never replace the complete
  // archive. Older rows are arrays. Store sync diagnostics only when needed.
  let feed=archive??(prior?.notices?undefined:preview)
  if(issue==="incomplete"){
    const saved=archivedNotices(prior?.notices??null,site.announcements)
    // A legacy profile contains only a short undated preview. Prefer a full
    // public site feed to that preview, but never replace an intact archive.
    const legacy=saved.issue==="incomplete"&&saved.items.every(item=>!item.publishedAt&&site.announcements?.includes(item.text))
    if(prior?.notices&&!legacy)feed=saved.items
    else if(!archive?.length&&saved.items.length)feed=saved.items
    else feed??=[]
    if(saved.issue==="restricted")issue="restricted"
  }
  const notices=feed?JSON.stringify(issue?{items:feed,issue}:feed):prior?.notices??null
  const count=feed?.length??prior?.notice_count??null
  const payments=methods?JSON.stringify(methods):prior?.payment_methods??null
  const observed=methods?checked:prior?.methods_at??null
  const args=[site.domain,notices,count,payments,observed,checked,site.id]
  if(old)await tx.run("UPDATE directory_metadata SET domain=?,notices=?,notice_count=?,payment_methods=?,methods_at=?,checked_at=? WHERE service_id=?",args)
  else await tx.run("INSERT INTO directory_metadata(domain,notices,notice_count,payment_methods,methods_at,checked_at,service_id) VALUES(?,?,?,?,?,?,?)",args)
  const changed=notices!==prior?.notices||payments!==prior?.payment_methods||!!methods&&Number(prior?.methods_at)<checked-day
  if(changed)await tx.run("UPDATE app_config SET revision=revision+1 WHERE config_id=1")
  return changed
}
