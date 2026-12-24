import {normalizeWebsite,utcDay} from "../../src/sample-series.ts"
import {websiteAccess} from "../../src/website-access.ts"
import type {Sample} from "../../src/health.ts"
import type {WebReading} from "../../src/contracts.ts"
import type {Database,Executor} from "../database.ts"
import {notifyMember} from "../notifications.ts"
import {configuration,slotOf} from "../repository.ts"

export async function migrateWebsiteOutages(db:Database,suffix:string){
  await db.run("CREATE TABLE IF NOT EXISTS website_outage_notices ("+
    "service_id VARCHAR(50) NOT NULL,line_id VARCHAR(24) NOT NULL,domain VARCHAR(180) NOT NULL,"+
    "member_id VARCHAR(36) NOT NULL,notified_at BIGINT NOT NULL,PRIMARY KEY(service_id,line_id),"+
    "FOREIGN KEY(service_id) REFERENCES services(service_id) ON DELETE CASCADE)"+suffix)
}

// The measurement, notification and deduplication marker commit together. A
// missed sample or a process restart cannot end the incident. A recovery can.
export async function recordWebsiteObservation(tx:Executor,service:string,line:string,time:number,status:Sample["status"]){
  if(status==="normal"||status==="degraded"){
    await tx.run("DELETE FROM website_outage_notices WHERE service_id=? AND line_id=? AND notified_at<=?",[service,line,time])
    return
  }
  const now=slotOf(Date.now())
  if(status!=="down"||time<now-2*utcDay||time>now)return
  const [owner]=await tx.rows<{domain:string,member_id:string,profile:string,valid_from:number|null}>(
    "SELECT o.domain,o.member_id,s.profile,h.valid_from FROM service_owners o "+
    "JOIN services s ON s.service_id=o.service_id AND s.domain=o.domain AND s.active=1 "+
    "JOIN members m ON m.member_id=o.member_id AND m.enabled=1 "+
    "JOIN service_claims c ON c.claim_id=o.claim_id AND c.member_id=o.member_id AND c.domain=o.domain "+
    "AND c.service_id=o.service_id AND c.stage='approved' AND c.proof<>'demo-only' "+
    "LEFT JOIN target_history h ON h.service_id=s.service_id AND h.group_id='' AND h.model_id='' "+
    "WHERE o.service_id=?",[service])
  if(!owner||JSON.parse(owner.profile).simulated||Number(owner.valid_from)>time)return
  const config=await configuration(tx)
  if(config.mode!=="live"||config.settings.lines[0].id!==line)return
  const [sent]=await tx.rows<{domain:string,member_id:string,notified_at:number}>(
    "SELECT domain,member_id,notified_at FROM website_outage_notices WHERE service_id=? AND line_id=?"+
    (tx.driver==="mysql"?" FOR UPDATE":""),[service,line])
  if(sent&&sent.domain===owner.domain&&sent.member_id===owner.member_id&&sent.notified_at>=Number(owner.valid_from))return
  // Include enough history to prove a 24-hour interval even with intermittent
  // missed checks. The public access rule rejects stale and interrupted runs.
  const rows=await tx.rows<{measured_at:number,payload:string}>(
    "SELECT measured_at,payload FROM measurements WHERE line_id=? AND service_id=? AND group_id='' AND model_id='' "+
    "AND measured_at BETWEEN ? AND ? ORDER BY measured_at DESC",[line,service,Math.max(Number(owner.valid_from),now-2*utcDay),now])
  const runs=rows.map(row=>{
    const at=Number(row.measured_at)
    const sample:WebReading={...JSON.parse(row.payload),time:at}
    return {first:at,last:at,status:normalizeWebsite(sample).status}
  })
  if(websiteAccess(runs,now)==="open")return
  if(sent)await tx.run("DELETE FROM website_outage_notices WHERE service_id=? AND line_id=?",[service,line])
  await tx.run("INSERT INTO website_outage_notices(service_id,line_id,domain,member_id,notified_at) VALUES(?,?,?,?,?)",
    [service,line,owner.domain,owner.member_id,runs[0].last])
  await notifyMember(tx,owner.member_id,"merchant","官网访问已暂停",
    owner.domain+" 的官网已连续至少 24 小时未通过在线检测，平台已暂停官网和接入入口。请检查域名解析、HTTPS 证书及网站服务。检测恢复正常后，入口将自动开放。","account/merchant")
}
