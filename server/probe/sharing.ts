import {sameAccess} from "../../src/endpoint.ts"
import type {Protocol} from "../../src/data.ts"
import {publicGroupIndex,routeVisible} from "../group-visibility.ts"
import {recordPersonalHeat} from "../heat.ts"
import {z} from "zod"
import type {FastifyInstance} from "fastify"
import type {Database,Executor} from "../database.ts"
import {digest,rate} from "../auth.ts"
import {AppError,serviceId} from "../validation.ts"
import {recordChange} from "../repository.ts"
import {siteHost} from "../../src/ownership-host.ts"
import type {CheckBrief} from "../../src/verification.ts"
import {utcDay} from "../../src/sample-series.ts"
import {requireMember} from "../members.ts"

export const personalReportLifetime=30*utcDay

// Persist a directory identity only. Custom addresses and their path prefixes are never recorded.
async function association(tx:Executor,base:string){
  const host=new URL(base).hostname
  const root=siteHost(host)
  const rows=await tx.rows<{service_id:string,domain:string,profile:string}>(
    "SELECT service_id,domain,profile FROM services WHERE active=1 AND domain IN (?,?)",[root,"www."+root])
  const sites=rows.filter(r=>!JSON.parse(r.profile).simulated)
  const exact=sites.find(r=>r.domain===host)
  if(exact||sites.length===1)return exact??sites[0]
  // API subdomains must be explicitly configured for that provider. A suffix alone is insufficient.
  if(!root.includes("."))return
  const candidates=await tx.rows<{service_id:string,domain:string,profile:string}>("SELECT service_id,domain,profile FROM services WHERE active=1")
  const api=candidates.filter(r=>{
    const p=JSON.parse(r.profile)
    if(p.simulated||!p.access||!host.endsWith("."+siteHost(r.domain)))return false
    const url=new URL(p.access)
    return url.hostname===host&&url.origin+url.pathname.replace(/\/+$/,"").replace(/\/v1(?:beta)?$/,"")===base
  })
  if(api.length===1)return api[0]
}
export type ReportGroup={service:string,group:string}
export async function matchesGroup(tx:Executor,binding:ReportGroup,base:string,model:string,protocol:Protocol,lock=false){
  const site=await association(tx,base)
  if(!site||site.service_id!==binding.service||!model)return false
  const [row]=await tx.rows<{profile:string,route:string}>(
    "SELECT s.profile,g.profile AS route FROM services s JOIN service_groups g ON s.service_id=g.service_id WHERE s.active=1 AND s.service_id=? AND s.domain=? AND g.group_id=?"+(lock&&tx.driver==="mysql"?" FOR UPDATE":""),
    [binding.service,site.domain,binding.group])
  if(!row||!routeVisible(row.route,model)||JSON.parse(row.route).protocol!==protocol)return false
  return sameAccess(JSON.parse(row.profile).access,base,protocol)
}

export async function recordVisibility(tx:Executor,brief:CheckBrief,share:boolean,base:string,permanent=false){
  const site=share?await association(tx,base):undefined
  await tx.run("INSERT INTO run_visibility(run_id,is_shared,service_id,bound_domain,expires_at) VALUES(?,?,?,?,?)",
    [brief.id,+share,site?.service_id??null,site?.domain??null,share&&permanent?0:brief.testedAt+personalReportLifetime])
  if(site)await recordPersonalHeat(tx,site.service_id,brief,1)
}
export async function visibilityFor(tx:Executor,id:string){
  const [row]=await tx.rows("SELECT v.expires_at,v.is_shared,s.service_id FROM run_visibility v LEFT JOIN services s ON s.service_id=v.service_id AND s.active=1 AND s.domain=v.bound_domain WHERE v.run_id=?",[id])
  const expiresAt=Number(row?.expires_at)||undefined
  if(row&&expiresAt!==undefined&&expiresAt<=Date.now())throw new AppError(404,"报告已过期")
  return {published:!!row?.is_shared,private:!row?.is_shared,expiresAt,permanent:!!row?.is_shared&&expiresAt===undefined,service:row?.service_id?String(row.service_id):"自定义接口"}
}
export function removeExpiredReports(db:Database){
  const now=Date.now()
  return db.transaction(async tx=>{
    // expires_at=0 means permanent only while the run is still shared. Once
    // a user unshares it, the row is eligible for cleanup as well.
    const rows=await tx.rows<{run_id:string}>("SELECT run_id FROM run_visibility WHERE (expires_at>0 AND expires_at<=?) OR (expires_at=0 AND is_shared=0)",[now])
    if(!rows.length)return 0
    const ids=rows.map(row=>row.run_id)
    const placeholders=ids.map(()=>"?").join(",")
    // SQLite deployments enforce foreign keys, but older databases and MySQL
    // installations may have child rows left behind. Remove them explicitly
    // before deleting the parent report so images and heat markers never leak.
    await tx.run("DELETE FROM run_illustrations WHERE run_id IN ("+placeholders+")",ids)
    await tx.run("DELETE FROM run_heat WHERE run_id IN ("+placeholders+")",ids)
    return tx.run("DELETE FROM private_runs WHERE run_id IN ("+placeholders+")",ids)
  })
}
export function registerShares(app:FastifyInstance,db:Database){
  const cleanup=async()=>{try{await removeExpiredReports(db)}catch{app.log.error("过期报告清理失败")}}
  const timer=setInterval(cleanup,60000)
  timer.unref()
  app.addHook("onReady",cleanup)
  app.addHook("onClose",async()=>{clearInterval(timer)})
  app.post("/api/v1/verification/unshare",{onRequest:app.csrfProtection,config:rate(20)},async req=>{
    const {id}=z.object({id:z.uuid()}).strict().parse(req.body)
    if(req.session.memberId)await requireMember(db,req)
    if(!req.session.viewerId)throw new AppError(404,"没有可查看的报告")
    const owner=digest(req.session.viewerId)
    return db.transaction(async tx=>{
      const [shared]=await tx.rows<{service_id:string|null,brief:string}>("SELECT v.service_id,p.brief FROM run_visibility v JOIN private_runs p ON p.run_id=v.run_id WHERE v.run_id=? AND v.is_shared=1 AND p.viewer_hash=?"+(tx.driver==="mysql"?" FOR UPDATE":""),[id,owner])
      const changed=await tx.run("UPDATE run_visibility SET is_shared=0,service_id=NULL,bound_domain=NULL WHERE run_id=? AND is_shared=1 AND (expires_at=0 OR expires_at>?) AND EXISTS(SELECT 1 FROM private_runs WHERE run_id=? AND viewer_hash=?)",[id,Date.now(),id,owner])
      if(!changed)throw new AppError(404,"没有可查看的报告")
      if(shared?.service_id)await recordPersonalHeat(tx,shared.service_id,JSON.parse(shared.brief),-1)
      await recordChange(tx,"前台用户","停止分享报告",id,"")
      return {ok:true}
    })
  })
  app.get("/api/v1/verification/shared",{config:rate(120)},async(req,reply)=>{
    const {service}=z.object({service:serviceId.optional()}).strict().parse(req.query)
    const joins=service?" JOIN services s ON s.service_id=v.service_id AND s.domain=v.bound_domain AND s.active=1":" LEFT JOIN services s ON s.service_id=v.service_id AND s.domain=v.bound_domain AND s.active=1"
    const rows=await db.rows("SELECT p.brief,v.expires_at,s.service_id FROM run_visibility v JOIN private_runs p ON p.run_id=v.run_id"+joins+" WHERE v.is_shared=1 AND (v.expires_at=0 OR v.expires_at>?)"+(service?" AND s.service_id=?":"")+" ORDER BY p.tested_at DESC,p.run_id DESC LIMIT "+(service?"10":"24"),service?[Date.now(),service]:[Date.now()])
    reply.header("Cache-Control","private, no-store")
    const reports=rows.map(r=>{
      const {id,model,score,scoreKind,ability,verdict,testedAt,kind,group}=JSON.parse(String(r.brief)) as CheckBrief
      const brief=JSON.parse(String(r.brief)) as CheckBrief
      return {id,model,score,scoreKind,ability,verdict,testedAt,kind,group,expiresAt:Number(r.expires_at)||undefined,permanent:Number(r.expires_at)===0,service:String(r.service_id??"自定义接口"),providerName:brief.providerName,domain:brief.domain,modelAlias:brief.modelAlias}
    })
    if(!reports.some(r=>r.group))return reports
    const visible=await publicGroupIndex(db,service)
    return reports.map(row=>row.group&&!visible(row.service,row.group,row.model)?{...row,group:""}:row)
  })
}
