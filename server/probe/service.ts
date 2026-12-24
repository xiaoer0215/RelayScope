import {priorWaivers,projectGptReport} from "../fingerprint/waiver.ts"
import {certificateIssuer} from "./certificate.ts"
import {currentReport,refreshSummaryScores} from "../historical-scores.ts"
import {correctedUsage} from "../../src/usage.ts"
import {scheduledPlan,type ScheduledPreset} from "../../src/verification-plan.ts"
import type {Verdict} from "../../src/verification.ts"
import type {VerificationProgress} from "../../src/endpoint.ts"
import {runChannel} from "./channel.ts"
import {personalSuite} from "./challenges.ts"
import {referenceLibrary,reportWithStats} from "../fingerprint/library.ts"
import {activeBank} from "../fingerprint/repository.ts"
import {putSlot} from "../sample-days.ts"
import {recordWebsiteObservation} from "./website-outages.ts"
import {outcome,decodeOutcome} from "../../src/sample-series.ts"
import type {FastifyInstance,FastifyRequest} from "fastify"
import {z} from "zod"
import {checkScope,ephemeralToken,AppError,measurementInput,evidenceInput} from "../validation.ts"
import {configuration,getModels,getServices,loadChecks,saveCheck,slotOf,horizon} from "../repository.ts"
import {requireMember} from "../members.ts"
import {digest,freshId,rate,requireCollector} from "../auth.ts"
import {suiteFor,attachSuite,getSuites,suiteUsageReference} from "../suites.ts"
import {allowedRoute,probeClient,runSuite,type TargetRoute} from "./run.ts"
import type {Database,Executor} from "../database.ts"
import {personalReport,personalSummaries,publicEvidence,registerPersonal} from "./personal.ts"
import {registerRelatedReport,type ProbeRun} from "./related-report.ts"

export function takeCredentials<T>(req:FastifyRequest,validator:z.ZodType<T>):T{
  try{return validator.parse(req.body)}
  finally{if(req.body&&typeof req.body==="object")delete (req.body as {token?:string}).token}
}
export type ScopeInput=z.infer<typeof checkScope>
export async function resolveTarget(tx:Executor,scope:ScopeInput,requireSuite=true):Promise<TargetRoute>{
  const [p]=await getServices(tx,false,scope.service)
  const group=p?.groups.find(g=>g.id===scope.group)
  const model=(await getModels(tx)).find(m=>m.id===scope.model)
  const cfg=await configuration(tx)
  if(!p?.active||!group||!model||!group.modelIds.includes(scope.model)||!cfg.settings.lines.some(l=>l.enabled&&l.id===scope.line))throw new AppError(404,"指定的检测对象不可用")
  return {provider:p,group,model,line:scope.line,suite:requireSuite?await suiteFor(tx,model):(await getSuites(tx,[model]))[0]}
}
export async function findCheck(tx:Executor,id:string,req:FastifyRequest,ops=false){
  if(!ops&&req.session.memberId)await requireMember(tx,req)
  const custom=await personalReport(tx,id,req,ops)
  if(custom){
    custom.evidence.usage=correctedUsage(custom.evidence.protocol,custom.evidence.usage)
    const report=await reportWithStats(tx,custom)
    return ops?projectGptReport(currentReport(report),(await configuration(tx)).settings.gptFingerprint):report
  }
  const [privateRow]=await tx.rows("SELECT viewer_hash FROM user_checks WHERE run_id=?",[id])
  const own=!!(req.session.viewerId&&privateRow?.viewer_hash===digest(req.session.viewerId))
  if(privateRow&&!ops&&!own)throw new AppError(404,"没有可查看的报告")
  const [entry]=await tx.rows("SELECT service_id FROM model_checks WHERE run_id=?",[id])
  if(!entry)throw new AppError(404,"未找到报告")
  const services=await getServices(tx,ops,String(entry.service_id))
  const {settings}=await configuration(tx)
  const lines=new Set(settings.lines.filter(line=>ops||line.enabled).map(line=>line.id))
  const check=(await loadChecks(tx,services,await getModels(tx),lines,ops||own,id)).result
  if((await configuration(tx)).mode==="live"&&check?.origin==="demo")throw new AppError(404,"未找到报告")
  if(!check||!ops&&!own&&!services[0]?.active)throw new AppError(404,"报告已撤下或不存在")
  const evidence=publicEvidence(check.evidence)
  evidence.usage=correctedUsage(evidence.protocol,evidence.usage)
  const report=await reportWithStats(tx,{...check,evidence,
    ...(evidence.kind?{kind:evidence.kind,scoreKind:evidence.kind==="quick"?"ability":"channel"}:{})})
  return ops?projectGptReport(currentReport(report),settings.gptFingerprint):report
}
export async function verify(target:TargetRoute,env:NodeJS.ProcessEnv,token:string|undefined,signal:AbortSignal,bank?:Awaited<ReturnType<typeof activeBank>>,preset:ScheduledPreset="model"){
  if(!token)throw new AppError(400,"本次检测需要临时令牌")
  const {group,model}=target
  const {policy,maximum,reason,recovery,extension}=scheduledPlan(target.suite,model.alias,group.protocol,!!bank,preset)
  if(reason)throw new AppError(409,reason)
  const quick=preset==="quick"
  const suite=preset==="model"?target.suite:personalSuite(target.suite,!quick,preset!=="fast",model.brand,quick?undefined:preset)
  const upstream=await probeClient(target,token,env,signal)
  let remaining=maximum
  const ask:typeof upstream=(prompt,options)=>{
    if(remaining--<=0)throw new AppError(409,"已达到本轮请求上限")
    return upstream(prompt,options)
  }
  let latest:VerificationProgress|undefined
  const evidence=await runSuite(suite,model,group.protocol,ask,step=>{latest=step},!quick&&preset!=="fast",
    {quick,bank:quick?undefined:bank,signal,native:policy.native,extension,recovery})
  if(preset!=="model"){
    evidence.kind=quick?"quick":"full"
    if(!quick)evidence.preset=preset
    if(evidence.profile)evidence.profile.channel=policy
  }
  if(latest&&!quick)await runChannel(policy,ask,model.alias,signal,evidence,latest,undefined,false,preset==="deep",suiteUsageReference(suite,model.alias))
  return evidence
}
const runInput=checkScope.extend({
  token:ephemeralToken.optional(),
  acknowledged:z.literal(true),suiteNumber:z.number().int().positive(),destination:z.string().max(280)
}).strict()

// Public homepage checks retain their exact start alongside the 5-minute history slot.
type MeasurementWrite=Omit<z.infer<typeof measurementInput>,"code">&{code:import("../../src/sample-series.ts").SampleCode,checkedAt?:number,probe?:ProbeRun}
export function samplePayload(input:MeasurementWrite){
  const {status,code,note,latencyMs}=decodeOutcome(outcome(input.code,input.nonempty,input.target==="web"?input.latencyMs:undefined),input.target==="web",0)
  return JSON.stringify({status,code,note,latencyMs,checkedAt:input.target==="web"?input.checkedAt:undefined,probe:input.target==="api"?input.probe:undefined})
}
export async function writeSample(tx:Executor,input:MeasurementWrite,replace=false){
  const keys:[string,number,string,string,string]=[input.line,slotOf(input.time),input.service,input.group??"",input.model??""]
  const payload=samplePayload(input)
  const args="line_id=? AND measured_at=? AND service_id=? AND group_id=? AND model_id=?"
  const [found]=await tx.rows<{payload:string}>("SELECT payload FROM measurements WHERE "+args,keys)
  if(found){
    // Repeated observations with the same outcome keep the original sample
    // and its provenance, even when the next run produced another report.
    if(found.payload===payload||input.target==="api"&&
      JSON.stringify({...JSON.parse(found.payload),probe:undefined})===samplePayload({...input,probe:undefined})){
      if(replace)await putSlot(tx,keys,outcome(input.code,input.nonempty,input.target==="web"?input.latencyMs:undefined))
      return false
    }
    if(!replace)throw new AppError(409,"该采样时刻已保存，不能覆盖已有结果")
    await tx.run("UPDATE measurements SET payload=? WHERE "+args,[payload,...keys])
  }else{
    await tx.run("INSERT INTO measurements (line_id,measured_at,service_id,group_id,model_id,payload) VALUES (?,?,?,?,?,?)",[...keys,payload])
  }
  await putSlot(tx,keys,outcome(input.code,input.nonempty,input.target==="web"?input.latencyMs:undefined))
  await tx.run("UPDATE app_config SET revision=revision+1 WHERE config_id=1")
  if(input.target==="web")await recordWebsiteObservation(tx,input.service,input.line,keys[1],JSON.parse(payload).status)
  return true
}
export function registerProbeRoutes(app:FastifyInstance,db:Database,env:NodeJS.ProcessEnv){
  const demo=env.DATA_MODE==="demo"
  registerPersonal(app,db)
  registerRelatedReport(app,db)
  app.get("/api/v1/verification/library",async()=>referenceLibrary(db))
  const issue=certificateIssuer(env)
  app.get("/api/v1/verification/:id",async(req,reply)=>{
    const {id}=z.object({id:z.string().min(1).max(70)}).parse(req.params)
    const original=await findCheck(db,id,req)
    const {verify}=z.object({verify:z.string().max(128).optional()}).parse(req.query)
    reply.header("Cache-Control","private, no-store")
    const base=currentReport(original)
    const report=projectGptReport(base,(await configuration(db)).settings.gptFingerprint)
    const certificate=issue(report,verify)
    if(verify&&certificate&&!certificate.verified&&/^[0-9a-f]{64}$/.test(verify)){
      // Return a previous projection only when its own signature verifies.
      const versions=new Set([original,currentReport(original,"3.5"),base,...priorWaivers(base)])
      for(const previous of versions){
        if(previous===report)continue
        const priorSeal=issue(previous,verify)
        if(priorSeal?.verified)return {...previous,certificate:priorSeal}
      }
    }
    return {...report,certificate}
  })
  app.get("/api/v1/verification/:id/history",async req=>{
    const {id}=z.object({id:z.string().min(1).max(70)}).parse(req.params)
    const {page}=z.object({page:z.coerce.number().int().min(1).max(100000).default(1)}).strict().parse(req.query)
    const current=await findCheck(db,id,req)
    if(current.private||current.custom||!current.published)return {entries:[],more:false}
    const mode=(await configuration(db)).mode
    const rows=await db.rows<{id:string,score:number|null,suite:string,testedAt:number,verdict:Verdict}>("SELECT c.run_id AS id,c.tested_at AS testedAt,s.score,s.verdict,s.version_label AS suite FROM model_checks c JOIN report_scores s ON c.run_id=s.run_id LEFT JOIN user_checks u ON u.run_id=c.run_id LEFT JOIN target_history h ON h.service_id=c.service_id AND h.group_id=c.group_id AND h.model_id=c.model_id WHERE c.service_id=? AND c.group_id=? AND c.model_id=? AND c.line_id=? AND c.is_published=1 AND u.run_id IS NULL AND c.origin<>'user'"+(mode==="live"?" AND c.origin<>'demo'":"")+" AND (h.valid_from IS NULL OR c.tested_at>=h.valid_from) AND (c.tested_at<? OR (c.tested_at=? AND c.run_id<?)) ORDER BY c.tested_at DESC,c.run_id DESC LIMIT 11 OFFSET "+(page-1)*10,[current.service,current.group,current.model,current.line,current.testedAt,current.testedAt,current.id])
    await refreshSummaryScores(db,rows,"platform")
    return {entries:rows.slice(0,10).map(({suite,...entry})=>entry),more:rows.length>10}
  })
  app.get("/api/v1/verification",async req=>{
    const scope=checkScope.parse(req.query)
    const target=await resolveTarget(db,scope)
    if(target.group.hidden)throw new AppError(404,"指定的检测对象不可用")
    const {suite,provider}=target
    const ready=allowedRoute(target,env)
    const mode=(await configuration(db)).mode
    const versions=await db.rows("SELECT c.run_id,c.tested_at,c.is_published FROM model_checks c LEFT JOIN user_checks u ON u.run_id=c.run_id LEFT JOIN target_history h ON h.service_id=c.service_id AND h.group_id=c.group_id AND h.model_id=c.model_id WHERE c.service_id=? AND c.group_id=? AND c.model_id=? AND c.line_id=? AND c.is_published=1 AND u.run_id IS NULL AND c.origin<>'user'"+(mode==="live"?" AND c.origin<>'demo'":"")+" AND (h.valid_from IS NULL OR c.tested_at>=h.valid_from) ORDER BY c.tested_at DESC LIMIT 10",[scope.service,scope.group,scope.model,scope.line])
    return {number:suite.number,label:suite.label,ready,destination:provider.access,baseline:suite.baseline,counts:scheduledPlan(suite,target.model.alias,target.group.protocol).maximum,versions}
  })
  app.get("/api/v1/my-checks",async(req,reply)=>{
    reply.header("Cache-Control","private, no-store")
    const {page,scope,q}=z.object({
      page:z.coerce.number().int().min(1).max(10000).optional(),
      scope:z.enum(["all","public","private"]).default("all"),q:z.string().trim().max(100).default("")
    }).strict().parse(req.query)
    if(req.session.memberId)await requireMember(db,req)
    if(!req.session.viewerId)return page?{entries:[],more:false}:[]
    const key=digest(req.session.viewerId),now=Date.now()
    const offset=((page??1)-1)*15
    // Filter each source before paging. Older user_checks never have a share link.
    const sources:string[]=[],args:(string|number)[]=[]
    for(const custom of [true,false]){
      if(!custom&&scope==="public")continue
      const alias=custom?"p":"c"
      const where=[custom?"p.viewer_hash=?":"u.viewer_hash=?"]
      args.push(key)
      let joins=custom?"private_runs p JOIN run_visibility v ON v.run_id=p.run_id":
        "model_checks c JOIN report_scores r ON c.run_id=r.run_id JOIN user_checks u ON c.run_id=u.run_id"
      if(custom){
        where.push("(v.expires_at IS NULL OR v.expires_at=0 OR v.expires_at>?)")
        args.push(now)
        if(scope!=="all")where.push(scope==="public"?"v.is_shared=1":"v.is_shared=0")
      }
      if(q){
        const field=(column:string,name:string)=>db.driver==="mysql"
          ?"JSON_UNQUOTE(JSON_EXTRACT("+column+",'$."+name+"'))":"json_extract("+column+",'$."+name+"')"
        joins+=custom?" LEFT JOIN services s ON s.service_id=v.service_id AND s.active=1 AND s.domain=v.bound_domain":
          " LEFT JOIN services s ON s.service_id=c.service_id"
        joins+=" LEFT JOIN catalog_models m ON m.model_id="+alias+".model_id"
        const fields=[alias+".run_id",alias+".model_id","s.domain",field("s.profile","name"),field("m.profile","name"),field("m.profile","alias")]
        if(custom)fields.push(field("p.brief","providerName"),field("p.brief","domain"),field("p.brief","modelAlias"))
        const term="%"+q.toLowerCase().replace(/[!%_]/g,"!$&")+"%"
        where.push("("+fields.map(column=>"LOWER("+column+") LIKE ? ESCAPE '!'").join(" OR ")+")")
        args.push(...fields.map(()=>term))
      }
      sources.push("SELECT "+alias+".run_id AS id,"+alias+".tested_at AS testedAt,"+Number(custom)+" AS custom FROM "+joins+" WHERE "+where.join(" AND "))
    }
    const rows=await db.rows<{id:string,custom:number}>("SELECT id,testedAt,custom FROM ("+sources.join(" UNION ALL ")+") AS recent ORDER BY testedAt DESC,id DESC LIMIT 16 OFFSET "+offset,args)
    const selected=rows.slice(0,15)
    const legacyIds=selected.filter(r=>!Number(r.custom)).map(r=>r.id)
    const legacy=legacyIds.length?await db.rows<{id:string,score:number|null,suite:string}>("SELECT c.run_id AS id,c.service_id AS service,c.group_id AS groupId,c.model_id AS model,c.line_id AS line,c.tested_at AS testedAt,s.verdict,s.score,s.ability,s.version_label AS suite FROM model_checks c JOIN report_scores s ON c.run_id=s.run_id JOIN user_checks u ON c.run_id=u.run_id WHERE u.viewer_hash=? AND c.run_id IN ("+legacyIds.map(()=>"?").join(",")+")",[key,...legacyIds]):[]
    await refreshSummaryScores(db,legacy,"platform")
    const custom=await personalSummaries(db,key,selected.filter(r=>Number(r.custom)).map(r=>r.id))
    const byId=new Map([...legacy,...custom].map(row=>[row.id,row]))
    const entries=selected.flatMap(row=>byId.get(row.id)??[])
    return page?{entries,more:rows.length>15}:entries
  })
  let inflight=0
  app.post("/api/v1/verification",{onRequest:app.csrfProtection,config:rate(6,120000)},async(req,reply)=>{
    if(inflight>=4)throw new AppError(429,"检测队列已满，请稍后再试")
    const input=takeCredentials(req,runInput)
    try{
    if(!input.token)throw new AppError(400,"本次检测需要临时令牌")
    const scope=checkScope.parse(input)
    const target=await resolveTarget(db,scope)
    if(target.group.hidden)throw new AppError(404,"指定的检测对象不可用")
    if(input.destination!==target.provider.access||input.suiteNumber!==target.suite.number)throw new AppError(409,"方案或接入地址已更新，请刷新后确认")
    const abandon=new AbortController()
    const stop=()=>abandon.abort()
    reply.raw.on("close",stop)
    inflight++
    try{
      const data=await verify(target,env,input.token,AbortSignal.any([abandon.signal,AbortSignal.timeout(600000)]),await activeBank(db))
      if(!req.session.viewerId)req.session.viewerId=freshId()
      const id=await db.transaction(async tx=>saveCheck(tx,scope,data,Date.now(),"user","前台用户",digest(req.session.viewerId!)))
      return {id}
    }finally{
      inflight--
      reply.raw.off("close",stop)
    }
    }finally{delete input.token}
  })
  app.post("/api/v1/ingest/samples",{config:rate(1000)},async req=>{
    requireCollector(req,env)
    if(demo)throw new AppError(409,"演示库禁止接收正式采样")
    const samples=z.array(measurementInput).min(1).max(200).parse(req.body)
    return db.transaction(async tx=>{
      const settings=await configuration(tx)
      const docs=new Map((await getServices(tx)).map(p=>[p.id,p]))
      let inserted=0
      for(const input of samples){
        const p=docs.get(input.service)
        if(!p||!settings.settings.lines.some(l=>l.enabled&&l.id===input.line)||input.target==="api"&&!p.groups.some(g=>g.id===input.group&&g.modelIds.includes(input.model!)))throw new AppError(400,"采样对象未登记")
        if(input.time>Date.now()+30000||input.time<Date.now()-horizon)throw new AppError(400,"采样时间不在有效窗口")
        if(await writeSample(tx,input.target==="api"?{...input,probe:{source:"collector"}}:input))inserted++
      }
      return {inserted}
    })
  })
  app.post("/api/v1/ingest/verification",async req=>{
    requireCollector(req,env)
    if(demo)throw new AppError(409,"演示库禁止接收正式验真")
    const input=checkScope.extend({evidence:evidenceInput,time:z.number().int().positive()}).strict().parse(req.body)
    const target=await resolveTarget(db,input)
    const {evidence,time}=input
    const cases=target.suite.comparison
    if(evidence.protocol!==target.group.protocol||evidence.requested!==target.model.alias||evidence.taskOK.length!==target.suite.tasks.length||time>Date.now()+30000||time<Date.now()-horizon)throw new AppError(400,"验真证据与型号、方案或时间不符")
    if(evidence.baseline!==target.suite.baseline||evidence.reference.length!==cases.length||evidence.control.length!==cases.length||cases.some((item,i)=>item.target!==evidence.reference[i]||item.control!==evidence.control[i])||evidence.trials.some(row=>row.length!==cases.length||row.some(s=>!/^([A-D])?$/.test(s))))throw new AppError(400,"对照样本与当前方案不一致")
    const attempts=target.suite.tasks.length+cases.length*3
    if(evidence.trials.length!==(cases.length?3:0)||[evidence.formatOK,evidence.streamOK,evidence.usageOK].some(list=>list&&list.length!==attempts))throw new AppError(400,"协议检查次数或对照轮数与本次方案不符")
    if(target.suite.aliases?.includes(evidence.returned))evidence.returned=target.model.alias
    else if(evidence.returned&&evidence.returned!==target.model.alias)evidence.returned="标识不符"
    return db.transaction(async tx=>({id:await saveCheck(tx,input,attachSuite(evidence,target.suite),time,"collector","采样端")}))
  })
}
