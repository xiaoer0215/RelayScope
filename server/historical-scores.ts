import type {Executor} from "./database.ts"
import {scoreReport,verdicts,type Assessment,type CheckBrief,type CheckResult,type Evidence} from "../src/verification.ts"
import {channelCalculation,scoreChannelParts,sectionNames,type SectionKey} from "../src/chanshui-score.ts"

const priorVersion="RS-ID 3.4 · Chanshui 339216d6"
// The projected version is part of the signed payload. Do not follow future releases.
const projectedVersion="RS-ID 3.5 · Chanshui 339216d6"

// Project only reproducible 3.4 allocations. Do not replace evidence, candidate
// weights or verdicts with the outcome of a fresh run against today's model bank.
function revisedAssessment(saved:Assessment,score:number|null){
  if(saved?.method!=="chanshui"||saved.score!==score||saved.version?.split(" / ")[0]!==priorVersion||
    !Array.isArray(saved.skippedSections)||!Array.isArray(saved.items))return
  if(!saved.items.some(item=>item.key==="injection")&&!saved.skippedSections.includes(sectionNames.injection))return
  const parts=saved.items.length?channelCalculation(saved)?.parts:saved.score===null?[]:undefined
  if(!parts)return
  for(const name of saved.skippedSections){
    const key=name==="识图连通"?"vision":(Object.keys(sectionNames) as SectionKey[]).find(key=>sectionNames[key]===name)
    if(!key)return
    parts.push({key,name,known:false,points:0,maxPoints:1,weight:name==="识图连通"?8:undefined})
  }
  const result=scoreChannelParts(parts)
  const reason=result.score===100&&saved.verdict==="consistent"&&saved.reason==="型号指纹吻合，部分渠道检查未通过。"
    ?result.items.find(item=>item.key==="fingerprint")?.note||verdicts.consistent:saved.reason
  return {...saved,...result,reason,originalVersion:priorVersion,version:saved.version.replace(priorVersion,projectedVersion)}
}

export function currentReport(report:CheckResult):CheckResult{
  const details=revisedAssessment(report.details,report.score)
  return details?{...report,score:details.score,suite:details.version,details}:report
}

// Summaries deliberately carry neither evidence nor assessments. Fetch just
// the saved scoring fields for visible legacy rows, in bounded batches.
export async function refreshSummaryScores(tx:Executor,rows:{id:string,score:number|null,suite?:string}[],source:"personal"|"platform"){
  const legacy=rows.filter(row=>row.suite?.startsWith(priorVersion))
  const expression=source==="platform"?"assessment":tx.driver==="mysql"?"JSON_EXTRACT(report,'$.details')":"json_extract(report,'$.details')"
  const table=source==="platform"?"report_scores":"private_runs"
  for(let start=0;start<legacy.length;start+=200){
    const page=legacy.slice(start,start+200)
    const byId=new Map(page.map(row=>[row.id,row]))
    const records=await tx.rows<{run_id:string,details:string|Assessment|null}>(
      "SELECT run_id,"+expression+" AS details FROM "+table+" WHERE run_id IN ("+page.map(()=>"?").join(",")+")",page.map(row=>row.id))
    for(const record of records){
      const row=byId.get(record.run_id)
      if(!row||!record.details)continue
      const details=revisedAssessment(typeof record.details==="string"?JSON.parse(record.details):record.details,row.score)
      if(details){row.score=details.score;row.suite=details.version}
    }
  }
}

// Only fill the missing score. Old raw observations, verdicts and rule versions stay frozen.
export async function completeHistoricalScores(tx:Executor){
  let lastId=""
  for(;;){
    const rows=await tx.rows<{run_id:string,assessment:string,evidence:string}>(
      "SELECT s.run_id,s.assessment,c.evidence FROM report_scores s JOIN model_checks c ON s.run_id=c.run_id WHERE s.score IS NULL AND s.run_id>? ORDER BY s.run_id LIMIT 200",[lastId])
    if(!rows.length)break
    for(const row of rows){
      lastId=row.run_id
      const saved=JSON.parse(row.assessment) as Assessment
      // In 3.4 and later a null channel score records a deliberate abstention.
      if(saved.skippedSections!==undefined)continue
      const details=scoreReport(saved,JSON.parse(row.evidence) as Evidence)
      await tx.run("UPDATE report_scores SET score=?,assessment=? WHERE run_id=? AND score IS NULL",
        [details.score,JSON.stringify(details),row.run_id])
    }
  }
  let cursor=""
  for(;;){
    const rows=await tx.rows<{run_id:string,brief:string,report:string}>(
      "SELECT run_id,brief,report FROM private_runs WHERE run_id>? ORDER BY run_id LIMIT 100",[cursor])
    if(!rows.length)break
    for(const row of rows){
      cursor=row.run_id
      const brief=JSON.parse(row.brief) as CheckBrief
      if(brief.score!==null)continue
      const report=JSON.parse(row.report) as CheckResult
      if(report.details.skippedSections!==undefined)continue
      const details=scoreReport(report.details,report.evidence)
      await tx.run("UPDATE private_runs SET brief=?,report=? WHERE run_id=?",
        [JSON.stringify({...brief,score:details.score}),JSON.stringify({...report,score:details.score,details}),row.run_id])
    }
  }
}
