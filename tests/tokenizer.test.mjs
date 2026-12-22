import {test} from "node:test"
import assert from "node:assert/strict"
import {readFileSync} from "node:fs"
import {measuredTokens,nextTokenizerProbe,tokenizerEvidence} from "../server/fingerprint/tokenizer.ts"
import {measurePosterior} from "../server/fingerprint/posterior.ts"
import {fingerprintFileSchema} from "../server/fingerprint/schema.ts"
import {defaultSuite} from "../server/suites.ts"
import {runSuite} from "../server/probe/run.ts"
import {personalSuite} from "../server/probe/challenges.ts"
import {ProbeFailure} from "../server/probe/transport.ts"
import {requestCounts} from "../src/detection.ts"
import {evaluate} from "../src/verification.ts"
import {missingTokenizerUsage} from "../src/usage.ts"

const file=fingerprintFileSchema.parse(JSON.parse(readFileSync(new URL("../server/data/numeric-reference.json",import.meta.url),"utf8")))
const bank={...file,id:"numeric-12345678-123456789abc",checksum:"0".repeat(64),createdAt:1}
const tok=bank.tokenizer
const reference=tok.classes.find(item=>item.id==="o200k")
const model={id:"gpt",name:"GPT",alias:"gpt-6.3-astra",brand:"openai"}
const fastSuite=personalSuite(defaultSuite(model),true,false,model.brand,"fast")
const context={bank,tokenizer:true,personal:true,concurrent:{alias:model.alias,injection:true,tools:true}}
test("快速验真并发上限为四，分项超时不终止其他检查，用量按实际发送的请求汇总",async()=>{
  const release=Promise.withResolvers(),progress=[]
  let count=0,active=0,peak=0
  const e=await runSuite(fastSuite,model,"responses",async(prompt,options)=>{
    count++
    active++
    peak=Math.max(peak,active)
    try{
      if(active===4)release.resolve()
      if(count>1)await release.promise
      if(options.system)throw new ProbeFailure("timeout","接口响应超时",false,{outputTokens:3})
      return {model:model.alias,text:"OK",structure:true,sse:true,complete:true,ended:true,usage:{outputTokens:2}}
    }finally{active--}
  },p=>progress.push(p),false,{...context,signal:new AbortController().signal})
  assert.equal(peak,4)
  assert.equal(active,0)
  assert.equal(count,7)
  assert.equal(e.partial,undefined)
  assert.equal(e.injection.issue,"timeout")
  assert.equal(e.toolCheck.state,"unavailable")
  assert.equal(e.usage.outputTokens,15)
  assert.equal(e.calls.find(c=>c.stage==="injection").status,"failed")
  assert.equal(e.requestCount,count)
  assert.equal(e.requestTotal,count)
  const last=progress.at(-1)
  assert.equal(last.completed,count)
  assert.equal(last.total,count)
  for(const step of progress){
    assert.ok(step.completed<=step.requestCount&&step.requestCount<=step.total)
    assert.equal(new Set(step.detectors.map(d=>d.id)).size,step.detectors.length)
  }
  assert.deepEqual(last.detectors.find(d=>d.id==="tokenizer").tokenChecks,{matched:0,compared:0,missing:1})
})
test("附加检查触发限流后只等待在途请求，排队任务不产生额外调用",async()=>{
  const gate=Promise.withResolvers()
  let sent=0
  const snapshot=[]
  const e=await runSuite(fastSuite,model,"responses",async(_,options)=>{
    sent++
    if(options.system){
      setImmediate(gate.resolve)
      throw new ProbeFailure(429,"上游限流")
    }
    if(sent>1)await gate.promise
    return {model:model.alias,text:"OK",complete:true,usage:{outputTokens:3}}
  },p=>snapshot.push(p),false,{...context,signal:new AbortController().signal})
  assert.equal(sent,5)
  assert.equal(e.partial,"upstream")
  assert.equal(e.calls.length,sent)
  assert.equal(e.requestCount,sent)
  assert.equal(e.usage.outputTokens,12)
  assert.deepEqual(e.calls.map(c=>c.stage),["access","numeric","numeric","numeric","injection"])
  assert.equal(snapshot.at(-1).completed,sent)
  assert.equal(snapshot.at(-1).requestCount,sent)
  assert.equal(e.toolCheck,undefined)
})
const expected=(readings,alias=model.alias,setting="auto")=>tokenizerEvidence(tok,readings,alias,setting,.85)
const readings=[{index:-1,tokens:37}]
for(let n=0;n<6;n++){
  const index=nextTokenizerProbe(tok,readings)
  readings.push({index,tokens:37+reference.counts[index]})
}
readings.push({index:-1,tokens:37})
test("分词器差分支持稳定对照、手动指定、缺失和漂移。共用词表不推断具体型号",()=>{
  assert.equal(tok.classes.length,62)
  assert.equal(new Set(readings.slice(1,-1).map(row=>row.index)).size,6)
  const result=expected(readings)
  assert.equal(result.state,"match")
  assert.equal(result.matched,6)
  assert.equal(result.top,"o200k")
  assert.equal(expected(readings,"claude-opus-5-5").state,"observed")
  assert.equal(expected(readings,"gpt-6.3-astra","observe").state,"observed")
  assert.equal(expected(readings,"gpt-6.3-astra","cl100k").state,"review")
  assert.equal(expected([...readings.slice(0,-1),{index:-1,tokens:38}]).state,"drift")
  assert.equal(expected(readings.slice(0,-1)).state,"insufficient")
  assert.equal(expected(readings.map(x=>({...x,tokens:37}))).state,"ambiguous")
  const ambiguous=structuredClone(tok)
  ambiguous.classes[1].counts=[...reference.counts]
  assert.equal(tokenizerEvidence(ambiguous,readings,model.alias,"auto",.85).state,"ambiguous")
  assert.equal(measuredTokens("anthropic",{inputTokens:1,cacheReadTokens:4,cacheWriteTokens:7}),12)
  assert.equal(measuredTokens("openai",{inputTokens:12,cacheReadTokens:4}),12)
  assert.equal(measuredTokens("google",{outputTokens:1}),undefined)
  const probe={stage:"tokenizer",protocol:"anthropic",status:"complete"}
  assert.equal(missingTokenizerUsage([
    {...probe,usage:{inputTokens:0,cacheReadTokens:25}},
    {...probe,status:"incomplete",usage:{inputTokens:42}},
    {...probe,status:"failed",usage:{inputTokens:42}},
    {...probe,usage:{inputTokens:0}},
    {...probe,stage:"numeric",status:"failed"},
  ]),2)
})
test("可选分词器请求遵守预算，未取得空白对照不继续调用，且不改变身份分",async()=>{
  const suite=defaultSuite(model)
  const base=requestCounts(suite)
  assert.equal(base.tokenizer,0)
  const extra=requestCounts(suite,{tokenizerProbes:tok.probes.length})
  assert.equal(extra.total,base.total+14)
  const run=async(include,missing)=>{
    let calls=0
    const progress=[]
    const evidence=await runSuite(suite,model,"openai",async prompt=>{
      calls++
      const isProbe=prompt.startsWith(tok.wrapper.prefix)
      const sample=isProbe?tok.probes.findIndex(item=>tok.wrapper.prefix+item.text+tok.wrapper.suffix===prompt):-1
      const inputTokens=37+(sample<0?0:reference.counts[sample])
      return {model:isProbe?"unrelated-reply":model.alias,text:suite.tasks.find(task=>task.prompt===prompt)?.expected??"OK",
        structure:true,complete:true,ended:true,incremental:true,usageOK:true,usage:missing&&isProbe?undefined:{inputTokens,outputTokens:1}}
    },value=>progress.push(value),true,{bank,tokenizer:include})
    assert.equal(evidence.requestCount,calls)
    assert.equal(progress.at(-1).completed,progress.at(-1).total)
    assert.equal(evidence.detectors.reduce((sum,row)=>sum+row.requestCount,0),calls)
    assert.equal(evidence.detectors.find(row=>row.id==="protocol").observations,base.total)
    assert.equal(evidence.protocolEvidence.total,base.total)
    assert.equal(evidence.returned,model.alias)
    assert.equal(evidence.formatOK.length,base.total)
    assert.ok(!JSON.stringify(evidence).includes(tok.wrapper.prefix))
    if(include)assert.deepEqual(progress.at(-1).detectors.find(r=>r.id==="tokenizer").tokenChecks,{
      matched:evidence.tokenizer.matched,compared:evidence.tokenizer.compared,missing:missing?1:0
    })
    return evidence
  }
  const standard=await run(false,false),checked=await run(true,false),missing=await run(true,true)
  assert.equal(standard.requestCount,base.total)
  assert.equal(checked.requestCount,base.total+13)
  assert.ok(checked.requestCount<=extra.total)
  assert.equal(checked.tokenizer.method,"chanshui-posterior")
  assert.ok(checked.tokenizer.probability>.99)
  assert.equal(checked.tokenizer.state,"match")
  assert.equal(missing.requestCount,base.total+1)
  assert.equal(missing.tokenizer.state,"insufficient")
  assert.deepEqual(evaluate(checked,model,"openai"),evaluate(standard,model,"openai"))
})
test("掺水分词器在输入跳变时保留强匹配，基线漂移时不得把差异判为替换",async()=>{
  // Two anonymized series of token counts. Each cursor represents a probe
  // selected by the original posterior, including the opening/closing controls.
  const verify=async(series,setting="auto")=>{
    let cursor=0,inFlight=0,peak=0
    const verdict=await measurePosterior(tok,model.alias,setting,14,async()=>{
      const index=cursor++
      peak=Math.max(peak,++inFlight)
      if(index===1)await new Promise(setImmediate)
      else await Promise.resolve()
      inFlight--
      return series[index]
    },3)
    assert.equal(peak,3)
    assert.equal(cursor,14)
    return verdict
  }
  const drift=[14,39,30,34,3533,3505,36,27,3508,54,37,42,35,3488]
  const a=await verify(drift)
  assert.equal(a.state,"match")
  assert.equal(a.top,"o200k")
  assert.equal(a.baselineDrift,true)
  assert.equal(a.matched,6)
  assert.equal(a.compared,12)
  assert.ok(Math.abs(a.probability-.9400059191746943)<1e-9)
  const b=await verify([3488,3514,30,3509,3510,58,30,3502,3508,3528,37,3523,3516,3488])
  assert.equal(b.state,"match")
  assert.equal(b.baselineDrift,false)
  assert.equal(b.variableInput,true)
  assert.ok(Math.abs(b.probability-.9869382293314293)<1e-9)
  const conflict=await verify(drift,"cl100k")
  assert.equal(conflict.state,"ambiguous")
})

test("损坏的参考数据禁止激活，空频数、零缩放、分词类别错位均拒绝",()=>{
  for(const mutate of [
    bank=>bank.tokenizer.classes[0].counts.pop(),
    bank=>bank.tokenizer.probes[0].id=bank.tokenizer.probes[1].id,
    bank=>bank.numeric.models[0].counts.fill(0),
    bank=>bank.numeric.robust.hellinger.feature_scale[0]=0,
    bank=>bank.numeric.robust.ordered_blocks.environment_centroids.length=0,
    bank=>bank.numeric.robust.hellinger.centroids[0][0]=1e308
  ]){
    const bad=structuredClone(file)
    mutate(bad)
    assert.equal(fingerprintFileSchema.safeParse(bad).success,false)
  }
})
