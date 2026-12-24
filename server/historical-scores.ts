import {configuration} from "./repository.ts"
import {waivedAssessment,type WaiverEvidence} from "./fingerprint/waiver.ts"
import {projectOutcomes} from "./report-outcomes.ts"
import type {Executor} from "./database.ts"
import {scoreReport,verdicts,type Assessment,type CheckBrief,type CheckResult,type Evidence} from "../src/verification.ts"
import {applyTargetWeight,channelCalculation,scoreChannelParts,sectionNames,type SectionKey,type TargetWeightEvidence} from "../src/chanshui-score.ts"

// These versions are part of signed payloads. Keep each historical projection pinned.
const version34="RS-ID 3.4 · Chanshui 339216d6"
const version35="RS-ID 3.5 · Chanshui 339216d6"
const version36="RS-ID 3.6 · Chanshui 339216d6"

// Project only reproducible 3.4/3.5 allocations. Do not replace evidence, candidate
// weights or verdicts with the outcome of a fresh run against today's model bank.
function revisedAssessment(saved:Assessment,score:number|null,numeric?:TargetWeightEvidence){
  if(saved?.method!=="chanshui"||saved.score!==score||!Array.isArray(saved.skippedSections)||!Array.isArray(saved.items))return
  const priorVersion=saved.version?.split(" / ")[0]
  if(priorVersion!==version34&&priorVersion!==version35)return
  const removeInjection=priorVersion===version34&&
    (saved.items.some(item=>item.key==="injection")||saved.skippedSections.includes(sectionNames.injection))
  if(!removeInjection&&!numeric)return
  const parts=saved.items.length?channelCalculation(saved)?.parts:saved.score===null?[]:undefined
  if(!parts)return
  const weighted=applyTargetWeight(parts,numeric)
  if(!removeInjection&&!weighted)return
  for(const name of saved.skippedSections){
    const key=name==="识图连通"?"vision":(Object.keys(sectionNames) as SectionKey[]).find(key=>sectionNames[key]===name)
    if(!key)return
    parts.push({key,name,known:false,points:0,maxPoints:1,weight:name==="识图连通"?8:undefined})
  }
  const result=scoreChannelParts(parts)
  const checksPassed=weighted?result.items.every(item=>item.key==="fingerprint"||item.points===item.max):result.score===100
  const reason=checksPassed&&saved.verdict==="consistent"&&saved.reason==="型号指纹吻合，部分渠道检查未通过。"
    ?result.items.find(item=>item.key==="fingerprint")?.note||verdicts.consistent:saved.reason
  return {...saved,...result,reason,originalVersion:priorVersion,version:saved.version.replace(priorVersion,weighted?version36:version35)}
}

export function currentReport(report:CheckResult,projection:"current"|"3.5"="current"):CheckResult{
  // A 3.4 record could already have been signed with injection removed in 3.5.
  const details=revisedAssessment(report.details,report.score,projection==="current"?report.evidence.numeric:undefined)
  return details?{...report,score:details.score,suite:details.version,details}:report
}

// Read only the fields used for scoring, and only for the visible page. The
// two candidate records carry no samples, request traces or raw replies.
type Summary=Pick<CheckBrief,"id"|"score">&Partial<Pick<CheckBrief,"suite"|"kind"|"verdict"|"gptWaiver">>
export async function refreshSummaryScores(tx:Executor,rows:Summary[],source:"personal"|"platform"){
  await projectOutcomes(tx,rows,source)
  if(!rows.length)return
  const {gptFingerprint:rules}=(await configuration(tx)).settings
  const enabled=rules.waiveAbove90||rules.pairs.length>0
  const eligible=rows.filter(row=>row.suite?.startsWith(version34)||row.suite?.startsWith(version35)||
    enabled&&row.suite?.startsWith(version36)&&row.kind!=="quick"&&(!row.verdict||row.verdict==="consistent"))
  if(!eligible.length)return
  const platform=source==="platform"
  const expression=platform?"r.assessment":"JSON_EXTRACT(r.report,'$.details')"
  const table=platform?"report_scores r JOIN model_checks c ON c.run_id=r.run_id":"private_runs r"
  const payload=platform?"c.evidence":"r.report"
  // SQLite's -> preserves the original precision across score boundaries.
  const read=(field:string)=>{
    const path="'"+(platform?"$.":"$.evidence.")+field+"'"
    return tx.driver==="sqlite"?payload+"->"+path:"JSON_EXTRACT("+payload+","+path+")"
  }
  const fields=["claimedReferences","targetWeight","usedSamples","minimumSamples","replay"]
  if(enabled)fields.push("method","state","winningFamily","familyAgreement","topWeight","variantConflict","cross")
  const numeric=fields.map(key=>"'"+key+"',"+read("numeric."+key))
  if(enabled)numeric.push("'candidates',JSON_ARRAY("+read("numeric.candidates[0]")+","+read("numeric.candidates[1]")+")")
  const fieldsForReport=["'numeric',JSON_OBJECT("+numeric.join(",")+")"]
  if(enabled)for(const field of ["requested","returned","kind","partial"])fieldsForReport.push("'"+field+"',"+read(field))
  const evidence="JSON_OBJECT("+fieldsForReport.join(",")+")"
  for(let start=0;start<eligible.length;start+=200){
    const page=eligible.slice(start,start+200)
    const byId=new Map(page.map(row=>[row.id,row]))
    const records=await tx.rows<{run_id:string,details:string|Assessment|null,observation:WaiverEvidence|string}>(
      "SELECT r.run_id,"+expression+" AS details,"+evidence+" AS observation FROM "+table+" WHERE r.run_id IN ("+page.map(()=>"?").join(",")+")",page.map(row=>row.id))
    for(const record of records){
      const row=byId.get(record.run_id)
      if(!row||!record.details)continue
      const e:WaiverEvidence=typeof record.observation==="string"?JSON.parse(record.observation):record.observation
      const saved:Assessment=typeof record.details==="string"?JSON.parse(record.details):record.details
      const details=revisedAssessment(saved,row.score,Array.isArray(e.numeric?.claimedReferences)?e.numeric:undefined)
      if(details){row.score=details.score;row.suite=details.version}
      if(!enabled||row.kind==="quick"||row.verdict&&row.verdict!=="consistent")continue
      const adjusted=waivedAssessment(details??saved,row.score,e,rules)
      if(adjusted){row.score=adjusted.score;row.gptWaiver=adjusted.gptWaiver}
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
