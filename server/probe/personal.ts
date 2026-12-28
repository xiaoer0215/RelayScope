import {pelicanPrompt,readPelican,renderPelican,type PelicanImage} from "./drawing.ts"
import {drawingTokenLimit,summarizeCalls,type CallUsage,type DrawingResult} from "../../src/usage.ts"
import {interruption} from "./batch.ts"
import {runChannel} from "./channel.ts"
import {checkClaude} from "./claude-specific.ts"
import {claudeBudget,claudeRules,claudeHiReference} from "../../src/chanshui-claude.ts"
import {behaviorPlan,channelMaximum,homeVerification,sampleExtras} from "../../src/verification-plan.ts"
import {channelBudget,channelOptions,injectionBudget,sectionNames,type ChannelPlan} from "../../src/chanshui-score.ts"
import {illustrate} from "./personal-illustration.ts"
import {VerificationJobs} from "./jobs.ts"
import {activeBank} from "../fingerprint/repository.ts"
import {referenceSummary} from "../fingerprint/statistics.ts"
import {homePlans,planSummary} from "./plan-summary.ts"
import {resolveModelPlan} from "../../src/chanshui-family.ts"
import {detectorsFor,defaultNumericPlan,extensionLimit,recoveryLimit,requestCounts} from "../../src/detection.ts"
import {randomUUID} from "node:crypto"
import {z} from "zod"
import type {FastifyInstance,FastifyRequest} from "fastify"
import type {Database,Executor} from "../database.ts"
import {digest,freshId,operator,rate} from "../auth.ts"
import {publicGroupIndex,routeVisible} from "../group-visibility.ts"
import {outcomeSql} from "../report-outcomes.ts"
import {refreshSummaryScores} from "../historical-scores.ts"
import {AppError,ephemeralToken,protocolKey,serviceId,shortId} from "../validation.ts"
import {matchesGroup,visibilityFor,recordVisibility,registerShares} from "./sharing.ts"
import {configuration,getModels,recordChange} from "../repository.ts"
import {defaultSuite,getSuites,suiteUsageReference} from "../suites.ts"
import {personalSuite} from "./challenges.ts"
import {recordPersonalHeat} from "../heat.ts"
import {ProbeFailure,runSuite,singleUseClient} from "./run.ts"
import {claudeDeclaredLimit,discoverModels,ModelCatalogError} from "./models.ts"
import {progressSections,aliasPattern,baseAddress,inferBrand,selectProtocol,type VerificationProgress} from "../../src/endpoint.ts"
import {abilityScore,evaluate,type CheckBrief,type CheckResult,type Evidence} from "../../src/verification.ts"
import type {Model} from "../../src/data.ts"
import {reportIdentity,reportProvider} from "../../src/report-provider.ts"

const modelListRequest=z.object({address:z.string().trim().min(1).max(280),protocol:protocolKey,token:ephemeralToken}).strict()
const request=z.object({
  behavior:z.boolean().optional(),
  claudeChecks:z.boolean().optional(),claudeKnowledge:z.boolean().optional(),
  binding:z.object({service:serviceId,group:shortId}).strict().optional(),
  vision:z.boolean().optional(),web:z.boolean().optional(),cache:z.boolean().optional(),native:z.boolean().optional(),
  injection:z.boolean().optional(),tools:z.boolean().optional(),pelican:z.boolean().optional(),tokenizer:z.boolean().optional(),bankId:z.string().max(64).optional(),share:z.boolean().optional(),expanded:z.boolean().optional(),progressId:z.uuid().optional(),address:z.string().trim().min(1).max(280),
  alias:z.string().trim().min(1).max(80).regex(aliasPattern),
  protocol:protocolKey,kind:z.enum(["quick","full"]),preset:z.enum(["fast","standard","deep"]).optional(),
  concurrency:z.number().int().min(1).max(8).optional(),timeoutSeconds:z.number().int().min(10).max(300).optional(),conversation:z.boolean().optional(),
  routing:z.object({declared:z.array(protocolKey).max(4),group:protocolKey.optional(),fallback:protocolKey.optional()}).strict().optional(),
  extension:z.number().int().min(0).max(7).optional(),
  recovery:z.number().int().min(0).max(2).optional(),
  token:ephemeralToken.optional(),acknowledged:z.literal(true).optional(),requestLimit:z.number().int().min(1).max(256).optional(),suiteNumber:z.number().int().positive(),
  providerName:z.string().trim().normalize("NFKC").min(1).max(100).refine(value=>!!reportProvider(value),"请填写公开名称或域名，勿包含密钥、路径或联系方式。").optional(),
  // Accept the old client flag without letting it change retention.
  permanent:z.boolean().optional()
}).strict().refine(value=>value.acknowledged||value.requestLimit!==undefined)
  .refine(value=>!value.conversation||value.cache&&value.kind==="full")
  .refine(value=>!value.preset||value.kind==="full"&&value.requestLimit!==undefined)

export function viewer(req:FastifyRequest){
  if(!req.session.viewerId)req.session.viewerId=freshId()
  return digest(req.session.viewerId)
}

function modelFallback(alias:string):Model{
  return {id:"",alias,brand:inferBrand(alias),name:"自定义模型",family:"其他",vendor:"自定义",type:"通用"}
}
const homeRequest=modelListRequest.extend({
  model:shortId,alias:z.string().max(80).regex(aliasPattern),suiteNumber:z.number().int().positive(),
  bankId:z.string().min(1).max(64),requestLimit:z.number().int().min(1).max(256),progressId:z.uuid()
}).strict()

async function runPersonal(input:z.infer<typeof request>,db:Database,signal:AbortSignal,onProgress?:(progress:VerificationProgress)=>void,homeModel?:string){
  const url=baseAddress(input.address,input.protocol)
  if(!url)throw new AppError(400,"地址格式与协议不符，请填写不含参数或账号的 HTTPS 根地址")
  if(!input.token)throw new AppError(400,"请填写本次 API Key")
  const catalog=await getModels(db)
  const plans=await getSuites(db,catalog)
  const byModel=new Map(plans.map(plan=>[plan.model,plan]))
  const entries=catalog.map(model=>({alias:model.alias,aliases:byModel.get(model.id)?.aliases,model}))
  const requestedClaude=claudeHiReference(input.alias)
  const found=(resolveModelPlan(entries,input.alias)??(requestedClaude&&resolveModelPlan(entries,requestedClaude.model)))?.model
  const model=found??modelFallback(input.alias)
  const plan=found?byModel.get(found.id)??defaultSuite(model):defaultSuite(model)
  const selection=input.routing?selectProtocol(input.address,input.alias,model.brand,input.routing.declared,input.routing.group):undefined
  if(selection&&(selection.protocol!==input.protocol||selection.fallback!==input.routing?.fallback))
    throw new AppError(409,"接口协议已变化，请重新确认检测地址")
  if(input.suiteNumber!==plan.number)throw new AppError(409,"检测方案已更新，请刷新后重试")
  if(!plan.enabled)throw new AppError(409,"该型号的验真方案已暂停")
  const compare=input.kind==="full"&&!!found
  const suite=personalSuite(compare?plan:{...plan,baseline:"",comparison:[]},input.kind==="full",!!input.expanded,model.brand,input.preset)
  const bank=await activeBank(db)
  if(input.kind==="full"&&input.bankId&&input.bankId!==bank.id)throw new AppError(409,"参考库配置已更新，请刷新后重试")
  if(input.tokenizer&&(input.kind!=="full"||!bank.tokenizer||!detectorsFor(suite).some(item=>item.id==="tokenizer"&&item.enabled)))
    throw new AppError(409,"分词器检查不可用，请刷新后重试")
  const numeric=input.kind==="full"?planSummary(plan,model,bank).numeric:undefined
  if(homeModel){
    const {settings:{branding}}=await configuration(db)
    if(branding.hiddenPages.includes("verify")||!branding.homeVerificationModels.includes(homeModel)||
      model.id!==homeModel||model.alias!==input.alias||!numeric?.ready)
      throw new AppError(409,"检测方案已更新，请刷新后重试")
  }
  const behavior=behaviorPlan(numeric,!!input.behavior)
  if(input.behavior&&(!behavior.available||input.requestLimit===undefined))throw new AppError(409,"检测方案已更新，请刷新后重试")
  if(input.recovery&&input.recovery>(numeric?.recoveryBudget??0))
    throw new AppError(409,"补采设置已变化，请重新确认请求次数")
  if(input.extension&&(input.requestLimit===undefined||input.extension>(numeric?.extensionBudget??0)))
    throw new AppError(409,"检测方案已更新，请刷新后重试")
  const allowed=channelOptions(input.alias,input.protocol,plan.channel)
  const selected:ChannelPlan={injection:!!input.injection,tools:!!input.tools,vision:!!input.vision,web:!!input.web,cache:!!input.cache,native:!!input.native}
  if((Object.keys(selected) as (keyof ChannelPlan)[]).some(k=>selected[k]&&(input.kind!=="full"&&k!=="tools"||!allowed[k])))
    throw new AppError(409,"检测方案已更新，请刷新后重试")
  const extra=channelBudget(selected,input.alias,input.protocol)
  if(extra&&input.requestLimit===undefined)throw new AppError(409,"检测请求次数已变化，请刷新后重试。")
  const claude=found&&plan.claudeChecks!==false?claudeRules(model.alias,plan.adapter):undefined
  const claudeCount=claudeBudget(input.claudeChecks,input.claudeKnowledge)
  if(claudeCount&&(!claude||requestedClaude?.model!==claude.model||input.kind!=="full"||input.protocol!=="anthropic"||input.requestLimit===undefined))
    throw new AppError(409,"检测方案已更新，请刷新后重试")
  const counts=requestCounts(suite,{quick:input.kind==="quick",retest:input.kind==="full"&&!!input.expanded,numeric:input.kind==="full",tokenizerProbes:input.tokenizer?bank.tokenizer?.probes.length:0})
  const maximum=counts.total+behavior.additional+sampleExtras(counts.numeric,input.extension,input.recovery)+Number(!!input.pelican)+channelMaximum(selected,input.alias,input.protocol,selection?.fallback,claudeCount)
  if(input.requestLimit!==undefined&&maximum>input.requestLimit)throw new AppError(409,"检测请求次数已变化，请刷新后重试。")
  if(input.share!==false&&input.binding&&!await matchesGroup(db,input.binding,url,model.id,input.protocol))
    throw new AppError(409,"所选分组与接口、型号或协议不匹配，请重新选择。")
  let remaining=(input.requestLimit??256)-Number(!!input.pelican)
  const consume=()=>{
    if(remaining--<=0)throw new AppError(409,"已达到本轮请求上限")
  }
  let latest:VerificationProgress|undefined
  const extraCalls:CallUsage[]=[]
  let checkingExtras=false
  const open=async(protocol:typeof input.protocol)=>{
    const client=await singleUseClient(input.address,input.alias,protocol,input.token!,signal)
    const limited:typeof client=async(prompt,options)=>{
      consume()
      if(input.timeoutSeconds)options={...(typeof options==="object"?options:{}),timeoutMs:input.timeoutSeconds*1000}
      if(!checkingExtras)return client(prompt,options)
      const call:CallUsage={stage:latest!.currentDetector as CallUsage["stage"],protocol,status:"incomplete",
        limit:typeof options==="object"?options.maxOutputTokens:undefined}
      extraCalls.push(call)
      try{
        const reply=await client(prompt,options)
        call.usage=reply.usage
        call.status=reply.invalid?"failed":reply.complete?"complete":"incomplete"
        return reply
      }catch(error){
        if(error instanceof ProbeFailure&&!signal.aborted){call.status="failed";call.usage=error.usage}
        throw error
      }
    }
    return limited
  }
  let ask=await open(input.protocol)
  const alternate=selection?.fallback
  let behaviorPending=behavior.replaces
  const reportProgress=(step:VerificationProgress)=>{
    latest=step
    const waiting:VerificationProgress["detectors"]=[]
    if(behaviorPending&&!step.detectors.some(row=>row.id==="behavior"))waiting.push({id:"behavior",label:"行为比对",completed:0,total:3,status:"waiting"})
    const active=channelOptions(input.alias,step.protocol??input.protocol,selected)
    for(const key of ["injection","tools","vision","web","cache"] as const){
      if(!active[key]||step.detectors.some(row=>row.id===key))continue
      const total=key==="injection"?injectionBudget(input.alias,step.protocol??input.protocol):key==="tools"?2:key==="cache"?6:1
      waiting.push({id:key,label:key==="cache"&&input.conversation?"多轮对话与缓存":sectionNames[key],completed:0,total,status:"waiting"})
    }
    if(claudeCount&&(step.protocol??input.protocol)==="anthropic"&&!step.detectors.some(row=>row.id==="claude"))
      waiting.push({id:"claude",label:"Claude 5.6 专属核对",completed:0,total:claudeCount,status:"waiting"})
    if(input.pelican&&!step.detectors.some(row=>row.id==="pelican"))waiting.push({id:"pelican",label:"鹈鹕降智测试",completed:0,total:1,status:"waiting"})
    if(active.native&&!step.detectors.some(row=>row.id==="vendor")&&!step.completed)
      waiting.push({id:"vendor",label:step.protocol==="anthropic"?"Claude 协议校验":step.protocol==="openai"?"DeepSeek 协议校验":"GPT 协议校验",completed:0,total:0,status:"waiting"})
    const total=step.total+waiting.reduce((total,row)=>total+row.total,0)
    const detectors=[...step.detectors,...waiting]
    const sections=progressSections({detectors,tasks:step.tasks})
    const ready=sections.filter(row=>row.status!=="waiting"&&row.status!=="running").length
    const percent=sections.length?Math.min(98,Math.floor(ready*100/sections.length)):0
    onProgress?.({...step,total,maximum,requestTotal:total,percent,detectors})
  }
  const evidence=await runSuite(suite,model,input.protocol,ask,reportProgress,input.kind==="full"&&input.expanded,{
    concurrent:input.preset?{alias:input.alias,...selected,conversation:input.conversation,concurrency:input.concurrency,usageReference:suiteUsageReference(plan,model.alias)}:undefined,
    personal:true,quick:input.kind==="quick",skipNumeric:behavior.replaces,native:selected.native,bank:input.kind==="full"?bank:undefined,signal,tokenizer:input.tokenizer,selection,recovery:input.recovery,extension:input.extension,
    alternate:alternate?async()=>{
      ask=await open(alternate)
      return ask
    }:undefined
  })
  evidence.extended=input.expanded
  evidence.kind=input.kind
  evidence.preset=input.preset
  if(input.preset&&evidence.profile)
    evidence.profile.channel=channelOptions(input.alias,evidence.protocol,selected)
  // Unknown model names, custom domains and all user-supplied paths stay out of storage.
  if(!found){
    evidence.requested="自定义模型"
    if(evidence.returned===model.alias)evidence.returned=evidence.requested
  }
  const n=evidence.numeric
  behaviorPending=behavior.enabled&&(behavior.replaces||!!n&&n.usedSamples>=3&&n.topWeight<.6&&!n.replay?.length)
  let image:PelicanImage|undefined
  const baseCalls=evidence.calls?.length??0
  if(!evidence.partial&&latest){
    try{
      checkingExtras=true
      const remainingChecks={...selected,vision:selected.vision&&!evidence.vision,web:selected.web&&!evidence.web,cache:selected.cache&&!evidence.cache,injection:selected.injection&&!evidence.injection,tools:selected.tools&&!evidence.toolCheck}
      if(extra||behaviorPending)latest=await runChannel(remainingChecks,ask,input.alias,signal,evidence,latest,reportProgress,behaviorPending,input.conversation,suiteUsageReference(suite,model.alias))
      // Unlike runChannel, this check records each call directly on evidence,
      // including an interrupted call. Never double-count it in extraCalls.
      checkingExtras=false
      if(claude&&claudeCount&&evidence.protocol==="anthropic"){
        latest=await checkClaude({rules:claude,checks:!!input.claudeChecks,knowledge:!!input.claudeKnowledge,ask,signal,metadata:()=>{
          consume()
          const deadline=AbortSignal.timeout(10000)
          return claudeDeclaredLimit(input.address,input.alias,input.token!,AbortSignal.any([signal,deadline]))
        }},evidence,latest,reportProgress)
      }
      if(input.pelican)image=await illustrate({address:input.address,alias:input.alias,token:input.token},signal,evidence,latest,reportProgress)
    }catch(error){
      const reason=interruption(signal,error)
      if(!reason)throw error
      evidence.partial=reason
      // Completed stages have already appended their calls. Preserve only
      // the in-flight stage's usage without retaining its prompts or text.
      const calls=evidence.calls??=[]
      calls.push(...extraCalls.slice(calls.length-baseCalls))
      if(latest.currentDetector==="pelican"&&latest.requestCount>calls.length){
        calls.push({stage:"pelican",protocol:evidence.protocol,status:"incomplete",limit:drawingTokenLimit(evidence.protocol)})
      }
      evidence.usage=summarizeCalls(calls)
      evidence.requestCount=calls.length
      evidence.requestTotal=latest.requestTotal
      evidence.finishedAt=Date.now()
      evidence.durationMs=evidence.finishedAt-latest.startedAt
    }
  }
  const details=evaluate(evidence,{alias:evidence.requested},evidence.protocol)
  if(evidence.partial){
    details.verdict="insufficient"
    details.reason="本次检测提前结束，仅展示已完成的结果，不确认型号。"
  }
  const ability=abilityScore(evidence)
  const brief:CheckBrief={kind:input.kind,custom:true,private:true,published:false,origin:"user",id:randomUUID(),service:"自定义接口",group:"",line:"",
    scoreKind:details.abilityOnly?"ability":details.method==="chanshui"?"channel":"check",
    // Keep route prefixes and unknown caller-defined model IDs out of the
    // persisted brief.  The canonical catalog alias is enough for a known
    // model, while custom runs intentionally expose neither a private URL
    // host nor the caller's opaque alias.
    model:found?.id??"",...(found?.alias?{modelAlias:found.alias}:{}),...reportIdentity(input),testedAt:Date.now(),verdict:details.verdict,score:details.score,ability,suite:details.version,
    permanent:true}
  const safe:CheckResult={...brief,details,evidence:publicEvidence(evidence)}
  return {brief,safe,image}
}

export function publicEvidence(e:Evidence):Evidence{
  return {...e,rounds:e.rounds??e.trials.length,reference:[],control:[],trials:[]}
}
export async function personalReport(tx:Executor,id:string,req:FastifyRequest,ops:boolean){
  const [row]=await tx.rows("SELECT viewer_hash,report FROM private_runs WHERE run_id=?",[id])
  if(!row)return
  const own=!!req.session.viewerId&&row.viewer_hash===digest(req.session.viewerId)
  const visibility=await visibilityFor(tx,id)
  if(!ops&&!own&&!visibility.published)throw new AppError(404,"没有可查看的报告")
  const report=JSON.parse(String(row.report)) as CheckResult
  if(report.group){
    const [route]=await tx.rows("SELECT profile FROM service_groups WHERE service_id=? AND group_id=?",[visibility.service,report.group])
    if(!visibility.published||!route||!routeVisible(String(route.profile),report.model))report.group=""
  }
  if(report.evidence.pelican?.state==="ready"){
    const [image]=await tx.rows<{image_data:string}>("SELECT image_data FROM run_illustrations WHERE run_id=?",[id])
    if(image)Object.assign(report.evidence.pelican,readPelican(image.image_data))
  }
  return {...report,...visibility,...reportIdentity(report),canUnshare:own&&visibility.published}
}
export async function personalSummaries(tx:Executor,key?:string,ids?:string[],asOf=Date.now()){
  if(ids&&!ids.length)return []
  const query=(key?"AND p.viewer_hash=? ":"")+(ids?"AND p.run_id IN ("+ids.map(()=>"?").join(",")+") ":"")+"ORDER BY p.tested_at DESC,p.run_id DESC LIMIT "+(key?15:ids?100:1000)
  const rows=await tx.rows("SELECT p.brief,v.expires_at,v.is_shared,s.service_id FROM private_runs p LEFT JOIN run_visibility v ON v.run_id=p.run_id LEFT JOIN services s ON s.service_id=v.service_id AND s.active=1 AND s.domain=v.bound_domain WHERE (v.expires_at IS NULL OR v.expires_at=0 OR v.expires_at>?) "+query,[asOf,...key?[key]:[],...ids??[]])
  const reports=rows.map(row=>({...JSON.parse(String(row.brief)),service:row.service_id??"自定义接口",private:!row.is_shared,published:!!row.is_shared,expiresAt:Number(row.expires_at)||undefined,permanent:row.expires_at!=null&&Number(row.expires_at)===0} as CheckBrief))
  await refreshSummaryScores(tx,reports,"personal")
  if(!reports.some(row=>row.group))return reports
  const visible=await publicGroupIndex(tx)
  return reports.map(r=>r.group&&(!r.published||!visible(r.service,r.group,r.model))?{...r,group:""}:r)
}
const checksQuery=z.object({
  page:z.coerce.number().int().min(1).max(10000000).default(1),
  size:z.coerce.number().int().pipe(z.union([z.literal(10),z.literal(25),z.literal(50),z.literal(100)])).default(25),
  scope:z.enum(["all","personal","public","private","hidden"]).default("all"),
  verdict:z.enum(["all","consistent","review","conflict","insufficient","questionable","quick"]).default("all"),
  q:z.string().trim().max(100).default("")
}).strict()
const cleanupInteger=z.union([z.number(),z.string().regex(/^\d+$/).transform(Number)]).pipe(z.number().int().nonnegative())
const cleanupLimit=cleanupInteger.pipe(z.number().min(1).max(500))
const cleanupModel=z.string().trim().min(1).max(80)
const cleanupDate=(end:boolean)=>z.union([
  cleanupInteger.pipe(z.number().max(8640000000000000)),
  z.iso.date().transform(value=>Date.parse(value+(end?"T23:59:59.999+08:00":"T00:00:00+08:00")))
]).pipe(z.number().int().nonnegative())
const cleanupQuery=z.object({
  model:cleanupModel.optional(),limit:cleanupLimit.optional(),
  models:z.array(z.object({model:cleanupModel,limit:cleanupLimit}).strict()).min(1).max(500).optional(),
  kind:z.enum(["quick","full"]).optional(),from:cleanupDate(false).optional(),to:cleanupDate(true).optional(),
  dedupe:z.boolean().default(false)
}).strict().refine(v=>v.from===undefined||v.to===undefined||v.from<=v.to,{message:"日期范围无效"})
  .refine(v=>!v.models||(!v.model&&v.limit===undefined&&new Set(v.models.map(m=>m.model.toLowerCase())).size===v.models.length&&
    v.models.reduce((total,m)=>total+m.limit,0)<=500&&Buffer.byteLength(JSON.stringify(v.models))<=64000))

type CleanupRow={id:string,testedAt:number,brief:string,service_id:string|null,bound_domain:string|null,expires_at:number}
async function cleanupList(tx:Executor,input:z.infer<typeof cleanupQuery>,lock=false){
  const where=["v.is_shared=1","(v.expires_at=0 OR v.expires_at>?)","p.brief IS NOT NULL"]
  const args:(number|string)[]=[Date.now()]
  if(input.from!==undefined){where.push("p.tested_at>=?");args.push(input.from)}
  if(input.to!==undefined){where.push("p.tested_at<=?");args.push(input.to)}
  const quotas=new Map((input.models??(input.model?[{model:input.model,limit:input.limit??100}]:[])).map(m=>[m.model,m.limit]))
  const json=(key:string)=>tx.driver==="mysql"?"JSON_UNQUOTE(JSON_EXTRACT(p.brief,'$."+key+"'))":"json_extract(p.brief,'$."+key+"')"
  if(input.kind){where.push(json("kind")+"=?");args.push(input.kind)}
  if(quotas.size){
    const marks=" IN ("+Array.from(quotas,()=>"?").join(",")+")"
    where.push("("+json("model")+marks+" OR "+json("modelAlias")+marks+")")
    args.push(...quotas.keys(),...quotas.keys())
  }
  const rows=await tx.rows<CleanupRow>("SELECT p.run_id AS id,p.tested_at AS testedAt,p.brief,v.service_id,v.bound_domain,v.expires_at "+
    "FROM private_runs p JOIN run_visibility v ON v.run_id=p.run_id WHERE "+where.join(" AND ")+
    " ORDER BY p.tested_at DESC,p.run_id DESC"+(lock&&tx.driver==="mysql"?" FOR UPDATE":""),args)
  const seen=new Set<string>()
  const candidates:{row:CleanupRow,model:string}[]=[]
  for(const row of rows){
    const brief=JSON.parse(row.brief) as CheckBrief
    if(input.kind&&input.kind!==brief.kind)continue
    const alias=brief.modelAlias||brief.model
    const model=quotas.has(brief.model)?brief.model:alias
    if(quotas.size&&!quotas.has(model))continue
    if(model!==alias&&quotas.has(alias))throw new AppError(400,"同一型号只能设置一个清理上限")
    if(input.dedupe){
      // The brief often says only “自定义接口”. Missing identities cannot prove a duplicate.
      const domain=(row.bound_domain||brief.domain||"").trim().toLowerCase()
      if((!row.service_id&&!domain)||!alias)continue
      const key=JSON.stringify([row.service_id,domain,brief.group??"",alias,brief.line??""])
      if(!seen.has(key)){seen.add(key);continue}
    }
    candidates.push({row,model})
  }
  const counts=new Map(Array.from(quotas.keys(),model=>[model,0]))
  const selected:CleanupRow[]=[]
  for(const {row,model} of candidates.reverse()){
    const count=counts.get(model)??0
    if(quotas.size&&count>=quotas.get(model)!)continue
    selected.push(row)
    counts.set(model,count+1)
    if(selected.length>=(input.limit??(quotas.size?500:100)))break
  }
  return {selected,byModel:Array.from(counts,([model,count])=>({model,count}))}
}

// Page both sources in one snapshot. Dashboard summaries are deliberately bounded
// and cannot be used to search older reports. Never fetch evidence or viewer IDs here.
async function checksPage(tx:Executor,query:z.infer<typeof checksQuery>){
  const {size,scope,verdict,q}=query
  const asOf=Date.now()
  const [{mode_name:mode}]=await tx.rows("SELECT mode_name FROM app_config WHERE config_id=1")
  const sources:string[]=[],args:(string|number)[]=[]
  const json=(column:string,key:string)=>tx.driver==="mysql"
    ?"JSON_UNQUOTE(JSON_EXTRACT("+column+",'$."+key+"'))"
    :"json_extract("+column+",'$."+key+"')"
  for(const custom of [false,true]){
    if(custom&&scope==="hidden")continue
    const alias=custom?"p":"c"
    const service=custom?"s.service_id":"c.service_id"
    const where:string[]=[]
    let joins=custom
      ?"private_runs p LEFT JOIN run_visibility v ON v.run_id=p.run_id LEFT JOIN services s ON v.service_id=s.service_id AND s.domain=v.bound_domain AND s.active=1"
      :"model_checks c JOIN report_scores r ON r.run_id=c.run_id LEFT JOIN user_checks u ON u.run_id=c.run_id"
    if(custom){
      where.push("(v.expires_at IS NULL OR v.expires_at=0 OR v.expires_at>?)")
      args.push(asOf)
      if(scope==="public")where.push("v.is_shared=1")
      if(scope==="private")where.push("(v.is_shared IS NULL OR v.is_shared=0)")
    }else{
      if(mode==="live")where.push("c.origin<>'demo'")
      if(scope==="personal"||scope==="private")where.push("(u.run_id IS NOT NULL OR c.origin='user')")
      if(scope==="public"||scope==="hidden")where.push("u.run_id IS NULL AND c.origin<>'user' AND c.is_published="+Number(scope==="public"))
    }
    if(verdict!=="all"){
      where.push(outcomeSql(tx,custom?"personal":"platform",custom?"p":"c")+"=?")
      args.push(verdict)
    }
    if(q){
      if(!custom)joins+=" LEFT JOIN services s ON s.service_id=c.service_id"
      joins+=" LEFT JOIN catalog_models m ON m.model_id="+alias+".model_id"
      const fields=[alias+".run_id",service,"s.domain",json("s.profile","name"),alias+".model_id",json("m.profile","name"),json("m.profile","alias"),custom?json("p.brief","suite"):"r.version_label",...(custom?[json("p.brief","providerName"),json("p.brief","domain"),json("p.brief","modelAlias")]:[])]
      const term="%"+q.toLowerCase().replace(/[!%_]/g,"!$&")+"%"
      where.push("("+fields.map(field=>"LOWER("+field+") LIKE ? ESCAPE '!'").join(" OR ")+")")
      args.push(...fields.map(()=>term))
    }
    sources.push("SELECT "+alias+".run_id AS id,"+alias+".tested_at AS testedAt,"+Number(custom)+" AS custom FROM "+joins+(where.length?" WHERE "+where.join(" AND "):""))
  }
  const union=" FROM ("+sources.join(" UNION ALL ")+") results"
  const total=Number((await tx.rows("SELECT COUNT(*) AS n"+union,args))[0].n)
  const pages=Math.max(1,Math.ceil(total/size)),page=Math.min(query.page,pages)
  const selected=await tx.rows<{id:string,testedAt:number,custom:number}>("SELECT *"+union+" ORDER BY testedAt DESC,id DESC LIMIT "+size+" OFFSET "+(page-1)*size,args)
  const ids=(custom:boolean)=>selected.filter(row=>!!row.custom===custom).map(row=>row.id)
  const platform=ids(false)
  const rows:CheckBrief[]=platform.length?await tx.rows<CheckBrief&{isPublished:number,isPrivate:number,groupId:string}>(
    "SELECT c.run_id AS id,c.service_id AS service,c.group_id AS groupId,c.model_id AS model,c.line_id AS line,c.tested_at AS testedAt,c.is_published AS isPublished,c.origin,"+
    "CASE WHEN u.run_id IS NOT NULL OR c.origin='user' THEN 1 ELSE 0 END AS isPrivate,r.version_label AS suite,r.verdict,r.score,r.ability FROM model_checks c JOIN report_scores r ON r.run_id=c.run_id LEFT JOIN user_checks u ON u.run_id=c.run_id WHERE c.run_id IN ("+platform.map(()=>"?").join(",")+")",platform
  ).then(records=>records.map(({isPublished,isPrivate,groupId,...row})=>({...row,group:groupId,published:!!isPublished&&!isPrivate,private:!!isPrivate}))):[]
  const personal=ids(true)
  await refreshSummaryScores(tx,rows,"platform")
  if(personal.length)rows.push(...await personalSummaries(tx,undefined,personal,asOf))
  const byId=new Map(rows.map(row=>[row.id,row]))
  return {page,pages,size,total,rows:selected.flatMap(item=>byId.get(item.id)??[])}
}

export function registerPersonal(app:FastifyInstance,db:Database){
  registerShares(app,db)
  app.get("/api/v1/verification/public-reports",{config:rate(120)},async(req,reply)=>{
    const query=z.object({
      source:z.enum(["personal","platform","supplier"]).default("personal"),
      service:serviceId.optional(),
      page:z.coerce.number().int().min(1).max(10000000).default(1),
      size:z.coerce.number().int().min(10).max(100).default(25),
      q:z.string().trim().max(100).default(""),
      verdict:z.enum(["all","consistent","review","conflict","insufficient","questionable","quick"]).default("all")
    }).strict().refine(query=>(query.source==="supplier")===(query.service!==undefined)).parse(req.query)
    reply.header("Cache-Control","private, no-store")
    return db.transaction(async tx=>{
      // Query only public summaries. Never index credentials, evidence, route prefixes or raw requests.
      const {size,q,verdict}=query
      const personal=query.source==="personal"
      const json=(column:string,key:string)=>tx.driver==="mysql"
        ?"JSON_UNQUOTE(JSON_EXTRACT("+column+",'$."+key+"'))"
        :"json_extract("+column+",'$."+key+"')"
      const now=Date.now()
      const args:(string|number)[]=[now]
      const where=["p.tested_at BETWEEN 1 AND ?",
        tx.driver==="mysql"?"p.run_id REGEXP '^[a-z0-9_-]{1,70}$'":"length(p.run_id) BETWEEN 1 AND 70 AND p.run_id NOT GLOB '*[^a-z0-9_-]*'",
        "COALESCE(CAST("+json("s.profile","simulated")+" AS CHAR),'0') IN ('0','false')"]
      const visibleAlias=(value?:string)=>typeof value==="string"&&value.length<=80&&aliasPattern.test(value)&&
        !/\b(?:sk|rk|pk)-[a-z0-9_-]{8,}|\bbearer\s/iu.test(value)?value:undefined
      let joins:string,columns:string
      if(personal){
        joins="private_runs p JOIN run_visibility v ON p.run_id=v.run_id LEFT JOIN services s ON s.service_id=v.service_id AND s.active=1 AND s.domain=v.bound_domain"
        columns="p.brief,v.expires_at,v.service_id AS boundService"
        where.push("(v.expires_at=0 OR v.expires_at>?)","v.is_shared=1","(v.service_id IS NULL OR s.service_id IS NOT NULL)",
          "COALESCE("+json("p.brief","origin")+",'user')='user'")
        args.push(now)
        if(q)joins+=" LEFT JOIN catalog_models m ON m.model_id=p.model_id"
      }else{
        const [config]=await tx.rows<{settings:string}>("SELECT settings FROM app_config WHERE config_id=1")
        const lines=JSON.parse(config.settings).lines as {id:string,enabled:boolean}[]
        args.push(lines.find(line=>line.enabled)?.id??"main")
        joins="model_checks p JOIN report_scores r ON r.run_id=p.run_id JOIN services s ON s.service_id=p.service_id AND s.active=1"+
          " JOIN catalog_models m ON m.model_id=p.model_id JOIN service_groups g ON g.service_id=p.service_id AND g.group_id=p.group_id"+
          " LEFT JOIN target_history h ON h.service_id=p.service_id AND h.group_id=p.group_id AND h.model_id=p.model_id"
        columns="p.group_id AS groupId,r.score,r.ability,r.verdict,r.version_label AS suite,p.origin,p.line_id AS line"
        where.push("p.line_id=?","p.is_published=1","p.origin IN ('collector','supplier')",
          "NOT EXISTS (SELECT 1 FROM user_checks u WHERE u.run_id=p.run_id)",
          "NOT EXISTS (SELECT 1 FROM private_runs existing WHERE existing.run_id=p.run_id)",
          "(h.valid_from IS NULL OR p.tested_at>=h.valid_from)",
          "COALESCE(CAST("+json("g.profile","hidden")+" AS CHAR),'0') IN ('0','false')",
          tx.driver==="mysql"?"JSON_CONTAINS(g.profile,JSON_QUOTE(p.model_id),'$.modelIds')=1":
            "EXISTS (SELECT 1 FROM json_each(g.profile,'$.modelIds') members WHERE members.value=p.model_id)")
        if(query.source==="supplier"){
          // Operators also produce supplier-origin checks. Only the current report
          // explicitly linked by a live provider grant has verifiable attribution.
          joins+=" JOIN probe_schedule sched ON sched.report_id=p.run_id"+
            " JOIN supplier_consent c ON c.grant_id=sched.grant_id AND c.service_id=p.service_id AND c.group_id=p.group_id AND c.model_id=p.model_id AND c.line_id=p.line_id"+
            " JOIN grant_access a ON a.grant_id=c.grant_id AND a.suite_enabled=1"+
            " LEFT JOIN website_probes w ON w.grant_id=c.grant_id"
          where.push("p.service_id=?","p.origin='supplier'","c.revoked_at IS NULL","c.agreed_at BETWEEN c.created_at AND p.tested_at",
            "c.base_url="+json("s.profile","access"),"c.protocol_name="+json("g.profile","protocol"),"c.model_alias="+json("m.profile","alias"),
            "s.domain="+json("s.profile","domain"),"(w.grant_id IS NULL OR (w.service_id=s.service_id AND w.domain=s.domain))",
            "(sched.source_name='supplier' OR (sched.source_name='merchant' AND EXISTS ("+
              "SELECT 1 FROM service_owners o JOIN service_claims claim ON claim.claim_id=o.claim_id AND claim.member_id=o.member_id"+
              " AND claim.service_id=o.service_id AND claim.domain=o.domain AND claim.stage='approved' AND claim.proof<>'demo-only'"+
              " JOIN members owner ON owner.member_id=o.member_id AND owner.enabled=1"+
              " WHERE o.service_id=c.service_id AND o.domain=s.domain AND o.verified_at<=c.created_at)))")
          args.push(query.service!)
        }
      }
      if(verdict!=="all"){
        where.push(outcomeSql(tx,personal?"personal":"platform","p")+"=?")
        args.push(verdict)
      }
      const search=q.toLowerCase()
      if(q){
        const fields=["p.run_id","s.service_id","s.domain",json("s.profile","name"),"p.model_id",json("m.profile","name"),json("m.profile","alias")]
        if(personal){
          fields.push(json("p.brief","modelAlias"))
          for(const key of ["providerName","domain"])fields.push("CASE WHEN v.service_id IS NULL THEN "+json("p.brief",key)+" END")
        }else fields.push("r.version_label",json("g.profile","name"))
        const term="%"+search.replace(/[!%_]/g,"!$&")+"%"
        where.push("("+fields.map(field=>"LOWER("+field+") LIKE ? ESCAPE '!'").join(" OR ")+")")
        args.push(...fields.map(()=>term))
      }
      const from=" FROM "+joins+" WHERE "+where.join(" AND ")
      const order=" ORDER BY p.tested_at DESC,p.run_id DESC"
      let total=0
      let ids:string[]|undefined
      if(personal&&search){
        // Legacy display labels may contain non-public data. Apply the same validation
        // to search as to the resulting page, including its counts and page boundaries.
        const offset=(query.page-1)*size
        const matches:string[]=[],tail:string[]=[]
        type Candidate={id:string,testedAt:number,service:string|null,domain:string|null,name:string|null,model:string,modelName:string|null,alias:string|null,providerName:string|null,userDomain:string|null,modelAlias:string|null}
        const select="SELECT p.run_id AS id,p.tested_at AS testedAt,s.service_id AS service,s.domain,"+json("s.profile","name")+" AS name,"+
          "p.model_id AS model,"+json("m.profile","name")+" AS modelName,"+json("m.profile","alias")+" AS alias,"+
          json("p.brief","providerName")+" AS providerName,"+json("p.brief","domain")+" AS userDomain,"+json("p.brief","modelAlias")+" AS modelAlias"
        let cursor:Candidate|undefined
        for(;;){
          const batch:Candidate[]=await tx.rows<Candidate>(select+from+(cursor?" AND (p.tested_at,p.run_id)<(?,?)":"")+order+" LIMIT 500",
            cursor?[...args,cursor.testedAt,cursor.id]:args)
          for(const item of batch){
            const custom=item.service?undefined:reportIdentity({providerName:item.providerName,domain:item.userDomain})
            if(![item.id,item.service,item.domain,item.name,item.model,item.modelName,item.alias,custom?.providerName,custom?.domain,visibleAlias(item.modelAlias??undefined)]
              .some(text=>text?.toLowerCase().includes(search)))continue
            if(total>=offset&&matches.length<size)matches.push(item.id)
            if(total%size===0)tail.length=0
            tail.push(item.id)
            total++
          }
          if(batch.length<500)break
          cursor=batch.at(-1)
        }
        ids=matches.length?matches:tail
      }else total=Number((await tx.rows("SELECT COUNT(*) AS n"+from,args))[0].n)
      if(!total)return {page:1,pages:1,size,total,rows:[]}
      const pages=Math.ceil(total/size),page=Math.min(query.page,pages)
      const selected=await tx.rows<{id:string,testedAt:number,model:string,service:string|null,providerName:string|null,domain:string|null,
        brief:string,expires_at:number,boundService:string|null,groupId:string,score:number|null,ability:number|null,
        verdict:CheckBrief["verdict"],suite:string,line:string,origin:CheckBrief["origin"]}>(
        "SELECT p.run_id AS id,p.tested_at AS testedAt,p.model_id AS model,s.service_id AS service,s.domain,"+json("s.profile","name")+" AS providerName,"+columns+
        from+(ids?" AND p.run_id IN ("+ids.map(()=>"?").join(",")+")":"")+order+" LIMIT "+size+" OFFSET "+(ids?0:(page-1)*size),
        ids?[...args,...ids]:args)
      const visible=personal&&selected.some(row=>row.service&&JSON.parse(row.brief).group)?await publicGroupIndex(tx):undefined
      const rows=selected.map(row=>{
        const {id,model,service,testedAt}=row
        const entry={id,model,service:service??"自定义接口",testedAt:Number(testedAt),published:true,private:false,
          providerName:row.providerName??undefined,domain:row.domain??undefined}
        if(!personal)return {...entry,group:row.groupId,verdict:row.verdict,score:row.score,ability:row.ability,suite:row.suite,line:row.line,origin:row.origin}
        const brief=JSON.parse(row.brief) as CheckBrief
        if(!row.boundService)Object.assign(entry,reportIdentity(brief))
        return {...entry,custom:true,modelAlias:visibleAlias(brief.modelAlias),
          group:service&&brief.group&&visible?.(service,brief.group,model)?brief.group:"",
          kind:brief.kind,scoreKind:brief.scoreKind,verdict:brief.verdict,score:brief.score,ability:brief.ability,suite:brief.suite,
          expiresAt:Number(row.expires_at)||undefined,permanent:Number(row.expires_at)===0}
      })
      await refreshSummaryScores(tx,rows,personal?"personal":"platform")
      return {page,pages,size,total,rows:personal?rows.map(({suite,...entry})=>entry):rows}
    })
  })
  app.get("/api/v1/ops/checks",async req=>{
    operator(req)
    const query=checksQuery.parse(req.query)
    return db.transaction(tx=>checksPage(tx,query))
  })
  app.post("/api/v1/ops/checks/cleanup/preview",{onRequest:app.csrfProtection,config:rate(20)},async req=>{
    const actor=operator(req),input=cleanupQuery.parse(req.body)
    return db.transaction(async tx=>{
      const {selected,byModel}=await cleanupList(tx,input)
      const id=randomUUID(),now=Date.now(),expiresAt=now+10*60*1000
      const criteria={input,session:digest(req.session.sessionId),fingerprint:digest(JSON.stringify(selected))}
      await tx.run("DELETE FROM report_cleanup_previews WHERE expires_at<=?",[now])
      await tx.run("INSERT INTO report_cleanup_previews(preview_id,operator_name,criteria,candidate_ids,created_at,expires_at) VALUES(?,?,?,?,?,?)",
        [id,actor,JSON.stringify(criteria),JSON.stringify(selected.map(r=>r.id)),now,expiresAt])
      return {previewId:id,expiresAt,total:selected.length,byModel,rows:selected.map(row=>{
        const brief=JSON.parse(row.brief) as CheckBrief
        return {...brief,id:row.id,testedAt:row.testedAt,service:row.service_id??brief.service,domain:row.bound_domain??brief.domain,published:true,private:false}
      })}
    })
  })
  app.post("/api/v1/ops/checks/cleanup",{onRequest:app.csrfProtection,config:rate(10)},async req=>{
    const actor=operator(req),input=z.object({previewId:z.uuid()}).strict().parse(req.body)
    return db.transaction(async tx=>{
      const [preview]=await tx.rows<{operator_name:string,criteria:string,candidate_ids:string,expires_at:number,consumed_at:number|null}>(
        "SELECT * FROM report_cleanup_previews WHERE preview_id=?"+(tx.driver==="mysql"?" FOR UPDATE":""),[input.previewId])
      const expired=new AppError(409,"清理预览已失效，请重新预览")
      const changed=new AppError(409,"候选报告已变化，请重新预览")
      if(!preview||preview.operator_name!==actor||preview.consumed_at!==null||Number(preview.expires_at)<=Date.now())throw expired
      const criteria=JSON.parse(preview.criteria)
      if(criteria.session!==digest(req.session.sessionId))throw expired
      const {selected}=await cleanupList(tx,cleanupQuery.parse(criteria.input),true)
      if(!selected.length||preview.candidate_ids!==JSON.stringify(selected.map(r=>r.id))||criteria.fingerprint!==digest(JSON.stringify(selected)))throw changed
      const now=Date.now()
      if(!await tx.run("UPDATE report_cleanup_previews SET consumed_at=? WHERE preview_id=? AND consumed_at IS NULL AND expires_at>?",[now,input.previewId,now]))throw expired
      for(const row of selected){
        if(row.service_id)await recordPersonalHeat(tx,row.service_id,{...JSON.parse(row.brief),id:row.id,testedAt:row.testedAt},-1)
      }
      const ids=selected.map(row=>row.id),marks=" WHERE run_id IN ("+ids.map(()=>"?").join(",")+")"
      if(await tx.run("DELETE FROM run_visibility"+marks+" AND is_shared=1 AND (expires_at=0 OR expires_at>?)",[...ids,Date.now()])!==ids.length)throw changed
      await tx.run("DELETE FROM run_illustrations"+marks,ids)
      await tx.run("DELETE FROM run_heat"+marks,ids)
      if(await tx.run("DELETE FROM private_runs"+marks,ids)!==ids.length)throw changed
      await recordChange(tx,actor,"清理公开个人验真报告",input.previewId,"删除 "+ids.length+" 份公开报告")
      return {ok:true,deleted:ids.length}
    })
  })
  const jobs=new VerificationJobs()
  app.addHook("preClose",()=>jobs.close())
  let modelQueue=0
  const owner=(req:FastifyRequest)=>digest(req.session.sessionId)
  const parse=(req:FastifyRequest)=>{
    const body=req.body as {token?:string}
    try{return request.parse(body)}
    finally{if(body&&typeof body==="object")delete body.token}
  }
  const perform=(input:z.infer<typeof request>,key:string,homeModel?:string)=>async(signal:AbortSignal,progress:(value:VerificationProgress)=>void,cancel:AbortSignal)=>{
    try{
      const {brief,safe,image}=await runPersonal(input,db,signal,progress,homeModel)
      delete input.token
      if(cancel.aborted)throw new AppError(408,"检测已取消")
      const share=input.share!==false&&!safe.evidence.partial
      await db.transaction(async tx=>{
        if(cancel.aborted)throw new AppError(408,"检测已取消")
        const base=baseAddress(input.address,input.protocol)!
        // A protocol fallback or a merchant edit during a test must never
        // associate the completed report with an incompatible group.
        if(share&&input.binding&&await matchesGroup(tx,input.binding,base,brief.model,safe.evidence.protocol,true)){
          brief.group=input.binding.group
          safe.group=brief.group
        }
        await tx.run("INSERT INTO private_runs(run_id,viewer_hash,model_id,tested_at,brief,report) VALUES(?,?,?,?,?,?)",
          [brief.id,key,brief.model,brief.testedAt,JSON.stringify(brief),JSON.stringify(safe)])
        if(image)await tx.run("INSERT INTO run_illustrations(run_id,image_data) VALUES(?,?)",[brief.id,JSON.stringify(image)])
        await recordVisibility(tx,brief,share,base)
        await recordChange(tx,"前台用户","个人模型验真",brief.id,(brief.model||"自定义模型")+" · "+brief.suite)
        if(cancel.aborted)throw new AppError(408,"检测已取消")
      })
      return {id:brief.id,partial:!!safe.evidence.partial}
    }finally{delete input.token}
  }
  app.post("/api/v1/verification/models",{onRequest:app.csrfProtection,config:rate(8,120000),bodyLimit:6000},async(req,reply)=>{
    const body=req.body as {token?:string}
    let input:z.infer<typeof modelListRequest>
    try{input=modelListRequest.parse(body)}
    finally{if(body&&typeof body==="object")delete body.token}
    if(modelQueue>=4){input.token="";throw new AppError(429,"型号获取队列已满，请稍后重试")}
    modelQueue++
    const controller=new AbortController(),cancel=()=>controller.abort()
    reply.raw.once("close",cancel)
    reply.header("Cache-Control","private, no-store")
    try{return await discoverModels(input.address,input.protocol,input.token,AbortSignal.any([controller.signal,AbortSignal.timeout(18000)]))}
    catch(error){
      if(error instanceof ModelCatalogError)return reply.code(error.statusCode).send({error:error.message,upstreamStatus:error.upstreamStatus})
      throw error
    }finally{input.token="";modelQueue--;reply.raw.off("close",cancel)}
  })
  app.post("/api/v1/verification/pelican",{onRequest:app.csrfProtection,config:rate(5,120000),bodyLimit:6200},async(req,reply)=>{
    const body=req.body as {token?:string}
    const schema=modelListRequest.extend({alias:z.string().trim().max(80).regex(aliasPattern)})
    let input:z.infer<typeof schema>
    try{input=schema.parse(body)}finally{if(body&&typeof body==="object")delete body.token}
    const controller=new AbortController(),cancel=()=>controller.abort()
    reply.header("Cache-Control","private, no-store")
    reply.raw.once("close",cancel)
    const startedAt=Date.now()
    try{
      if(!baseAddress(input.address,input.protocol))throw new AppError(400,"地址格式与协议不符，请填写不含参数或账号的 HTTPS 根地址")
      const ask=await singleUseClient(input.address,input.alias,input.protocol,input.token,controller.signal,true)
      const response=await ask(pelicanPrompt)
      const drawing:DrawingResult={state:"invalid",failure:response.truncated?"truncated":undefined,durationMs:Date.now()-startedAt,call:{protocol:input.protocol,stage:"pelican",usage:response.usage,
        limit:drawingTokenLimit(input.protocol),status:response.invalid?"failed":response.complete?"complete":"incomplete"}}
      if(!response.truncated&&response.complete&&response.structure&&!response.invalid&&response.text){
        try{
          Object.assign(drawing,await renderPelican(response.text))
          drawing.state="ready"
          if(drawing.png){
            const testedAt=Date.now()
            const version=randomUUID()
            const catalog=await getModels(db)
            const known=catalog.find(model=>model.id===input.alias)??resolveModelPlan(catalog,input.alias)
            const modelName=known?.name??"自定义模型"
            await db.run("INSERT INTO pelican_runs(run_id,model_alias,model_name,tested_at,expires_at,verdict,duration_ms,`usage`,animated,image_data) VALUES(?,?,?,?,?,?,?,?,?,?)",[
              version,known?.id??"",modelName,testedAt,0,drawing.assessment?.verdict??"unknown",drawing.durationMs,
              drawing.call?.usage?JSON.stringify(drawing.call.usage):null,Number(!!drawing.animated),JSON.stringify({png:drawing.png,svg:drawing.svg,animated:drawing.animated,assessment:drawing.assessment,review:drawing.review})])
            drawing.version=version
            drawing.modelName=modelName
            drawing.testedAt=testedAt
          }
        }catch(err){if(!(err instanceof AppError))throw err}
      }
        return drawing
      }catch(error){
        if(!(error instanceof ProbeFailure)||controller.signal.aborted||error.code!=="timeout")throw error
        return {state:"failed",failure:"timeout",durationMs:Date.now()-startedAt,
          call:{protocol:input.protocol,stage:"pelican",status:"incomplete",limit:drawingTokenLimit(input.protocol),usage:error.usage}} satisfies DrawingResult
      }finally{input.token="";reply.raw.off("close",cancel)}
  })
  app.get("/api/v1/verification/home-plans",async(_req,reply)=>{
    const {settings}=await configuration(db)
    reply.header("Cache-Control","no-store")
    const display=settings.branding.homeVerificationModels
    const popular=settings.branding.homeVerificationPopularModels
    const order=[...popular,...display.filter(id=>!popular.includes(id))]
    const byModel=new Map((await homePlans(db,display)).map(plan=>[plan.model,plan]))
    return order.flatMap(model=>{
      const plan=byModel.get(model)
      return plan?[{...plan,popular:popular.includes(model)}]:[]
    })
  })
  app.post("/api/v1/verification/home-jobs",{onRequest:app.csrfProtection,config:rate(6,120000),bodyLimit:6200},async req=>{
    const body=req.body as {token?:string}
    let data:z.infer<typeof homeRequest>
    try{data=homeRequest.parse(body)}
    finally{if(body&&typeof body==="object")delete body.token}
    try{
      const {settings}=await configuration(db)
      const allowed=settings.branding.homeVerificationModels
      const [plan]=allowed.includes(data.model)?await homePlans(db,[data.model]):[]
      if(!plan||data.alias!==plan.alias||data.suiteNumber!==plan.number||data.bankId!==plan.numeric.bankId)
        throw new AppError(409,"检测方案已更新，请刷新后重试")
      const {options}=homeVerification(plan,data.address)
      if(data.protocol!==options.protocol||!baseAddress(data.address,options.protocol))
        throw new AppError(400,"地址格式与协议不符，请填写不含参数或账号的 HTTPS 根地址")
      if(data.requestLimit!==options.requestLimit)throw new AppError(409,"检测请求次数已变化，请刷新后重试。")
      const input=request.parse({...options,address:data.address,token:data.token,progressId:data.progressId})
      try{return jobs.start(owner(req),perform(input,viewer(req),plan.model),input.progressId)}
      catch(error){delete input.token;throw error}
    }finally{data.token=""}
  })
  app.get<{Querystring:{withDefaults?:string}}>("/api/v1/verification/plans",async req=>{
    const catalog=await getModels(db),suites=await getSuites(db,catalog),bank=await activeBank(db)
    const byId=new Map(catalog.map(model=>[model.id,model]))
    const plans=suites.flatMap(suite=>{const model=byId.get(suite.model);return model?[planSummary(suite,model,bank)]:[]})
    if(req.query.withDefaults!=="1")return plans
    // Let the browser compute the request budget locally without sending a
    // private model ID in a query string or choosing another model's suite.
    const custom=modelFallback("")
    const fallback=planSummary(defaultSuite(custom),custom,bank)
    const config=defaultNumericPlan
    const n=fallback.numeric!
    n.extensionBudget=extensionLimit(config,n.samples)
    n.recoveryBudget=recoveryLimit(config,n.samples)
    return {optionsVersion:2,plans,fallback,references:bank.numeric.models.map(ref=>({...referenceSummary(ref),aliases:ref.aliases}))}
  })
  app.get("/api/v1/verification/progress/:id",{config:rate(240)},async req=>{
    const {id}=z.object({id:z.uuid()}).parse(req.params)
    return jobs.read(owner(req),id)?.progress??null
  })
  app.post("/api/v1/verification/jobs",{onRequest:app.csrfProtection,config:rate(6,120000),bodyLimit:7400},async req=>{
    const input=parse(req),key=viewer(req)
    try{return jobs.start(owner(req),perform(input,key),input.progressId)}
    catch(cause){delete input.token;throw cause}
  })
  app.get("/api/v1/verification/jobs/:id",{config:rate(240)},async req=>{
    const {id}=z.object({id:z.uuid()}).parse(req.params),job=jobs.read(owner(req),id)
    if(!job)throw new AppError(404,"检测任务不存在或已过期")
    return job
  })
  app.post("/api/v1/verification/jobs/:id/finish",{onRequest:app.csrfProtection,config:rate(20)},async req=>{
    const {id}=z.object({id:z.uuid()}).parse(req.params)
    return jobs.finish(owner(req),id)
  })
  app.post("/api/v1/verification/jobs/:id/cancel",{onRequest:app.csrfProtection,config:rate(20)},async req=>{
    const {id}=z.object({id:z.uuid()}).parse(req.params)
    return jobs.cancel(owner(req),id)
  })
  // The synchronous endpoint stays available for existing clients.
  app.post("/api/v1/verification/custom",{onRequest:app.csrfProtection,config:rate(6,120000),bodyLimit:7400},async(req,reply)=>{
    const input=parse(req),key=viewer(req)
    let id:string|undefined
    const cancel=()=>{if(id)jobs.cancel(owner(req),id)}
    reply.raw.once("close",cancel)
    try{
      const job=jobs.start(owner(req),perform(input,key),input.progressId)
      id=job.id
      return await jobs.wait(owner(req),id)
    }finally{delete input.token;reply.raw.off("close",cancel)}
  })
}
