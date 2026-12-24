import test from "node:test"
import assert from "node:assert/strict"
import {admin,browser,instance} from "./support.mjs"
import {saveService,slotOf} from "../server/repository.ts"
import {writeSample} from "../server/probe/service.ts"
import {slotMs} from "../src/sample-series.ts"

const group={id:"standard",name:"标准分组",protocol:"openai",ratio:1,use:"API",modelIds:["gpt","mini"],rpm:null,concurrency:null}
const service={id:"fixture",revision:0,active:true,name:"模拟服务",domain:"lab.example",access:"https://api.lab.example",
  area:"未提供",registration:"邮件",color:"#112233",notice:"测试",summary:"测试",intro:"测试",topics:["综合接入"],
  groups:[group,{...group,id:"second"},{...group,id:"hidden",hidden:true}]}
const scope={service:service.id,group:group.id,model:"gpt",line:"main"}
const link=(slot,change={})=>"verification/probe-report?"+new URLSearchParams({...scope,slot,...change})
const sample=(time,probe)=>({...scope,time,target:"api",code:200,nonempty:true,probe})
async function insertReport(tx,id,time,{published=1,quick=false,origin="supplier",...change}={}){
  const {service,group,model,line}={...scope,...change}
  await tx.run("INSERT INTO model_checks(run_id,service_id,group_id,model_id,line_id,tested_at,is_published,origin,evidence) VALUES(?,?,?,?,?,?,?,?,?)",
    [id,service,group,model,line,time,published,origin,JSON.stringify({kind:quick?"quick":"full",private:"never-return-this-evidence"})])
  await tx.run("INSERT INTO report_scores(run_id,suite_num,version_label,verdict,score,ability,assessment) VALUES(?,1,'Fixture','consistent',90,90,'{}')",[id])
}

test("单次连通报告优先匹配同轮身份验真，单独标识快测，历史与最新采样不会互认",async t=>{
  const {app,db}=await instance(t,"live","probe_reports")
  const {request}=await browser(app)
  const slot=slotOf(Date.now())-5*slotMs,startedAt=slot+slotMs+100
  await db.transaction(async tx=>{
    await saveService(tx,service,"QA")
    // A delayed worker can start in the next slot. The explicit reference survives
    // even after the schedule has moved to another run.
    await insertReport(tx,"first",startedAt)
    await writeSample(tx,sample(slot,{source:"merchant",reportId:"first",startedAt}))
    await writeSample(tx,sample(slot-slotMs,{source:"collector"}))
    await insertReport(tx,"current",startedAt+1)
    assert.equal(await writeSample(tx,sample(slot,{source:"operator",reportId:"current",startedAt:startedAt+1})),false)
    for(let i=0;i<12;i++)await insertReport(tx,"quick-"+i,startedAt+10+i,{quick:true})
    await writeSample(tx,sample(slot+slotMs,{source:"operator",reportId:"quick-0",startedAt:startedAt+10}))
  })
  const current={id:"current",testedAt:startedAt+1,sameRun:false}
  assert.deepEqual(await request(link(slot)),{source:"merchant",identity:{id:"first",testedAt:startedAt,sameRun:true}})
  assert.deepEqual(await request(link(slot-slotMs)),{source:"collector",identity:current})
  assert.deepEqual(await request(link(slot+slotMs)),{source:"operator",identity:current})
  await db.run("UPDATE model_checks SET is_published=0 WHERE run_id='first'")
  assert.deepEqual(await request(link(slot)),{source:"merchant",identity:current})
  await db.run("UPDATE model_checks SET is_published=0 WHERE run_id='current'")
  assert.deepEqual(await request(link(slot+slotMs)),{source:"operator",quick:{id:"quick-0",testedAt:startedAt+10,sameRun:true}})
  assert.deepEqual(await request(link(slot)),{source:"merchant",quick:{id:"quick-11",testedAt:startedAt+21,sameRun:false}})
  const catalog=await request("catalog")
  assert.doesNotMatch(JSON.stringify(catalog.measurements),/reportId|merchant|operator|quick-|startedAt|first/)
  assert.ok(!catalog.checks.some(item=>["first","current"].includes(item.id)))
})

test("旧采样仅在公开报告、授权范围、最近运行与时段全部吻合时标记同轮",async t=>{
  const {app,db,env}=await instance(t,"live","probe_legacy")
  const {request}=await browser(app)
  const slot=slotOf(Date.now())-2*slotMs,startedAt=slot+125000
  await db.transaction(async tx=>{
    await saveService(tx,service,"QA")
    await insertReport(tx,"legacy",startedAt)
    await writeSample(tx,sample(slot))
    await tx.run("INSERT INTO supplier_consent(grant_id,expires_at,service_id,group_id,model_id,line_id,base_url,protocol_name,model_alias,created_at,agreed_at,summary) VALUES('consent',1,?,'standard','gpt','main',?,'openai','gpt-5.2',1,2,'')",[service.id,service.access])
    await tx.run("INSERT INTO probe_schedule(grant_id,source_name,repeat_suite,has_website,report_id,last_run) VALUES('consent','merchant',0,0,'legacy',?)",[startedAt])
  })
  const identity={id:"legacy",testedAt:startedAt,sameRun:true}
  assert.deepEqual(await request(link(slot)),{source:"merchant",identity})
  await db.run("UPDATE probe_schedule SET last_run=last_run+1")
  assert.deepEqual(await request(link(slot)),{identity:{...identity,sameRun:false}})
  await db.run("UPDATE probe_schedule SET last_run=last_run-1")
  await db.run("UPDATE supplier_consent SET group_id='second'")
  assert.deepEqual(await request(link(slot)),{identity:{...identity,sameRun:false}})
  const headers={authorization:"Bearer "+env.COLLECTOR_SECRET}
  assert.equal((await request("ingest/samples",[sample(slot)],200,headers)).inserted,0)
  assert.equal((await request("ingest/samples",[sample(slot-slotMs)],200,headers)).inserted,1)
  assert.deepEqual(await request(link(slot-slotMs)),{source:"collector",identity:{...identity,sameRun:false}})
  await request("ingest/samples",[sample(slot-slotMs,{source:"merchant",reportId:"legacy",startedAt})],400,headers)
})

test("连通报告排除私有、撤下、演示、跨组及已重置的记录，停用页面或线路返回 404",async t=>{
  const {app,db}=await instance(t,"live","probe_access")
  const ops=await admin(app)
  const {request}=await browser(app)
  const slot=slotOf(Date.now())-2*slotMs,startedAt=slot+123000
  await db.transaction(async tx=>{
    await saveService(tx,service,"QA")
    await saveService(tx,{...service,id:"other",domain:"other.example",access:"https://api.other.example"},"QA")
    await writeSample(tx,sample(slot,{source:"supplier",reportId:"hidden-id",startedAt}))
    for(const [id,change] of [["other-id",{service:"other"}],["hidden-id",{published:0}],["user-id",{origin:"user"}],
      ["private-id",{}],["custom-id",{}],["demo-id",{origin:"demo"}],["group-id",{group:"second"}],["model-id",{model:"mini"}],["line-id",{line:"retired"}]])
      await insertReport(tx,id,startedAt,change)
    await tx.run("INSERT INTO user_checks(run_id,viewer_hash) VALUES('private-id','private')")
    await tx.run("INSERT INTO private_runs(run_id,viewer_hash,model_id,tested_at,brief,report) VALUES('custom-id','private','gpt',?,'{}','{}')",[startedAt])
  })
  assert.deepEqual(await request(link(slot)),{source:"supplier"})
  await insertReport(db,"public-id",startedAt,{origin:"collector"})
  assert.deepEqual(await request(link(slot)),{source:"supplier",identity:{id:"public-id",testedAt:startedAt,sameRun:false}})
  await db.run("INSERT INTO target_history(service_id,group_id,model_id,valid_from) VALUES(?,'standard','gpt',?)",[service.id,startedAt+1])
  assert.deepEqual(await request(link(slot)),{})
  for(const change of [{line:"retired"},{group:"hidden"},{group:"missing"},{model:"sonnet"}])await request(link(slot,change),undefined,404)
  await request(link(slot+1),undefined,400)
  await request(link(slot,{extra:"x"}),undefined,400)
  await db.run("UPDATE services SET active=0 WHERE service_id=?",[service.id])
  await request(link(slot),undefined,404)
  await db.run("UPDATE services SET active=1 WHERE service_id=?",[service.id])
  let branding=(await ops("ops/dashboard")).settings.branding
  for(const key of ["verify","reports"]){
    branding=await ops("ops/branding",{...branding,hiddenPages:[key]})
    await request(link(slot),undefined,404)
  }
})
