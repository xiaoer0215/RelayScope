import test from "node:test"
import assert from "node:assert/strict"
import {readFileSync} from "node:fs"
import {randomUUID} from "node:crypto"
import {EventEmitter} from "node:events"
import {syncBuiltinESMExports} from "node:module"
import dns from "node:dns/promises"
import https from "node:https"
import {admin,browser,instance,random} from "./support.mjs"
import {saveCheck} from "../server/repository.ts"

test("前台异步验真隔离会话、支持取消，完整报告使用冻结参考且旧基线退出当前排名",async t=>{
  const {app,db}=await instance(t,"live","numeric_jobs")
  const ops=await admin(app),{request:user}=await browser(app),{request:other}=await browser(app)
  await other("ops/fingerprints",undefined,401)
  const initial=await ops("ops/fingerprints")
  assert.equal(initial.references.length,91)
  const library=await other("verification/library")
  assert.equal(library.references.length,91)
  assert.equal(library.references.reduce((n,row)=>n+row.samples,0),4381)
  assert.equal(new Set(library.references.map(r=>r.family)).size,17)
  const opus=library.references.find(r=>r.id==="claude-opus-5.5")
  assert.equal(opus.samples,36)
  assert.equal(opus.numbers,10574)
  assert.deepEqual(Object.keys(library).sort(),["label","references","source","sourceCommit"])
  assert.deepEqual(Object.keys(opus).sort(),["family","familyName","id","label","numbers","samples"])
  assert.deepEqual(library.references.find(r=>r.id==="deepseek-v4.1-flash-1214").aliases,["deepseek-flash"])
  const original=initial.activeId
  const token=random(),started=Promise.withResolvers(),aborted=Promise.withResolvers()
  let calls=0,numeric=0,pause=true
  t.mock.method(dns,"lookup",async()=>({address:"93.184.216.34",family:4}))
  syncBuiltinESMExports()
  t.after(()=>{t.mock.restoreAll();syncBuiltinESMExports()})
  t.mock.method(https,"request",(opts,receive)=>{
    const req=new EventEmitter()
    let held=false
    opts.signal.addEventListener("abort",()=>{
      if(held){held=false;req.emit("error",new Error("private-"+token));aborted.resolve()}
    },{once:true})
    req.end=body=>{
      calls++
      const payload=JSON.parse(body)
      assert.equal(opts.servername,"probe.example")
      assert.equal(opts.path,"/v1/chat/completions")
      assert.equal(opts.headers.Authorization,"Bearer "+token)
      assert.ok(!body.includes(token))
      const prompt=payload.messages[0].content
      const sample=numeric++
      const text=prompt.includes("355")?Array.from({length:300},(_,i)=>(i*i*17+i*31+7+sample*53+(i%7)*sample*11)%355+1).join(", "):"OK"
      const respond=()=>{
        const stream=new EventEmitter();stream.statusCode=200;receive(stream)
        stream.emit("data",Buffer.from("data: "+JSON.stringify({model:payload.model,choices:[{delta:{content:text},finish_reason:"stop"}],usage:{prompt_tokens:4,completion_tokens:8,total_tokens:12}})+"\n\ndata: [DONE]\n\n"))
        stream.emit("end")
      }
      if(pause&&calls>1){held=true;if(calls===5)started.resolve()}
      else queueMicrotask(respond)
    }
    return req
  })
  const plans=await user("verification/plans"),plan=plans.find(item=>item.alias==="gpt-6.3-astra")
  assert.ok(plan.numeric.ready)
  assert.equal(plan.fullRequests,12)
  assert.equal(plan.taskCount,9)
  const input={progressId:randomUUID(),address:"https://probe.example/v1",alias:plan.alias,protocol:"openai",kind:"full",expanded:true,acknowledged:true,suiteNumber:plan.number,token}
  const launched=await user("verification/jobs",input)
  assert.equal(launched.id,input.progressId)
  await started.promise
  const progress=await user("verification/jobs/"+launched.id)
  assert.equal(progress.progress.completed,1)
  assert.equal(progress.progress.requestCount,5)
  assert.equal(progress.progress.detectors.find(d=>d.id==="numeric").status,"running")
  assert.equal(progress.progress.tasks.filter(q=>q.status==="running").length,1)
  await other("verification/jobs/"+launched.id,undefined,404)
  await other("verification/jobs/"+launched.id+"/cancel",{},404)
  await user("verification/jobs",{...input,progressId:randomUUID()},429)
  assert.equal(calls,5)
  await user("verification/jobs/"+launched.id+"/cancel",{})
  await aborted.promise
  await new Promise(setImmediate)
  const stopped=await user("verification/jobs/"+launched.id)
  assert.equal(stopped.progress.status,"cancelled")
  assert.equal(calls,5,"取消后排队的题目不得继续发出")
  assert.ok(!JSON.stringify(stopped).includes(token))
  assert.deepEqual(await db.rows("SELECT run_id FROM private_runs"),[])
  pause=false
  const completed=await user("verification/custom",{...input,progressId:randomUUID()})
  const report=await other("verification/"+completed.id)
  assert.equal(report.published,true)
  assert.equal(report.evidence.numeric.bankId,original)
  assert.equal(report.evidence.requestCount,plan.fullRequests)
  assert.ok(!JSON.stringify(report).includes(token))
  const site=await ops("ops/service",{id:"numeric-site",revision:0,active:true,name:"参考库快照测试",domain:"probe.example",area:"未提供",registration:"邮件",
    access:"https://probe.example",color:"#456789",summary:"测试",intro:"测试",notice:"测试",topics:["综合接入"],
    groups:[{id:"g1",name:"测试",use:"测试",ratio:1,protocol:"openai",modelIds:[plan.model],rpm:null,concurrency:null}]})
  const publicId=await db.transaction(tx=>saveCheck(tx,{service:site.id,group:"g1",model:plan.model,line:"main"},report.evidence,Date.now(),"supplier","QA fixture"))
  assert.equal((await other("catalog")).checks.find(row=>row.id===publicId).activeSuite,true)
  const file=JSON.parse(readFileSync(new URL("../server/data/numeric-reference.json",import.meta.url),"utf8"))
  const invalid=structuredClone(file)
  invalid.numeric.robust.hellinger.centroids[0].pop()
  await ops("ops/fingerprints/import",invalid,400)
  const response=await app.inject({url:"/api/v1/verification/identity-reference"})
  assert.equal(response.statusCode,200)
  assert.equal(response.json().sourceCommit,file.sourceCommit)
  assert.equal(response.json().tokenizer,undefined)
  assert.equal(response.json().numeric.models.length,library.references.length)
  const tag=response.headers.etag
  assert.equal((await app.inject({url:"/api/v1/verification/identity-reference",headers:{"if-none-match":tag}})).statusCode,304)
  const next={...file,label:"QA immutable reference v2"}
  const ref=report.evidence.numeric.claimedReferences[0]
  const originalCount=library.references.find(r=>r.id===ref).samples
  assert.equal(report.evidence.numeric.referenceSamples,originalCount)
  next.numeric.models.find(row=>row.id===ref).response_count=originalCount+1
  next.numeric.models.find(row=>row.id===ref).aliases=["qa-custom-alias"]
  // A v16 report did not include the two optional counts. Exercise the historical lookup.
  const [stored]=await db.rows("SELECT report FROM private_runs WHERE run_id=?",[completed.id])
  const old=JSON.parse(stored.report)
  delete old.evidence.numeric.referenceSamples
  delete old.evidence.numeric.referenceNumbers
  await db.run("UPDATE private_runs SET report=? WHERE run_id=?",[JSON.stringify(old),completed.id])
  const imported=await ops("ops/fingerprints/import",next)
  assert.notEqual(imported.id,original)
  assert.equal((await ops("ops/fingerprints/import",next)).id,imported.id)
  await ops("ops/fingerprints/activate",{id:imported.id,revision:initial.revision+1},409)
  assert.equal((await ops("ops/fingerprints")).activeId,original)
  const changed=await ops("ops/fingerprints/activate",{id:imported.id,revision:initial.revision})
  assert.equal(changed.activeId,imported.id)
  const current=await app.inject({url:"/api/v1/verification/identity-reference",headers:{"if-none-match":tag}})
  assert.equal(current.statusCode,200)
  assert.notEqual(current.headers.etag,tag)
  assert.equal(current.json().label,next.label)
  assert.equal(current.json().numeric.models.find(m=>m.id===ref).response_count,originalCount+1)
  assert.equal(changed.revision,initial.revision+1)
  const active=await other("verification/library")
  assert.equal(active.references.find(row=>row.id===ref).samples,originalCount+1)
  assert.deepEqual(active.references.find(row=>row.id===ref).aliases,["qa-custom-alias"])
  const historical=await other("verification/"+completed.id)
  assert.deepEqual(historical.evidence,report.evidence)
  assert.deepEqual(historical.details,report.details)
  const brief=(await other("catalog")).checks.find(row=>row.id===publicId)
  assert.equal(brief.activeSuite,false)
  assert.equal(brief.bankId,original)
  const publicReport=await other("verification/"+publicId)
  assert.equal(publicReport.evidence.numeric.bankId,original)
  const exported=await ops("ops/fingerprints/"+original+"/export")
  assert.equal(exported.format,"relayscope-numeric-v1")
  assert.equal(exported.numeric.models.length,library.references.length)
  assert.ok(!JSON.stringify(await db.rows("SELECT report FROM private_runs")).includes(token))
})
