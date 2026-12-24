import {abilityScore,checkKey,evaluate,type Assessment,type CheckBrief,type CheckResult,type Evidence,type Scenario} from "../src/verification.ts"
import type {Model} from "../src/data.ts"
import type {ServiceRecord} from "../src/contracts.ts"
import {batchInsert,type Executor,type SqlValue} from "./database.ts"
import {makeEvidence} from "./fixtures.ts"
import {refreshSummaryScores} from "./historical-scores.ts"
import {defaultSuite,attachSuite,getSuites} from "./suites.ts"

export const scoreInsert="INSERT INTO report_scores(run_id,suite_num,version_label,verdict,score,ability,assessment)"
export function freezeScore(id:string,model:Model,evidence:Evidence):SqlValue[]{
  const details=evaluate(evidence,model,evidence.protocol)
  return [id,evidence.profile?.number??1,details.version,details.verdict,details.score,abilityScore(evidence),JSON.stringify(details)]
}

// Backfill existing installations once. Further rule changes never recompute a stored report.
export async function freezeInitialReports(tx:Executor,catalog:Model[],demo:boolean,source:string){
  const byModel=new Map(catalog.map(m=>[m.id,m]))
  const stored=await tx.rows("SELECT model_id FROM verification_suites WHERE version_num=1")
  const known=new Set(stored.map(row=>row.model_id))
  const initial=catalog.filter(m=>!known.has(m.id))
  if(initial.length){
    await batchInsert(tx,"INSERT INTO verification_suites(model_id,version_num,created_at,profile)",initial.map(m=>[m.id,1,Date.now(),JSON.stringify(defaultSuite(m))]))
  }
  if(demo&&initial.length){
    // Build additional history only for the fictional fixtures, never for an enrolled provider.
    const roots=await tx.rows("SELECT * FROM model_checks WHERE origin='demo' AND line_id=? AND run_id LIKE 'demo-%' AND is_published=1",[source])
    const history:SqlValue[][]=[]
    for(const row of roots){
      const model=byModel.get(String(row.model_id))
      if(!model)continue
      const code=Array.from(String(row.run_id)).reduce((n,c)=>(n*31+c.charCodeAt(0))%100003,0)
      const protocol=(JSON.parse(String(row.evidence)) as Evidence).protocol
      for(let i=1;i<=1+code%6;i++){
        const type:Scenario=(code+13*i)%9===0?"mixed":(code+i)%17===0?"mismatch":"aligned"
        const sample=attachSuite(makeEvidence(model,protocol,type,code+i),defaultSuite(model))
        history.push(["past-"+i+"-"+String(row.run_id).slice(5),row.service_id,row.group_id,model.id,source,Number(row.tested_at)-i*12*3600000,1,"demo",JSON.stringify(sample)])
      }
    }
    await batchInsert(tx,"INSERT INTO model_checks(run_id,service_id,group_id,model_id,line_id,tested_at,is_published,origin,evidence)",history)
  }
  for(;;){
    const rows=await tx.rows("SELECT c.run_id,c.model_id,c.evidence FROM model_checks c LEFT JOIN report_scores s ON c.run_id=s.run_id WHERE s.run_id IS NULL LIMIT 400")
    if(!rows.length)break
    const scores=rows.map(row=>{
      const model=byModel.get(String(row.model_id))
      if(!model)throw Error("历史报告缺少对应型号")
      return freezeScore(String(row.run_id),model,JSON.parse(String(row.evidence)))
    })
    await batchInsert(tx,scoreInsert,scores)
  }
}

type RecordRow={run_id:string,service_id:string,group_id:string,model_id:string,line_id:string,tested_at:number,
  is_published:number,origin:CheckBrief["origin"],private_id?:string,evidence:string,suite_num:number,version_label:string,
  bank_id?:string,verdict:CheckBrief["verdict"],score:number|null,ability:number|null,assessment:string}
const hour=3600000
const windowHours={day:24,week:168,month:720}
export async function loadChecks(tx:Executor,services:ServiceRecord[],catalog:Model[],lines:Set<string>,includeHidden=false,runId?:string,asOf=Date.now()){
  const fields="c.run_id,c.service_id,c.group_id,c.model_id,c.line_id,c.tested_at,c.is_published,c.origin,u.run_id AS private_id,s.suite_num,s.version_label,s.verdict,s.score,s.ability,b.bank_id"
  const where=runId?"WHERE c.run_id=?":includeHidden?"":"WHERE c.is_published=1 AND u.run_id IS NULL AND c.origin<>'user' AND c.tested_at>=? AND c.tested_at<=?"
  const args=runId?[runId]:includeHidden?[]:[asOf-720*hour,asOf]
  const source=await tx.rows<RecordRow>("SELECT "+fields+(runId?",c.evidence,s.assessment":"")+
    " FROM model_checks c JOIN report_scores s ON c.run_id=s.run_id LEFT JOIN report_baselines b ON b.run_id=c.run_id LEFT JOIN user_checks u ON c.run_id=u.run_id LEFT JOIN target_history h ON h.service_id=c.service_id AND h.group_id=c.group_id AND h.model_id=c.model_id "+
    where+(!includeHidden?" AND (h.valid_from IS NULL OR c.tested_at>=h.valid_from)":"")+" ORDER BY c.tested_at DESC,c.run_id DESC"+(includeHidden&&!runId?" LIMIT 1000":""),args)
  const [activeBank]=await tx.rows<{bank_id:string}>("SELECT bank_id FROM fingerprint_settings WHERE slot=1")
  const byService=new Map(services.map(p=>[p.id,p]))
  const plans=new Map((await getSuites(tx,catalog)).map(s=>[s.model,s]))
  const summaries:CheckBrief[]=[]
  const prior=new Map<string,{latest:CheckBrief,time:number,version:number}>()
  for(const row of source){
    const p=byService.get(row.service_id)
    const group=p?.groups.find(g=>g.id===row.group_id)
    const plan=plans.get(row.model_id)
    if(!plan||!includeHidden&&(group?.hidden||!group?.modelIds.includes(row.model_id)||!lines.has(row.line_id)||!row.is_published||row.private_id||row.origin==="user"))continue
    const key=checkKey(row.service_id,row.group_id,row.model_id,row.line_id)
    const testedAt=Number(row.tested_at)
    const brief:CheckBrief={id:row.run_id,service:row.service_id,group:row.group_id,model:row.model_id,line:row.line_id,testedAt,
      published:!!row.is_published,origin:row.origin,private:!!row.private_id,suite:row.version_label,ability:row.ability,score:row.score,verdict:row.verdict,
      bankId:row.bank_id,activeSuite:plan.enabled&&plan.number===row.suite_num&&(!row.bank_id||row.bank_id===activeBank?.bank_id)}
    if(runId){
      const details=JSON.parse(row.assessment) as Assessment
      const evidence=JSON.parse(row.evidence) as Evidence
      return {summaries,result:{...brief,evidence,details} as CheckResult}
    }
    if(includeHidden){summaries.push(brief);continue}
    let series=prior.get(key)
    if(!series){
      brief.history={day:{passed:0,count:0},week:{passed:0,count:0},month:{passed:0,count:0}}
      series={latest:brief,time:Infinity,version:row.suite_num}
      prior.set(key,series)
      summaries.push(brief)
    }
    if(series.version!==row.suite_num||series.latest.bankId!==row.bank_id||series.time-testedAt<6*hour||!series.latest.activeSuite||!brief.activeSuite)continue
    series.time=testedAt
    for(const period of Object.keys(windowHours) as (keyof typeof windowHours)[]){
      if(asOf-testedAt>=windowHours[period]*hour)continue
      const stats=series.latest.history![period]
      stats.count++
      if(row.verdict==="consistent")stats.passed++
    }
  }
  await refreshSummaryScores(tx,summaries,"platform")
  return {summaries,result:undefined}
}
