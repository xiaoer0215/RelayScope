import assert from "node:assert/strict"
import {randomUUID} from "node:crypto"
import dns from "node:dns/promises"
import {EventEmitter} from "node:events"
import https from "node:https"
import {syncBuiltinESMExports} from "node:module"
import test from "node:test"
import {openDatabase} from "../server/database.ts"
import {lookupGrant,unseal} from "../server/probe/consent.ts"
import {executeGrant} from "../server/probe/worker.ts"
import {migrate} from "../server/schema.ts"
import {defaultSuite} from "../server/suites.ts"
import {models} from "../src/data.ts"
import {scheduledPlan} from "../src/verification-plan.ts"
import {admin,browser,instance,member,random} from "./support.mjs"

const site={name:"探测方案",id:"grant-site",domain:"lab.example",access:"https://api.lab.example",revision:0,active:true,summary:"测试",
  topics:["综合接入"],intro:"示例",color:"#445566",notice:"测试",area:"未提供",registration:"邮件",groups:[
    {id:"g1",name:"测试",use:"测试",ratio:1,protocol:"openai",modelIds:["gpt","mini"],rpm:null,concurrency:null}]}
const scope={service:site.id,group:"g1",model:"gpt",line:"main"}
const model=models.find(row=>row.id===scope.model)
const plan=defaultSuite(model)

function provider(t,token,beforeReply){
  const calls=[]
  t.mock.method(dns,"lookup",async()=>({address:"93.184.216.34",family:4}))
  t.mock.method(https,"request",(options,receive)=>{
    const req=new EventEmitter()
    req.end=body=>{
      assert.equal(options.servername,"api.lab.example")
      assert.ok(options.headers.Authorization==="Bearer "+token)
      const {messages}=JSON.parse(body)
      const prompt=messages.at(-1).content
      calls.push(typeof prompt==="string"&&prompt.startsWith("Remember the reference code"))
      const stream=Object.assign(new EventEmitter(),{statusCode:200,destroy(){}})
      queueMicrotask(async()=>{
        await beforeReply()
        receive(stream)
        for(const row of [
          {choices:[{delta:{content:"A"},finish_reason:"stop"}],model:model.alias},
          {usage:{completion_tokens:1,prompt_tokens:1200,total_tokens:1201,prompt_tokens_details:{cached_tokens:512}},choices:[]}
        ])stream.emit("data",Buffer.from("data: "+JSON.stringify(row)+"\n\n"))
        stream.emit("data",Buffer.from("data: [DONE]\n\n"))
        stream.emit("end")
      })
    }
    return req
  })
  syncBuiltinESMExports()
  t.after(()=>{t.mock.restoreAll();syncBuiltinESMExports()})
  return calls
}

test("旧调度记录迁移后仍按原型号方案，重复升级保留已选预设",async t=>{
  const db=await openDatabase({DB_CLIENT:"sqlite",SQLITE_PATH:":memory:"})
  t.after(()=>db.close())
  await db.run("CREATE TABLE schema_log(version_num INTEGER PRIMARY KEY,created_at BIGINT NOT NULL)")
  await db.run("INSERT INTO schema_log VALUES(44,1)")
  await db.run("CREATE TABLE probe_schedule(grant_id VARCHAR(50) PRIMARY KEY,repeat_suite INTEGER,last_run BIGINT,report_id VARCHAR(70))")
  await db.run("INSERT INTO probe_schedule VALUES('existing',0,123,'report')")
  await migrate(db)
  const [before]=await db.rows("SELECT * FROM probe_schedule")
  assert.deepEqual({...before},{grant_id:"existing",repeat_suite:0,last_run:123,report_id:"report",preset_name:"model"})
  await db.run("UPDATE probe_schedule SET preset_name='quick'")
  await db.run("DELETE FROM schema_log WHERE version_num>=45")
  await migrate(db)
  await migrate(db)
  assert.equal((await db.rows("SELECT preset_name FROM probe_schedule"))[0].preset_name,"quick")
})

test("仅开放协议和检测器支持的方案，63 次上限包含连通请求，自定义题库也受限",()=>{
  const estimate=(suite,preset,protocol="openai")=>scheduledPlan(suite,model.alias,protocol,true,preset)
  const disabled=id=>({...plan,detectors:plan.detectors.map(d=>d.id===id?{...d,enabled:false}:d)})
  assert.match(estimate(plan,"deep","google").reason,/缓存/)
  assert.match(estimate({...plan,enabled:false},"quick").reason,/暂停/)
  assert.match(estimate(disabled("ability"),"standard").reason,/能力/)
  assert.equal(estimate(disabled("ability"),"fast").allowed,true)
  assert.match(estimate(disabled("numeric"),"fast").reason,/指纹/)
  assert.equal(estimate(disabled("numeric"),"quick").total,4)
  const custom={...plan,taskEngine:"custom",tasks:[...plan.tasks,...plan.tasks].slice(0,9)}
  assert.equal(estimate(custom,"deep").total,63)
  assert.equal(estimate(custom,"deep").allowed,true)
  assert.equal(estimate({...custom,tasks:[...custom.tasks,plan.tasks[0]]},"deep").allowed,false)
})

test("已认证站长无需额外部署开关，方案与保存均支持本站和 www 别名并拒绝未许可的跨站目标",async t=>{
  const {app,db}=await instance(t,"live","grant_preview",{PROBE_ORIGINS:"https://EXPLICIT.example:443/",PROBE_MERCHANT_TARGETS:"0",PROBE_LINE:""})
  const ops=await admin(app),owner=await member(app,"GrantOwner1"),other=await member(app,"OtherOwner1")
  const ownerId=(await owner("account")).member.id
  for(const [id,domain,destination,permitted] of [
    ["same","www.same.example","https://www.same.example",true],
    ["alias","www.alias.example","https://alias.example",true],
    ["sub","sub.example","https://api.sub.example/v1",true],
    ["listed","domain.example","https://explicit.example",true],
    ["sibling","tenant.group.example","https://other.group.example",false],
    ["lookalike","scope.example","https://unrelatedscope.example",false]
  ]){
    await ops("ops/service",{...site,id,name:id,domain,access:destination})
    const claim=randomUUID()
    await db.run("INSERT INTO service_claims(claim_id,member_id,service_id,domain,proof,stage,created_at,verified_at,updated_at,note) VALUES(?,?,?,?,'verified','approved',1,1,1,'')",[claim,ownerId,id,domain])
    await db.run("INSERT INTO service_owners(service_id,member_id,claim_id,domain,verified_at) VALUES(?,?,?,?,1)",[id,ownerId,claim,domain])
    const {probeLine}=await owner("account/site-groups?service="+id)
    assert.equal(probeLine,scope.line)
    const target={...scope,service:id,line:probeLine}
    const plans="/grants/plans?"+new URLSearchParams(target)
    await other("account"+plans,undefined,403)
    await ops("ops"+plans,undefined,id==="listed"?200:409)
    const preview=await owner("account"+plans,undefined,permitted?200:409)
    const result=await owner("account/grants",{...target,token:random(),destination,confirmed:true,suiteEnabled:true,preset:"fast"},permitted?200:409)
    if(permitted){
      assert.equal(preview.plans.find(p=>p.preset==="fast").allowed,true)
      assert.ok(result.id)
    }else{
      assert.match(preview.error,/授权范围/)
      assert.equal(preview.error,result.error)
    }
  }
  assert.equal((await db.rows("SELECT grant_id FROM supplier_consent")).length,4)
})

test("站长保存后可发起首次探测，手动和定时共用间隔，失去归属后不再执行",async t=>{
  const {app,db,env}=await instance(t,"live","grant_start",{PROBE_ORIGINS:"",PROBE_OPERATOR_TARGETS:"0"})
  const ops=await admin(app),owner=await member(app,"StartOwner1"),other=await member(app,"StartOther1")
  const {request:guest}=await browser(app)
  const token=random(),calls=provider(t,token,()=>{})
  await ops("ops/service",site)
  const input={...scope,token,destination:site.access,confirmed:true,suiteEnabled:true,repeatSuite:true,preset:"quick"}
  await owner("account/grants",input,403)
  const ownerId=(await owner("account")).member.id,claim=randomUUID()
  await db.run("INSERT INTO service_claims(claim_id,member_id,service_id,domain,proof,stage,created_at,verified_at,updated_at,note) VALUES(?,?,?,?,'verified','approved',1,1,1,'')",[claim,ownerId,site.id,site.domain])
  await db.run("INSERT INTO service_owners(service_id,member_id,claim_id,domain,verified_at) VALUES(?,?,?,?,1)",[site.id,ownerId,claim,site.domain])
  await owner("account/grants",{...input,preset:"connect"},400)
  const {id,worker}=await owner("account/grants",input)
  assert.equal(worker,false)
  const run="account/grants/run"
  await guest(run,{id},401)
  await other(run,{id},403)
  await owner(run,{id,service:site.id},400)
  assert.equal(calls.length,0)
  const result=await owner(run,{id})
  assert.ok(result.check)
  assert.equal(calls.length,4)
  await owner(run,{id},409)
  await assert.rejects(executeGrant(db,env,id),/最多一次/)
  const [saved]=await owner("account/grants")
  assert.equal(saved.reportId,result.check)
  assert.equal(saved.preset,"quick")
  const due=saved.nextRun
  t.mock.method(Date,"now",()=>due)
  await db.run("UPDATE service_owners SET verified_at=? WHERE service_id=?",[saved.createdAt+1,site.id])
  await owner(run,{id},403)
  await assert.rejects(executeGrant(db,env,id),/自己授权/)
  await db.run("UPDATE service_owners SET verified_at=1 WHERE service_id=?",[site.id])
  await owner("account/revoke-grant",{id})
  await owner(run,{id},404)
  assert.equal(calls.length,4)
})

test("站长与后台只管理各自的授权，五种定时方案按预算执行，改方案不提前调度或覆盖原报告",async t=>{
  const {app,db,env}=await instance(t,"live","grant_presets")
  const ops=await admin(app),owner=await member(app,"PlanOwner1"),other=await member(app,"OtherUser1")
  const {request:visitor}=await browser(app)
  await ops("ops/service",site)
  await ops("ops/probe-policy",{hours:1,revision:1})
  const ownerId=(await owner("account")).member.id,claim=randomUUID()
  await db.run("INSERT INTO service_claims(claim_id,member_id,service_id,domain,proof,stage,created_at,verified_at,updated_at,note) VALUES(?,?,?,?,'verified','approved',1,1,1,'')",[claim,ownerId,site.id,site.domain])
  await db.run("INSERT INTO service_owners(service_id,member_id,claim_id,domain,verified_at) VALUES(?,?,?,?,1)",[site.id,ownerId,claim,site.domain])
  let beforeReply
  const token=random(),calls=provider(t,token,()=>beforeReply?.())
  const plans="/grants/plans?"+new URLSearchParams(scope)
  await visitor("ops"+plans,undefined,401)
  await other("account"+plans,undefined,403)
  const preview=await ops("ops"+plans)
  assert.deepEqual(await owner("account"+plans),preview)
  assert.deepEqual(preview.plans.map(p=>[p.preset,p.total,p.allowed]),[
    ["model",57,true],["fast",42,true],["standard",51,true],["deep",57,true],["quick",4,true]
  ])
  const input={...scope,token,destination:site.access,suiteEnabled:true,confirmed:true,preset:"fast"}
  await ops("ops/grants",{...input,preset:"unknown"},400)
  await ops("ops/grants",{...input,suiteEnabled:false},400)
  const {id}=await ops("ops/grants",input)
  const read=()=>lookupGrant(db,"s.grant_id=?",[id])
  await owner("account/grants/run",{id},403)
  const change={id,tokenRevision:1,preset:"deep",confirmed:true}
  await owner("account/grants/preset",change,403)
  await ops("ops/grants/preset",{...change,confirmed:false},400)
  await ops("ops/grants/preset",{...change,repeatSuite:false},400)
  assert.equal(calls.length,0)
  let now=Date.now()+100
  t.mock.method(Date,"now",()=>now)
  for(const preset of ["fast","standard","deep","quick","model"]){
    const before=await read()
    if(preset!==before.preset){
      const update={...change,preset,tokenRevision:before.tokenRevision}
      assert.deepEqual(await ops("ops/grants/preset",update),{id,preset,tokenRevision:before.tokenRevision+1})
      assert.deepEqual(await read(),{...before,preset,tokenRevision:before.tokenRevision+1})
      await ops("ops/grants/preset",update,409)
    }
    const start=calls.length
    const result=await executeGrant(db,env,id)
    assert.ok(result.check,result.summary)
    const report=await visitor("verification/"+result.check)
    const e=report.evidence
    assert.equal(calls.length-start,e.requestCount+1,preset)
    assert.ok(calls.length-start<=preview.plans.find(row=>row.preset===preset).total)
    assert.equal(e.taskResults.length,preset==="fast"?0:preset==="quick"?3:9)
    assert.equal(e.kind,preset==="model"?undefined:preset==="quick"?"quick":"full")
    assert.equal(report.kind,e.kind)
    assert.equal(e.preset,["fast","standard","deep"].includes(preset)?preset:undefined)
    assert.equal(!!e.injection,preset!=="quick")
    assert.equal(!!e.toolCheck,preset!=="quick")
    assert.equal(!!e.numeric,preset!=="quick")
    assert.equal(!!e.vision,["standard","deep","model"].includes(preset))
    assert.equal(!!e.cache,["deep","model"].includes(preset))
    assert.equal(!!e.conversation,preset==="deep")
    assert.equal(calls.slice(start).some(Boolean),preset==="deep")
    if(preset==="deep")assert.equal(e.cache.requests,6)
    if(preset==="quick"){
      assert.equal(report.scoreKind,"ability")
      assert.equal(report.verdict,"insufficient")
      assert.equal(e.requestCount,3)
    }
    now+=3600000
  }

  const ownerGrant=await owner("account/grants",{...input,model:"mini",repeatSuite:false,preset:"quick"})
  const edit={...change,id:ownerGrant.id,preset:"fast"}
  await ops("ops/grants/preset",edit,403)
  await other("account/grants/preset",edit,403)
  const [original]=await owner("account/grants")
  assert.equal(original.preset,"quick")
  if(db.driver==="sqlite"){
    const encrypted=()=>db.rows("SELECT ciphertext,token_revision FROM supplier_consent WHERE grant_id=?",[edit.id])
    const previous=await encrypted()
    await db.run("CREATE TRIGGER stop_preset BEFORE UPDATE OF preset_name ON probe_schedule BEGIN SELECT RAISE(ABORT,'fixture rollback'); END")
    try{await owner("account/grants/preset",edit,500)}finally{await db.run("DROP TRIGGER stop_preset")}
    assert.deepEqual(await encrypted(),previous)
    assert.deepEqual((await owner("account/grants"))[0],original)
  }
  const concurrent=await Promise.all([owner("account/grants/preset",edit,[200,409]),owner("account/grants/preset",edit,[200,409])])
  assert.equal(concurrent.filter(r=>r.error).length,1)
  const updated=concurrent.find(r=>r.id===edit.id)
  assert.equal(updated.tokenRevision,2)
  assert.deepEqual((await owner("account/grants"))[0],{...original,preset:"fast",tokenRevision:2})
  const [row]=await db.rows("SELECT ciphertext FROM supplier_consent WHERE grant_id=?",[edit.id])
  assert.throws(()=>unseal(row.ciphertext,original,env))
  const opened=unseal(row.ciphertext,{...original,preset:"fast"},env)
  try{assert.ok(opened.equals(Buffer.from(token)))}finally{opened.fill(0)}
  const ownerCheck=await executeGrant(db,env,edit.id)
  assert.equal((await visitor("verification/"+ownerCheck.check)).evidence.preset,"fast")
  const [daily]=await owner("account/grants")
  assert.equal(daily.nextSuite,daily.lastRun+86400000)
  assert.equal(daily.nextRun,daily.lastRun+3600000)
  await owner("account/grants/preset",{...edit,preset:"quick",tokenRevision:2})
  assert.deepEqual((await owner("account/grants"))[0],{...daily,preset:"quick",tokenRevision:3})
  await t.test("站长收窄授权后，只有重新确认每轮验真和所选方案才能开启，并保留历史与下次时间",async()=>{
    const start=calls.length
    const route="account/grants/preset",stop={id:edit.id,tokenRevision:3,confirmed:true,suiteEnabled:false}
    await owner(route,{...stop,preset:"model"},400)
    await owner(route,stop)
    const paused={...daily,suiteEnabled:false,repeatSuite:false,nextSuite:null,preset:"model",tokenRevision:4}
    assert.deepEqual((await owner("account/grants"))[0],paused)
    const startAgain={...stop,suiteEnabled:true,repeatSuite:true,preset:"quick",tokenRevision:4}
    await owner(route,{...startAgain,tokenRevision:3},409)
    await owner(route,{...startAgain,confirmed:false},400)
    await owner(route,{...startAgain,suiteEnabled:undefined},409)
    await owner(route,{...startAgain,repeatSuite:undefined},409)
    await owner(route,{...startAgain,repeatSuite:false},409)
    await owner(route,{...startAgain,preset:undefined},409)
    assert.deepEqual((await owner("account/grants"))[0],paused)
    if(db.driver==="sqlite"){
      await db.run("CREATE TRIGGER stop_upgrade BEFORE UPDATE ON probe_schedule BEGIN SELECT RAISE(ABORT,'fixture rollback'); END")
      try{await owner(route,startAgain,500)}finally{await db.run("DROP TRIGGER stop_upgrade")}
      assert.deepEqual((await owner("account/grants"))[0],paused)
    }
    await owner(route,startAgain)
    const revised={...daily,preset:"quick",repeatSuite:true,nextSuite:daily.nextRun,tokenRevision:5}
    assert.deepEqual((await owner("account/grants"))[0],revised)
    assert.equal(calls.length,start)
    const changes=await db.rows("SELECT actor,summary FROM audit_events WHERE resource=? AND operation='调整自动验真方案'",[edit.id])
    assert.equal(changes.length,4)
    assert.ok(changes.every(row=>row.actor==="PlanOwner1"))
    assert.ok(changes.some(row=>row.summary==="仅连通探测 → 能力快测（每轮）"))
    now=daily.nextRun
    const result=await executeGrant(db,env,edit.id)
    assert.equal((await visitor("verification/"+result.check)).evidence.kind,"quick")
    assert.equal(calls.length,start+4)
    assert.equal((await owner("account/grants"))[0].nextSuite,now+3600000)
  })
  await owner("account/revoke-grant",{id:edit.id})
  await owner("account/grants/preset",edit,404)
  await t.test("后台可重新授权仅连通令牌，关闭验真后仍能按时连通且不会追加模型请求",async()=>{
    const {id}=await ops("ops/grants",{...input,model:"mini",preset:undefined,suiteEnabled:false})
    const read=()=>lookupGrant(db,"s.grant_id=?",[id])
    const route="ops/grants/preset",start=calls.length,original=await read()
    await ops(route,{...change,id},409)
    const enable={...change,id,suiteEnabled:true,repeatSuite:true,preset:"model"}
    await owner("account/grants/preset",enable,403)
    await ops(route,enable)
    assert.deepEqual(await read(),{...original,suiteEnabled:true,repeatSuite:true,nextSuite:original.nextRun,tokenRevision:2})
    await ops(route,{id,tokenRevision:2,confirmed:true,suiteEnabled:false})
    assert.deepEqual(await read(),{...original,tokenRevision:3})
    assert.equal(calls.length,start)
    const started=Promise.withResolvers(),finish=Promise.withResolvers()
    beforeReply=()=>{started.resolve();return finish.promise}
    const active=executeGrant(db,env,id)
    try{
      await Promise.race([started.promise,active.then(()=>assert.fail("未发起连通探测"))])
      await ops(route,{...enable,tokenRevision:3},409)
      assert.equal((await read()).tokenRevision,3)
    }finally{
      beforeReply=undefined
      finish.resolve()
      assert.equal((await active).check,null)
    }
    assert.equal(calls.length,start+1)
    await ops("ops/revoke",{id})
  })

  const comparison=Array.from({length:6},(_,i)=>({prompt:"distinct "+i,target:"A",control:"B"}))
  const overBudget=await ops("ops/suites",{...plan,comparison,baseline:"qa-reference-1"})
  const revised=await ops("ops"+plans)
  const over=revised.plans.find(row=>row.preset==="model")
  assert.equal(over.allowed,false)
  assert.match(over.reason,/75 次请求.*63 次/)
  const before=await read()
  const start=calls.length
  const result=await executeGrant(db,env,id)
  assert.equal(result.check,null)
  assert.ok(result.summary.includes(over.reason))
  assert.equal((await read()).reportId,before.reportId)
  assert.equal(calls.length,start+1)
  await ops("ops/grants/preset",{...change,tokenRevision:before.tokenRevision},409)
  assert.equal((await read()).preset,"model")
  await ops("ops/revoke",{id})
  assert.equal((await ops("ops/grants",{...input,preset:"deep"},409)).error,over.reason)
  await t.test("自定义题库的深度取证在 63 次授权范围内完成，包含动态题与多轮缓存",async()=>{
    now+=3600000
    const tasks=Array.from({length:9},(_,i)=>({prompt:"Question "+i,expected:"A"}))
    await ops("ops/suites",{...plan,number:overBudget.number,taskEngine:"custom",tasks})
    const preview=(await ops("ops"+plans)).plans.find(row=>row.preset==="deep")
    assert.deepEqual(preview,{preset:"deep",total:63,allowed:true})
    const {id}=await ops("ops/grants",{...input,preset:"deep"})
    const start=calls.length
    const result=await executeGrant(db,env,id)
    assert.ok(result.check,result.summary)
    const {evidence}=await visitor("verification/"+result.check)
    assert.equal(evidence.taskResults.length,13)
    assert.equal(evidence.cache.requests,6)
    assert.ok(evidence.conversation)
    assert.equal(calls.length-start,evidence.requestCount+1)
    assert.ok(calls.length-start<=preview.total)
    await ops("ops/revoke",{id})
  })
  for(const source of ["supplier","legacy"]){
    const legacy=randomUUID()
    await db.run("INSERT INTO supplier_consent(grant_id,expires_at,service_id,group_id,model_id,line_id,base_url,protocol_name,model_alias,created_at,agreed_at,summary) VALUES(?,2,?,'g1','gpt','main',?,'openai',?,2,2,'')",[legacy,site.id,site.access,model.alias])
    await db.run("INSERT INTO grant_access(grant_id,revoke_hash,suite_enabled) VALUES(?,?,1)",[legacy,random()])
    await db.run("INSERT INTO probe_schedule(grant_id,source_name,repeat_suite,has_website) VALUES(?,?,0,0)",[legacy,source])
    await ops("ops/grants/preset",{...change,id:legacy,preset:"quick"},403)
    await owner("account/grants/preset",{...change,id:legacy,preset:"quick"},403)
    await ops("ops/revoke",{id:legacy})
  }
  const branding=(await ops("ops/dashboard")).settings.branding
  await ops("ops/branding",{...branding,hiddenPages:["account/probe"]})
  await owner("account"+plans,undefined,404)
  await owner("account/grants/preset",edit,404)
  assert.ok(!JSON.stringify(await ops("ops/probe-results")).includes(token))
})
