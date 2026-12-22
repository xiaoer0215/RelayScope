import test from "node:test"
import assert from "node:assert/strict"
import {models,byId} from "../src/data.ts"
import {assessSite,wilson,rankings,normalizeRankingPeriod} from "../src/ranking.ts"
import {initialConfig,installConfig,setLineId} from "../src/config.ts"
import {historyFor,overviewFor,installMonitoring,latestFor} from "../src/health.ts"
import {slotMs} from "../src/sample-series.ts"
import {evaluate,loadBriefs} from "../src/verification.ts"
import {defaultSuite,attachSuite,suiteInput} from "../server/suites.ts"
import {makeEvidence} from "../server/fixtures.ts"
import {streamReader,requestFor} from "../server/probe/protocol.ts"
import {runSuite} from "../server/probe/run.ts"

const openai=models.find(item=>item.id==="gpt")
const cloud=byId("cloudpier")
const group=cloud.groups[0]
const until=Date.UTC(2026,11,17,12)
const weights=initialConfig.weights

test("综合榜不接受单日窗口，旧链接按近七天展示",()=>{
  assert.equal(normalizeRankingPeriod("day"),"week")
  assert.equal(normalizeRankingPeriod("week"),"week")
  assert.equal(normalizeRankingPeriod("month"),"month")
  assert.deepEqual(rankings("day","total"),rankings("week","total"))
})

test("新采样到达后综合榜会重新计算，而无新数据时保留稳定名次",()=>{
  installConfig(initialConfig,"live")
  loadBriefs([{id:"ranking-window",service:cloud.id,group:group.id,model:openai.id,line:"main",testedAt:until,
    published:true,activeSuite:true,origin:"supplier",verdict:"consistent",score:95,history:{week:{count:2,passed:2}}}])
  const start=until-2016*slotMs
  const makeSamples=status=>Array.from({length:2016},(_,i)=>({
    line:"main",service:cloud.id,group:group.id,model:openai.id,
    sample:{time:start+i*slotMs,status,code:status==="normal"?"200":"503",note:status==="normal"?"正常":"上游失败"},
    ...(i===0?{schedule:[start,slotMs,2016]}:{})
  }))
  try{
    installMonitoring(until,makeSamples("normal"))
    const healthy=rankings("week","total")
    assert.ok(healthy.lookup.get(cloud.id)?.score!==null)
    assert.equal(rankings("week","total"),healthy)
    installMonitoring(until+slotMs,makeSamples("down"))
    const failed=rankings("week","total")
    assert.notEqual(failed,healthy)
    assert.equal(failed.lookup.get(cloud.id)?.score,null)
    assert.notEqual(failed.lookup.get(cloud.id)?.rank,healthy.lookup.get(cloud.id)?.rank)
  }finally{
    loadBriefs([])
    installConfig(initialConfig,"demo")
    installMonitoring(until,[])
  }
})

test("同一站点先看验真与覆盖门槛，样本量不同的通过率按 Wilson 下限计分",()=>{
  assert.ok(wilson(10,10)<wilson(999,1000))
  const metrics={expected:100,coverage:85,successful:85}
  const row={metrics,count:4,passed:3,report:{verdict:"consistent",activeSuite:true}}
  assert.equal(assessSite(row,weights,"total").score,30*wilson(85,85)+70*wilson(3,4))
  const sparse={...row,metrics:{...metrics,coverage:84,successful:84}}
  assert.equal(assessSite(sparse,weights,"total").reason,"采样覆盖不足")
  assert.equal(assessSite(sparse,weights,"verification").score,100*wilson(3,4))
  assert.equal(assessSite({...row,report:{score:84,verdict:"insufficient"}},weights,"total").score,null)
  assert.equal(assessSite({...row,report:{verdict:"conflict"}},weights,"total").score,null)
  assert.equal(assessSite({...row,report:{verdict:"consistent",activeSuite:false}},weights,"verification").reason,"方案已更新")
  assert.equal(assessSite({...row,metrics:{...metrics,successful:0}},weights,"availability").score,null)
  assert.equal(assessSite({...row,count:1,passed:1},weights,"verification").score,null)
})

test("网站汇总跨分组和型号的公开实测，排除个人结果和私有、自定义、旧版本报告",()=>{
  const target=(g,i,id,count,passed,delta=0)=>({id,service:cloud.id,group:g.id,model:g.models[i].id,line:"main",testedAt:until+delta,published:true,activeSuite:true,origin:"supplier",verdict:"consistent",score:93,history:{week:{count,passed}}})
  const publicRuns=[target(group,0,"a",3,2),target(cloud.groups[1],0,"b",4,4,1)]
  loadBriefs([...publicRuns,...[{private:true},{published:false},{origin:"user"},{custom:true}].map((props,i)=>({...target(group,0,"p"+i,99,99,i+10),...props})),
      {...target(cloud.groups[2],0,"c",7,7,3),activeSuite:false}])
  const {list,eligible,lookup}=rankings("week","total")
  assert.equal(eligible,1)
  assert.equal(new Set(list.map(r=>r.p.id)).size,list.length)
  const top=lookup.get(cloud.id)
  assert.equal(top.rank,1)
  assert.equal(top.report.id,"b")
  assert.equal(top.count,7)
  assert.equal(top.passed,6)
  assert.ok(top.targets>1)
  const coverage=cloud.groups.flatMap(g=>g.models.map(m=>overviewFor(cloud,g,"api","week",m).coverage)).reduce((n,v)=>n+v,0)
  assert.equal(top.metrics.coverage,coverage)
  assert.ok(list.slice(eligible).every(r=>r.reason&&r.rank===0))
  loadBriefs([...publicRuns,{...target(group,0,"later",4,2,20),verdict:"conflict"}])
  assert.equal(rankings().eligible,0)
  loadBriefs([])
  assert.ok(rankings("week","availability").eligible>100)
})

test("正式模式按实际采样统计覆盖，缺失时间段与新站不补齐成功",()=>{
  installConfig(initialConfig,"live")
  assert.equal(setLineId("unused"),"main")
  installMonitoring(until,[
   {line:"main",service:cloud.id,group:group.id,model:openai.id,sample:{status:"normal",code:"200",note:"正常",time:until-300000}},
   {line:"main",service:cloud.id,group:group.id,model:openai.id,sample:{status:"down",code:"503",note:"服务错误",time:until-600000}}
  ])
  assert.equal(latestFor(cloud,group,"api").status,"normal")
  const row=overviewFor(cloud,group,"api","day")
  assert.equal(row.uptime,50)
  assert.equal(row.expected,288)
  assert.equal(row.coverage,2)
  assert.equal(latestFor(cloud,group,"web").status,"unknown")
  assert.equal(historyFor(cloud,group,"api","day").uptime,50)
  assert.equal(overviewFor(cloud,group,"api","day",group.models[1]).coverage,0)
  installConfig(initialConfig,"demo")
  installMonitoring(until,[])
  assert.equal(latestFor({...cloud,simulated:false},group,"api").status,"unknown")
})

test("型号和检测版本独立，证据不足保留参考分，标识不符和对照更接近限制得分",()=>{
  const plan=defaultSuite(openai)
  const anthropic=defaultSuite(models.find(m=>m.id==="sonnet"))
  const gemini=defaultSuite(models.find(m=>m.id==="gemini"))
  assert.notDeepEqual(plan.tasks,anthropic.tasks)
  assert.notDeepEqual(gemini.weights,anthropic.weights)
  for(const s of [plan,anthropic,gemini])assert.ok(suiteInput.safeParse(s).success)
  const good=attachSuite(makeEvidence(openai,"openai","aligned",0),plan)
  assert.equal(evaluate(good,openai,"openai").verdict,"consistent")
  for(const patch of [{baseline:""},{trials:good.trials.slice(0,2)},{control:good.reference}]){
    const scored=evaluate({...good,...patch},openai,"openai")
    assert.equal(scored.verdict,"insufficient")
    assert.equal(scored.score,84)
    assert.equal(scored.provisional.cap,84)
  }
  assert.equal(evaluate({...good,returned:"other"},openai,"openai").score,59)
  assert.equal(evaluate(good,openai,"anthropic").score,59)
  const opposition=evaluate({...good,trials:Array(3).fill(good.control)},openai,"openai")
  assert.equal(opposition.verdict,"conflict")
  assert.ok(opposition.score<=59)
  assert.equal(evaluate({...good,trials:[...Array(3).fill([...good.reference.slice(0,6),...good.control.slice(6)])]},openai,"openai").verdict,"review")
  assert.equal(suiteInput.safeParse({...plan,baseline:"v1",comparison:Array(6).fill({prompt:"重复",target:"A",control:"B"})}).success,false)
})

test("四种协议对分片 SSE、终止事件、用量字段与空响应的判断一致",()=>{
 const sequences={
  openai:[{model:"abc",choices:[{delta:{content:"文"}}]},{choices:[{delta:{content:"本"},finish_reason:"stop"}],usage:{completion_tokens:3}},"[DONE]"],
  responses:[{type:"response.created",response:{model:"abc"}},{type:"response.output_text.delta",delta:"文"},{type:"response.output_text.delta",delta:"本"},{type:"response.completed",response:{model:"abc",status:"completed",usage:{output_tokens:3}}}],
  anthropic:[{type:"message_start",message:{model:"abc",type:"message"}},{type:"content_block_delta",delta:{type:"text_delta",text:"文"}},{type:"content_block_delta",delta:{type:"text_delta",text:"本"}},{type:"message_delta",delta:{stop_reason:"end_turn"},usage:{output_tokens:3}},{type:"message_stop"}],
  google:[{modelVersion:"abc",candidates:[{content:{parts:[{thought:true,text:"省略"},{text:"文"}]}}]},{candidates:[{content:{parts:[{text:"本"}]},finishReason:"STOP"}],usageMetadata:{candidatesTokenCount:3}}]
 }
 for(const [protocol,events] of Object.entries(sequences)){
  const stream=streamReader(protocol)
  let time=0
  for(const event of events){
   const line="data: "+(typeof event==="string"?event:JSON.stringify(event))+"\r\n\r\n"
   stream.push(line.slice(0,4),time)
   time+=100
   stream.push(line.slice(4),time)
  }
  const result=stream.finish(time)
  assert.equal(result.text,"文本")
  assert.equal(result.model,"abc")
  assert.equal(result.usageOK,true)
  assert.ok(result.ended&&result.complete&&result.incremental&&result.structure)
  const empty=streamReader(protocol).finish(100)
  assert.equal(empty.text,"")
  assert.equal(empty.usageOK,false)
  const req=requestFor(protocol,"abc","测试提示","qa-placeholder")
  assert.ok(!req.path.includes("qa-placeholder"))
  assert.ok(!JSON.stringify(req.body).includes("qa-placeholder"))
 }
})
test("流内先后返回不同型号不能被末帧覆盖，报告只保存冲突结果",async()=>{
  const plan=defaultSuite(openai)
  let first=true
  const result=await runSuite(plan,openai,"openai",async()=>{
    const stream=streamReader("openai")
    const packet=(model,finish_reason)=>"data: "+JSON.stringify({model,choices:[{delta:{content:"OK"},finish_reason}]})+"\n\n"
    stream.push(packet(first?"other-private-id":openai.alias,null)+packet(openai.alias,"stop")+"data: [DONE]\n\n")
    first=false
    return stream.finish()
  })
  assert.equal(result.returned,"标识不符")
  assert.equal(result.detectors.find(row=>row.id==="identity").status,"failed")
  assert.deepEqual(result.identityOK,[false,...Array(8).fill(true)])
  assert.doesNotMatch(JSON.stringify(result),/other-private-id/)
})
test("协议观测区分增量、正常结束、终止帧、损坏数据及无响应请求",async()=>{
  const event=value=>"data: "+(typeof value==="string"?value:JSON.stringify(value))+"\n\n"
  const chunk=event({model:openai.alias,choices:[{delta:{content:"测试正文"},finish_reason:"stop"}]})
  const end=event("[DONE]")
  const samples=[
    chunk+end,
    chunk,
    chunk+event("not-json")+end,
    chunk+end+chunk,
    event({model:openai.alias,choices:[{delta:{content:"测试正文"},finish_reason:"length"}]})+end
  ]
  const plan={...defaultSuite(openai),taskEngine:"custom"}
  let i=0
  const result=await runSuite(plan,openai,"openai",async()=>{
    const sample=samples[i++]
    if(!sample)throw new Error("raw-private-upstream-error")
    const stream=streamReader("openai")
    stream.push(sample)
    return {...stream.finish(),sse:true}
  })
  assert.deepEqual(result.protocolEvidence,{total:6,received:5,sse:5,structure:5,delta:5,complete:2,ended:4,identified:5,usage:0,invalid:2})
  assert.deepEqual(result.formatOK,[true,true,false,false,false,false])
  assert.deepEqual(result.streamOK,[true,false,false,false,true,false])
  assert.doesNotMatch(JSON.stringify(result),/测试正文|raw-private|not-json/)
})

test("验真执行只返回有限结构，原始回复、任意上游字段和非选项内容不写入证据",async()=>{
  const plan=defaultSuite(openai)
  const sensitive="mock-return-which-should-never-be-recorded"
  const fake=async()=>({model:sensitive,text:sensitive,structure:true,complete:true,incremental:true,ended:true,usageOK:true})
  const evidence=await runSuite({...plan,baseline:"r1",comparison:Array.from({length:6},(_,i)=>({prompt:"test"+i,target:"A",control:"B"}))},openai,"openai",fake)
  assert.ok(!JSON.stringify(evidence).includes(sensitive))
  assert.equal(evidence.returned,"标识不符")
  assert.ok(evidence.taskOK.every(v=>!v))
  const result=evaluate(evidence,openai,"openai")
  assert.equal(result.verdict,"insufficient")
  assert.ok(Number.isInteger(result.score)&&result.score>=0&&result.score<60)
  await assert.rejects(runSuite(plan,openai,"openai",async()=>({...await fake(),text:""})),/有效文本/)
})
