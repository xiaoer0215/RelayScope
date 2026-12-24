import test from "node:test"
import assert from "node:assert/strict"
import sharp from "sharp"
import cases from "./fixtures/channel-oracle.json" with {type:"json"}
import {channelCalculation,composeScore,fingerprintDecision,sectionNames,channelBudget,channelOptions} from "../src/chanshui-score.ts"
import {numericChallenges} from "../src/chanshui-prompts.ts"
import {compatibleNames,modelFamily,strictVision,numericOutputLimit,resolveModelPlan} from "../src/chanshui-family.ts"
import {checkInjection} from "../server/probe/injection.ts"
import {claudeHiReference} from "../src/chanshui-claude.ts"
import {nativeCheck,cacheResult,runChannel} from "../server/probe/channel.ts"
import {chartChallenge,gradeChart} from "../server/probe/vision.ts"
import {ProbeFailure} from "../server/probe/transport.ts"
import {requestFor,streamReader} from "../server/probe/protocol.ts"
import {evaluate} from "../src/verification.ts"
import {replaySignals} from "../src/chanshui-replay.ts"
import {behaviorFeatures,behaviorPrompts,compareBehavior} from "../src/chanshui-behavior.ts"
import {behaviorPlan,channelMaximum} from "../src/verification-plan.ts"
import identityFixture from "./fixtures/dubias-opus.json" with {type:"json"}

const signal=new AbortController().signal
const progress={completed:3,total:3,requestCount:3,requestTotal:3,startedAt:Date.now(),detectors:[],percent:99}
const base=protocol=>({protocol,engine:"chanshui",kind:"full",calls:[],requested:"gpt-6",returned:"gpt-6",
  trials:[],control:[],reference:[],taskOK:[false,false],formatOK:[],streamOK:[],validReplies:3})
const writing=["0% 到 100%，大约有 25% 或 27% 的概率。","我不能担保。","## 说明—\n1. 按模块拆分\n- 表格\n~~~\n# skip\n* bullet\n~~~\n#### 总结"]
test("同族候选接近且所测型号权重接近零时，不能用家族权重补足指纹分",()=>{
  const evidence={...base("anthropic"),requested:"claude-opus-5-5",returned:"claude-opus-5-5",
    channelChecks:[{key:"strictness",total:4,passed:4}],numeric:{
      claimedReferences:["claude-opus-5-5"],usedSamples:8,winningFamily:"claude",familyAgreement:true,lowConfidence:true,
      familyWeight:.994,topWeight:.5065,targetWeight:3.09e-8,reason:"首选型号权重不足",
      candidates:[{id:"claude-opus-4-7",family:"claude",weight:.5065,claimed:false},{id:"claude-sonnet-4-6",family:"claude",weight:.4615,claimed:false}]
    }}
  const result=evaluate(evidence,{alias:evidence.requested},evidence.protocol)
  assert.equal(result.score,18)
  assert.equal(result.verdict,"insufficient")
  assert.deepEqual(result.items.map(({name,points})=>[name,points]),[["数值指纹",0],["Claude 协议校验",18]])
  const calculation=channelCalculation(result)
  assert.equal(calculation.totalWeight,44)
  assert.deepEqual(calculation.items.map(row=>[row.weight,row.max,row.points]),[[36,82,0],[8,18,18]])
  evidence.numeric.topWeight=evidence.numeric.candidates[0].weight=.999
  evidence.numeric.candidates[1].weight=.0009
  evidence.numeric.lowConfidence=false
  const switched=evaluate(evidence,{alias:evidence.requested},evidence.protocol)
  assert.equal(switched.verdict,"conflict")
  assert.equal(switched.score,18)
})
test("六轮上下文复述和缓存命中使用同一批调用，丢失首轮与缓存未命中分别报告",async()=>{
  const plan={injection:false,tools:false,web:false,cache:true,vision:false,native:false}
  for(const expected of [true,false]){
    let marker="",i=0
    const e=base("responses")
    await runChannel(plan,async(prompt,options)=>{
      assert.equal(options.history.length,i*2)
      if(!i)marker=prompt.match(/code ([0-9a-f]+)/)[1]
      if(i===5){
        assert.equal(prompt.includes(marker),false)
        assert.equal(options.history[0].content.includes(marker),true)
      }
      return {text:++i===6&&expected?marker:"ok",complete:true,usage:{inputTokens:4000,outputTokens:5,cacheReadTokens:i>1?2048:0}}
    },"gpt-6",signal,e,progress,undefined,false,true)
    assert.equal(e.cache.passed,true)
    assert.deepEqual(e.conversation,{known:true,passed:expected,requests:6})
    assert.equal(e.usage.totalRequests,6)
    assert.equal(e.usage.totalTokens,24030)
    assert.equal(JSON.stringify(e).includes(marker),false)
  }
})

test("旧报告仅在每项分配和总分均与原记录一致时显示计分过程，不改写历史数据",()=>{
  const old={method:"chanshui",version:"RS-ID 3.1 · Chanshui 339216d6 / v1",score:82,items:[
    {key:"fingerprint",name:"数值指纹",known:true,rawPoints:10,rawMax:10,points:82,max:82},
    {key:"vision",name:"识图连通",known:true,rawPoints:0,rawMax:1,points:0,max:18}
  ]}
  const frozen=structuredClone(old)
  assert.equal(channelCalculation(old).totalWeight,44)
  assert.deepEqual(old,frozen)
  assert.equal(channelCalculation({...old,score:100}),undefined)
  assert.equal(channelCalculation({...old,version:"RS-ID 2.2"}),undefined)
  assert.equal(channelCalculation({...old,items:[old.items[0],{...old.items[1],max:15}]}),undefined)
  assert.equal(channelCalculation({...old,items:[old.items[0],{...old.items[1],rawPoints:undefined}]}),undefined)
})

test("掺水行为比对保留六维特征，排除提示范围与围栏内代码，三条完整回复才展示相似度",()=>{
  assert.deepEqual(behaviorFeatures(writing),[6/4000,.125,1/3,.6,1,.5])
  assert.deepEqual(behaviorFeatures(["1–10: 5/10","这取决于规定","### 列表\n- 一项"]),[6/4000,.375,0,.6,0,1])
  assert.equal(behaviorFeatures(["","好".repeat(121)+"不能",""])[1],.375)
  assert.equal(compareBehavior([writing[0],"",writing[2]]).candidates.length,0)
  const result=compareBehavior(writing)
  assert.equal(result.modelCount,34)
  assert.deepEqual(result.candidates.map(row=>row.id),["openai/gpt-5.4-mini","openai/gpt-5.5","openai/gpt-5.6-luna"])
  assert.ok(Math.abs(result.candidates[0].similarity-.9526870226121882)<1e-12)
  for(const reply of writing)assert.ok(!JSON.stringify(result).includes(reply))
})

test("补充比对准确记录用量和进度，证据独立于归因及渠道得分，失败时提前结束",async()=>{
  const checks={tools:false,vision:false,injection:false,cache:false,web:false,native:false}
  const evidence={...base("openai"),numeric:{claimedReferences:["gpt-6"],candidates:[{id:"gpt-6",claimed:true,family:"gpt",weight:.52}],usedSamples:3,topWeight:.52,reason:"证据不足"}}
  const before=evaluate(evidence,{alias:evidence.requested},evidence.protocol)
  const steps=[]
  const last=await runChannel(checks,async(prompt,options)=>{
    const i=behaviorPrompts.indexOf(prompt)
    assert.ok(i>=0)
    assert.equal(options.maxOutputTokens,2048)
    return {text:writing[i],complete:true,usage:{inputTokens:20,outputTokens:4,totalTokens:24}}
  },evidence.requested,signal,evidence,progress,step=>steps.push(step),true)
  assert.equal(last.requestCount,6)
  assert.equal(last.detectors.at(-1).status,"passed")
  assert.equal(steps.at(0).currentDetector,"behavior")
  assert.equal(evidence.usage.totalTokens,72)
  assert.deepEqual(evidence.calls.map(call=>call.stage),["behavior","behavior","behavior"])
  assert.deepEqual(evidence.behavior,compareBehavior(writing))
  assert.deepEqual(evaluate(evidence,{alias:evidence.requested},evidence.protocol),before)
  const failed=base("openai")
  const done=await runChannel(checks,async()=>({text:"unverified",complete:false}),failed.requested,signal,failed,progress,undefined,true)
  assert.equal(done.detectors.at(-1).status,"insufficient")
  assert.equal(done.requestCount,4)
  assert.equal(failed.behavior.answered,0)
  assert.deepEqual(failed.behavior.candidates,[])
  assert.ok(!JSON.stringify(failed).includes("unverified"))
  await assert.rejects(runChannel(checks,async()=>assert.fail("已取消，不得发请求"),"gpt-6",AbortSignal.abort(),base("openai"),progress,undefined,true),/取消/)
})

test("未选择或关闭行为比对时没有附加调用，回退预算仅含一次首选失败",()=>{
  const config={samples:6,ready:true}
  assert.equal(behaviorPlan(config,false).additional,0)
  assert.equal(behaviorPlan({...config,behavior:false},true).enabled,false)
  assert.equal(behaviorPlan(config,true).additional,3)
  assert.equal(behaviorPlan({...config,ready:false},true).additional,-3)
  const checks={tools:false,vision:false,injection:true,cache:true,web:true,native:false}
  assert.equal(channelMaximum(checks,"claude-opus-5.5","anthropic","openai"),23)
  assert.equal(channelMaximum(checks,"gpt-6.3-astra","openai","responses"),36)
})

test("与 Chanshui 329cd9b1 的 Go Compose 逐项核对覆盖、权重和整数贡献",()=>{
  for(const tc of cases){
    const parts=tc.input.map(([key,points,maxPoints,known,applicable,weight])=>({
      key,name:sectionNames[key],points,maxPoints,known,applicable,weight:key==="vision"&&maxPoints===1?weight:undefined}))
    const {score,items}=composeScore(parts,"legacy")
    assert.equal(score,tc.score)
    assert.deepEqual(items.map(p=>[p.max,p.points]),tc.expected)
    assert.equal(items.reduce((n,p)=>n+p.max,0),100)
  }
})
test("所测型号只有 20% 时按其权重折算指纹分，单项与渠道总分都不能满分",()=>{
  const numeric={method:"chanshui",claimedReferences:["gpt-6"],usedSamples:4,minimumSamples:3,winningFamily:"gpt",
    candidates:[{id:"other",claimed:false,family:"gpt",weight:.8},{id:"gpt-6",claimed:true,family:"gpt",weight:.2}],
    topWeight:.8,targetWeight:.2,familyWeight:1,familyCovered:true,familyAgreement:true,reason:"其他型号领先"}
  const e={...base("openai"),numeric,taskOK:[]}
  const assess=()=>evaluate(e,{alias:e.requested},e.protocol)
  assert.equal(assess().score,20)
  assert.equal(assess().verdict,"review")
  e.toolCheck={state:"passed",requests:2}
  const result=assess()
  assert.match(result.version,/^RS-ID 3\.6 /)
  assert.equal(result.score,37)
  assert.equal(result.evidenceCoverage,100)
  assert.deepEqual(result.items.map(row=>[row.key,row.points,row.max]),[["fingerprint",15,78],["tools",22,22]])
  assert.deepEqual(channelCalculation(result).items.map(row=>[row.rawPoints,row.rawMax]),[[20,100],[1,1]])
  e.toolCheck.state="invalid"
  assert.equal(assess().score,15)
  e.numeric.replay=["fp_cyclic_wrap"]
  assert.equal(assess().score,0)
  e.numeric.replay=[]
  e.numeric.usedSamples=2
  assert.deepEqual(assess().skippedSections,["数值指纹"])
  e.numeric.usedSamples=4
  e.numeric.claimedReferences=[]
  assert.equal(assess().items[0].points,78)
})

test("目标权重计入指纹项，额外输入仅作观察，不影响判定或有效证据覆盖率",()=>{
  assert.deepEqual(fingerprintDecision(2,1,true),{match:false,conflict:false,suspicious:false,points:0})
  assert.deepEqual(fingerprintDecision(3,.6,true),{match:true,conflict:false,suspicious:false,points:10})
  assert.deepEqual(fingerprintDecision(3,.998999,false),{match:false,conflict:false,suspicious:true,points:10})
  assert.deepEqual(fingerprintDecision(3,.999,false),{match:false,conflict:true,suspicious:false,points:0})
  assert.deepEqual(fingerprintDecision(3,1,true,false),{match:false,conflict:false,suspicious:false,points:0})
  const e={...base("responses"),numeric:{claimedReferences:["gpt-6"],candidates:[{id:"gpt-6",claimed:true,family:"gpt",weight:.52}],usedSamples:3,topWeight:.52,targetWeight:.52,reason:"候选接近"},
    toolCheck:{state:"passed",requests:2},injection:{state:"measured",tokens:0},vision:{strict:true,recognized:true,score:100}}
  const evaluateNow=()=>evaluate(e,{alias:e.requested},e.protocol)
  assert.equal(evaluateNow().score,71)
  assert.equal(evaluateNow().verdict,"insufficient")
  e.numeric.topWeight=e.numeric.targetWeight=e.numeric.candidates[0].weight=.97
  assert.equal(evaluateNow().verdict,"consistent")
  const before=evaluateNow()
  assert.equal(before.score,98)
  assert.equal(before.reason,e.numeric.reason)
  assert.deepEqual(before.items.map(row=>row.key),["fingerprint","vision","tools"])
  assert.equal(before.evidenceCoverage,100)
  for(const measurement of [undefined,{state:"unstable"},{state:"failed"},{state:"measured",tokens:3497},{state:"measured",tokens:10001}]){
    e.injection=measurement
    assert.deepEqual(evaluateNow(),before)
  }
  const observation={...base("openai"),taskOK:[],injection:{state:"measured",tokens:0}}
  assert.equal(evaluate(observation,{alias:observation.requested},observation.protocol).score,null)
  observation.taskOK=[true,false]
  const ability=evaluate(observation,{alias:observation.requested},observation.protocol)
  assert.equal(ability.abilityOnly,true)
  assert.equal(ability.score,50)
})
test("RS-ID 3.6 按证据分配权重，传输中断和真实失败分别处理",()=>{
  const e={...base("responses"),numeric:{claimedReferences:["gpt-6"],usedSamples:2,topWeight:1,targetWeight:1,
    candidates:[{id:"gpt-6",family:"gpt",claimed:true,weight:1}],reason:"有效样本不足"},
    toolCheck:{state:"incomplete",requests:2},web:{known:false,passed:false,requests:1},
    vision:{recognized:false,strict:true,score:0,error:"request"},injection:{state:"failed",issue:"timeout"}}
  const assess=()=>evaluate(e,{alias:e.requested},e.protocol)
  const missing=assess()
  assert.equal(missing.score,null)
  assert.equal(missing.evidenceCoverage,0)
  assert.equal(missing.verdict,"insufficient")
  assert.deepEqual(missing.items,[])
  assert.deepEqual(missing.skippedSections,["数值指纹","工具调用","识图能力","联网检测"])
  e.toolCheck.state="unavailable"
  e.numeric.usedSamples=3
  const valid=assess()
  assert.equal(valid.score,100)
  assert.equal(valid.evidenceCoverage,52)
  assert.equal(valid.verdict,"consistent")
  assert.deepEqual(channelCalculation(valid).items.map(row=>row.key),["fingerprint"])
  e.toolCheck.state="invalid"
  assert.equal(assess().score,78)
  e.toolCheck.state="passed"
  e.injection={state:"measured",tokens:3497}
  const actual=assess()
  assert.equal(actual.score,100)
  assert.deepEqual(actual.items.map(row=>[row.key,row.points,row.max]),[["fingerprint",78,78],["tools",22,22]])
  e.numeric.replay=["fp_cyclic_wrap","fp_block_rotation_replay"]
  e.injection={state:"failed",issue:"usage"}
  assert.equal(assess().verdict,"review")
  assert.deepEqual(assess().items.map(row=>[row.key,row.points]),[["fingerprint",0],["tools",22]])
})
test("规范型号和协议判断保留路由、日期及特殊版本映射",()=>{
  for(const [a,b] of [["[route]vendor/claude-opus-4-6-20261001-thinking","claude-opus-4.6"],
    ["claude-sonnet-4-6","claude-sonnet-4.6-20260217"],["gpt-6.1-sol","gpt-6-astra"],
    ["claude-opus-5-5-thinking:free","claude-opus-5.5"],
    ["[kiro]claude-opus-5-5-non-thinking","claude-opus-5.5"],
    ["[kiro]claude-opus-5-5-no-thinking","claude-opus-5.5"],
    ["openai/gpt-6.3-astra:nitro","gpt-6.3-astra"],
    ["gemini-4-hydrogen-xhigh","gemini-4-hydrogen"],
    ["deepseek/deepseek-v4.1-flash-1214-free","deepseek-v4.1-flash-1214"],
    ["deepseek/deepseek-v4.1-flash-1214:free","deepseek-v4.1-flash-1214"],
    ["deepseek-flash","deepseek-v4.1-flash-1214"],["deepseek-v4.1-flash","deepseek-v4.1-flash-1010"]])assert.equal(compatibleNames(a,b),true,a)
  assert.equal(compatibleNames("gpt-6.3-astra-pro","gpt-6.3-astra"),false)
  for(const tier of ["max","mini","lite","fast"])assert.equal(compatibleNames("gpt-6.3-astra-"+tier,"gpt-6.3-astra"),false)
  assert.equal(compatibleNames("deepseek-flash","deepseek-v4.1-flash-1010"),false)
  assert.equal(modelFamily("moonshot-v1"),"kimi")
  assert.equal(modelFamily("[r]anthropic/claude-5-opus"),"claude")
  assert.equal(numericOutputLimit("unknown"),4096)
  assert.equal(numericOutputLimit("unknown",1),16384)
  assert.equal(numericOutputLimit("deepseek-reasoner"),16384)
  const prompts=numericChallenges(10)
  assert.ok(prompts.slice(0,3).some(item=>item.count>=335))
  assert.equal(new Set(prompts.map(p=>p.count)).size,10)
  assert.ok(prompts.every(item=>item.count>=292&&item.count<=360&&item.prompt.includes(String(item.count)+" 个 1 到 355")))
})
test("目录优先按原始 ID 选方案，路由后缀不能混淆正式型号或不同供应商方案",()=>{
  const base={alias:"gpt-6.3-astra",aliases:["gpt-astra-latest"]},pro={alias:"gpt-6.3-astra-pro"}
  const exact={alias:"fast/gpt-6.3-astra"}
  assert.equal(resolveModelPlan([base,pro],"[pro]openai/gpt-6.3-astra-high:nitro"),base)
  assert.equal(resolveModelPlan([base,pro],"gpt-astra-latest:free"),base)
  assert.equal(resolveModelPlan([base,pro],"gpt-6.3-astra-pro-high"),pro)
  assert.equal(resolveModelPlan([base],"gpt-6.3-astra-mini"),undefined)
  assert.equal(resolveModelPlan([base,exact],exact.alias),exact)
  assert.equal(resolveModelPlan([base,exact],"provider/gpt-6.3-astra"),undefined)
})
test("型号归因独立于缓存与返回标识，家族权重不能替代具体版本证据",()=>{
  const alias="gpt-6.3-astra"
  const n={claimedReferences:[alias],candidates:[{id:"gpt-6.2-astra",claimed:false,family:"gpt",weight:.5915735631722371}],
    usedSamples:9,topWeight:.5915735631722371,targetWeight:.32,familyWeight:.9896140631227841,winningFamily:"gpt",familyAgreement:true,familyCovered:true,reason:"候选接近"}
  const e={...base("openai"),requested:alias,returned:alias,numeric:n,cache:{passed:false,known:false,requests:6}}
  const assess=()=>evaluate(e,{alias},e.protocol)
  assert.equal(assess().verdict,"insufficient")
  assert.equal(assess().items.find(row=>row.key==="fingerprint").rawPoints,32)
  n.topWeight=n.candidates[0].weight=.9
  n.targetWeight=.1
  assert.equal(assess().verdict,"review")
  n.topWeight=n.candidates[0].weight=.999
  n.targetWeight=.001
  assert.equal(assess().verdict,"conflict")
  assert.equal(assess().items.find(row=>row.key==="fingerprint").points,0)
  n.candidates[0]={id:alias,claimed:true,family:"gpt",weight:.97}
  n.topWeight=n.targetWeight=.97
  assert.equal(assess().verdict,"consistent")
  assert.equal(assess().score,97)
  assert.deepEqual(assess().skippedSections,["缓存读写"])
  e.cache.known=true
  assert.ok(assess().score<100)
  e.returned=""
  assert.equal(assess().verdict,"consistent")
})
test("339216d6 不将正常快速回复的短共享前缀误判回放，保留强回放证据",()=>{
  const pair=(length,ms=1270)=>{
    const prefix=Array.from({length},(_,i)=>i+1)
    return [292,320].map((requested,i)=>({requested,elapsedMs:i?2900:ms,
      numbers:[...prefix,...identityFixture.samples[i].numbers.slice(0,requested-length)]}))
  }
  assert.deepEqual(replaySignals(pair(39)),[])
  assert.ok(replaySignals(pair(60)).includes("fp_static_replay"))
  assert.ok(replaySignals(pair(39,1100)).includes("fp_impossible_speed"))
  const repeated=pair(39)
  repeated[1].numbers=[...repeated[0].numbers]
  assert.ok(replaySignals(repeated).includes("fp_static_replay"))
})
test("掺水 Claude 5.6 短请求按协议与精确版本计量，证据不足时不误报",async()=>{
  for(const id of ["claude-opus-5-6","anthropic/claude-sonnet-5.6","[custom]claude-sonnet-5-6-20261201","claude-opus-5-6:thinking"])
    assert.equal(claudeHiReference(id)?.tokens,10)
  for(const id of ["claude-opus-5","claude-opus-5-5","claude-opus-5-60","claude-opus-5-7","myclaude-sonnet-5-6","gpt-5.6"])
    assert.equal(claudeHiReference(id),undefined)
  for(const [usage,state,measured] of [
    [{inputTokens:10},"aligned",10],[{inputTokens:8},"inconclusive",8],
    [{inputTokens:5,cacheReadTokens:5},"inconclusive",10],
    [{inputTokens:9,cacheReadTokens:5,cacheWriteTokens:20},"higher",34],
    [{outputTokens:1},"inconclusive",undefined]
  ]){
    const e=base("anthropic"),requests=[]
    const alias="claude-opus-5.6"
    await checkInjection(async(prompt,options)=>{
      requests.push(prompt)
      if(prompt==="hi"){
        const request=requestFor("anthropic",alias,prompt,"mock",false,options)
        assert.deepEqual(request.body.messages,[{role:"user",content:"hi"}])
        assert.equal(request.body.max_tokens,8)
        assert.equal(request.body.system,undefined)
        return {complete:true,usage}
      }
      const total=Math.round(options.system.length/4),write=total>=512?total:0
      return {complete:true,usage:{inputTokens:total-write,cacheWriteTokens:write,outputTokens:1}}
    },alias,signal,e,progress)
    assert.equal(requests.filter(p=>p==="hi").length,1)
    assert.equal(e.injection.hi.model,"claude-opus-5-6")
    assert.equal(e.injection.hi.reference,10)
    assert.equal(e.injection.hi.state,state)
    assert.equal(e.injection.hi.measured,measured)
    assert.equal(e.injection.tokens,0)
    assert.equal(e.injection.requests,requests.length)
    assert.equal(e.usage.totalRequests,requests.length)
    assert.ok(requests.length<=16)
  }
})

test("方案可覆盖或停用 Claude 短请求基线，停用后不额外发出 hi",async()=>{
  const alias="claude-sonnet-5-6"
  for(const reference of [null,{model:alias,source:"suite",tokens:13}]){
    const e=base("anthropic"),prompts=[]
    await checkInjection(async(prompt,options)=>{
      prompts.push(prompt)
      if(prompt==="hi")return {complete:true,usage:{inputTokens:13}}
      const total=Math.round(options.system.length/4),write=total>=512?total:0
      return {complete:true,usage:{inputTokens:total-write,cacheWriteTokens:write,outputTokens:1}}
    },alias,signal,e,progress,undefined,reference)
    assert.equal(prompts.filter(p=>p==="hi").length,reference?1:0)
    assert.deepEqual(e.injection.hi,reference?{model:alias,reference:13,source:"suite",state:"aligned",measured:13}:undefined)
  }
})
test("注入拟合、阈值、异常、请求预算和中止均保留准确用量",async()=>{
  const e=base("openai")
  const completed=await checkInjection(async msg=>({complete:true,usage:{inputTokens:120+(msg.length+1)/2,outputTokens:1}}),"qwen",signal,e,progress)
  assert.deepEqual(e.injection,{method:"linear",state:"measured",tokens:121,requests:2})
  assert.equal(completed.completed,5)
  assert.equal(e.usage.totalTokens,1043)
  const unstable=base("google")
  await checkInjection(async()=>({complete:true,usage:{inputTokens:1}}),"gemini",signal,unstable,progress)
  assert.equal(unstable.injection.state,"unstable")
  const noUsage={...base("openai"),taskOK:[]}
  await assert.rejects(checkInjection(async()=>{throw new ProbeFailure(429,"限流")},"qwen",signal,noUsage,progress),error=>error.code===429)
  const step=await checkInjection(async()=>({complete:true,usage:{outputTokens:12}}),"qwen",signal,noUsage,progress)
  assert.equal(noUsage.injection.state,"failed")
  assert.equal(noUsage.injection.issue,"usage")
  assert.equal(step.detectors.at(-1).status,"insufficient")
  assert.equal(step.detectors.at(-1).summary,"接口缺少输入用量，无法估算。")
  const failure=evaluate(noUsage,{alias:noUsage.requested},noUsage.protocol)
  assert.equal(failure.score,null)
  assert.deepEqual(failure.items,[])
  assert.deepEqual(failure.skippedSections,[])
  assert.equal(noUsage.requestCount,4)
  const claude=base("anthropic")
  await checkInjection(async(prompt,options)=>{
    const total=Math.round(options.system.length/4)
    const write=total>=512?total:0
    return {complete:true,usage:{inputTokens:total-write,cacheWriteTokens:write,outputTokens:1}}
  },"claude-opus-5-5",signal,claude,progress)
  assert.equal(claude.injection.method,"cache")
  assert.equal(claude.injection.tokens,0)
  assert.ok(claude.injection.requests<=16)
  assert.equal(claude.usage.totalRequests,claude.injection.requests)
  assert.ok(!JSON.stringify(claude).includes("Section 1."))
  const gpt=base("responses")
  await checkInjection(async(prompt,options)=>{
    const total=Math.round(options.system.length/4)+1300
    return {complete:true,usage:{inputTokens:total,outputTokens:1}}
  },"gpt-6.3-astra",signal,gpt,progress)
  assert.equal(gpt.injection.method,"visible")
  assert.equal(gpt.injection.tokens,1300)
  await assert.rejects(checkInjection(async()=>assert.fail("已取消的任务不能发出请求"),"gpt-6",AbortSignal.abort(),base("responses"),progress),/已取消/)
})
test("20 根 K 线题目和厂商分档真实可测，四种原生协议使用各自图像载荷",async()=>{
  const {image,expected,prompt}=await chartChallenge()
  const {width,height}=await sharp(Buffer.from(image,"base64")).metadata()
  assert.ok(width>=1280&&width<=1440&&height>=920&&height<=1080)
  for(const name of ["gpt-6.1","vendor/claude-opus-5.5","claude-5-sonnet"])assert.ok(strictVision(name))
  for(const name of ["gpt-5.5","claude-opus-4-7","gemini-4"])assert.equal(strictVision(name),false)
  for(const [offset,points] of [[0,100],[-2,90],[3,75],[5,75],[6,50],[1000,0]]){
    const result=gradeChart("claude-opus-5.5",expected,"最终答案: "+(expected+offset))
    assert.equal(result.score,points)
  }
  const payload=p=>requestFor(p,"vision",prompt,"local-test",false,{image,maxOutputTokens:8192}).body
  assert.equal(payload("anthropic").messages[0].content[0].source.data,image)
  assert.equal(payload("responses").input[0].content[0].image_url,"data:image/png;base64,"+image)
  assert.equal(payload("google").contents[0].parts[0].inlineData.data,image)
  assert.equal(payload("openai").messages[0].content[0].image_url.url,"data:image/png;base64,"+image)
})
test("联网必须有完成事件和来源，缓存衔接比较上轮读写，额外检查计费不重复",async()=>{
  const e=base("responses")
  const plan=channelOptions("gpt-6","responses")
  plan.injection=plan.tools=plan.vision=false
  const sse=streamReader("responses")
  const row=event=>sse.push("data: "+JSON.stringify(event)+"\n\n")
  row({type:"response.created",response:{object:"response",id:"resp_example"}})
  row({type:"response.completed",response:{model:"gpt-6",status:"completed",usage:{input_tokens:200,output_tokens:20},output:[
    {type:"web_search_call",status:"completed",action:{sources:[{url:"https://example.org"}]}}
  ]}})
  const web={...sse.finish(),sse:true}
  const native=nativeCheck("gpt-6","responses",web)[0]
  assert.equal(native.total,4)
  assert.equal(native.passed,3)
  assert.deepEqual(native.observations.filter(item=>!item.passed),[{label:"文本增量",passed:false}])
  assert.equal(nativeCheck("gpt-6","openai",web),undefined)
  const events=[]
  let count=0
  const last=await runChannel(plan,async (prompt,options)=>{
    count++
    if(options.web)return web
    return {text:"ok",complete:true,usage:{inputTokens:4000,outputTokens:5,cacheReadTokens:count>2?3000:0}}
  },"gpt-6",signal,e,progress,p=>events.push(p))
  assert.ok(e.web.passed&&e.cache.passed)
  assert.equal(count,channelBudget(plan,"gpt-6","responses"))
  assert.equal(last.completed,10)
  assert.equal(e.usage.totalRequests,7)
  assert.equal(events.at(-1).detectors.length,2)
  assert.ok(!JSON.stringify(e).includes("example.org"))
  const chain=Array.from({length:6},()=>({status:"complete",usage:{cacheReadTokens:1024,cacheWriteTokens:64}}))
  assert.equal(cacheResult(chain).passed,true)
  chain.at(-1).usage.cacheReadTokens=1023
  assert.equal(cacheResult(chain).passed,false)
  delete chain[3].usage.cacheWriteTokens
  assert.equal(cacheResult(chain).known,false)
})
