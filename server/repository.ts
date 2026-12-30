import {publicService} from "./group-visibility.ts"
import {projectDirectoryMetadata} from "./directory-cache.ts"
import {withModelPrice} from "./price-list.ts"
import {seedDemoCommunity} from "./demo-community.ts"
import {snapshotMeasurements} from "./sample-days.ts"
import {retentionWindow,slotMs,inBeijing} from "../src/sample-series.ts"
import {randomUUID} from "node:crypto"
import {providers,models,serializeProvider,type Model} from "../src/data.ts"
import {initialConfig,type PlatformConfig} from "../src/config.ts"
import {normalizeHiddenPages} from "../src/page-visibility.ts"
import type {ServiceRecord,GroupRecord,Submission,ActivityRecord,PublicIndex,PublicSummaryIndex,ServiceSummary,PublicMeasurements} from "../src/contracts.ts"
import {type CheckBrief,type Evidence,type Scenario} from "../src/verification.ts"
import {defaultSuite,attachSuite} from "./suites.ts"
import {makeEvidence} from "./fixtures.ts"
import {freezeInitialReports,freezeScore,scoreInsert,loadChecks} from "./assessments.ts"
export {loadChecks} from "./assessments.ts"
import {AppError,requireKnownModels} from "./validation.ts"
import {batchInsert,type Database,type Executor,type SqlValue} from "./database.ts"

export const demoEnd=Date.UTC(2026,11,17,4,0)
export const horizon=retentionWindow
export const intervalMs=slotMs
export const slotOf=(time:number)=>Math.floor(time/intervalMs)*intervalMs
export const displayTime=inBeijing
export const dateOf=(time:number)=>new Date(displayTime(time)).toISOString().slice(0,10)
export type ConfigRow={revision:number,mode_name:"demo"|"live",settings:string}
export async function configuration(tx:Executor){
  const [row]=await tx.rows<ConfigRow>("SELECT * FROM app_config WHERE config_id=1")
  const config=JSON.parse(row.settings) as PlatformConfig
  const source=config.lines.find(l=>l.enabled)??initialConfig.lines[0]
  const old=config.weights
  const availability=old.verification===undefined?initialConfig.weights.availability:old.availability
  const weights={availability,verification:100-availability,coverage:old.coverage??initialConfig.weights.coverage,minChecks:old.minChecks??initialConfig.weights.minChecks}
  // Keep retired settings out of both the public catalog and the strict editor payload.
  const branding={...initialConfig.branding}
  for(const key of Object.keys(branding) as (keyof typeof branding)[]){
    const value=config.branding?.[key]
    if(value!==undefined)Object.assign(branding,{[key]:value})
  }
  if(branding.defaultTarget!=="web")branding.defaultTarget="api"
  branding.hiddenPages=normalizeHiddenPages(branding.hiddenPages)
  const rules=config.gptFingerprint??initialConfig.gptFingerprint
  const gptFingerprint={revision:rules.revision,waiveAbove90:rules.waiveAbove90,pairs:rules.pairs}
  const settings={lines:[{...initialConfig.lines[0],id:source.id}],weights,branding,gptFingerprint}
  return {revision:Number(row.revision),mode:row.mode_name,settings}
}
export async function recordChange(tx:Executor,actor:string,operation:string,resource:string,summary:string,changesCatalog=false){
  if(changesCatalog)await tx.run("UPDATE app_config SET revision=revision+1 WHERE config_id=1")
  await tx.run("INSERT INTO audit_events(event_id,happened_at,actor,operation,resource,summary) VALUES (?,?,?,?,?,?)",
    [randomUUID(),Date.now(),actor,operation,resource,summary.slice(0,500)])
}
const insertService="INSERT INTO services (service_id,ordinal_num,domain,active,revision,profile)"
const insertGroup="INSERT INTO service_groups (service_id,group_id,position_num,profile)"
const insertCheck="INSERT INTO model_checks(run_id,service_id,group_id,model_id,line_id,tested_at,is_published,origin,evidence)"
const documentValues=({groups,active,revision,...profile}:ServiceRecord)=>[profile.id,profile.index,profile.domain,+active,revision,JSON.stringify(profile)]
const groupValues=(entry:ServiceRecord)=>entry.groups.map((g,i)=>[entry.id,g.id,i,JSON.stringify(g)])
export async function initialize(db:Database,mode:"live"|"demo",options:{promoteDemo?:boolean,sampleCatalog?:boolean}={}){
  await db.transaction(async tx=>{
    const cfg=await tx.rows<ConfigRow>("SELECT * FROM app_config WHERE config_id=1")
    if(cfg.length){
      if(cfg[0].mode_name!==mode){
        if(cfg[0].mode_name!=="demo"||mode!=="live"||!options.promoteDemo)throw new Error("不能在已有数据库上切换演示与正式模式，请使用独立数据库")
        await tx.run("UPDATE app_config SET mode_name='live',revision=revision+1 WHERE config_id=1 AND mode_name='demo'")
        await recordChange(tx,"系统","本机数据库切换正式逻辑","保留既有目录与账号","不删除既有记录，正式页面只展示真实检测和用户数据")
      }
      return
    }
    await tx.run("INSERT INTO app_config(config_id,revision,mode_name,settings) VALUES(1,1,?,?)",[mode,JSON.stringify(initialConfig)])
    await batchInsert(tx,"INSERT INTO catalog_models(model_id,position_num,profile)",models.map((m,i)=>[m.id,i,JSON.stringify(m)]))
    if(mode==="live"){
      if(options.sampleCatalog){
        const docs=providers.map(serializeProvider)
        await batchInsert(tx,insertService,docs.map(documentValues))
        await batchInsert(tx,insertGroup,docs.flatMap(groupValues))
        await recordChange(tx,"系统","初始化样例服务商资料","本机样例目录",docs.length+" 家站点资料")
      }
      return
    }
    const docs=providers.map(serializeProvider)
    await batchInsert(tx,insertService,docs.map(documentValues))
    await batchInsert(tx,insertGroup,docs.flatMap(groupValues))
    const runs:SqlValue[][]=[]
    // Small selection of simulated checks. Untested routes explicitly have no verification score.
    for(const p of providers){
      for(const g of p.groups){
        for(const [k,m] of g.models.entries()){
          for(const [i,line] of initialConfig.lines.entries()){
            const seed=p.index*31+Number(g.id.slice(1))*71+k*23+i*43
            if(p.index>=12&&(seed%11!==0||i>0&&seed%3!==1))continue
            const type:Scenario=seed%12===0?"mismatch":seed%7===0?"sparse":seed%4===0?"mixed":"aligned"
            const data=attachSuite(makeEvidence(m,g.protocol,type,seed),defaultSuite(m))
            const time=demoEnd-intervalMs*(1+(p.index<12?seed%48:48+seed%1460))
            runs.push(["demo-"+p.id+"-"+g.id+"-"+m.id+"-"+line.id,p.id,g.id,m.id,line.id,time,1,"demo",JSON.stringify(data)])
          }
        }
      }
    }
    await batchInsert(tx,insertCheck,runs)
    const sample={name:"澄明 API",domain:"clarity.example",summary:"为小型开发团队提供代码审查与流式对话。",group:"编程工具",protocol:"anthropic",modelIds:["sonnet","opus"],ratio:1.1}
    await tx.run("INSERT INTO applications(application_id,domain,profile,stage,review_note,created_at,updated_at) VALUES(?,?,?,?,?,?,?)",
      [randomUUID(),sample.domain,JSON.stringify(sample),"pending","",demoEnd-3600000,demoEnd-3600000])
    await tx.run("INSERT INTO pending_domains(domain,application_id) SELECT domain,application_id FROM applications WHERE stage='pending'")
    await recordChange(tx,"系统","初始化演示库","本地样本",docs.length+" 家服务商，"+runs.length+" 份模型验真记录")
  })
  await db.transaction(async tx=>{
    const cfg=await configuration(tx)
    const models=await getModels(tx)
    await freezeInitialReports(tx,models,mode==="demo",cfg.settings.lines[0].id)
    if(mode==="demo"){
      if(tx.driver==="mysql")await tx.rows("SELECT config_id FROM app_config WHERE config_id=1 FOR UPDATE")
      const marker="demo-community-v1"
      const seeded=await tx.rows("SELECT event_id FROM audit_events WHERE event_id=?"+(tx.driver==="mysql"?" FOR UPDATE":""),[marker])
      if(!seeded.length){
        await seedDemoCommunity(tx,await getServices(tx),models,demoEnd)
        await tx.run("INSERT INTO audit_events(event_id,happened_at,actor,operation,resource,summary) VALUES(?,?,?,?,?,?)",
          [marker,Date.now(),"系统","初始化演示社区","本地样本","虚构网站的历史访问、用户评价及福利，仅供体验"])
        await tx.run("UPDATE app_config SET revision=revision+1 WHERE config_id=1")
      }
    }
  })
}
export async function getModels(tx:Executor,ids?:string[]){
  if(ids&&!ids.length)return []
  const filter=ids?" WHERE model_id IN ("+ids.map(()=>"?").join(",")+")":""
  const rows=await tx.rows<{profile:string}>("SELECT profile FROM catalog_models"+filter+" ORDER BY position_num,model_id",ids??[])
  return rows.map(row=>withModelPrice(JSON.parse(row.profile) as Model))
}
export async function getServices(tx:Executor,all=false,id?:string,excludeSimulated=false){
  const args=id?[id]:[]
  const filter=id?" WHERE service_id=?"+(all?"":" AND active=1"):all?"":" WHERE active=1"
  const {mode}=await configuration(tx)
  const fixtureOwner=mode==="live"?" AND c.proof<>'demo-only'":""
  const services=await tx.rows<{profile:string,active:number,revision:number,owner:number}>("SELECT profile,active,revision,EXISTS (SELECT 1 FROM service_owners o JOIN service_claims c ON c.claim_id=o.claim_id AND c.domain=o.domain AND c.service_id=o.service_id AND c.member_id=o.member_id AND c.stage='approved' JOIN members m ON m.member_id=o.member_id WHERE o.service_id=services.service_id AND o.domain=services.domain AND m.enabled=1"+fixtureOwner+") AS owner FROM services"+filter+" ORDER BY ordinal_num",args)
  const entries=services.map(row=>({row,profile:JSON.parse(row.profile) as ServiceRecord}))
  const selected=excludeSimulated&&mode==="live"?entries.filter(({profile})=>!profile.simulated):entries
  if(!selected.length)return []
  const groups:{service_id:string,profile:string}[]=[]
  if(excludeSimulated&&mode==="live"){
    const ids=selected.map(({profile})=>profile.id)
    for(let start=0;start<ids.length;start+=800){
      const batch=ids.slice(start,start+800)
      groups.push(...await tx.rows<{service_id:string,profile:string}>("SELECT service_id,profile FROM service_groups WHERE service_id IN ("+batch.map(()=>"?").join(",")+") ORDER BY position_num",batch))
    }
  }else groups.push(...await tx.rows<{service_id:string,profile:string}>("SELECT service_id,profile FROM service_groups"+(id?" WHERE service_id=?":"")+" ORDER BY position_num",args))
  const lists=new Map<string,GroupRecord[]>()
  for(const item of groups){
    if(!lists.has(item.service_id))lists.set(item.service_id,[])
    lists.get(item.service_id)!.push(JSON.parse(item.profile))
  }
  return selected.map(({row,profile})=>{
    const listedAt=profile.listedAt??(profile.simulated?demoEnd-(1024-profile.index)*3600000:Date.parse(profile.updated))
    const adOrder=profile.adOrder??0
    return {...profile,listedAt,adOrder,adUntil:profile.adUntil??0,verifiedOwner:!!row.owner,area:"未提供",active:!!row.active,revision:row.revision,groups:lists.get(profile.id)??[]} as ServiceRecord
  })
}
export async function saveService(tx:Executor,input:Omit<ServiceRecord,"index"|"updated"|"simulated">,actor:string,publicListing?:ServiceRecord["listing"]){
  const [previous]=await getServices(tx,true,input.id)
  if(previous?.revision!==input.revision&&(previous||input.revision!==0))throw new AppError(409,"资料版本已变化，请重新加载服务商")
  const duplicate=await tx.rows("SELECT service_id FROM services WHERE domain=? AND service_id<>?",[input.domain,input.id])
  if(duplicate.length)throw new AppError(409,"此域名已被收录")
  await requireKnownModels(input.groups,await getModels(tx))
  const index=previous?.index??Number((await tx.rows("SELECT COALESCE(MAX(ordinal_num),-1)+1 AS next_id FROM services"))[0].next_id)
  const reset=!!previous&&(previous.access!==input.access||previous.domain!==input.domain)
  if(!input.groups.length&&(!previous?.listing||previous.domain!==input.domain))throw new AppError(400,"请至少配置一个已核实的接入分组")
  const projected=(groups:GroupRecord[])=>groups.map(g=>[g.id,g.protocol,...g.modelIds.slice().sort()].join("/")).sort().join(",")
  const simulated=!!previous?.simulated&&!reset&&projected(previous.groups)===projected(input.groups)
  const item:ServiceRecord={...input,pinOrder:input.pinOrder??previous?.pinOrder??0,verifiedOwner:previous?.domain===input.domain&&!!previous?.verifiedOwner,listedAt:previous?.listedAt??Date.now(),index,simulated,updated:dateOf(Date.now()),revision:input.revision+1}
  if(previous&&previous.domain!==input.domain){
    delete item.contacts
    delete item.announcements
    if(previous.merchantLogo&&item.logoId===previous.logoId)delete item.logoId
    delete item.merchantLogo
  }else if(previous){
    item.adOrder??=previous.adOrder
    item.adUntil??=previous.adUntil
    item.contacts??=previous.contacts
    item.commerce??=previous.commerce
    item.announcements??=previous.announcements
    if(previous.merchantLogo&&previous.logoId===item.logoId)item.merchantLogo=true
  }
  if(previous?.listing&&previous.domain===input.domain)item.listing=publicListing??previous.listing
  else delete item.listing
  const values=documentValues(item)
  if(Buffer.byteLength(String(values[5]))>64000)throw new AppError(400,"服务商资料过大，请精简文字")
  if(previous){
    const changed=await tx.run("UPDATE services SET domain=?,active=?,revision=?,profile=? WHERE service_id=? AND revision=?",[item.domain,+item.active,item.revision,values[5],item.id,input.revision])
    if(!changed)throw new AppError(409,"另一份修改已保存，请刷新后重试")
    const invalidated=previous.groups.flatMap(g=>g.modelIds.filter(model=>reset||!item.groups.some(t=>t.id===g.id&&t.protocol===g.protocol&&t.modelIds.includes(model))).map(model=>[g.id,model]))
    if(reset||!item.active){
      await tx.run("DELETE FROM api_catalog_sources WHERE service_id=?",[item.id])
      await tx.run("DELETE FROM application_tokens WHERE domain=? AND application_id IN (SELECT application_id FROM applications WHERE domain=? AND stage='approved')",[previous.domain,previous.domain])
    }
    if(previous.domain!==item.domain){
      await tx.run("DELETE FROM directory_metadata WHERE service_id=?",[item.id])
      await tx.run("DELETE FROM directory_model_lists WHERE service_id=?",[item.id])
      await tx.run("DELETE FROM directory_imports WHERE service_id=?",[item.id])
      await tx.run("DELETE FROM public_recharge_rates WHERE service_id=?",[item.id])
      await tx.run("DELETE FROM operator_accounts WHERE service_id=?",[item.id])
      invalidated.push(["",""])
    }
    const demo=invalidated.length&&(await configuration(tx)).mode==="demo"
    for(const [group,model] of invalidated){
      if(demo){
        // The demo clock is fixed. Retire the old route's projections without deleting any original evidence.
        const key=[item.id,group,model]
        await tx.run("DELETE FROM sample_days WHERE service_id=? AND group_id=? AND model_id=?",key)
        await tx.run("UPDATE model_checks SET is_published=0 WHERE service_id=? AND group_id=? AND model_id=? AND origin='demo'",key)
      }
      await tx.run("DELETE FROM target_history WHERE service_id=? AND group_id=? AND model_id=?",[item.id,group,model])
      await tx.run("INSERT INTO target_history(service_id,group_id,model_id,valid_from) VALUES(?,?,?,?)",[item.id,group,model,demo?demoEnd-intervalMs:Date.now()])
    }
    await tx.run("DELETE FROM service_groups WHERE service_id=?",[item.id])
  }else await batchInsert(tx,insertService,[values])
  await batchInsert(tx,insertGroup,groupValues(item))
  await recordChange(tx,actor,previous?"编辑服务商":"新增服务商",item.id,item.name+" · "+item.groups.length+" 个分组 · "+(item.active?"已展示":"已隐藏"),true)
  return item
}
export async function getApplications(tx:Executor){
  const {mode}=await configuration(tx)
  const fixtureFilter=mode==="live"?"WHERE b.application_id IS NOT NULL OR a.domain<>'clarity.example' ":""
  const list=await tx.rows("SELECT a.*,m.handle AS submitted_by,c.version_id AS account_version,t.group_name AS token_group FROM applications a LEFT JOIN application_accounts c ON a.application_id=c.application_id AND a.domain=c.domain LEFT JOIN application_tokens t ON a.application_id=t.application_id AND a.domain=t.domain LEFT JOIN submissions_by_member b ON a.application_id=b.application_id LEFT JOIN members m ON b.member_id=m.member_id "+fixtureFilter+"ORDER BY a.created_at DESC LIMIT 500")
  return list.map(row=>({...JSON.parse(String(row.profile)),id:row.application_id,hasDedicated:!!row.account_version,hasDedicatedToken:!!row.token_group,tokenGroup:row.token_group??undefined,submittedBy:row.submitted_by??undefined,stage:row.stage,note:row.review_note,createdAt:Number(row.created_at)}) as Submission)
}
export async function getAudit(tx:Executor){
  const {mode}=await configuration(tx)
  const fixtureFilter=mode==="live"?" WHERE event_id<>'demo-community-v1' AND operation NOT LIKE '初始化演示%'":""
  return tx.rows<ActivityRecord>("SELECT happened_at AS time,actor,operation,resource,summary FROM audit_events"+fixtureFilter+" ORDER BY happened_at DESC LIMIT 100")
}

export async function saveCheck(tx:Executor,scope:{service:string,group:string,model:string,line:string},evidence:Evidence,time:number,origin:CheckBrief["origin"],actor:string,viewerHash?:string){
  const id=randomUUID()
  await batchInsert(tx,insertCheck,[[id,scope.service,scope.group,scope.model,scope.line,time,viewerHash?0:1,origin,JSON.stringify(evidence)]])
  const model=(await getModels(tx)).find(m=>m.id===scope.model)
  if(!model)throw new AppError(404,"未找到检测型号")
  await batchInsert(tx,scoreInsert,[freezeScore(id,model,evidence)])
  if(evidence.numeric)await tx.run("INSERT INTO report_baselines(run_id,bank_id) VALUES(?,?)",[id,evidence.numeric.bankId])
  if(viewerHash)await tx.run("INSERT INTO user_checks(run_id,viewer_hash) VALUES(?,?)",[id,viewerHash])
  await recordChange(tx,actor,viewerHash?"个人模型验真":"发布模型验真",scope.service,scope.group+" · "+scope.model+" · "+id,!viewerHash)
  return id
}
async function currentWebsiteReadings(tx:Executor,sites:{id:string,simulated?:boolean}[],line:string,end:number){
  const currentWeb:NonNullable<PublicIndex["currentWeb"]>={}
  const ids=new Set(sites.filter(site=>!site.simulated).map(site=>site.id))
  if(!ids.size)return currentWeb
  const scope=sites.length===1?[sites[0].id]:[]
  const entries=await tx.rows<{service_id:string,payload:string}>(
    "SELECT m.service_id,m.payload FROM measurements m LEFT JOIN target_history h ON h.service_id=m.service_id AND h.group_id='' AND h.model_id='' WHERE m.line_id=? AND m.measured_at=? AND m.group_id='' AND m.model_id='' AND (h.valid_from IS NULL OR m.measured_at>=h.valid_from)"+
    (scope.length?" AND m.service_id=?":""),[line,end,...scope])
  for(const item of entries)if(ids.has(item.service_id))currentWeb[item.service_id]={...JSON.parse(item.payload),time:end}
  return currentWeb
}

async function publicDirectory(tx:Executor){
  const {revision,settings,mode}=await configuration(tx)
  const models=await getModels(tx)
  const services=(await getServices(tx,false,undefined,mode==="live")).map(p=>publicService(p,models))
  await projectDirectoryMetadata(tx,services)
  const visible=settings.lines.filter(line=>line.enabled)
  const lines=new Set(visible.map(line=>line.id))
  const end=mode==="demo"?demoEnd:slotOf(Date.now())
  const summaries=(await loadChecks(tx,services,models,lines,false,undefined,mode==="demo"?demoEnd:Date.now())).summaries
  const checks=mode==="live"?summaries.filter(check=>check.origin!=="demo"):summaries
  const currentWeb=mode==="live"?await currentWebsiteReadings(tx,services,visible[0].id,end):{}
  return {revision,mode,settings:{...settings,lines:visible},services,models,end,checks,currentWeb}
}

export async function publicSnapshot(tx:Executor):Promise<PublicIndex>{
  const index=await publicDirectory(tx)
  const measurements=await snapshotMeasurements(tx,index.services,index.settings.lines[0].id,index.end)
  return {...index,end:displayTime(index.end),measurements}
}

/**
 * Build the public directory snapshot with compact model references. The full
 * service endpoint remains unchanged for detail pages and older clients.
 */
export async function publicSummarySnapshot(tx:Executor):Promise<PublicSummaryIndex>{
  const snapshot=await publicDirectory(tx)
  const modelIndex=new Map(snapshot.models.map((model,index)=>[model.id,index]))
  const refs=(ids:string[])=>ids.map(id=>modelIndex.get(id)).filter((index):index is number=>index!==undefined)
  const services=snapshot.services.map(service=>{
    const {intro,notice,contacts,announcements,groups,listing,...summary}=service
    const compactGroups=groups.map(({id,name,protocol,ratio,planId,modelIds,use})=>({
      id,name,protocol,ratio,planId,modelRefs:refs(modelIds),use:use!==name?use:undefined
    }))
    const compactListing=listing?(()=>{
      const {modelIds,...details}=listing
      return {...details,modelRefs:refs(modelIds)}
    })():undefined
    return {...summary,groups:compactGroups,...(compactListing?{listing:compactListing}:{})} satisfies ServiceSummary
  })
  // Historical runs and probe schedules are loaded by the measurements
  // endpoint when a detail page needs them. The directory summary carries no
  // measurement payload at all.
  return {...snapshot,end:displayTime(snapshot.end),services,measurements:[]}
}

export async function publicMeasurementsSnapshot(tx:Executor,id?:string):Promise<PublicMeasurements>{
  const {mode,revision,settings}=await configuration(tx)
  const end=mode==="demo"?demoEnd:slotOf(Date.now())
  const line=settings.lines[0].id
  // Only active services and visible model routes can own public history.
  // Do not build the model catalog, report scores or directory metadata here.
  const filter=id?" WHERE active=1 AND service_id=?":" WHERE active=1"
  const args=id?[id]:[]
  const sites=await tx.rows<{service_id:string,simulated:number|string|null}>(
    "SELECT service_id,JSON_EXTRACT(profile,'$.simulated') AS simulated FROM services"+filter,args)
  const services=new Map<string,{id:string,simulated:boolean,groups:GroupRecord[]}>()
  for(const site of sites){
    const simulated=Number(site.simulated)===1||site.simulated==="true"
    if(simulated&&mode==="live")continue
    services.set(site.service_id,{id:site.service_id,simulated,groups:[]})
  }
  if(id&&!services.has(id))throw new AppError(404,"未找到服务商")
  const groups=await tx.rows<{service_id:string,profile:string}>(
    "SELECT service_id,profile FROM service_groups"+(id?" WHERE service_id=?":""),args)
  for(const row of groups){
    const service=services.get(row.service_id)
    if(!service)continue
    const group=JSON.parse(row.profile) as GroupRecord
    if(!group.hidden)service.groups.push(group)
  }
  const visible=[...services.values()]
  const measurements=await snapshotMeasurements(tx,visible,line,end)
  const currentWeb=mode==="live"?await currentWebsiteReadings(tx,visible,line,end):{}
  return {revision,end:displayTime(end),measurements,currentWeb}
}

export async function publicServiceDetail(tx:Executor,id:string):Promise<ServiceRecord|undefined>{
  const {mode}=await configuration(tx)
  const models=await getModels(tx)
  const [service]=(await getServices(tx,false,id)).map(item=>publicService(item,models))
  if(!service)return undefined
  if(mode==="live"&&service.simulated)return undefined
  await projectDirectoryMetadata(tx,[service])
  return service
}
