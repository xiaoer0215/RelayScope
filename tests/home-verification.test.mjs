import assert from "node:assert/strict"
import {randomUUID} from "node:crypto"
import dns from "node:dns/promises"
import {EventEmitter} from "node:events"
import https from "node:https"
import {syncBuiltinESMExports} from "node:module"
import test from "node:test"
import {setTimeout as delay} from "node:timers/promises"
import {authSettings} from "../server/auth-settings.ts"
import {initialConfig,homeVerificationLimit} from "../src/config.ts"
import {homeVerification} from "../src/verification-plan.ts"
import {admin,browser,instance,member,random} from "./support.mjs"

function submission(plan,address="https://probe.example/v1/chat/completions"){
  const {alias,protocol,suiteNumber,bankId,requestLimit}=homeVerification(plan,address).options
  return {model:plan.model,address,token:random(),alias,protocol,suiteNumber,bankId,requestLimit,progressId:randomUUID()}
}

test("首页只展示勾选型号，热门型号按独立设置置顶排序并兼容旧配置与客户端",async t=>{
  const {app,db}=await instance(t,"live","home_plans")
  const {homeVerificationModels:defaults,homeVerificationPopularModels:_popular,...legacy}=initialConfig.branding
  await db.run("UPDATE app_config SET settings=? WHERE config_id=1",[JSON.stringify({...initialConfig,branding:legacy})])
  const ops=await admin(app),user=(await browser(app)).request
  const start=await user("verification/home-plans")
  assert.ok(start.length>=2)
  assert.deepEqual(start.map(p=>p.model),defaults)
  assert.ok(start.every(p=>p.numeric.samples>0&&!p.detectors&&!p.aliases&&!p.numeric.referenceIds))
  await user("ops/branding/verification-models",undefined,401)
  const staff=await member(app,"HomeEditor")
  const id=(await staff("account")).member.id
  await ops("ops/access",{id,role:"admin",permissions:["grants"]})
  await staff("account/operator",{})
  await staff("ops/branding/verification-models",undefined,403)
  await ops("ops/access",{id,role:"admin",permissions:["branding"]})
  await staff("account/operator",{})
  const dashboard=await staff("ops/dashboard")
  assert.deepEqual(dashboard.suites,[])
  assert.deepEqual(dashboard.settings.branding.homeVerificationModels,defaults)
  const available=await staff("ops/branding/verification-models")
  const other=available.find(model=>!defaults.includes(model))
  assert.ok(other)
  for(const value of [null,{},["no spaces"],[other,other],Array.from({length:homeVerificationLimit+1},(_,i)=>"m"+i)]){
    await staff("ops/branding",{...legacy,homeVerificationModels:value},400)
  }
  await staff("ops/branding",{...legacy,homeVerificationModels:["unknown-model"]},409)
  const selected=[other,defaults[1],defaults[0]]
  await staff("ops/branding",{...legacy,homeVerificationModels:selected,homeVerificationPopularModels:[defaults[1],other]})
  let plans=await user("verification/home-plans")
  assert.deepEqual(plans.map(item=>item.model),[defaults[1],other,defaults[0]])
  assert.deepEqual(plans.map(item=>item.popular),[true,true,false])
  const sorted=await staff("ops/branding",{...legacy,revision:(await staff("ops/dashboard")).settings.branding.revision,
    homeVerificationModels:selected,homeVerificationPopularModels:[other,defaults[1]]})
  plans=await user("verification/home-plans")
  assert.deepEqual(plans.map(item=>item.model),[other,defaults[1],defaults[0]])
  assert.deepEqual(plans.map(item=>item.popular),[true,true,false])
  await staff("ops/branding",{...legacy,revision:sorted.revision,homeVerificationModels:selected,
    homeVerificationPopularModels:[other,"unknown-model"]},400)
  const {homeVerificationPopularModels:_ignored,...oldClient}=sorted
  const afterLegacyEdit=await staff("ops/branding",{...oldClient,homeVerificationModels:[other,defaults[0]],footerNote:"简体 · 繁體 · 𠮷"})
  assert.deepEqual(afterLegacyEdit.homeVerificationModels,[other,defaults[0]])
  assert.deepEqual(afterLegacyEdit.homeVerificationPopularModels,[other])
  plans=await user("verification/home-plans")
  assert.deepEqual(plans.map(item=>item.model),[other,defaults[0]])
  assert.deepEqual(plans.map(item=>item.popular),[true,false])
  assert.deepEqual((await user("catalog/summary?format=compact")).settings.branding.homeVerificationModels,[other,defaults[0]])
  const [{suite}]=await ops("ops/suites/"+other)
  await ops("ops/suites",{...suite,enabled:false})
  assert.deepEqual((await user("verification/home-plans")).map(item=>item.model),[defaults[0]])
  assert.ok(!(await staff("ops/branding/verification-models")).includes(other))
  const cleared=await staff("ops/branding",{...afterLegacyEdit,homeVerificationModels:[],homeVerificationPopularModels:[]})
  assert.deepEqual(await user("verification/home-plans"),[])
  assert.ok((await user("verification/plans?withDefaults=1")).plans.length>defaults.length)
  await staff("ops/branding",{...cleared,homeVerificationModels:[other]},409)
  await staff("ops/branding",{...cleared,homeVerificationModels:[defaults[0]],hiddenPages:["verify"]})
  await user("verification/home-plans",undefined,404)
  await user("verification/home-jobs",submission(start[0]),404)
})

test("首页提交强制执行最新型号、官方请求名、方案、预算与人机验证，不向上游发送失效请求",async t=>{
  const {app,db,env}=await instance(t,"live","home_guard",{PUBLIC_ORIGIN:"https://portal.example"})
  const ops=await admin(app),user=(await browser(app)).request
  const [plan,second]=await user("verification/home-plans")
  const input=submission(plan)
  const transport=t.mock.method(https,"request",()=>{throw Error("No upstream call expected")})
  const dnsLookup=t.mock.method(dns,"lookup",()=>{throw Error("No DNS lookup expected")})
  syncBuiltinESMExports()
  t.after(()=>{t.mock.restoreAll();syncBuiltinESMExports()})
  const saved=await ops("ops/branding",{...(await ops("ops/dashboard")).settings.branding,homeVerificationModels:[plan.model]})
  await user("verification/home-jobs",submission(second),409)
  await user("verification/home-jobs",{...input,alias:second.alias},409)
  await user("verification/home-jobs",{...input,suiteNumber:input.suiteNumber+1},409)
  await user("verification/home-jobs",{...input,bankId:"retired"},409)
  await user("verification/home-jobs",{...input,requestLimit:1},409)
  await user("verification/home-jobs",{...input,preset:"deep"},400)
  await ops("ops/branding",{...saved,homeVerificationModels:[]})
  const other=(await browser(app)).request
  const source={"x-forwarded-for":"203.0.113.23"}
  await other("verification/home-jobs",input,409,source)
  const auth=await authSettings(db,env)
  auth.turnstile={enabled:true,siteKey:"test-site",secret:random(),actions:["verify"]}
  await ops("ops/auth",auth)
  const blocked=await other("verification/home-jobs",input,403,source)
  assert.match(blocked.error,/人机验证/)
  assert.equal(transport.mock.callCount(),0)
  assert.equal(dnsLookup.mock.callCount(),0)
  assert.deepEqual(await db.rows("SELECT run_id FROM private_runs"),[])
})

test("首页快速验真用选定模型完成任务并生成报告，跳过上游型号发现及能力题，隔离会话",async t=>{
  const {app,db}=await instance(t,"live","home_job")
  const user=(await browser(app)).request,other=(await browser(app)).request
  const [plan]=await user("verification/home-plans")
  const input=submission(plan)
  const paths=[],models=[]
  t.mock.method(dns,"lookup",async()=>({address:"93.184.216.34",family:4}))
  t.mock.method(https,"request",(opts,receive)=>{
    const req=new EventEmitter()
    req.end=body=>{
      const payload=JSON.parse(body)
      paths.push(opts.path)
      models.push(payload.model)
      assert.equal(opts.servername,"probe.example")
      assert.equal(opts.headers.Authorization,"Bearer "+input.token)
      assert.ok(!body.includes(input.token))
      const n=paths.length
      const text=JSON.stringify(payload.messages).includes("355")?Array.from({length:320},(_,i)=>(i*31+i*i*17+n*53+(i%7)*n*11)%355+1).join(", "):"OK"
      queueMicrotask(()=>{
        const stream=new EventEmitter()
        stream.statusCode=200
        receive(stream)
        stream.emit("data",Buffer.from("data: "+JSON.stringify({model:payload.model,choices:[{delta:{content:text},finish_reason:"stop"}],usage:{prompt_tokens:4,completion_tokens:8,total_tokens:12}})+"\n\ndata: [DONE]\n\n"))
        stream.emit("end")
      })
    }
    return req
  })
  syncBuiltinESMExports()
  t.after(()=>{t.mock.restoreAll();syncBuiltinESMExports()})
  const launched=await user("verification/home-jobs",input)
  assert.equal(launched.id,input.progressId)
  const path="verification/jobs/"+launched.id
  await other(path,undefined,404)
  let job=launched
  for(let i=0;i<120&&!job.progress.finishedAt;i++){
    await delay(100)
    job=await user(path)
  }
  assert.equal(job.progress.status,"completed",job.error)
  assert.ok(job.reportId)
  assert.ok(paths.length>0&&paths.length<=input.requestLimit)
  assert.deepEqual([...new Set(paths)],["/v1/chat/completions"])
  assert.deepEqual([...new Set(models)],[plan.alias])
  const report=await other("verification/"+job.reportId)
  assert.equal(report.published,true)
  assert.equal(report.model,plan.model)
  assert.equal(report.evidence.numeric.bankId,plan.numeric.bankId)
  assert.equal(report.evidence.tasks?.length??0,0)
  assert.ok(!JSON.stringify([job,report,await db.rows("SELECT brief,report FROM private_runs")]).includes(input.token))
})
