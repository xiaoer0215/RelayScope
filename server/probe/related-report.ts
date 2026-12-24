import type {FastifyInstance} from "fastify"
import {z} from "zod"
import type {ProbeSource,RelatedProbeReport} from "../../src/probe-report.ts"
import {slotMs} from "../../src/sample-series.ts"
import type {Database} from "../database.ts"
import {routeVisible} from "../group-visibility.ts"
import {configuration,demoEnd} from "../repository.ts"
import {AppError,checkScope} from "../validation.ts"

// Kept only in the raw API sample. Public charts use the compact outcome series.
export type ProbeRun={source?:ProbeSource|"legacy"|null,reportId?:string|null,startedAt?:number}
const query=checkScope.extend({slot:z.coerce.number().int().positive().multipleOf(slotMs)}).strict()

export function registerRelatedReport(app:FastifyInstance,db:Database){
  app.get("/api/v1/verification/probe-report",async(req,reply):Promise<RelatedProbeReport>=>{
    reply.header("Cache-Control","private, no-store")
    const {settings,mode}=await configuration(db)
    if(settings.branding.hiddenPages.some(page=>page==="verify"||page==="reports"))throw new AppError(404,"找不到该页面或接口")
    const {service,group,model,line,slot}=query.parse(req.query)
    const scope=[service,group,model,line]
    const [target]=await db.rows<{profile:string,valid_from:number|null,payload:string|null}>(
      "SELECT g.profile,h.valid_from,m.payload FROM services s JOIN service_groups g ON g.service_id=s.service_id "+
      "JOIN catalog_models a ON a.model_id=? LEFT JOIN target_history h ON h.service_id=s.service_id AND h.group_id=g.group_id AND h.model_id=a.model_id "+
      "LEFT JOIN measurements m ON m.service_id=s.service_id AND m.group_id=g.group_id AND m.model_id=a.model_id AND m.line_id=? AND m.measured_at=? "+
      "WHERE s.active=1 AND s.service_id=? AND g.group_id=?",[model,line,slot,service,group])
    if(!target||!routeVisible(target.profile,model)||!settings.lines.some(item=>item.enabled&&item.id===line))
      throw new AppError(404,"指定的检测对象不可用")
    const validFrom=Number(target.valid_from??0)
    const sample=target.payload&&slot>=validFrom?JSON.parse(target.payload) as {status:string,probe?:ProbeRun}:undefined
    let run=sample?.probe
    // Older schedules retain only their latest report. A nearby timestamp alone
    // cannot tie an independently collected report to a connectivity sample.
    if(!run&&sample?.status==="normal"){
      const matches=await db.rows<ProbeRun>(
        "SELECT p.source_name AS source,p.report_id AS reportId,p.last_run AS startedAt FROM supplier_consent s "+
        "JOIN probe_schedule p ON p.grant_id=s.grant_id JOIN model_checks c ON c.run_id=p.report_id AND c.tested_at=p.last_run "+
        "AND c.service_id=s.service_id AND c.group_id=s.group_id AND c.model_id=s.model_id AND c.line_id=s.line_id "+
        "WHERE s.service_id=? AND s.group_id=? AND s.model_id=? AND s.line_id=? AND c.origin='supplier' AND c.is_published=1 "+
        "AND s.agreed_at BETWEEN s.created_at AND p.last_run AND (s.revoked_at IS NULL OR s.revoked_at>p.last_run) "+
        "AND p.last_run>=? AND p.last_run<? LIMIT 2",[...scope,slot,slot+slotMs])
      if(matches.length===1)run=matches[0]
    }
    const result:RelatedProbeReport={}
    if(run?.source==="merchant"||run?.source==="supplier"||run?.source==="operator"||run?.source==="collector")result.source=run.source
    const kind=db.driver==="mysql"?"JSON_UNQUOTE(JSON_EXTRACT(c.evidence,'$.kind'))":"json_extract(c.evidence,'$.kind')"
    // A later quick test must never hide an identity report. For either kind,
    // prefer an explicit same-run link, then the latest public report in scope.
    const [row]=await db.rows<{id:string,testedAt:number,quick:number,sameRun:number}>(
      "SELECT c.run_id AS id,c.tested_at AS testedAt,CASE WHEN "+kind+"='quick' THEN 1 ELSE 0 END AS quick,"+
      "CASE WHEN c.origin='supplier' AND c.run_id=? AND c.tested_at=? THEN 1 ELSE 0 END AS sameRun "+
      "FROM model_checks c JOIN report_scores r ON r.run_id=c.run_id "+
      "WHERE c.service_id=? AND c.group_id=? AND c.model_id=? AND c.line_id=? AND c.is_published=1 "+
      "AND NOT EXISTS (SELECT 1 FROM user_checks u WHERE u.run_id=c.run_id) "+
      "AND NOT EXISTS (SELECT 1 FROM private_runs v WHERE v.run_id=c.run_id) "+
      "AND c.origin IN ('supplier','collector'"+(mode==="demo"?",'demo'":"")+") AND c.tested_at BETWEEN ? AND ? "+
      "ORDER BY quick ASC,sameRun DESC,c.tested_at DESC,c.run_id DESC LIMIT 1",
      [run?.reportId??null,run?.startedAt??null,...scope,validFrom,mode==="demo"?demoEnd:Date.now()])
    if(row)result[row.quick?"quick":"identity"]={id:row.id,testedAt:Number(row.testedAt),sameRun:!!row.sameRun}
    return result
  })
}
