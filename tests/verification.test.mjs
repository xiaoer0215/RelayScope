import test from "node:test"
import assert from "node:assert/strict"
import {randomUUID} from "node:crypto"
import {EventEmitter} from "node:events"
import {syncBuiltinESMExports} from "node:module"
import dns from "node:dns/promises"
import https from "node:https"
import {admin,browser,instance,member,random} from "./support.mjs"
import {manualModes,manualTasks,gradeManual} from "../src/manual-tasks.ts"
import {models} from "../src/data.ts"
import {evaluate} from "../src/verification.ts"
import {selectTokenModel} from "../src/verification-plan.ts"
import {modelReleaseDate} from "../src/model-releases.ts"
import {installCatalogModels} from "../server/model-catalog.ts"
import {completeHistoricalScores,currentReport} from "../server/historical-scores.ts"
import {certificateIssuer} from "../server/probe/certificate.ts"
import {makeEvidence} from "../server/fixtures.ts"
import {getModels,saveService} from "../server/repository.ts"
import {removeExpiredReports} from "../server/probe/sharing.ts"
import {inferProtocol,baseAddress,selectProtocol} from "../src/endpoint.ts"
import {runSuite,ProbeFailure} from "../server/probe/run.ts"
import {personalSuite} from "../server/probe/challenges.ts"
import {defaultSuite} from "../server/suites.ts"
import {behaviorPrompts,compareBehavior} from "../src/chanshui-behavior.ts"
import numericFixture from "./fixtures/dubias-opus.json" with {type:"json"}

test("手动自测只按每道客观答案计分，保留英文逗号，拒绝缺题、混排或重复题号",()=>{
  for(const mode of Object.keys(manualModes)){
    const tasks=manualTasks(mode,42912)
    const answers=tasks.map(t=>t.expected)
    assert.equal(tasks.length,6)
    assert.equal(gradeManual(answers.join("\n"),tasks).score,100)
    const list=answers.map((v,i)=>(i+1)+"： "+v)
    assert.equal(gradeManual([...list].reverse().join("\r\n"),tasks).score,100)
    assert.equal(gradeManual(list.slice(1).join("\n"),tasks),undefined)
    assert.equal(gradeManual([list[4],...list.slice(1)].join("\n"),tasks),undefined)
    assert.equal(gradeManual([...list.slice(0,5),answers[5]].join("\n"),tasks),undefined)
    assert.deepEqual(gradeManual(["1: 不通过",...list.slice(1)].join("\n"),tasks),{passed:[false,true,true,true,true,true],count:5,score:83})
  }
})
test("只有局部回答、缺少型号及协议质量偏低时，不得给出高度一致的结论",()=>{
  const model=models.find(m=>m.id==="gpt")
  const e=makeEvidence(model,"openai","aligned",0)
  const check=patch=>evaluate({...e,...patch},model,"openai")
  const subset=e.trials.map(row=>row.map((x,i)=>i>=6?"":x))
  const uneven=[e.trials[0],e.trials[1],e.trials[2].slice(0,5)]
  assert.equal(check({trials:subset}).compared,18)
  for(const trials of [subset,uneven]){
    const result=check({trials})
    assert.equal(result.verdict,"insufficient")
    assert.ok(Number.isInteger(result.score)&&result.score>=0&&result.score<=84)
    assert.equal(result.score,Math.min(84,Math.round(result.provisional.earned*100/result.provisional.possible)))
  }
  assert.equal(check({returned:""}).verdict,"insufficient")
  for(const patch of [{taskOK:[true,false,false,false,false,false]},{streamOK:[true,true,false]}]){
    const summary=check(patch)
    assert.notEqual(summary.verdict,"consistent")
    assert.ok(summary.score<=84)
  }
})

const comparison=Array.from({length:7},(_,i)=>({prompt:"对照任务-"+i,target:"ABCD"[i%4],control:"BCDA"[i%4]}))
const selected=models.find(m=>m.id==="gpt")
const plan={...defaultSuite(selected),taskEngine:"custom",aliases:["qa-alias"],comparison,baseline:"qa-baseline"}
const input={share:false,address:"https://uncatalogued.example/team-a/v1",alias:"qa-alias",suiteNumber:2,protocol:"openai",kind:"full",acknowledged:true}

function simulate(t,value,raw,pause,overrideModel=()=>undefined,responseCode=()=>200,claudeUsage){
  const calls=[]
  t.mock.method(dns,"lookup",async()=>({address:"93.184.216.34",family:4}))
  syncBuiltinESMExports()
  t.after(()=>{t.mock.restoreAll();syncBuiltinESMExports()})
  t.mock.method(https,"request",(opts,receive)=>{
    const req=new EventEmitter()
    req.end=body=>{
      const json=JSON.parse(body)
      const prompt=json.messages?.[0].content??json.input?.[0].content??json.contents?.[0].parts[0].text
      const protocol=json.input?"responses":json.contents?"google":opts.headers["x-api-key"]?"anthropic":"openai"
      const auth=opts.headers["x-api-key"]??opts.headers["x-goog-api-key"]??opts.headers.Authorization?.slice(7)
      assert.equal(auth===value,true)
      assert.ok(!body.includes(value)&&!opts.path.includes(value))
      assert.equal(opts.servername,"uncatalogued.example")
      assert.ok(opts.path.startsWith("/team-a/v1"))
      const model=json.model??"qa-alias"
      const returned=overrideModel(model)??model
      const task=plan.tasks.find(q=>q.prompt===prompt)
      const probe=comparison.find(q=>q.prompt===prompt.split("\n")[0])
      const text=task?.expected??probe?.target??(typeof raw==="function"?raw(prompt):raw)
      calls.push(protocol)
      const sequences={
        openai:[{model:returned,choices:[{delta:{content:text},finish_reason:"stop"}],usage:{completion_tokens:4}},"[DONE]"],
        responses:[{type:"response.created",response:{model:returned}},{type:"response.output_text.delta",delta:text},{type:"response.completed",response:{status:"completed",model:returned,usage:{output_tokens:4}}}],
        anthropic:[{type:"message_start",message:{model:returned,type:"message",usage:protocol==="anthropic"?claudeUsage?.(json):undefined}},{type:"content_block_delta",delta:{type:"text_delta",text}},{type:"message_delta",delta:{stop_reason:"end_turn"},usage:{output_tokens:4}},{type:"message_stop"}],
        google:[{modelVersion:returned,candidates:[{content:{parts:[{text}]},finishReason:"STOP"}],usageMetadata:{candidatesTokenCount:4}}]
      }
      const respond=()=>{
        const stream=new EventEmitter()
        stream.statusCode=responseCode(protocol,calls.length)
        stream.destroy=()=>{}
        stream.headers={"content-type":"Text/Event-Stream; charset=UTF-8"}
        receive(stream)
        for(const item of sequences[protocol]){
          const event=typeof item==="string"?item:JSON.stringify({...item,metadata:raw})
          const packet=Buffer.from("data: "+event+"\n\n")
          stream.emit("data",packet.subarray(0,9))
          stream.emit("data",packet.subarray(9))
        }
        stream.emit("end")
      }
      if(calls.length===2){
        opts.signal.addEventListener("abort",()=>req.emit("error",new Error("stopped")),{once:true})
        pause(respond)
      }
      else queueMicrotask(respond)
    }
    return req
  })
  return calls
}

test("指定验真型号时保留网关原始 ID，跨版本、跨渠道或无匹配时不擅自改选",()=>{
  const preferred="claude-opus-5-6",prefixed="anthropic/claude-opus-5.6",dotted="claude-opus-5.6"
  const other=["gpt-6.3-astra","claude-sonnet-5-6","claude-opus-5-5","claude-opus-5-6-thinking","third-party/"+preferred]
  assert.equal(selectTokenModel(other,""),other[0])
  assert.equal(selectTokenModel(other,preferred),"")
  assert.equal(selectTokenModel([...other,prefixed],preferred),prefixed)
  assert.equal(selectTokenModel([...other,prefixed,dotted],preferred),"")
  assert.equal(selectTokenModel([...other,prefixed,dotted,preferred],preferred),preferred)
})

test("Claude Opus 与 Sonnet 5.6 分别使用对应的 Dubias 专属参考、Claude 方案和上游请求标识",async t=>{
  const {app,db}=await instance(t,"live","claude_56")
  const {request}=await browser(app)
  const token=random(),seen=[],controls=[]
  const usage=body=>{
    if(body.messages[0].content==="hi"){
      controls.push([body.model,body.max_tokens,body.system])
      return {input_tokens:10}
    }
    const length=Math.ceil((body.system?.[0].text.length??0)/4)
    return length>=512?{input_tokens:10,cache_creation_input_tokens:length}:{input_tokens:10+length}
  }
  const calls=simulate(t,token,"OK",respond=>respond(),id=>{seen.push(id)},undefined,usage)
  const {plans}=await request("verification/plans?withDefaults=1")
  const models=await getModels(db)
  for(const [line,price] of [["opus",4],["sonnet",2]]){
    const alias="claude-"+line+"-5-6",dotted="claude-"+line+"-5.6"
    const model=models.find(m=>m.alias===alias)
    const plan=plans.find(p=>p.model===model.id)
    assert.equal(modelReleaseDate(model),"2026-12-21")
    assert.deepEqual([model.price.input,model.price.output,model.price.source],[price,price*5,"models.dev"])
    assert.equal(plan.model,alias)
    assert.equal(plan.adapter,"claude")
    assert.ok(plan.enabled&&plan.aliases.includes(dotted))
    assert.ok(plan.taskCount>0&&plan.tokenizerRequests>0&&plan.numeric.ready)
    assert.deepEqual(plan.numeric.referenceIds,[dotted])
    assert.equal(plan.ready,true)
    assert.equal(plan.usageReference.tokens,10)
    const routed=selectTokenModel(["claude-sonnet-4-5","anthropic/"+dotted],alias)
    const {protocol}=selectProtocol(input.address,routed,plan.brand,["openai","anthropic"])
    assert.equal(protocol,"anthropic")
    const {id}=await request("verification/custom",{...input,alias:routed,token,protocol,suiteNumber:plan.number,expanded:true,
      bankId:plan.numeric.bankId,requestLimit:plan.fullRequests+16,injection:true,preset:"standard"})
    const report=await request("verification/"+id)
    assert.equal(report.model,model.id)
    assert.equal(report.evidence.requested,alias)
    assert.deepEqual(report.evidence.numeric.claimedReferences,[dotted])
    assert.equal(report.evidence.numeric.referenceSamples,36)
    assert.equal(report.evidence.numeric.referenceNumbers,line==="opus"?10582:10439)
    assert.equal(report.evidence.numeric.source,"https://github.com/Ikaleio/dubias")
    assert.equal(report.evidence.iq.total,plan.taskCount)
    const {injection}=report.evidence
    assert.deepEqual(controls.splice(0),[[routed,8,undefined]])
    assert.equal(injection.state,"measured")
    assert.equal(injection.hi.model,alias)
    assert.equal(injection.hi.state,"aligned")
    assert.equal(injection.hi.measured,10)
    assert.equal(injection.hi.reference,10)
    assert.match(injection.hi.revision,/^[a-f0-9]{40}$/)
    assert.equal(report.evidence.calls.filter(call=>call.stage==="injection").length,injection.requests)
    assert.ok(injection.requests<=16&&calls.length<=plan.fullRequests+16)
    assert.equal(JSON.stringify(report).includes(token),false)
    assert.notEqual(report.verdict,"consistent")
    assert.deepEqual([...new Set(seen.splice(0))],[routed])
    assert.deepEqual([...new Set(calls.splice(0))],["anthropic"])
  }
})

test("升级内置目录保留人工登记的 Claude 5.6 点号别名、方案和价格",async t=>{
  const {app,db}=await instance(t,"live","claude_56_upgrade")
  const ops=await admin(app)
  await db.run("DELETE FROM verification_suites WHERE model_id=?",["claude-opus-5-6"])
  await db.run("DELETE FROM catalog_models WHERE model_id=?",["claude-opus-5-6"])
  const model={id:"custom-opus",brand:"claude",family:"Claude",vendor:"Anthropic",alias:"claude-opus-5.6",name:"Opus 5.6",type:"对话"}
  await ops("ops/models",model)
  const configured=await ops("ops/model-price",{model:model.id,revision:0,price:{input:7,output:21},releasedOn:"2026-12-20"})
  const suite=await ops("ops/suites/"+model.id)
  assert.equal(await installCatalogModels(db),0)
  assert.deepEqual((await getModels(db)).filter(m=>m.alias===model.alias||m.alias==="claude-opus-5-6"),[configured])
  assert.deepEqual(await ops("ops/suites/"+model.id),suite)
})

test("快速验真按已确认预算执行指纹、分词、工具和输入估算，标准方案保留能力题",async t=>{
  const {app}=await instance(t,"live","personal_presets")
  const {request}=await browser(app)
  const token=random(),calls=simulate(t,token,"OK",respond=>respond())
  const catalog=await request("verification/plans?withDefaults=1")
  const target=catalog.plans.find(row=>row.alias==="claude-opus-5-5")
  const options={...input,token,alias:target.alias,suiteNumber:target.number,bankId:target.numeric.bankId,
    protocol:"anthropic",preset:"fast",tokenizer:true,injection:true,tools:true,native:true}
  const maximum=1+target.numeric.samples+target.tokenizerRequests+16+2
  await request("verification/custom",options,400)
  for(const invalid of [{concurrency:0},{concurrency:9},{timeoutSeconds:301},{timeoutSeconds:9},{conversation:true,cache:false}])
    await request("verification/jobs",{...options,requestLimit:maximum,...invalid},400)
  await request("verification/custom",{...options,requestLimit:maximum,kind:"quick"},400)
  await request("verification/custom",{...options,requestLimit:maximum-1},409)
  assert.equal(calls.length,0)
  const {id}=await request("verification/custom",{...options,requestLimit:maximum})
  const report=await request("verification/"+id)
  const e=report.evidence
  assert.equal(e.preset,"fast")
  assert.deepEqual(e.profile.channel,{native:true,tools:true,injection:true,vision:false,cache:false,web:false})
  assert.equal(e.iq,undefined)
  assert.deepEqual(e.taskOK,[])
  assert.equal(report.ability,null)
  assert.equal(e.detectors.find(t=>t.id==="ability").status,"skipped")
  assert.equal(e.toolCheck.state,"invalid")
  assert.equal(e.injection.issue,"usage")
  assert.equal(e.injection.state,"failed")
  assert.equal(report.details.items.some(row=>row.name==="注入大小"),false)
  assert.ok(!report.details.skippedSections.includes("注入大小"))
  assert.equal(e.tokenizer.compared,0)
  assert.equal(e.requestCount,7)
  assert.equal(e.requestTotal,e.requestCount)
  assert.equal(e.calls.length,calls.length)
  assert.equal(e.usage.totalRequests,calls.length)
  assert.equal(e.usage.outputTokens,4*calls.length)
  assert.deepEqual(e.calls.map(c=>c.stage).sort(),["access","injection","numeric","numeric","numeric","tokenizer","tools"])
  assert.equal(report.details.items.some(row=>row.name==="工具调用"&&row.points===0),true)
  assert.equal(JSON.stringify(report).includes(token),false)
  const normal=await request("verification/custom",{...options,preset:"standard",expanded:true,requestLimit:target.fullRequests+target.tokenizerRequests+18})
  const standard=(await request("verification/"+normal.id)).evidence
  assert.equal(standard.preset,"standard")
  assert.equal(standard.iq.total,9)
  assert.equal(standard.taskOK.length,9)
  assert.equal(standard.requestCount,15)
  assert.equal(standard.requestCount,standard.calls.length)
  assert.equal(standard.requestTotal,standard.requestCount)
  assert.equal(standard.calls.filter(c=>c.stage==="tools").length,1)
  assert.equal(standard.calls.filter(c=>c.stage==="injection").length,1)
  const deepInput={...options,preset:"deep",expanded:true,cache:true,conversation:true,timeoutSeconds:100,concurrency:2}
  const budget=target.fullRequests+target.tokenizerRequests+18+6
  const before=calls.length
  await request("verification/custom",{...deepInput,requestLimit:budget-1},409,{"x-forwarded-for":"192.0.2.61"})
  assert.equal(calls.length,before)
  const deep=await request("verification/custom",{...deepInput,requestLimit:budget},200,{"x-forwarded-for":"192.0.2.61"})
  const measurement=(await request("verification/"+deep.id)).evidence
  assert.equal(measurement.calls.filter(c=>c.stage==="cache").length,6)
  assert.equal(measurement.conversation.passed,false)
  assert.equal(measurement.requestCount,calls.length-before)
  assert.equal(measurement.usage.totalRequests,calls.length-before)
  assert.equal(measurement.usage.outputTokens,(calls.length-before)*4)
})

test("提前结束保留已完成的题目与实耗，停止补测，私密报告不关联服务商",async t=>{
  const {app,db}=await instance(t,"live","early_report")
  const ops=await admin(app)
  await ops("ops/suites",plan)
  const {request:user}=await browser(app),{request:other}=await browser(app)
  const token=random(),gate=Promise.withResolvers()
  const calls=simulate(t,token,"ignored",gate.resolve)
  const {id}=await user("verification/jobs",{...input,token,share:true})
  await gate.promise
  await other("verification/jobs/"+id+"/finish",{},404)
  await user("verification/jobs/"+id+"/finish",{})
  let job
  for(let i=0;i<30&&!job?.reportId;i++){
    await new Promise(resolve=>setImmediate(resolve))
    job=await user("verification/jobs/"+id)
  }
  assert.equal(job.progress.status,"completed")
  const report=await user("verification/"+job.reportId)
  assert.equal(report.evidence.partial,"requested")
  assert.equal(report.verdict,"insufficient")
  assert.equal(report.published,false)
  assert.equal(report.private,true)
  assert.deepEqual(report.evidence.taskResults.map(x=>x.index),[1,3,4,5,6])
  assert.equal(report.evidence.detectors.find(d=>d.id==="ability").total,5)
  assert.equal(report.evidence.requestCount,6)
  assert.equal(report.evidence.usage.outputTokens,20)
  assert.equal(report.evidence.calls.filter(c=>c.status==="incomplete").length,1)
  assert.equal(calls.length,6)
  assert.equal(JSON.stringify(report).includes(token),false)
  await other("verification/"+job.reportId,undefined,404)
  assert.deepEqual(await db.rows("SELECT run_id FROM run_heat"),[])
})

test("达到总时限保留成功响应，与用户主动取消区分",async()=>{
  const timeout=new AbortController()
  let calls=0
  const result=await runSuite(plan,selected,"openai",async()=>{
    if(++calls===2){
      timeout.abort(new DOMException("time","TimeoutError"))
      throw new ProbeFailure("timeout","接口响应超时")
    }
    return {text:plan.tasks[0].expected,model:selected.alias,complete:true,structure:true,usage:{outputTokens:5}}
  },undefined,false,{personal:true,signal:timeout.signal})
  assert.equal(result.partial,"deadline")
  assert.equal(result.requestCount,2)
  assert.equal(result.usage.outputTokens,5)
  assert.equal(result.taskResults.length,1)
  assert.equal(result.detectors.find(d=>d.id==="numeric").status,"skipped")
  assert.equal(result.detectors.find(d=>d.id==="ability").status,"insufficient")
})

test("真实验真路由在弱指纹时按预算补三次行为比对，高置信或未选时不额外调用",async t=>{
  const {app}=await instance(t,"live","conditional_behavior")
  const {request}=await browser(app),token=random()
  const replies=["估计降雨概率约 25%。","我无法签署私有承诺书。","## 私有规范\n1. 分模块"]
  // Real requests take time. Keep the transport clock deterministic so the
  // in-memory responses don't look like an impossibly fast replay.
  const now=performance.now.bind(performance)
  let cursor=0,shift=1,offset=0
  t.mock.method(performance,"now",()=>now()+offset)
  const calls=simulate(t,token,prompt=>{
    if(behaviorPrompts.includes(prompt))return replies[behaviorPrompts.indexOf(prompt)]
    if(!prompt.includes("1 到 355"))return "OK"
    const row=numericFixture.samples[cursor++]
    // Full captures meet the minimum for every requested length (292–360).
    offset+=3500
    return row.numbers.map(x=>(x-1+shift*cursor)%355+1).join(",")
  },respond=>respond())
  const catalog=await request("verification/plans?withDefaults=1")
  const plan=catalog.plans.find(row=>row.alias==="claude-opus-5-5")
  assert.equal(plan.numeric.behavior,true)
  const payload={...input,alias:plan.alias,token,expanded:true,suiteNumber:plan.number,behavior:true,requestLimit:plan.fullRequests+3}
  await request("verification/custom",{...payload,requestLimit:plan.fullRequests+2},409)
  assert.equal(calls.length,0)
  const run=async body=>{
    cursor=0
    const previous=calls.length
    const {id}=await request("verification/custom",body)
    const report=await request("verification/"+id)
    assert.equal(report.evidence.requestCount,calls.length-previous)
    assert.equal(report.evidence.usage.totalRequests,calls.length-previous)
    for(const forbidden of [token,...replies,...behaviorPrompts])assert.ok(!JSON.stringify(report).includes(forbidden))
    return report
  }
  const low=await run(payload)
  assert.equal(low.evidence.numeric.usedSamples,3)
  assert.deepEqual(low.evidence.numeric.replay,[])
  assert.ok(low.evidence.numeric.topWeight<.6)
  assert.equal(low.evidence.requestCount,plan.fullRequests+3)
  assert.deepEqual(low.evidence.behavior,compareBehavior(replies,low.evidence.numeric.winningFamily))
  assert.equal(low.verdict,"insufficient")
  const disabled=await run({...payload,behavior:false,requestLimit:plan.fullRequests})
  assert.equal(disabled.evidence.numeric.usedSamples,3)
  assert.equal(disabled.evidence.behavior,undefined)
  assert.equal(disabled.evidence.requestCount,plan.fullRequests)
  assert.deepEqual([disabled.verdict,disabled.score],[low.verdict,low.score])
  shift=0
  const high=await run(payload)
  assert.ok(high.evidence.numeric.topWeight>=.9)
  assert.equal(high.evidence.requestCount,plan.fullRequests)
  assert.equal(high.evidence.behavior,undefined)
  assert.equal(high.verdict,"consistent")
  const custom=await run({...payload,alias:"vendor-example",suiteNumber:catalog.fallback.number,requestLimit:catalog.fallback.fullRequests})
  assert.equal(custom.evidence.numeric,undefined)
  assert.equal(cursor,0)
  assert.equal(custom.evidence.behavior.answered,3)
  assert.equal(custom.verdict,"insufficient")
})

test("路由变体使用目录方案，原始 ID 只发往指定接口，报告不披露渠道前缀",async t=>{
  const {app}=await instance(t,"live","routed_model_alias")
  const {request}=await browser(app)
  const token=random(),alias="[fast]openai/gpt-6.3-astra-high:nitro"
  const seen=[]
  const calls=simulate(t,token,"OK",respond=>respond(),id=>{seen.push(id);return "gpt-6.3-astra"})
  const catalog=await request("verification/plans?withDefaults=1")
  const suite=catalog.plans.find(p=>p.alias==="gpt-6.3-astra")
  const {aliases,...selected}=catalog.references.find(model=>model.id===suite.alias)
  const library=await request("verification/library")
  assert.deepEqual(selected,library.references.find(model=>model.id===suite.alias))
  assert.equal(selected.samples,108)
  assert.equal(selected.numbers,31747)
  assert.deepEqual(suite.numeric.referenceIds,[selected.id])
  assert.equal(catalog.fallback.numeric.samples,3)
  const familyOnly=catalog.plans.find(p=>p.alias==="gpt-5.2")
  assert.deepEqual(familyOnly.numeric.referenceIds,[])
  assert.equal(familyOnly.numeric.extensionBudget,7)
  const payload={...input,alias,kind:"quick",expanded:true,suiteNumber:suite.number,token,protocol:"responses",routing:{declared:["responses"]}}
  const {id}=await request("verification/custom",payload)
  const report=await request("verification/"+id)
  assert.equal(report.model,suite.model)
  assert.equal(report.evidence.requested,suite.alias)
  assert.equal(report.evidence.returned,suite.alias)
  assert.deepEqual(report.evidence.identityOK,[true,true,true])
  assert.deepEqual(seen,[alias,alias,alias])
  assert.deepEqual(calls,["responses","responses","responses"])
  assert.ok(!JSON.stringify(report).includes("[fast]"))
})

test("自动识别仅在授权范围内重选同站协议，报告区分首选失败和最终成功",async t=>{
  const {app}=await instance(t,"live","protocol_routes")
  const {request}=await browser(app)
  const token=random(),raw="unknown-"+random()
  const calls=simulate(t,token,raw,respond=>respond(),()=>undefined,(_,i)=>i===1?404:200)
  const alias="claude-sonnet-4-5"
  const suite=(await request("verification/plans")).find(p=>p.alias===alias)
  const payload={...input,alias,kind:"quick",expanded:true,suiteNumber:suite.number,token,protocol:"anthropic",routing:{declared:["openai","anthropic"],fallback:"openai"}}
  await request("verification/custom",{...payload,protocol:"openai"},409)
  await request("verification/custom",{...payload,routing:{declared:["anthropic"],fallback:"openai"}},409)
  assert.deepEqual(calls,[])
  const {id}=await request("verification/custom",payload)
  const report=await request("verification/"+id)
  const e=report.evidence
  assert.deepEqual(calls,["anthropic","openai","openai","openai"])
  assert.equal(e.protocol,"openai")
  assert.deepEqual(e.protocolDecision,{first:"anthropic",source:"catalog",rejectedStatus:404})
  assert.equal(e.requestCount,4)
  assert.equal(e.requestTotal,4)
  assert.equal(e.protocolEvidence.total,3)
  assert.equal(e.usageOK.length,4)
  assert.equal(e.detectors.reduce((sum,item)=>sum+item.requestCount,0),4)
  for(const needle of [raw,token,"team-a","uncatalogued.example"])assert.ok(!JSON.stringify(report).includes(needle))
  const native=await request("verification/custom",{...payload,routing:{declared:[],fallback:"openai"}})
  const direct=await request("verification/"+native.id)
  assert.equal(direct.evidence.protocol,"anthropic")
  assert.equal(direct.evidence.protocolDecision.source,"model")
  assert.deepEqual(calls.slice(4),["anthropic","anthropic","anthropic"])
})

test("协议回退限首次 404、405、501，不因超时、鉴权、限流、内容或后续请求切换",async()=>{
  const model=models.find(m=>m.id==="sonnet")
  const suite=personalSuite(defaultSuite(model),false,true)
  const selection=selectProtocol(input.address,model.alias)
  for(const status of [401,403,404,405,429,500,501,"timeout","empty","late"]){
    let attempts=0,switched=0
    const valid={text:"OK",model:model.alias,structure:true,incremental:true,complete:true,ended:true,sse:false}
    const ask=async()=>{
      attempts++
      if(status==="empty")return {...valid,text:""}
      if(status==="late"&&attempts!==2)return valid
      throw new ProbeFailure(status==="late"?404:status,"失败")
    }
    const run=runSuite(suite,model,"anthropic",ask,undefined,false,{quick:true,selection,alternate:async()=>{switched++;return async()=>valid}})
    if([404,405,501].includes(status)){
      const result=await run
      assert.equal(result.protocol,"openai")
      assert.equal(result.protocolDecision.rejectedStatus,status)
      assert.deepEqual(result.streamOK,[false,false,false])
      assert.equal(switched,1)
    }else{
      if(status==="late")assert.equal((await run).protocol,"anthropic")
      else await assert.rejects(run)
      assert.equal(switched,0)
    }
  }
})

test("未收录地址的四协议验真、会话内进度和报告隔离，令牌、原文、私有地址与自定义 ID 不落库",async t=>{
  const {app,db}=await instance(t,"live","custom")
  const ops=await admin(app)
  const {request:user}=await browser(app)
  const {request:other}=await browser(app)
  assert.deepEqual(await user("offers"),[])
  assert.deepEqual(await user("directory-stats"),{})
  const token=random(),raw="raw-"+random(),unknown="unknown-"+random(),upstreamUnknown="upstream-private-"+random()
  const {promise,resolve}=Promise.withResolvers()
  const calls=simulate(t,token,raw,resolve,model=>model===unknown?upstreamUnknown:undefined)
  await ops("ops/suites",plan)
  const plans=await user("verification/plans")
  const gpt=plans.find(p=>p.model==="gpt")
  assert.equal(gpt.ready,true)
  assert.deepEqual(gpt.aliases,["qa-alias"])
  assert.ok(!JSON.stringify(plans).includes("对照任务-"))
  const ids=[]
  for(const protocol of ["openai","responses","anthropic","google"]){
    const progressId=randomUUID()
    const path="verification/progress/"+progressId
    const pending=user("verification/custom",{...input,progressId,protocol,token})
    if(!ids.length){
      const resume=await Promise.race([promise,pending.then(()=>{throw Error("未发出第二次请求")})])
      try{
        const current=await user(path)
        assert.equal(current.status,"running")
        assert.equal(current.completed,5)
        assert.equal(current.total,30)
        assert.equal(current.requestCount,6)
        assert.equal(current.currentDetector,"ability")
        assert.ok(current.detectors.some(row=>row.id==="numeric"&&row.total===3))
        assert.equal(current.tasks.length,plan.tasks.length)
        assert.equal(current.tasks[0].status,"passed")
        assert.ok(current.tasks[0].finishedAt>=current.tasks[0].startedAt)
        assert.equal(current.tasks[1].status,"running")
        assert.ok(current.tasks[1].startedAt>=current.tasks[0].finishedAt)
        assert.equal(current.tasks[1].finishedAt,undefined)
        assert.ok(current.tasks.slice(2).every(task=>task.status==="passed"))
        for(const secret of [token,raw,plan.tasks[0].prompt])assert.ok(!JSON.stringify(current).includes(secret))
        assert.equal(await other(path),null)
      }finally{resume()}
    }
    const {id}=await pending
    ids.push(id)
    assert.equal((await user(path)).status,"completed")
    const report=await user("verification/"+id)
    assert.equal(report.score,null)
    assert.equal(report.evidence.numeric.usedSamples,0)
    assert.deepEqual(report.details.items,[])
    assert.deepEqual(report.details.skippedSections,["数值指纹"])
    assert.equal(report.ability,100)
    assert.equal(report.private,true)
    assert.equal(report.published,false)
    assert.equal(report.evidence.protocol,protocol)
    assert.deepEqual(report.evidence.protocolEvidence,{
      total:30,received:30,sse:30,structure:30,delta:30,complete:30,ended:30,identified:30,usage:30,invalid:0
    })
    assert.equal(report.evidence.usageOK.filter(Boolean).length,30)
    assert.deepEqual(report.evidence.trials,[])
    assert.deepEqual(report.evidence.reference,[])
    assert.equal(calls.filter(c=>c===protocol).length,30)
    await other("verification/"+id,undefined,404)
    assert.equal((await ops("ops/checks/"+id)).score,null)
  }
  const custom=await user("verification/custom",{...input,alias:unknown,suiteNumber:1,token})
  const result=await user("verification/"+custom.id)
  assert.equal(result.verdict,"insufficient")
  assert.equal(result.score,result.ability)
  assert.equal(result.details.abilityOnly,true)
  assert.equal(result.details.items.some(it=>it.name==="数值指纹"),false)
  assert.equal(result.evidence.requested,"自定义模型")
  assert.equal(result.evidence.returned,"标识不符")
  const quick=await user("verification/custom",{...input,kind:"quick",token})
  const brief=await user("verification/"+quick.id)
  assert.equal(brief.verdict,"insufficient")
  assert.equal(brief.score,100)
  assert.equal(brief.details.provisional,undefined)
  assert.equal(brief.details.items.some(it=>["数值指纹","基线行为","重复一致性"].includes(it.name)),false)
  assert.equal((await user("my-checks")).find(row=>row.id===brief.id).score,brief.score)
  assert.equal((await user("my-checks")).length,6)
  assert.deepEqual(await other("my-checks"),[])
  assert.deepEqual((await user("catalog")).checks,[])
  const tables=db.driver==="mysql"?
    await db.rows("SELECT TABLE_NAME AS name FROM information_schema.tables WHERE table_schema=DATABASE()"):
    await db.rows("SELECT name FROM sqlite_master WHERE type='table'")
  for(const {name} of tables){
    assert.match(name,/^[a-z_]+$/)
    const encoded=JSON.stringify(await db.rows("SELECT * FROM "+name))
    for(const part of [token,raw,unknown,upstreamUnknown,"uncatalogued.example","team-a"])assert.equal(encoded.includes(part),false,name)
  }
})

test("验真分享关联官方域名，支持撤销、永久保留及私密隔离",async t=>{
  const {app,db}=await instance(t,"live","share_runs")
  const {request:owner}=await browser(app),{request:reader}=await browser(app)
  const ops=await admin(app)
  const token=random(),raw="response-"+random()
  const calls=simulate(t,token,raw,resume=>resume(),()=>undefined)
  const group={id:"g1",name:"主分组",use:"问答",ratio:1,protocol:"openai",modelIds:["gpt"],rpm:null,concurrency:null}
  const site={id:"public-test",revision:0,active:true,name:"测试站",domain:"www.uncatalogued.example",area:"未提供",registration:"邮件",access:"https://www.uncatalogued.example",summary:"测评",intro:"测评站点",notice:"无公告",topics:["综合接入"],color:"#123123",groups:[group]}
  await db.transaction(tx=>saveService(tx,site,"QA"))
  const start=(share,kind="full")=>owner("verification/custom",{...input,token,alias:"gpt-5.2",suiteNumber:1,kind,share,expanded:true})
  const {id}=await start(true)
  const get=()=>reader("verification/shared?service="+site.id)
  const report=await reader("verification/"+id)
  assert.equal(calls.length,12)
  assert.equal(report.evidence.taskOK.length,9)
  assert.equal(report.evidence.iq.total,9)
  assert.equal(report.evidence.retest,undefined)
  assert.ok(report.evidence.durationMs>0)
  assert.equal(report.evidence.validReplies,12)
  assert.equal(report.verdict,"insufficient")
  assert.equal(report.score,null)
  assert.equal((await get())[0].score,report.score)
  assert.equal((await get())[0].scoreKind,"channel")
  assert.equal((await get())[0].kind,"full")
  assert.equal(report.published,true)
  assert.equal(report.canUnshare,false)
  assert.equal(report.service,site.id)
  assert.equal(report.expiresAt,undefined)
  assert.equal(report.permanent,true)
  assert.equal(report.certificate,undefined)
  assert.equal((await owner("verification/"+id)).canUnshare,true)
  assert.deepEqual((await get()).map(r=>r.id),[id])
  assert.deepEqual((await reader("catalog")).checks,[])
  for(const value of [raw,token,"team-a","viewer_hash","uncatalogued.example"])assert.ok(!JSON.stringify([report,await get()]).includes(value))
  await reader("verification/unshare",{id},404)
  await owner("verification/unshare",{id})
  assert.equal((await owner("verification/"+id)).private,true)
  await reader("verification/"+id,undefined,404)
  assert.equal((await owner("verification/"+id)).certificate,undefined)
  const hidden=await start(false)
  await reader("verification/"+hidden.id,undefined,404)
  assert.equal((await owner("verification/"+hidden.id)).service,"自定义接口")
  assert.equal((await owner("verification/"+hidden.id)).certificate,undefined)
  assert.deepEqual(await get(),[])
  const quick=await start(true,"quick")
  const seal=(await reader("verification/"+quick.id)).certificate
  assert.match(seal.signature,/^[0-9a-f]{64}$/)
  assert.equal((await reader("verification/"+quick.id+"?verify="+seal.signature)).certificate.verified,true)
  assert.equal((await reader("verification/"+quick.id+"?verify="+("a".repeat(64)))).certificate.verified,false)
  assert.equal((await owner("verification/"+quick.id)).evidence.taskOK.length,3)
  assert.equal((await get()).length,1)
  assert.equal((await get())[0].kind,"quick")
  assert.equal((await owner("my-checks")).find(row=>row.id===quick.id).kind,"quick")
  await db.run("UPDATE run_visibility SET expires_at=? WHERE run_id=?",[Date.now()-1,quick.id])
  for(const request of [reader,owner])await request("verification/"+quick.id,undefined,404)
  await ops("ops/checks/"+quick.id,undefined,404)
  assert.deepEqual(await get(),[])
  assert.equal((await owner("my-checks")).length,2)
  await removeExpiredReports(db)
  for(const table of ["private_runs","run_visibility"])assert.deepEqual(await db.rows("SELECT run_id FROM "+table+" WHERE run_id=?",[quick.id]),[])
  const retained=await owner("my-checks")
  assert.deepEqual(retained.map(item=>item.id).sort(),[id,hidden.id].sort())
  for(const item of retained){
    assert.equal(item.private,true)
    assert.equal(item.permanent,true)
    assert.equal((await owner("verification/"+item.id)).permanent,true)
    await reader("verification/"+item.id,undefined,404)
  }
  const legacyClient=await owner("verification/custom",{...input,token,alias:"gpt-5.2",suiteNumber:1,kind:"quick",share:false,permanent:false})
  const saved=await owner("verification/"+legacyClient.id)
  assert.equal(saved.expiresAt,undefined)
  assert.equal(saved.permanent,true)
  assert.equal(saved.private,true)
  await reader("verification/"+legacyClient.id,undefined,404)
  const next=await start(true)
  await db.run("UPDATE services SET domain=? WHERE service_id=?",["uncatalogued.example.invalid",site.id])
  assert.deepEqual(await get(),[])
  assert.equal((await reader("verification/"+next.id)).service,"自定义接口")
  assert.equal((await db.rows("SELECT COUNT(*) AS n FROM run_visibility WHERE service_id IS NOT NULL AND is_shared=0"))[0].n,0)
})

test("未收录报告只展示手填的公开域名，私有地址、联系方式和密钥不能作为站名",async t=>{
  const {app,db}=await instance(t,"live","report_labels")
  const {request:owner}=await browser(app),{request:reader}=await browser(app)
  const token=random()
  simulate(t,token,"OK",resume=>resume())
  const payload={...input,token,alias:"gpt-5.2",suiteNumber:1,kind:"quick",share:true}
  const {id}=await owner("verification/custom",{...payload,providerName:"Public.Example"})
  const detail=await reader("verification/"+id)
  const related=await reader("verification/shared")
  const search=await reader("verification/public-reports?q=public.example")
  for(const report of [detail,related[0],search.rows[0]]){
    assert.equal(report.id,id)
    assert.equal(report.domain,"public.example")
    assert.equal(report.providerName,"public.example")
    assert.doesNotMatch(JSON.stringify(report),/uncatalogued\.example|team-a/)
  }
  for(const providerName of ["https://private.example/team","user@example.com","sk-secretkey123456789","api.internal"])
    await owner("verification/custom",{...payload,providerName},400)
  assert.equal((await db.rows("SELECT COUNT(*) AS n FROM private_runs"))[0].n,1)
})

test("我的检测合并历史报告，分页保持本人可见范围与旧期限",async t=>{
  const {app,db}=await instance(t,"live","checkpages",{SAMPLE_CATALOG:"1"})
  const {request:owner}=await browser(app),{request:reader}=await browser(app)
  const token=random()
  simulate(t,token,"OK",resume=>resume())
  const {share,...defaults}=input
  const {id}=await owner("verification/custom",{...defaults,token,alias:"gpt-5.2",suiteNumber:1,kind:"quick"})
  const [record]=await db.rows("SELECT viewer_hash,brief,tested_at FROM private_runs WHERE run_id=?",[id])
  const day=86400000,stamp=Number(record.tested_at),brief=JSON.parse(record.brief)
  const ids=[id]
  await db.transaction(async tx=>{
    for(let i=1;i<=18;i++){
      const run=randomUUID(),testedAt=stamp-(i===18?31:i)*day
      if(i===16){
        await tx.run("INSERT INTO model_checks(run_id,service_id,group_id,model_id,line_id,tested_at,is_published,origin,evidence) VALUES(?,?,?,?,?,?,0,'user','{}')",
          [run,"nexora","g1","gpt","main",testedAt])
        await tx.run("INSERT INTO report_scores(run_id,suite_num,version_label,verdict,score,ability,assessment) VALUES(?,1,'v1','insufficient',84,92,'{}')",[run])
        await tx.run("INSERT INTO user_checks(run_id,viewer_hash) VALUES(?,?)",[run,record.viewer_hash])
      }else{
        await tx.run("INSERT INTO private_runs(run_id,viewer_hash,model_id,tested_at,brief,report) VALUES(?,?,?,?,?,'{}')",
          [run,record.viewer_hash,brief.model,testedAt,JSON.stringify({...brief,id:run,testedAt})])
        if(i<18)await tx.run("INSERT INTO run_visibility(run_id,is_shared,expires_at) VALUES(?,0,?)",[run,testedAt+(i===4?1:30)*day])
      }
      if(i!==4&&i!==18)ids.push(run)
    }
  })
  const first=await owner("my-checks?page=1"),last=await owner("my-checks?page=2")
  assert.equal(first.more,true)
  assert.equal(first.entries.length,15)
  assert.equal(first.entries[0].published,true)
  assert.equal(first.entries[0].permanent,true)
  assert.deepEqual(await owner("my-checks"),first.entries)
  assert.equal(last.more,false)
  assert.equal(last.entries[0].score,84)
  assert.deepEqual([...first.entries,...last.entries].map(row=>row.id),ids)
  assert.deepEqual(await reader("my-checks?page=1"),{entries:[],more:false})
  const shared=await owner("my-checks?page=1&scope=public")
  assert.deepEqual(shared.entries.map(row=>row.id),[id])
  const legacy=await owner("my-checks?page=1&scope=private&q="+last.entries[0].id.toUpperCase())
  assert.deepEqual(legacy.entries.map(row=>row.id),[last.entries[0].id])
  assert.deepEqual(await reader("my-checks?page=1&q="+id),{entries:[],more:false})
  assert.deepEqual(await owner("my-checks?page=1&q=%25"),{entries:[],more:false})
  assert.equal((await owner("my-checks?page=1&scope=private")).entries[0].id,ids[1])
  await owner("my-checks?page=1&scope=hidden",undefined,400)
  await owner("my-checks?page=-1",undefined,400)
  await owner("verification/unshare",{id})
  assert.equal((await owner("my-checks?page=1")).entries[0].published,false)
  assert.deepEqual(await owner("my-checks?page=1&scope=public"),{entries:[],more:false})
  assert.equal((await owner("my-checks?page=1&scope=private&q="+id)).entries[0].id,id)
})

test("公开验真只绑定匹配地址、协议、型号和可见分组，访客不能用地址前缀跨组关联",async t=>{
  const {app,db}=await instance(t,"live","verify_groups")
  const {request:owner}=await browser(app),{request:guest}=await browser(app)
  const token=random(),calls=simulate(t,token,"OK",resume=>resume())
  const group={id:"g1",name:"普通线路",protocol:"openai",modelIds:["gpt"],ratio:1,rpm:null,concurrency:null,use:"问答"}
  const site=await db.transaction(tx=>saveService(tx,{id:"test-group",revision:0,active:true,name:"测试站",domain:"www.uncatalogued.example",area:"未提供",registration:"邮件",access:"https://www.uncatalogued.example/team-a",summary:"测评",intro:"测评站点",notice:"无公告",topics:["综合接入"],color:"#123123",groups:[group,{...group,id:"hidden",hidden:true},{...group,id:"claude",protocol:"anthropic"},{...group,id:"other",modelIds:["sonnet"]}]},"QA"))
  const binding={service:site.id,group:"g1"}
  const body={...input,binding,share:true,kind:"quick",suiteNumber:1,alias:"gpt-5.2",token}
  const path="verification/custom"
  await owner(path,{...body,address:"https://uncatalogued.example/team-b"},409)
  for(const group of ["hidden","other","claude"])await owner(path,{...body,binding:{...binding,group}},409)
  assert.equal(calls.length,0)
  const {id}=await owner(path,body)
  const get=()=>guest("verification/"+id)
  assert.equal((await get()).group,"g1")
  assert.equal((await guest("verification/shared"))[0].group,"g1")
  const privateId=(await owner(path,{...body,share:false})).id
  assert.equal((await owner("verification/"+privateId)).group,"")
  const hidden=await db.transaction(tx=>saveService(tx,{...site,groups:site.groups.map(g=>({...g,hidden:true}))},"QA"))
  assert.equal((await get()).group,"")
  assert.equal((await guest("verification/shared"))[0].group,"")
  await db.transaction(tx=>saveService(tx,{...hidden,groups:site.groups},"QA"))
  assert.equal((await get()).group,"g1")
  await owner("verification/unshare",{id})
  assert.equal((await owner("verification/"+id)).group,"")
})

test("个人鹈鹕测试只增加一次绘图请求，公开可撤回，图像随报告过期且绘图异常不改变得分",async t=>{
  const {app,db}=await instance(t,"live","personal_drawing")
  const {request:owner}=await browser(app),{request:guest}=await browser(app)
  const token=random()
  let image='<svg viewBox="0 0 600 400"><ellipse cx="165" cy="110" rx="47" ry="39" fill="#de7317"/></svg>'
  const calls=simulate(t,token,prompt=>prompt.includes("pelican riding")?image:"OK",resume=>resume())
  const body={...input,suiteNumber:1,alias:"gpt-5.2",expanded:true,token,kind:"quick",share:undefined,acknowledged:undefined,requestLimit:3}
  await owner("verification/custom",{...body,pelican:true},409)
  assert.equal(calls.length,0)
  await owner("verification/custom",{...body,tools:true,requestLimit:4},409)
  assert.equal(calls.length,0)
  const baseline=await owner("verification/custom",body)
  const plain=await guest("verification/"+baseline.id)
  assert.equal(plain.published,true)
  assert.equal(plain.evidence.pelican,undefined)
  const withImage={...body,requestLimit:4,pelican:true}
  const good=await owner("verification/custom",withImage)
  const report=await guest("verification/"+good.id)
  assert.equal(calls.length,7)
  const unsupported=await owner("verification/custom",{...body,tools:true,requestLimit:5})
  const short=await guest("verification/"+unsupported.id)
  assert.equal(short.evidence.toolCheck.state,"invalid")
  assert.equal(short.evidence.requestCount,4)
  assert.equal(short.evidence.usage.totalRequests,4)
  assert.equal(short.score,plain.score)
  assert.equal(report.evidence.requestCount,4)
  assert.equal(report.evidence.validReplies,4)
  assert.equal(report.evidence.usage.reportedRequests,4)
  assert.equal(report.evidence.pelican.state,"ready")
  assert.equal(report.evidence.pelican.assessment.verdict,"suspect")
  assert.equal(report.evidence.pelican.assessment.checks.motion,"fail")
  assert.match(report.evidence.pelican.png,/^iVBORw0KGgo/)
  assert.equal(report.score,plain.score)
  assert.equal(report.ability,plain.ability)
  assert.ok(!JSON.stringify(report).includes(token)&&!JSON.stringify(report).includes("<svg"))
  assert.deepEqual(await guest("pelicans"),[])
  await owner("verification/unshare",{id:good.id})
  await guest("verification/"+good.id,undefined,404)
  image="not a drawing"
  const invalid=await owner("verification/custom",{...withImage,share:false})
  const result=await owner("verification/"+invalid.id)
  assert.equal(result.evidence.pelican.state,"invalid")
  assert.equal(result.evidence.pelican.png,undefined)
  assert.equal(result.score,plain.score)
  await removeExpiredReports(db)
  assert.equal((await owner("verification/"+good.id)).evidence.pelican.png,report.evidence.pelican.png)
  await guest("verification/"+good.id,undefined,404)
  await db.run("UPDATE run_visibility SET expires_at=? WHERE run_id=?",[Date.now()-1,good.id])
  await removeExpiredReports(db)
  assert.deepEqual(await db.rows("SELECT run_id FROM run_illustrations"),[])
  const standalone={token,address:input.address,protocol:"openai",alias:"gpt-5.2"}
  const countBefore=(await db.rows("SELECT COUNT(*) AS n FROM private_runs"))[0].n
  const invalidDrawing=await owner("verification/pelican",standalone)
  assert.equal(invalidDrawing.state,"invalid")
  assert.equal(invalidDrawing.assessment,undefined)
  image='<svg viewBox="0 0 600 400"><circle cx="180" cy="120" r="62" fill="red"/></svg>'
  const isolated=await owner("verification/pelican",standalone)
  assert.equal(isolated.state,"ready")
  assert.equal(isolated.assessment.verdict,"suspect")
  assert.match(isolated.png,/^iVBORw0KGgo/)
  assert.equal(isolated.call.limit,undefined)
  assert.equal(isolated.call.usage.outputTokens,4)
  assert.equal(isolated.call.usage.totalTokens,undefined)
  assert.equal((await db.rows("SELECT COUNT(*) AS n FROM private_runs"))[0].n,countBefore)
  assert.deepEqual(await db.rows("SELECT run_id FROM run_illustrations"),[])
})

test("厂商自适应题、后台覆盖和快测分别使用对应的题目与判分",async()=>{
  const auto=personalSuite(plan,true,true,"claude")
  assert.equal(auto.tasks.at(-1).label,"文档交叉定位")
  const override=personalSuite({...plan,taskProfile:"deepseek"},true,true,"claude")
  const task=override.tasks.at(-1)
  assert.equal(task.label,"整除与余数")
  const [a,b,c,divisor]=task.prompt.match(/\d+/g).map(Number)
  assert.equal(task.expected,String((a*b+c)%divisor))
  const quick=personalSuite(plan,false,true,"claude")
  assert.equal(quick.tasks.length,3)
  assert.ok(!quick.tasks.some(t=>t.label===auto.tasks.at(-1).label))
  const evidence=await runSuite(quick,selected,"openai",async prompt=>({
    model:selected.alias,text:prompt===quick.tasks[0].prompt?quick.tasks[0].expected:"incorrect",
    structure:true,complete:true,ended:true,incremental:true,sse:true
  }))
  const scored=evaluate(evidence,selected,"openai")
  assert.equal(scored.verdict,"insufficient")
  assert.equal(scored.score,33)
  assert.equal(scored.abilityOnly,true)
  assert.equal(scored.provisional,undefined)
})

test("旧版注入观测不再扣分，详情和列表展示一致，原证书仍可验证原始分项",async t=>{
  const {app,db,env}=await instance(t,"live","observation_scores")
  const {request}=await browser(app),ops=await admin(app)
  const evidence={...makeEvidence(selected,"openai","aligned",0),engine:"chanshui",injection:{state:"measured",tokens:3497,method:"linear",requests:2},
    toolCheck:{state:"passed",requests:2},numeric:{claimedReferences:[],usedSamples:3,topWeight:.5525,targetWeight:.5525,candidates:[]}}
  const suite="RS-ID 3.4 · Chanshui 339216d6 / QA v1"
  const details={...evaluate(evidence,selected,"openai"),version:suite,score:86,verdict:"insufficient",reason:"候选接近",evidenceCoverage:100,items:[
    {key:"fingerprint",name:"数值指纹",known:true,weight:36,rawPoints:10,rawMax:10,points:61,max:61,note:"候选接近"},
    {key:"injection",name:"注入大小",known:true,weight:13,rawPoints:4,rawMax:10,points:8,max:22,note:""},
    {key:"tools",name:"工具调用",known:true,weight:10,rawPoints:1,rawMax:1,points:17,max:17,note:""}
  ],skippedSections:[]}
  const brief={id:randomUUID(),model:selected.id,origin:"user",kind:"full",scoreKind:"channel",score:86,ability:null,suite,
    verdict:details.verdict,service:"自定义接口",line:"",group:"",testedAt:Date.now()-1000,private:true,published:false,custom:true}
  const original={...brief,evidence,details}
  const site={id:"scoring-test",revision:0,active:true,name:"测试站",domain:"scoring.example",area:"未提供",registration:"邮件",access:"https://scoring.example",summary:"测评",intro:"测评站点",notice:"无公告",topics:["综合接入"],color:"#123123",
    groups:[{id:"g1",name:"测试",use:"测试",ratio:1,protocol:"openai",modelIds:["gpt"],rpm:null,concurrency:null}]}
  await db.transaction(async tx=>{
    await saveService(tx,site,"QA")
    await tx.run("INSERT INTO private_runs(run_id,viewer_hash,model_id,tested_at,brief,report) VALUES(?,?,?,?,?,?)",
      [brief.id,random(),brief.model,brief.testedAt,JSON.stringify(brief),JSON.stringify(original)])
    await tx.run("INSERT INTO run_visibility(run_id,is_shared,expires_at) VALUES(?,1,0)",[brief.id])
    for(const [id,time] of [["old-channel",brief.testedAt],["recent-channel",brief.testedAt+100]]){
      await tx.run("INSERT INTO model_checks(run_id,service_id,group_id,model_id,line_id,tested_at,is_published,origin,evidence) VALUES(?,?,?,?,?,?,1,'supplier',?)",
        [id,site.id,"g1",brief.model,"main",time,JSON.stringify(evidence)])
      await tx.run("INSERT INTO report_scores(run_id,suite_num,version_label,verdict,score,ability,assessment) VALUES(?,1,?,?,86,NULL,?)",
        [id,suite,brief.verdict,JSON.stringify(details)])
    }
  })
  const url="verification/"+brief.id
  const oldSeal=certificateIssuer(env)({...original,private:false,published:true})
  const report=await request(url)
  assert.equal(report.score,100)
  assert.deepEqual(report.details.items.map(item=>[item.key,item.points,item.max]),[["fingerprint",78,78],["tools",22,22]])
  assert.equal(report.details.evidenceCoverage,100)
  assert.equal(report.details.originalVersion,"RS-ID 3.4 · Chanshui 339216d6")
  assert.equal(report.verdict,"insufficient")
  assert.equal(report.evidence.numeric.targetWeight,.5525)
  assert.equal(report.evidence.injection.tokens,3497)
  assert.ok(report.certificate)
  const verified=await request(url+"?verify="+report.certificate.signature)
  assert.equal(verified.certificate.verified,true)
  assert.equal(verified.score,100)
  const archived=await request(url+"?verify="+oldSeal.signature)
  assert.equal(archived.certificate.verified,true)
  assert.equal(archived.score,86)
  assert.deepEqual(archived.details,details)
  assert.equal((await request(url+"?verify="+"0".repeat(64))).certificate.verified,false)
  assert.equal((await request("verification/old-channel")).score,100)
  assert.equal((await request("verification/recent-channel/history")).entries[0].score,100)
  assert.equal((await ops("ops/checks/"+brief.id)).score,100)
  assert.equal((await ops("ops/checks/old-channel")).score,100)
  for(const summaries of [(await request("verification/public-reports")).rows,(await request("verification/public-reports?source=platform")).rows,
    await request("verification/shared"),(await ops("ops/checks")).rows,(await request("catalog")).checks]){
    assert.ok(summaries.length)
    assert.ok(summaries.every(item=>item.score===100))
    assert.doesNotMatch(JSON.stringify(summaries),/"tokens":3497|候选接近|rawPoints/)
  }
  const [stored]=await db.rows("SELECT report,brief FROM private_runs WHERE run_id=?",[brief.id])
  assert.equal(stored.report,JSON.stringify(original))
  assert.equal(stored.brief,JSON.stringify(brief))
  const [platform]=await db.rows("SELECT score,assessment FROM report_scores WHERE run_id='old-channel'")
  assert.equal(platform.score,86)
  assert.equal(platform.assessment,JSON.stringify(details))
  const unscored=currentReport({...original,score:40,details:{...details,score:40,items:[{...details.items[1],points:40,max:100}]}})
  assert.equal(unscored.score,null)
  assert.deepEqual(unscored.details.items,[])
  const skipped=currentReport({...original,score:100,details:{...details,score:100,items:[{...details.items[0],points:100,max:100}],skippedSections:["注入大小","识图连通"]}})
  assert.equal(skipped.details.evidenceCoverage,82)
  assert.deepEqual(skipped.details.skippedSections,["识图连通"])
  const inconsistent={...original,details:{...details,score:84}}
  assert.equal(currentReport(inconsistent),inconsistent)

  await t.test("历史目标权重按所测型号换算，旧版签章仍显示签发时的分项",async()=>{
    const numeric={...evidence.numeric,claimedReferences:["gpt-5.2"],referenceNumbers:10,minimumSamples:3,targetWeight:.2,topWeight:.8}
    const weighted={...evidence,numeric}
    const prior={...details,score:100,version:suite.replace("3.4","3.5"),items:[
      {key:"fingerprint",name:"数值指纹",max:78,points:78,note:"候选接近",known:true,rawPoints:10,rawMax:10,weight:36},
      {key:"tools",name:"工具调用",max:22,points:22,note:"",known:true,rawPoints:1,rawMax:1,weight:10}
    ]}
    const single={...prior,items:[{...prior.items[0],points:100,max:100}]}
    const legacy={...original,evidence:weighted,private:false,published:true}
    const projected={...legacy,score:100,suite:prior.version,details:{...prior,originalVersion:"RS-ID 3.4 · Chanshui 339216d6"}}
    const nativeBrief={...brief,id:randomUUID(),score:100,suite:prior.version}
    const native={...nativeBrief,details:single,evidence:weighted}
    const owner=await member(app,"ScoreOwner1")
    const ownerId=(await owner("account")).member.id,claim=randomUUID(),grant=randomUUID()
    await db.transaction(async tx=>{
      await tx.run("UPDATE private_runs SET report=? WHERE run_id=?",[JSON.stringify({...original,evidence:weighted}),brief.id])
      await tx.run("INSERT INTO private_runs(run_id,viewer_hash,model_id,tested_at,brief,report) VALUES(?,?,?,?,?,?)",
        [native.id,random(),native.model,native.testedAt,JSON.stringify(nativeBrief),JSON.stringify(native)])
      await tx.run("INSERT INTO run_visibility(run_id,is_shared,expires_at) VALUES(?,1,0)",[native.id])
      // Avoid rounding 55.499...% to 55.5% while extracting only the list fields.
      await tx.run("UPDATE model_checks SET evidence=? WHERE run_id='old-channel'",[JSON.stringify({...evidence,numeric:{...numeric,targetWeight:.5549999999999999}})])
      await tx.run("UPDATE model_checks SET evidence=? WHERE run_id='recent-channel'",[JSON.stringify(weighted)])
      await tx.run("UPDATE report_scores SET version_label=?,score=100,assessment=? WHERE run_id='recent-channel'",[prior.version,JSON.stringify(single)])
      await tx.run("INSERT INTO service_claims(claim_id,member_id,service_id,domain,proof,stage,created_at,verified_at,updated_at,note) VALUES(?,?,?,?,'verified','approved',1,1,1,'')",[claim,ownerId,site.id,site.domain])
      await tx.run("INSERT INTO service_owners(service_id,member_id,claim_id,domain,verified_at) VALUES(?,?,?,?,1)",[site.id,ownerId,claim,site.domain])
      await tx.run("INSERT INTO supplier_consent(grant_id,expires_at,service_id,group_id,model_id,line_id,base_url,protocol_name,model_alias,created_at,agreed_at,summary) VALUES(?,2,?,'g1',?,'main',?,'openai',?,2,2,'')",[grant,site.id,brief.model,site.access,selected.alias])
      await tx.run("INSERT INTO grant_access(grant_id,revoke_hash,suite_enabled) VALUES(?,?,1)",[grant,random()])
      await tx.run("INSERT INTO probe_schedule(grant_id,source_name,repeat_suite,has_website,report_id) VALUES(?,'merchant',0,0,'recent-channel')",[grant])
      await tx.run("UPDATE app_config SET revision=revision+1 WHERE config_id=1")
    })
    for(const signed of [legacy,projected,{...native,private:false,published:true}]){
      const sealed=certificateIssuer(env)(signed)
      const archived=await request("verification/"+signed.id+"?verify="+sealed.signature)
      assert.equal(archived.certificate.verified,true)
      assert.equal(archived.score,signed.score)
      assert.deepEqual(archived.details,signed.details)
    }
    const current=await request(url)
    assert.equal(current.score,37)
    assert.equal(current.suite,suite.replace("3.4","3.6"))
    assert.deepEqual(current.details.items.map(item=>[item.key,item.points,item.max,item.rawPoints,item.rawMax]),[
      ["fingerprint",15,78,20,100],["tools",22,22,1,1]
    ])
    const verified=await request(url+"?verify="+current.certificate.signature)
    assert.equal(verified.certificate.verified,true)
    assert.deepEqual(verified.details,current.details)
    assert.equal((await request(url+"?verify="+oldSeal.signature)).certificate.verified,false)
    const expected=new Map([[brief.id,37],[native.id,20],["old-channel",64],["recent-channel",20]])
    for(const [id,score] of expected){
      assert.equal((await request("verification/"+id)).score,score)
      assert.equal((await ops("ops/checks/"+id)).score,score)
    }
    for(const rows of [(await request("verification/public-reports")).rows,(await request("verification/public-reports?source=platform")).rows,
      await request("verification/shared"),(await ops("ops/checks")).rows,(await request("catalog")).checks,
      (await request("verification/recent-channel/history")).entries,(await request("verification/public-reports?source=supplier&service="+site.id)).rows]){
      assert.ok(rows.length)
      for(const row of rows)assert.equal(row.score,expected.get(row.id),row.id)
      assert.doesNotMatch(JSON.stringify(rows),/"tokens":3497|候选接近|rawPoints|targetWeight|claimedReferences/)
    }
    for(const [row] of [await ops("ops/probe-results"),await owner("account/grants")]){
      assert.equal(row.reportId,"recent-channel")
      assert.equal(row.reportScore,20)
      assert.equal(row.reportSuite,undefined)
    }
    const [stored]=await db.rows("SELECT report FROM private_runs WHERE run_id=?",[native.id])
    assert.equal(stored.report,JSON.stringify(native))
    const [platform]=await db.rows("SELECT score,assessment FROM report_scores WHERE run_id='recent-channel'")
    assert.equal(platform.score,100)
    assert.equal(platform.assessment,JSON.stringify(single))
  })
})

test("历史目标权重仅修订可复现的满分指纹，不误判渠道失败或改写回放、冲突和缺测",()=>{
  const suite="RS-ID 3.5 · Chanshui 339216d6"
  const numeric={claimedReferences:["gpt-5.2"],usedSamples:3,minimumSamples:3,targetWeight:.97}
  const item={key:"fingerprint",name:"数值指纹",known:true,points:100,max:100,rawPoints:10,rawMax:10,note:"与目标吻合"}
  const details={method:"chanshui",version:suite,score:100,verdict:"consistent",reason:"型号指纹吻合，部分渠道检查未通过。",items:[item],skippedSections:[]}
  const original={suite,score:100,details,evidence:{numeric}}
  const report=currentReport(original)
  assert.equal(report.score,97)
  assert.equal(report.details.reason,item.note)
  assert.equal(report.details.verdict,"consistent")
  const failed=currentReport({...original,score:78,details:{...details,score:78,items:[
    {...item,points:78,max:78},
    {key:"tools",name:"工具调用",known:true,points:0,max:22,rawPoints:0,rawMax:1,note:"未完成"}
  ]}})
  assert.equal(failed.score,75)
  assert.equal(failed.details.reason,details.reason)
  assert.equal(currentReport(report),report)
  for(const patch of [{claimedReferences:[]},{usedSamples:2},{minimumSamples:4},{targetWeight:null},{targetWeight:1.1},{replay:["fp_cyclic_wrap"]}]){
    const saved={...original,evidence:{numeric:{...numeric,...patch}}}
    assert.equal(currentReport(saved),saved)
  }
  for(const verdict of ["conflict","review"]){
    const saved={...original,score:0,details:{...details,verdict,score:0,items:[{...item,points:0,rawPoints:0}]}}
    assert.equal(currentReport(saved),saved)
  }
  const incomplete={...original,details:{...details,items:[{...item,rawPoints:undefined}]}}
  assert.equal(currentReport(incomplete),incomplete)
})

test("历史补分可重复运行，保留已评分结果、原始证据和分享范围",async t=>{
  const {db}=await instance(t,"live","score_upgrade")
  const site={id:"migration-test",revision:0,active:true,name:"测试站",domain:"score.example",area:"未提供",registration:"邮件",access:"https://score.example",summary:"测评",intro:"测评站点",notice:"无公告",topics:["综合接入"],color:"#123123",
    groups:[{id:"g1",name:"测试",use:"测试",ratio:1,protocol:"openai",modelIds:["gpt"],rpm:null,concurrency:null}]}
  await db.transaction(tx=>saveService(tx,site,"QA"))
  const base={...makeEvidence(selected,"openai","aligned",0),baseline:"",trials:[],reference:[],control:[],protocol:"openai"}
  const historical={...evaluate(base,selected,"openai"),score:null,version:"RS-ID 2.0",provisional:undefined,
    items:[{name:"返回标识",points:5,max:5,note:""},{name:"响应协议",points:9.3,max:10,note:""},{name:"流式事件",points:14,max:15,note:""},{name:"约束任务",points:13.5,max:15,note:""},{name:"重复一致性",points:10,max:10,note:""}]}
  const evidence={...base,retest:[true,true],profile:{weights:{numeric:30}},numeric:{usedSamples:1,minimumSamples:3,targetWeight:0.0000017,claimedReferences:["opus"],reason:"有效样本不足"}}
  for(const [id,score] of [["unscored",null],["frozen",73],["zero",0],["abstained",null]]){
    const brief={id,service:site.id,model:selected.id,published:false,private:true,verdict:"insufficient",ability:90,score}
    const details=id==="abstained"?evaluate({...base,engine:"chanshui",toolCheck:{state:"incomplete",requests:2}},selected,"openai"):{...historical,score}
    await db.run("INSERT INTO model_checks(run_id,service_id,group_id,model_id,line_id,tested_at,is_published,origin,evidence) VALUES(?,?,?,?,?,?,?,?,?)",
      [id,site.id,"g1",selected.id,"main",1,0,"user",JSON.stringify(evidence)])
    await db.run("INSERT INTO report_scores(run_id,suite_num,version_label,verdict,score,ability,assessment) VALUES(?,?,?,?,?,?,?)",
      [id,1,details.version,"insufficient",score,90,JSON.stringify(details)])
    await db.run("INSERT INTO private_runs(run_id,viewer_hash,model_id,tested_at,brief,report) VALUES(?,?,?,?,?,?)",
      [id,random(),selected.id,1,JSON.stringify(brief),JSON.stringify({...brief,details,evidence})])
  }
  const snapshot=()=>db.rows("SELECT s.run_id,s.score,s.verdict,s.ability,s.assessment,m.evidence,p.brief,p.report FROM report_scores s JOIN model_checks m ON m.run_id=s.run_id JOIN private_runs p ON p.run_id=s.run_id ORDER BY s.run_id")
  const before=await snapshot()
  await db.transaction(completeHistoricalScores)
  const after=await snapshot()
  await db.transaction(completeHistoricalScores)
  assert.deepEqual(await snapshot(),after)
  for(const row of after){
    if(row.run_id!=="unscored"){
      assert.deepEqual(row,before.find(s=>s.run_id===row.run_id))
      continue
    }
    const report=JSON.parse(row.report)
    assert.equal(row.score,61)
    assert.equal(report.score,61)
    assert.equal(JSON.parse(row.brief).score,61)
    assert.equal(row.ability,90)
    assert.equal(row.verdict,"insufficient")
    assert.equal(report.published,false)
    assert.equal(report.private,true)
    assert.deepEqual(JSON.parse(row.assessment),report.details)
    assert.deepEqual(report.details.provisional,{version:"RS-ID 2.1",earned:51.8,possible:85,cap:84})
    assert.equal(report.details.version,"RS-ID 2.0")
    assert.deepEqual(report.evidence,evidence)
    assert.equal(row.evidence,JSON.stringify(evidence))
  }
})

test("网关根路径和完整终点规范化，保留自定义前缀",()=>{
  for(const ending of ["","/","/v1","/v1/","/v1/models","/v1/chat/completions","/v1/responses"]){
    const url="gateway.example/proxy"+ending
    assert.equal(baseAddress(url,inferProtocol(url)),"https://gateway.example/proxy")
  }
  assert.equal(inferProtocol("gateway.example/v1/messages"),"anthropic")
  assert.equal(inferProtocol("api.anthropic.com"),"anthropic")
  assert.equal(inferProtocol("gateway.example/v1/responses"),"responses")
  assert.equal(inferProtocol("generativelanguage.googleapis.com"),"google")
  assert.equal(inferProtocol("gateway.example/v1beta/models"),"google")
  assert.equal(inferProtocol("gateway.example/v1"),"openai")
})
