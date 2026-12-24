import test from "node:test"
import assert from "node:assert/strict"
import dns from "node:dns/promises"
import https from "node:https"
import {EventEmitter} from "node:events"
import {syncBuiltinESMExports} from "node:module"
import {admin,browser,instance,random} from "./support.mjs"
import {claudeBudget,claudeRules} from "../src/chanshui-claude.ts"
import {checkClaude,claudeParameterError} from "../server/probe/claude-specific.ts"
import {claudeDeclaredLimit} from "../server/probe/models.ts"
import {ProbeFailure} from "../server/probe/transport.ts"

const opus="claude-opus-5-6",sonnet="claude-sonnet-5-6",address="https://claude.vendor.example/relay/v1"
const baseline={status:"running",completed:1,total:1,requestCount:1,requestTotal:1,startedAt:1,protocol:"anthropic",detectors:[]}
const valid={model:opus,complete:true,ended:true,structure:true,text:"OK"}
const rules=claudeRules(opus,"claude")
const evidence=()=>({protocol:"anthropic",calls:[{stage:"access",status:"complete",protocol:"anthropic"}]})

function mockGateway(t,token,respond){
  const calls=[]
  t.mock.method(dns,"lookup",async host=>{
    assert.equal(host,"claude.vendor.example")
    return {address:"93.184.216.34",family:4}
  })
  syncBuiltinESMExports()
  t.after(()=>{t.mock.restoreAll();syncBuiltinESMExports()})
  t.mock.method(https,"request",(options,receive)=>{
    const request=new EventEmitter()
    request.end=body=>{
      const {method,path,headers}=options
      assert.equal(options.servername,"claude.vendor.example")
      assert.equal(headers["x-api-key"]??headers.Authorization?.slice(7),token)
      assert.ok(!path.includes(token)&&!body?.includes(token))
      const sent=body?JSON.parse(body):undefined
      calls.push({method,path,sent})
      const {code=200,json}=respond(method,path,sent)
      const response=new EventEmitter()
      response.statusCode=code
      response.headers={"content-type":"application/json"}
      response.destroy=()=>{}
      queueMicrotask(()=>{
        receive(response)
        response.emit("data",Buffer.from(JSON.stringify(json)))
        response.emit("end")
      })
    }
    return request
  })
  return calls
}
const message=(model,text="OK")=>({json:{type:"message",role:"assistant",model,content:[{type:"text",text}],stop_reason:"end_turn",usage:{input_tokens:10,output_tokens:1}}})
const payload=(plan,token)=>({share:false,address,alias:plan.alias,protocol:"anthropic",kind:"full",preset:"fast",token,suiteNumber:plan.number,
  bankId:plan.numeric.bankId,requestLimit:1+plan.numeric.samples+claudeBudget(true,true),claudeChecks:true,claudeKnowledge:true})

test("5.6 规则精确匹配厂商、版本和型号，含糊或含冲突的拒绝信息保持不定",()=>{
  assert.equal(claudeRules("[team]anthropic/claude-opus-5.6-20261221","claude").model,opus)
  assert.equal(claudeRules("claude-sonnet-5.6","claude").model,sonnet)
  for(const alias of ["claude-opus-5-60","claude-sonnet-5-5","claude-haiku-5-6","custom-claude-opus-5-6"])assert.equal(claudeRules(alias,"claude"),undefined)
  assert.equal(claudeRules(opus,"openai"),undefined)
  for(const [key,text,expected] of [
    ["temperature","'claude-opus-5-6' does not support temperature","unsupported"],
    ["betweenTools","thinking.type between_tools is not supported on anthropic/claude-opus-5.6","unsupported"],
    ["forcedTool","tool_choice is not supported for model claude-sonnet-5-6","otherModel"],
    ["forcedTool","claude-opus-5-6 does not support temperature","unknown"],
    ["temperature","temperature is not supported for this model","unknown"],
    ["temperature","claude-opus-5-6: temperature must be a number","unknown"],
    ["temperature","claude-opus-5-6 does not support images. Payload: temperature 0.5","unknown"],
    ["temperature","temperature not supported on claude-opus-5-6 or claude-sonnet-5-6","unknown"]
  ])assert.equal(claudeParameterError(key,opus,text),expected)
})

test("专属核对只计实际发出的请求，网关忽略参数、内容截断和未知答案不当作型号通过",async()=>{
  const e=evidence(),steps=[]
  const replies=[valid,{...valid,truncated:true},{...valid,ended:false},{...valid,text:"C"},{...valid,text:"B",search:{executed:true}}]
  const last=await checkClaude({rules,checks:true,knowledge:true,signal:new AbortController().signal,
    ask:async()=>replies.shift(),metadata:async()=>undefined},e,baseline,step=>steps.push(step))
  assert.deepEqual(e.claude.parameters,{betweenTools:"accepted",forcedTool:"unknown",temperature:"unknown"})
  assert.equal(e.claude.output.declared,undefined)
  assert.deepEqual(e.claude.knowledge.results.map(row=>row.state),["unknown","unknown"])
  assert.equal(last.detectors.at(-1).status,"insufficient")
  assert.equal(last.requestCount,7)
  assert.equal(last.requestTotal,7)
  assert.ok(steps.every(step=>step.requestCount<=step.requestTotal))
  assert.equal(e.calls.length,7)
  assert.equal(e.claude.requests,6)
  assert.equal(e.validReplies,undefined)
})

test("限流、余额不足和提前结束保留已完成的专属核对，不继续发送或保留错误正文",async()=>{
  for(const code of [401,402,403,429,"finish"]){
    const controller=new AbortController(),e=evidence()
    let calls=0
    const work=checkClaude({rules,checks:true,knowledge:true,signal:controller.signal,ask:async()=>{
      if(++calls===1)return valid
      if(code==="finish")controller.abort("finish")
      throw new ProbeFailure(code,"PRIVATE_RESPONSE")
    },metadata:async()=>assert.fail("unexpected metadata")},e,baseline,()=>{})
    await assert.rejects(work,error=>code==="finish"?error==="finish":error.stopsRun&&error.code===code)
    assert.equal(calls,2)
    assert.equal(e.claude.requests,2)
    assert.equal(e.claude.parameters.betweenTools,"accepted")
    assert.equal(e.calls.length,3)
    assert.equal(e.calls.at(-1).status,code==="finish"?"incomplete":"failed")
    assert.ok(!JSON.stringify(e).includes("PRIVATE_RESPONSE"))
  }
})

test("读取输出声明必须匹配同一型号且是正整数，不接受列表或上下文上限",async t=>{
  const token=random(),signal=new AbortController().signal
  const replies=[{id:sonnet,max_tokens:128000},{id:opus,max_tokens:"128000"},{id:opus,max_input_tokens:1000000},
    {id:opus,max_tokens:-1},{id:opus,max_tokens:4.5},{id:opus,max_tokens:64000}]
  const calls=mockGateway(t,token,()=>({json:replies.shift()}))
  for(const expected of [undefined,undefined,undefined,undefined,undefined,64000])
    assert.equal(await claudeDeclaredLimit(address,opus,token,signal),expected)
  assert.equal(await claudeDeclaredLimit(address,"../"+opus,token,signal),undefined)
  assert.equal(await claudeDeclaredLimit(address,token.slice(0,8)+"/"+opus,token.slice(0,8),signal),undefined)
  assert.equal(calls.length,6)
  assert.ok(calls.every(row=>row.method==="GET"&&row.path==="/relay/v1/models/"+opus))
})

test("Opus 和 Sonnet 5.6 方案与报告保留各自参考、受限请求和知识题结果，不保存原始内容",async t=>{
  const {app,db}=await instance(t,"live","claude_observation")
  const {request}=await browser(app)
  const token=random(),plans=await request("verification/plans")
  const calls=mockGateway(t,token,(method,path,sent)=>{
    if(method==="GET")return {json:{id:decodeURIComponent(path.split("/").at(-1)),type:"model",max_tokens:128000,name:"PRIVATE_RESPONSE"}}
    const key=sent.thinking?"between_tools":sent.tool_choice?"tool_choice":sent.temperature===.5?"temperature":""
    if(key)return {code:key==="temperature"?422:400,json:{error:{message:sent.model+" does not support "+key+". PRIVATE_RESPONSE"}}}
    const prompt=sent.messages[0].content
    return message(sent.model,prompt.startsWith("2025年11")?"A":prompt.startsWith("2025年10")?"B":"OK")
  })
  for(const model of [opus,sonnet]){
    const plan=plans.find(row=>row.alias===model)
    assert.equal(plan.claudeChecks,true)
    const alias="anthropic/"+model.replace("5-6","5.6")
    const input={...payload(plan,token),alias}
    const start=calls.length
    const {id}=await request("verification/custom",input)
    const {evidence:e}=await request("verification/"+id)
    const exp=calls.slice(start)
    assert.equal(exp.length,input.requestLimit)
    assert.equal(e.requestCount,exp.length)
    assert.equal(e.calls.length,exp.length)
    assert.equal(e.claude.model,model)
    assert.equal(e.claude.requests,6)
    assert.equal(e.claude.revision.length,40)
    assert.deepEqual(e.claude.parameters,{betweenTools:"unsupported",forcedTool:"unsupported",temperature:"unsupported"})
    assert.deepEqual(e.claude.output,{reference:128000,declared:128000})
    assert.equal(e.claude.knowledge.reference,"2025-10-04")
    assert.deepEqual(e.claude.knowledge.results.map(row=>row.state),["correct","correct"])
    assert.deepEqual(e.calls.slice(-6).map(row=>row.claudeCheck),["betweenTools","forcedTool","temperature","metadata","knowledge","knowledge"])
    assert.equal(e.usage.totalRequests,exp.length-4)
    assert.equal(e.usage.reportedRequests,e.usage.totalRequests)
    assert.equal(e.calls.filter(call=>call.parameterRejected).length,3)
    assert.deepEqual(exp.slice(-6).map(row=>row.sent?.max_tokens),[16,16,16,undefined,128,128])
    assert.deepEqual(exp.at(-6).sent.thinking,{type:"between_tools"})
    assert.deepEqual(exp.at(-5).sent.tool_choice,{type:"any"})
    assert.equal(exp.at(-5).sent.tools[0].name,"lookup_sample")
    assert.equal(exp.at(-4).sent.temperature,.5)
    assert.equal(exp.at(-3).path,"/relay/v1/models/"+encodeURIComponent(alias))
    assert.ok(exp.every(row=>!row.sent||row.sent.model===alias&&!Object.hasOwn(row.sent,"claudeParameter")))
    const [stored]=await db.rows("SELECT report FROM private_runs WHERE run_id=?",[id])
    for(const secret of [token,"PRIVATE_RESPONSE","马姆达尼","高市早苗"])assert.equal(stored.report.includes(secret),false)
  }
})

test("未选、协议不符、超出预算和后台关闭时不触发专属请求",async t=>{
  const {app}=await instance(t,"live","claude_options")
  const ops=await admin(app),{request}=await browser(app),token=random()
  const calls=mockGateway(t,token,(_method,_path,sent)=>message(sent.model))
  const plan=(await request("verification/plans")).find(row=>row.alias===opus)
  const input=payload(plan,token)
  await request("verification/custom",{...input,requestLimit:input.requestLimit-1},409)
  await request("verification/custom",{...input,protocol:"openai"},409)
  await request("verification/custom",{...input,alias:"claude-opus-5-60"},409)
  assert.equal(calls.length,0)
  const normal={...input,requestLimit:input.requestLimit-6}
  delete normal.claudeChecks
  delete normal.claudeKnowledge
  const {id}=await request("verification/custom",normal)
  const prior=await request("verification/"+id)
  assert.equal(prior.evidence.claude,undefined)
  assert.equal(calls.length,normal.requestLimit)
  const [{suite}]=await ops("ops/suites/"+plan.model)
  await ops("ops/suites",{...suite,claudeChecks:false})
  const updated=(await request("verification/plans")).find(row=>row.alias===opus)
  assert.equal(updated.claudeChecks,false)
  await request("verification/custom",{...input,suiteNumber:updated.number},409)
  assert.equal(calls.length,normal.requestLimit)
})

test("Messages 回退到兼容 Chat 接口后不向其发送 Claude 专属参数和模型查询",async t=>{
  const {app}=await instance(t,"live","claude_fallback")
  const {request}=await browser(app),token=random()
  const calls=mockGateway(t,token,(_method,path,sent)=>path.endsWith("/messages")?{code:404,json:{}}:
    {json:{model:sent.model,choices:[{message:{role:"assistant",content:"OK"},finish_reason:"stop"}]}})
  const plan=(await request("verification/plans")).find(row=>row.alias===opus)
  const input=payload(plan,token)
  const {id}=await request("verification/custom",{...input,routing:{declared:["anthropic","openai"],fallback:"openai"}})
  const {evidence:e}=await request("verification/"+id)
  assert.equal(e.protocol,"openai")
  assert.equal(e.claude,undefined)
  assert.equal(calls.length,input.requestLimit-6+1)
  assert.ok(calls.slice(1).every(row=>row.path.endsWith("/chat/completions")&&!row.sent.thinking&&!row.sent.tool_choice))
})

test("参数和知识题可独立运行，读取型号受限不会改变正常评分，额度中止保留实际次数",async t=>{
  const {app}=await instance(t,"live","claude_independent")
  const {request}=await browser(app),token=random()
  let status=404
  const calls=mockGateway(t,token,(method,_path,sent)=>{
    if(method==="GET")return {code:status,json:{error:{message:"PRIVATE_RESPONSE"}}}
    return message(sent.model,sent.messages[0].content.startsWith("2025年")?"A":"OK")
  })
  const plan=(await request("verification/plans")).find(row=>row.alias===sonnet)
  const input=payload(plan,token)
  async function run(claudeChecks,claudeKnowledge){
    const before=calls.length
    const requestLimit=1+plan.numeric.samples+claudeBudget(claudeChecks,claudeKnowledge)
    const {id}=await request("verification/custom",{...input,claudeChecks,claudeKnowledge,requestLimit})
    const report=await request("verification/"+id)
    const e=report.evidence
    assert.equal(e.requestCount,calls.length-before)
    assert.equal(e.calls.length,e.requestCount)
    assert.ok(e.requestCount<=requestLimit)
    return report
  }
  const first=await run(false,false),parameters=await run(true,false),knowledge=await run(false,true)
  assert.equal(parameters.evidence.claude.requests,4)
  assert.equal(parameters.evidence.claude.knowledge,undefined)
  assert.equal(parameters.evidence.claude.output.declared,undefined)
  assert.equal(parameters.evidence.partial,undefined)
  assert.equal(knowledge.evidence.claude.requests,2)
  assert.equal(knowledge.evidence.claude.parameters,undefined)
  assert.deepEqual(knowledge.evidence.claude.knowledge.results.map(row=>row.state),["correct","incorrect"])
  for(const report of [parameters,knowledge]){
    assert.equal(report.details.score,first.details.score)
    assert.equal(report.details.verdict,first.details.verdict)
    assert.ok(!JSON.stringify(report).includes("PRIVATE_RESPONSE"))
  }
  status=402
  const {evidence:e}=await run(true,true)
  assert.equal(e.partial,"upstream")
  assert.equal(e.claude.requests,4)
  assert.equal(e.claude.knowledge,undefined)
  assert.equal(e.calls.at(-1).claudeCheck,"metadata")
  assert.equal(e.calls.at(-1).status,"failed")
})
