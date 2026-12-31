import {publicContacts} from "./contact.ts"
import {registerModelPrices} from "./pricing.ts"
import {scopedDashboard} from "./access.ts"
import {sendDocument} from "./http-content.ts"
import {hasPermission} from "../src/access.ts"
import {dedicatedAccount,submitAccount,reviewAccount} from "./probe/accounts.ts"
import {dedicatedTokenInput,submitToken} from "./probe/application-token.ts"
import {registerDetection} from "./detect.ts"
import {cacheDirectoryMetadata} from "./directory-cache.ts"
import {recordApprovedSelections} from "./directory-models.ts"
import {addNewGroupModels} from "./group-models.ts"
import {matchCatalogEntries} from "./directory-profile.ts"
import {registerOwnership,moderation,updateOwnership} from "./ownership.ts"
import {safeContent} from "./text.ts"
import {requireMember} from "./members.ts"
import {notifyMember} from "./notifications.ts"
import {randomUUID} from "node:crypto"
import type {FastifyInstance} from "fastify"
import {z} from "zod"
import {operator,rate} from "./auth.ts"
import type {Database,Executor} from "./database.ts"
import {configuration,getServices,getModels,getApplications,getAudit,recordChange,saveService,loadChecks} from "./repository.ts"
import {AppError,modelInput,serviceInput,settingsInput,publicSubmission,shortId,serviceGroup,commerce,requireKnownModels} from "./validation.ts"
import {defaultSuite,getSuites,suiteInput} from "./suites.ts"
import {activeBank} from "./fingerprint/repository.ts"
import {detectorsFor} from "../src/verification.ts"
import {personalSummaries} from "./probe/personal.ts"
import {findCheck} from "./probe/service.ts"
import {getPolicy,registerSchedule} from "./probe/schedule.ts"
import {allowedOrigins} from "./probe/run.ts"
import {grantList,revokeChangedTargets,vaultEnabled} from "./probe/consent.ts"
import type {ManagementIndex,Submission} from "../src/contracts.ts"
import type {Model} from "../src/data.ts"
import type {Suite} from "../src/verification.ts"
import {appVersion} from "../src/version.ts"
import {apiCatalogConfig,saveApiCatalogSource} from "./api-catalog.ts"

const review=z.object({id:z.uuid(),approved:z.boolean(),previewId:z.uuid().optional(),contacts:publicContacts.optional(),commerce:commerce.optional(),note:z.string().trim().max(240),groups:z.array(serviceGroup).min(1).max(40).optional(),apiCatalog:apiCatalogConfig.optional()}).strict()
const publication=z.object({id:z.string().min(1).max(70),published:z.boolean()}).strict()
const serviceEdit=serviceInput.extend({apiCatalog:apiCatalogConfig.optional()})
const modelEdit=modelInput.extend({
  releasedOn:modelInput.shape.releasedOn.nullable(),
  priceRevision:z.number().int().nonnegative().optional()
})
const serviceFrom=(data:Submission)=>serviceInput.parse({
  id:"s-"+data.id.slice(0,12),revision:0,active:true,name:data.name,contacts:data.contacts,commerce:data.commerce,domain:data.domain,color:"#4771c6",area:"待补充",
  summary:data.summary,intro:data.summary,notice:"具体接入要求与可用范围请向服务商确认。",announcements:data.detected?.announcements,registration:"官网注册",
  topics:["综合接入"],access:data.detected?.access??"https://"+data.domain,platform:data.detected?.platform,logoId:data.detected?.logoId,groups:data.detected?.groups??[{id:"g1",name:data.group,ratio:data.ratio,protocol:data.protocol,modelIds:data.modelIds,use:data.group,concurrency:null,rpm:null}]
})
async function modelHistory(tx:Executor,id:string){
  const model=(await getModels(tx)).find(m=>m.id===id)
  if(!model)throw new AppError(404,"未收录该型号")
  const rows=await tx.rows<{profile:string,created_at:number}>("SELECT profile,created_at FROM verification_suites WHERE model_id=? ORDER BY version_num DESC",[id])
  return rows.length?rows.map(r=>({suite:JSON.parse(r.profile) as Suite,createdAt:r.created_at})):[{suite:defaultSuite(model),createdAt:null}]
}
async function dashboard(tx:Executor,db:Database,env:NodeJS.ProcessEnv,access:ManagementIndex["access"],includeHistory:boolean):Promise<ManagementIndex>{
  const {mode,settings}=await configuration(tx)
  const revision=Number((await tx.rows("SELECT version_num FROM ranking_settings WHERE slot=1"))[0].version_num)
  const services=await getServices(tx,true,undefined,mode==="live")
  const models=await getModels(tx)
  // The browser's report list already loads paginated rows via /ops/checks.
  // Preserve the embedded history for clients that still request it.
  const checks:ManagementIndex["checks"]=[]
  if(includeHistory&&hasPermission(access,"checks")){
    const {summaries}=await loadChecks(tx,services,models,new Set(settings.lines.map(l=>l.id)),true)
    checks.push(...await personalSummaries(tx),...summaries.filter(check=>mode!=="live"||check.origin!=="demo"))
    checks.sort((a,b)=>b.testedAt-a.testedAt)
  }
  const fixtureFilter=mode==="live"?" WHERE c.origin<>'demo'":""
  const [counts]=await tx.rows("SELECT COUNT(*) AS n,COUNT(u.run_id) AS personal,COUNT(CASE WHEN c.is_published=1 AND u.run_id IS NULL AND c.origin<>'user' THEN 1 END) AS published FROM model_checks c LEFT JOIN user_checks u ON c.run_id=u.run_id"+fixtureFilter)
  const [custom]=await tx.rows("SELECT COUNT(*) AS total,COUNT(CASE WHEN v.is_shared=1 THEN 1 END) AS shared FROM private_runs p LEFT JOIN run_visibility v ON p.run_id=v.run_id WHERE v.expires_at IS NULL OR v.expires_at=0 OR v.expires_at>?",[Date.now()])
  const checkTotals={all:Number(counts.n)+Number(custom.total),private:Number(counts.personal)+Number(custom.total)-Number(custom.shared),public:Number(counts.published)+Number(custom.shared)}
  const [totals]=await tx.rows("SELECT COUNT(*) AS total, COUNT(DISTINCT account_id) AS accounts FROM legacy_records")
  const links=await tx.rows<ManagementIndex["archive"]["links"][number]>(
    "SELECT s.service_id AS service, r.application_id AS application, a.original_state AS state FROM legacy_records r LEFT JOIN services s ON r.service_id=s.service_id AND r.domain=s.domain LEFT JOIN legacy_accounts a ON r.account_id=a.account_id AND r.domain=a.domain WHERE r.kind IN ('sites','submissions')")
  const archive={accounts:Number(totals.accounts),records:Number(totals.total),links}
  services.sort((a,b)=>Number(!!a.simulated)-Number(!!b.simulated))
  const pending:ManagementIndex["pending"]={}
  if(hasPermission(access,"support")){
    const open=Number((await tx.rows("SELECT COUNT(*) AS n FROM support_tickets WHERE reply_id IS NULL"))[0].n)
    if(open)pending.support=open
  }
  if(hasPermission(access,"companies"))pending.companies=Number((await tx.rows("SELECT COUNT(*) AS n FROM enterprise_cases WHERE stage='pending'"))[0].n)
  if(hasPermission(access,"reviews"))pending.reviews=Number((await tx.rows("SELECT COUNT(*) AS n FROM review_appeals WHERE stage='open'"))[0].n)
  if(hasPermission(access,"risk"))pending.risk=Number((await tx.rows("SELECT (SELECT COUNT(*) FROM risk_flags WHERE stage='open')+(SELECT COUNT(*) FROM review_flags WHERE stage='open')+(SELECT COUNT(*) FROM review_reply_flags WHERE stage='open')+"+
    "(SELECT COUNT(DISTINCT a.service_id) FROM heat_alerts a JOIN services s ON s.service_id=a.service_id AND s.domain=a.domain AND s.active=1 LEFT JOIN heat_sanctions h ON h.service_id=s.service_id AND h.domain=s.domain WHERE a.stage='pending' AND h.service_id IS NULL) AS n"))[0].n)
  return {access,pending,mode,revision,settings,services,models,archive,checkTotals,community:await moderation(tx),checks,
    applications:hasPermission(access,"applications")?await getApplications(tx):[],audit:hasPermission(access,"audit")?await getAudit(tx):[],driver:db.driver,
    suites:hasPermission(access,"models")?await getSuites(tx,models):[],grants:hasPermission(access,"grants")?await grantList(tx):[],vaultEnabled:vaultEnabled(env),
    policy:await getPolicy(tx),worker:env.PROBE_WORKER==="1",operatorTargets:env.PROBE_OPERATOR_TARGETS==="1",probeOrigins:allowedOrigins(env),
    probeLine:env.PROBE_LINE??"main",sampleCount:Number((await tx.rows("SELECT COUNT(*) AS n FROM measurements"))[0].n),version:appVersion}
}
export function registerManagement(app:FastifyInstance,db:Database,env:NodeJS.ProcessEnv){
  const protect={onRequest:app.csrfProtection}
  const detect=registerDetection(app,db,env)
  registerSchedule(app,db)
  const parseModel=registerModelPrices(app,db,env.DATA_MODE==="demo")
  registerOwnership(app,db,env)
  app.post("/api/v1/applications",{...protect,config:rate(8,300000)},async req=>{
    const member=req.session.memberId?(await requireMember(db,req)).member_id:undefined
    const schema=publicSubmission.extend({dedicated:dedicatedAccount.optional(),dedicatedToken:dedicatedTokenInput.optional()}).strict()
    const parsed=schema.safeParse(req.body)
    if(req.body&&typeof req.body==="object"){
      delete (req.body as {dedicated?:unknown}).dedicated
      delete (req.body as {dedicatedToken?:unknown}).dedicatedToken
    }
    if(!parsed.success)throw parsed.error
    const {previewId,manual,dedicated,dedicatedToken,...input}=parsed.data
    if(dedicatedToken&&(dedicated||previewId))throw new AppError(400,"专用账号和令牌密钥只能选择一种。")
    if(dedicatedToken)safeContent(dedicatedToken.group,true)
    if(manual&&(previewId||!input.name||!input.summary||/\.(?:localhost|internal|local|lan|home|arpa|invalid|onion)$/.test(input.domain)))
      throw new AppError(400,"手动提交需要公开域名、展示名称和服务介绍，不能附带分组预览")
    const detected=manual?{
      domain:input.domain,name:input.name!,summary:input.summary!,platform:"未识别" as const,access:"https://"+input.domain,
      groups:[],unmatched:[],info:["手动提交，官网尚未核实。请核对网站和接入分组后再发布。"]
    }:await detect.forSubmission(input.domain,req.session.sessionId,previewId)
    const primary=detected.groups[0]
    const submissionProfile={...detected} as typeof detected & {publicModelIds?:string[]}
    delete submissionProfile.publicModelIds
    const data={...input,name:input.name??detected.name,summary:input.summary??(detected.summary||detected.domain),detected:submissionProfile,
      group:primary?.name??"待核对",protocol:primary?.protocol??"openai",modelIds:primary?.modelIds??[],ratio:primary?.ratio??null}
    safeContent(data.name,true)
    safeContent(data.summary,true)
    for(const suggestion of data.suggestedGroups??[])safeContent(suggestion.name,true)
    if(data.message)safeContent(data.message)
    if(Buffer.byteLength(JSON.stringify(data))>60000)throw new AppError(400,"公开资料过大，请联系平台审核人员")
    const submitted=await db.transaction(async tx=>{
      if(data.suggestedGroups){
        requireKnownModels(data.suggestedGroups,await getModels(tx))
        const names=new Set(detected.groups.map(g=>g.name))
        for(const suggestion of data.suggestedGroups){
          if(names.has(suggestion.name))throw new AppError(400,"分组名称与标识不能重复")
          names.add(suggestion.name)
        }
        if(names.size>40)throw new AppError(400,"最多可提交 40 个分组")
      }
      if((await tx.rows("SELECT service_id FROM services WHERE domain=?",[data.domain])).length)throw new AppError(409,"该域名已收录")
      if((await tx.rows("SELECT application_id FROM pending_domains WHERE domain=?",[data.domain])).length)throw new AppError(409,"该域名已经在审核中")
      const id=randomUUID(),time=Date.now()
      await tx.run("INSERT INTO applications(application_id,domain,profile,stage,review_note,created_at,updated_at) VALUES(?,?,?,?,?,?,?)",[id,data.domain,JSON.stringify(data),"pending","",time,time])
      await tx.run("INSERT INTO pending_domains(domain,application_id) VALUES(?,?)",[data.domain,id])
      if(dedicated)await submitAccount(tx,env,id,data.domain,dedicated)
      if(dedicatedToken)await submitToken(tx,env,id,data.domain,dedicatedToken)
      if(member)await tx.run("INSERT INTO submissions_by_member(application_id,member_id) VALUES(?,?)",[id,member])
      await recordChange(tx,"前台用户","提交收录",id,data.domain)
      return {id}
    })
    detect.release(previewId)
    return submitted
  })
  app.get<{Querystring:{history?:string}}>("/api/v1/ops/dashboard",async(req,reply)=>{
    const actor=operator(req)
    const data=scopedDashboard({...await dashboard(db,db,env,req.opsAccess!,req.query.history!=="0"),actor})
    return sendDocument(req,reply.header("Cache-Control","private, no-store"),"application/json",JSON.stringify(data))
  })
  app.post("/api/v1/ops/review",protect,async req=>{
    const actor=operator(req)
    const parsed=review.safeParse(req.body)
    req.body=undefined
    if(!parsed.success)throw parsed.error
    const {apiCatalog,...input}=parsed.data
    safeContent(input.note)
    const decision=await db.transaction(async tx=>{
      const [row]=await tx.rows("SELECT profile,domain FROM applications WHERE application_id=?"+(tx.driver==="mysql"?" FOR UPDATE":""),[input.id])
      if(!row)throw new AppError(404,"未找到这份申请")
      if(req.session.operatorMember&&(await tx.rows("SELECT member_id FROM submissions_by_member WHERE application_id=? AND member_id=?",[input.id,req.session.operatorMember])).length)
        throw new AppError(403,"不能审核自己的收录申请。")
      const stage=input.approved?"approved":"rejected"
      const updated=await tx.run("UPDATE applications SET stage=?,review_note=?,updated_at=? WHERE application_id=? AND stage='pending'",[stage,input.note,Date.now(),input.id])
      if(!updated)throw new AppError(409,"申请已处理，请刷新")
      await tx.run("DELETE FROM pending_domains WHERE application_id=?",[input.id])
      const data={...JSON.parse(String(row.profile)),id:input.id} as Submission
      if(input.approved&&data.suggestedGroups?.length&&!input.groups)throw new AppError(409,"请核实公开分组与型号后再发布")
      const priorGroups=data.detected?.groups
      // Older unverified applications may contain public contact details.
      delete data.contacts
      const reread=input.approved&&input.previewId?detect.forReview(input.id,String(row.domain),req.session.sessionId,input.previewId,req.opsAccess?.role==="owner"):undefined
      if(reread){
        if(data.domain!==reread.profile.domain)throw new AppError(409,"官网已变更，请刷新页面")
        // Retain the application's name, summary, access URL and manually
        // selected terms. A partial public feed must not erase old notices.
        const profile=reread.profile
        const prior=data.detected
        data.detected={...profile,name:data.name,summary:data.summary,access:prior?.access??profile.access,
          logoId:prior?.logoId??profile.logoId,
          announcements:reread.noticeIssue==="incomplete"&&prior?.announcements?.length?prior.announcements:profile.announcements,
          announcementTimes:reread.noticeIssue==="incomplete"&&prior?.announcements?.length?prior.announcementTimes:profile.announcementTimes}
        await recordChange(tx,actor,"采纳申请复核资料",input.id,data.domain)
      }
      const originallyDetected=reread?.profile??data.detected
      const reviewedGroups=input.groups??(reread?.profile.groups.length?reread.profile.groups:reread?priorGroups:undefined)
      if(input.approved&&reviewedGroups?.length){
        const primary=reviewedGroups[0]
        Object.assign(data,{group:primary.name,ratio:primary.ratio,protocol:primary.protocol,modelIds:primary.modelIds})
        data.detected={name:data.name,domain:data.domain,summary:data.summary,platform:"未识别",access:"https://"+data.domain,
          unmatched:[],info:[],...data.detected,groups:reviewedGroups}
      }
      if(input.approved&&(reread||input.groups||input.commerce||input.contacts)){
        if(input.commerce)data.commerce=input.commerce
        if(input.contacts)data.contacts=input.contacts
        const body=JSON.stringify(data)
        if(Buffer.byteLength(body)>60000)throw new AppError(400,"审核资料过大，请减少分组后在服务商页继续补充")
        await tx.run("UPDATE applications SET profile=? WHERE application_id=?",[body,input.id])
      }
      if(input.approved&&data.detected&&!data.detected.groups.length)throw new AppError(409,"请核实公开分组与型号后再发布")
      const service=input.approved?await saveService(tx,serviceFrom(data),actor):null
      if(service){
        if(apiCatalog?.enabled)await saveApiCatalogSource(tx,env,service,apiCatalog,actor)
        await recordApprovedSelections(tx,service,originallyDetected)
        if(data.detected)await cacheDirectoryMetadata(tx,service,data.detected,reread?.archive,reread?.noticeIssue)
        await tx.run("UPDATE submissions_by_member SET service_id=? WHERE application_id=?",[service.id,input.id])
        await tx.run("UPDATE legacy_records SET service_id=? WHERE kind='submissions' AND application_id=? AND domain=? AND service_id IS NULL",[service.id,input.id,service.domain])
      }
      await reviewAccount(tx,env,input.id,data.domain,actor,service?.id)
      // A rejected application must not retain a credential that was submitted
      // only for review. Approved applications keep the encrypted token so the
      // operator can configure continuous probing from the service record.
      if(!input.approved)await tx.run("DELETE FROM application_tokens WHERE application_id=? AND domain=?",[input.id,data.domain])
      const [submission]=await tx.rows<{member_id:string}>("SELECT member_id FROM submissions_by_member WHERE application_id=?",[input.id])
      if(submission)await notifyMember(tx,submission.member_id,"listings",input.approved?"收录申请已通过":"收录申请未通过",
        data.domain+(input.note?" · "+input.note:""),"account/listings?listing="+input.id)
      await recordChange(tx,actor,input.approved?"通过收录":"驳回收录",input.id,data.domain+" · "+input.note)
      return {stage,service}
    })
    if(input.approved)detect.release(input.previewId)
    return decision
  })
  app.post("/api/v1/ops/service",protect,async req=>{
    const actor=operator(req)
    const parsed=serviceEdit.safeParse(req.body)
    req.body=undefined
    if(!parsed.success)throw parsed.error
    const {apiCatalog,...input}=parsed.data
    return db.transaction(async tx=>{
      const [previous]=await getServices(tx,true,input.id)
      const item=await saveService(tx,input,actor)
      if(apiCatalog)await saveApiCatalogSource(tx,env,item,apiCatalog,actor)
      await updateOwnership(tx,previous,item)
      await revokeChangedTargets(tx,item)
      return item
    })
  })
  app.post("/api/v1/ops/models",protect,async req=>{
    const actor=operator(req)
    const model=await parseModel(req.body)
    return db.transaction(async tx=>{
      if(tx.driver==="mysql")await tx.rows("SELECT config_id FROM app_config WHERE config_id=1 FOR UPDATE")
      const known=await getModels(tx)
      if(known.some(m=>m.id===model.id||m.alias.toLowerCase()===model.alias.toLowerCase())||(await getSuites(tx,known)).some(plan=>plan.aliases?.some(a=>a.toLowerCase()===model.alias.toLowerCase())))throw new AppError(409,"型号标识或请求名称已存在")
      await tx.run("INSERT INTO catalog_models(model_id,position_num,profile) VALUES(?,?,?)",[model.id,known.length,JSON.stringify(model)])
      await tx.run("INSERT INTO verification_suites(model_id,version_num,created_at,profile) VALUES(?,?,?,?)",[model.id,1,Date.now(),JSON.stringify(defaultSuite(model))])
      await matchCatalogEntries(tx,model.id)
      await addNewGroupModels(tx,[model],actor)
      await recordChange(tx,actor,"收录新型号",model.id,model.name+" · "+model.alias,true)
      if(model.officialPrice)await recordChange(tx,actor,"导入官方报价",model.id,"models.dev · USD / 1M · "+model.officialPrice.input+" / "+model.officialPrice.output)
      return model
    })
  })
  app.post("/api/v1/ops/models/edit",protect,async req=>{
    const actor=operator(req)
    const {releasedOn,priceRevision,...model}=modelEdit.parse(req.body)
    return db.transaction(async tx=>{
      if(tx.driver==="mysql")await tx.rows("SELECT config_id FROM app_config WHERE config_id=1 FOR UPDATE")
      const [row]=await tx.rows<{profile:string}>("SELECT profile FROM catalog_models WHERE model_id=?"+(tx.driver==="mysql"?" FOR UPDATE":""),[model.id])
      if(!row)throw new AppError(404,"型号不存在")
      const previous=JSON.parse(row.profile) as Model
      const alias=model.alias.toLowerCase()
      const others=(await getModels(tx)).filter(item=>item.id!==model.id)
      if(others.some(item=>item.alias.toLowerCase()===alias)||(await getSuites(tx,others)).some(suite=>suite.aliases?.some(value=>value.toLowerCase()===alias)))
        throw new AppError(409,"请求名称已被其他型号使用")
      const updated:Model={...previous,...model}
      const identityChanged=previous.alias!==model.alias||previous.brand!==model.brand
      const dateChanged=releasedOn!==undefined&&releasedOn!==(previous.releasedOn??null)
      if(dateChanged||identityChanged){
        if(priceRevision!==undefined&&priceRevision!==(previous.priceRevision??0))throw new AppError(409,"价格已更新，请刷新后重试")
        updated.priceRevision=(previous.priceRevision??0)+1
      }
      if(releasedOn===null)delete updated.releasedOn
      else if(releasedOn)updated.releasedOn=releasedOn
      if(identityChanged&&updated.officialPrice?.source==="models.dev")delete updated.officialPrice
      await tx.run("UPDATE catalog_models SET profile=? WHERE model_id=?",[JSON.stringify(updated),model.id])
      if(identityChanged||previous.name!==model.name)await matchCatalogEntries(tx,model.id)
      await recordChange(tx,actor,"编辑型号",model.id,model.name+" · "+model.alias,true)
      return updated
    })
  })
  app.post("/api/v1/ops/models/delete",protect,async req=>{
    const actor=operator(req)
    const input=z.object({id:shortId}).strict().parse(req.body)
    return db.transaction(async tx=>{
      if(tx.driver==="mysql")await tx.rows("SELECT config_id FROM app_config WHERE config_id=1 FOR UPDATE")
      const [row]=await tx.rows<{profile:string}>("SELECT profile FROM catalog_models WHERE model_id=?"+(tx.driver==="mysql"?" FOR UPDATE":""),[input.id])
      if(!row)throw new AppError(404,"型号不存在")
      const groups=await tx.rows<{profile:string}>("SELECT profile FROM service_groups WHERE profile LIKE ?",['%"'+input.id+'"%'])
      const listings=await tx.rows<{profile:string}>("SELECT profile FROM services WHERE profile LIKE ?",['%"'+input.id+'"%'])
      if(groups.some(item=>JSON.parse(item.profile).modelIds?.includes(input.id))||listings.some(item=>JSON.parse(item.profile).listing?.modelIds?.includes(input.id)))
        throw new AppError(409,"该型号仍在服务商目录中，请先解除关联")
      const refs=await tx.rows<{n:number}>(
        "SELECT (SELECT COUNT(*) FROM model_checks WHERE model_id=?)+(SELECT COUNT(*) FROM measurements WHERE model_id=?)+(SELECT COUNT(*) FROM private_runs WHERE model_id=?)+(SELECT COUNT(*) FROM supplier_consent WHERE model_id=?)+(SELECT COUNT(*) FROM target_history WHERE model_id=?) AS n",
        [input.id,input.id,input.id,input.id,input.id])
      if(Number(refs[0]?.n??0)>0)throw new AppError(409,"该型号已有检测或授权记录，请停用验真方案而不要删除")
      await tx.run("DELETE FROM verification_suites WHERE model_id=?",[input.id])
      await tx.run("DELETE FROM catalog_models WHERE model_id=?",[input.id])
      await recordChange(tx,actor,"删除型号",input.id,(JSON.parse(row.profile) as Model).name,true)
      return {id:input.id}
    })
  })
  app.post("/api/v1/ops/config",protect,async req=>{
    const actor=operator(req)
    const {revision,weights}=settingsInput.parse(req.body)
    return db.transaction(async tx=>{
      if(tx.driver==="mysql")await tx.rows("SELECT config_id FROM app_config WHERE config_id=1 FOR UPDATE")
      const updated=await tx.run("UPDATE ranking_settings SET version_num=version_num+1 WHERE slot=1 AND version_num=?",[revision])
      if(!updated)throw new AppError(409,"排名规则已更新，请刷新后再试")
      const {settings}=await configuration(tx)
      settings.weights=weights
      await tx.run("UPDATE app_config SET settings=? WHERE config_id=1",[JSON.stringify(settings)])
      await recordChange(tx,actor,"更新排名规则","平台配置","验真、稳定性权重 "+[weights.verification,weights.availability].join("/"),true)
      return settings
    })
  })
  app.get("/api/v1/ops/suites/:id",async req=>{
    operator(req)
    return modelHistory(db,z.object({id:shortId}).parse(req.params).id)
  })
  app.post("/api/v1/ops/suites",protect,async req=>{
    const actor=operator(req)
    const parsed=suiteInput.parse(req.body)
    return db.transaction(async tx=>{
      const [current]=await modelHistory(tx,parsed.model)
      if(current.suite.number!==parsed.number)throw new AppError(409,"规则有新版本，请刷新后再保存")
      if(parsed.adapter!==current.suite.adapter)throw new AppError(400,"检测器必须与模型厂商匹配")
      const suite={...parsed,detectors:detectorsFor({...current.suite,...parsed}),numeric:parsed.numeric??current.suite.numeric}
      const bank=await activeBank(tx)
      if(suite.numeric){
        const plan=suite.numeric
        const manual=plan.referenceMode==="manual"||!plan.referenceMode&&plan.referenceIds.length>0
        if(manual&&plan.referenceIds.some(id=>!bank.numeric.models.some(model=>model.id===id)))throw new AppError(400,"参考型号不在当前启用的数值库中")
        suite.numeric={...plan,referenceMode:manual?"manual":"auto",referenceIds:manual?[...new Set(plan.referenceIds)]:[]}
        const numeric=suite.detectors.find(item=>item.id==="numeric")!
        numeric.passThreshold=plan.minimumWeight
        numeric.warningThreshold=Math.min(numeric.warningThreshold,plan.minimumWeight)
      }
      const tokenizer=suite.detectors.find(item=>item.id==="tokenizer")!
      if(tokenizer.enabled&&(tokenizer.requestBudget<6||tokenizer.requestBudget>14||tokenizer.passThreshold<.75))
        throw new AppError(400,"分词器检查需要 6 至 14 次请求，通过阈值至少为 75%")
      if(suite.tokenizerClass&&!["auto","observe"].includes(suite.tokenizerClass)&&!bank.tokenizer?.classes.some(item=>item.id===suite.tokenizerClass))
        throw new AppError(400,"请选择当前参考库中的分词器")
      const ability=suite.detectors.find(item=>item.id==="ability")!
      if(ability.enabled&&ability.requestBudget<3)throw new AppError(400,"启用能力题时至少需要 3 次请求")
      const comparison=suite.detectors.find(item=>item.id==="fingerprint")!
      if(comparison.enabled&&suite.baseline&&suite.comparison.slice(0,Math.floor(comparison.requestBudget/3)).filter(task=>task.target!==task.control).length<6)
        throw new AppError(400,"题库请求预算不足以完成三轮有效对照")
      if(!ability.enabled&&!suite.detectors.some(item=>item.id==="access"&&item.enabled))
        throw new AppError(400,"请至少启用接口可达性或客观能力题")
      if(suite.numeric&&suite.detectors.some(item=>item.id==="numeric"&&item.enabled&&item.requestBudget<suite.numeric!.samples))throw new AppError(400,"数值指纹请求预算不能低于采样组数")
      const names=new Set([...(await getModels(tx)).map(m=>m.alias),...(await getSuites(tx,await getModels(tx))).flatMap(p=>p.model===suite.model?[]:p.aliases??[])])
      const existing=new Set([...names].map(n=>n.toLowerCase()))
      if(suite.aliases?.some(v=>existing.has(v.toLowerCase()))||new Set(suite.aliases?.map(v=>v.toLowerCase())).size!==(suite.aliases?.length??0))throw new AppError(409,"型号别名重复或属于其他型号")
      suite.number++
      const data=JSON.stringify(suite)
      if(Buffer.byteLength(data)>60000)throw new AppError(400,"题库过大，请缩短提示内容")
      await tx.run("INSERT INTO verification_suites(model_id,version_num,created_at,profile) VALUES(?,?,?,?)",[suite.model,suite.number,Date.now(),data])
      if(suite.aliases?.some(alias=>!current.suite.aliases?.includes(alias)))await matchCatalogEntries(tx,suite.model)
      await recordChange(tx,actor,"发布验真方案",suite.model,suite.label+" v"+suite.number+" · "+(suite.enabled?"启用":"暂停"),true)
      return suite
    })
  })
  app.get("/api/v1/ops/checks/:id",async req=>{
    operator(req)
    return findCheck(db,z.object({id:z.string().max(70)}).parse(req.params).id,req,true)
  })
  app.post("/api/v1/ops/publication",protect,async req=>{
    const actor=operator(req)
    const data=publication.parse(req.body)
    return db.transaction(async tx=>{
      const entry=await findCheck(tx,data.id,req,true)
      if(entry.private)throw new AppError(403,"个人检测结果仅限本人和管理人员查看，不能公开")
      await tx.run("UPDATE model_checks SET is_published=? WHERE run_id=?",[+data.published,data.id])
      await recordChange(tx,actor,data.published?"公开验真报告":"撤下验真报告",data.id,entry.service+" · "+entry.model,true)
      return {ok:true}
    })
  })
}
