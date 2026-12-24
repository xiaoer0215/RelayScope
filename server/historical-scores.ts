import type {Executor} from "./database.ts"
import {scoreReport,type Assessment,type CheckBrief,type CheckResult,type Evidence} from "../src/verification.ts"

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
