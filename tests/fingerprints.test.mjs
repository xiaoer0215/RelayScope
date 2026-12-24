import test from "node:test"
import assert from "node:assert/strict"
import {readFileSync} from "node:fs"
import {attributeNumeric,scoreNumbers,parseNumbers,resolveReferences} from "../server/fingerprint/math.ts"
import {fingerprintFileSchema} from "../server/fingerprint/schema.ts"
import {defaultNumericPlan,defaultDetectors,requestCounts} from "../src/detection.ts"
import {evaluate,numericPolicy} from "../src/verification.ts"
import {defaultSuite} from "../server/suites.ts"
import {runSuite,ProbeFailure} from "../server/probe/run.ts"
import {numericThresholds} from "../src/fingerprint-types.ts"
import {requestFor} from "../server/probe/protocol.ts"

const sequence=(sample=0,high=false)=>Array.from({length:300},(_,i)=>(high?236:1)+(i*i*3+i*47+Math.floor(i*i/19)+sample*19)%120)
const input=(sample,high=false)=>({numbers:sequence(sample,high),requested:300,durationMs:10+sample})
function syntheticBank(){
  const h=Array.from({length:355},(_,i)=>i<120?1:-120/235),norm=Math.sqrt(h.reduce((sum,value)=>sum+value*value,0))
  const center=h.map(value=>value/norm),counts=Array(355).fill(1)
  return {format:"relayscope-numeric-v1",id:"numeric-ffffffff-111111111111",checksum:"1".repeat(64),createdAt:1,
    label:"Synthetic unit-test fixture",source:"https://example.org/reference",sourceCommit:"f".repeat(40),
    notice:"Synthetic data for deterministic unit tests. This is not an LLM baseline.",
    numeric:{models:[{id:"target-model",display_name:"Target",family:"target",family_name:"Target",counts},
      {id:"control-model",display_name:"Control",family:"control",family_name:"Control",counts}],
      robust:{model_order:["target-model","control-model"],hellinger:{feature_mean:Array(355).fill(0),feature_scale:Array(355).fill(1),nuisance_basis:[],centroids:[center,center.map(value=>-value)]},
        ordered_blocks:{weight:0,feature_mean:Array(74).fill(0),feature_scale:Array(74).fill(1),nuisance_basis:[],centroids:[Array(74).fill(0),Array(74).fill(0)],environment_centroids:[]}},
      calibration:{"1":{beta:5},"2":{beta:5},"3":{beta:5}},method:{name:"Unit test",range:[1,355],alpha:.5,ordered_block_weight:0},minimum_valid_numbers:80}}
}
const plan={...defaultNumericPlan,referenceMode:"manual",referenceIds:["target-model"]}
test("一组有效样本不计算跨组一致性，补采仅替换无效样本并服从双方预算",async()=>{
  const model={id:"test",alias:"target-model",name:"Target",brand:"claude"}
  const run=async(failures,recovery,options={})=>{
    const suite={...defaultSuite(model),taskEngine:"custom",numeric:{...plan,...options.plan}}
    const progress=[]
    let count=0
    const result=await runSuite(suite,model,"anthropic",async prompt=>{
      let text=suite.tasks.find(task=>task.prompt===prompt)?.expected
      if(!text){
        const index=count++
        if(failures[index]==="http")throw new ProbeFailure(503,"上游请求未完成")
        text=failures[index]??sequence(index,options.control).join(",")
      }
      return {model:model.alias,text,structure:true,complete:true,ended:true,incremental:true,sse:true}
    },step=>progress.push(step),true,{bank:syntheticBank(),recovery,extension:options.extension})
    assert.equal(result.requestCount,result.requestTotal)
    assert.equal(result.requestCount,requestCounts(suite).total+count-3)
    assert.equal(progress.at(-1).completed,result.requestTotal)
    assert.equal(progress.at(-1).detectors.find(d=>d.id==="numeric").total,count)
    assert.equal(result.protocolEvidence.total,result.requestCount)
    return result
  }
  const failure=["http",undefined,"no numbers"]
  const first=await run(failure,undefined)
  assert.equal(first.numeric.usedSamples,1)
  assert.equal(first.numeric.samples[0].httpStatus,503)
  assert.equal(first.numeric.samples[2].error,"empty")
  assert.equal(first.numeric.agreement,0)
  assert.equal(numericThresholds({...first.numeric,agreement:1}).agreement.value,null)
  const partial=evaluate(first,model,"anthropic")
  assert.equal(partial.verdict,"insufficient")
  assert.deepEqual(partial.skippedSections,["数值指纹"])
  assert.deepEqual(partial.items,[])
  assert.equal(partial.provisional,undefined)
  assert.equal(partial.score,null)
  assert.equal(numericThresholds(first.numeric).weight.value,first.numeric.topWeight)
  assert.ok(numericThresholds(first.numeric).margin.value>0)
  const filled=await run(failure,2)
  assert.deepEqual(filled.numeric.adaptive,{base:3,limit:5,recovery:2})
  assert.equal(filled.numeric.state,"match")
  assert.equal(filled.numeric.usedSamples,3)
  assert.deepEqual(filled.numeric.samples.map(s=>!!s.supplemental),[false,false,false,true,true])
  const oneMissing=await run(["http"],2)
  assert.equal(oneMissing.numeric.samples.length,4)
  assert.deepEqual(oneMissing.numeric.samplingRounds.map(r=>[r.attempted,r.valid]),[[3,2],[4,3]])
  assert.equal((await run([],2)).numeric.samples.length,3)
  const recovered=await run(["http","http","http"],2,{extension:7})
  assert.equal(recovered.numeric.usedSamples,0)
  assert.deepEqual(recovered.numeric.samplingRounds,[{attempted:3,valid:0}])
  assert.equal(recovered.numeric.samples.length,3)
  assert.equal((await run(["http","http",undefined],2,{extension:7})).numeric.samples.length,6)
  const mismatch=await run([],2,{control:true,extension:7})
  assert.equal(mismatch.numeric.state,"mismatch")
  assert.equal(mismatch.numeric.samples.length,3)
  assert.equal(mismatch.numeric.samplingRounds[0].stopWeight,.999)
  assert.equal((await run(failure,2,{plan:{recoveryBudget:1}})).numeric.samples.length,4)
  assert.equal((await run(failure,2,{plan:{referenceIds:[]}})).numeric.samples.length,3)
})
test("达到型号判定线但未达到提前结束线时，逐轮保留实际累计结果，达到上限后不再发请求",async()=>{
  const model={id:"test",alias:"target-model",name:"Target",brand:"openai"}
  const suite={...defaultSuite(model),numeric:plan}
  const bank=syntheticBank()
  bank.numeric.calibration["3"].beta=.5
  const updates=[]
  let sent=0
  const evidence=await runSuite(suite,model,"openai",async prompt=>({
    model:model.alias,text:prompt.includes("1 到 355")?sequence(sent++).join(","):"OK",complete:true,structure:true
  }),p=>updates.push(p),true,{bank,personal:true,extension:7,recovery:2})
  assert.equal(evidence.numeric.state,"match")
  assert.equal(sent,10)
  const history=evidence.numeric.samplingRounds
  assert.deepEqual(history.map(({attempted,valid,leader})=>[attempted,valid,leader]),[3,6,9,10].map(n=>[n,n,"target-model"]))
  for(const round of history){
    assert.equal(round.stopWeight,.90)
    assert.ok(round.weight>=.60&&round.weight<round.stopWeight)
  }
  assert.equal(history.at(-1).weight,evidence.numeric.topWeight)
  const live=updates.flatMap(p=>p.detectors.filter(d=>d.id==="numeric"&&d.status==="running"))
  assert.ok(live.length>0&&live.every(d=>d.maximum===10))
  assert.ok(live.some(d=>d.valid===3&&d.stopWeight===.90&&d.topWeight===history[0].weight))
  assert.equal(JSON.stringify(history).includes(sequence(0).slice(0,6).join(",")),false)
})
test("固定提交的 TypeScript 数值特征与原 Chanshui Go 实现逐项一致",()=>{
  const file=JSON.parse(readFileSync(new URL("../server/data/numeric-reference.json",import.meta.url),"utf8"))
  const golden=JSON.parse(readFileSync(new URL("./fixtures/numeric-oracle.json",import.meta.url),"utf8"))
  assert.equal(file.sourceCommit,golden.sourceCommit)
  for(let sample=0;sample<3;sample++){
    const numbers=Array.from({length:300+sample*17},(_,i)=>(i*i*17+31*i+7+sample*53+(i%7)*sample*11)%355+1)
    const scores=scoreNumbers(numbers,file.numeric)
    assert.equal(scores.length,golden.scores[sample].length)
    scores.forEach((score,i)=>assert.ok(Math.abs(score-golden.scores[sample][i])<1e-12,"sample "+sample+" model "+i))
  }
  assert.equal(fingerprintFileSchema.safeParse(file).success,true)
  assert.deepEqual(parseNumbers("说明 9。数据 17, 26, 53, 355 后记 7"),[17,26,53,355])
  assert.deepEqual(resolveReferences(file.numeric,["claude-opus-5-5"]),["claude-opus-5.5"])
  assert.deepEqual(resolveReferences(file.numeric,["claude-opus","gpt-latest","gpt-6.3-astra-pro"]),[])
})
test("数值归因要求足够样本、区分度和一致性，未知映射与重复前缀不判真伪",()=>{
  const bank=syntheticBank(),inputs=[input(0),input(1),input(2)]
  const good=attributeNumeric(inputs,bank,plan,["target-model"])
  assert.equal(good.state,"match")
  assert.equal(good.usedSamples,3)
  assert.equal(good.agreement,1)
  assert.ok(good.targetWeight>.99)
  const conflict=attributeNumeric(inputs,bank,{...plan,referenceIds:["control-model"]},["control-model"])
  assert.equal(conflict.state,"mismatch")
  assert.equal(conflict.familyAgreement,false)
  assert.equal(attributeNumeric(inputs.slice(0,2),bank,plan,["target-model"]).state,"insufficient")
  assert.equal(attributeNumeric(inputs,bank,{...plan,referenceIds:[]},["target-model"]).state,"unmapped")
  assert.equal(attributeNumeric(inputs,bank,{...plan,referenceIds:["target-model","retired-id"]},["target-model"]).state,"unmapped")
  const replay=attributeNumeric([input(0),input(0),input(0)],bank,plan,["target-model"])
  assert.equal(replay.state,"insufficient")
  assert.equal(replay.usedSamples,3)
  assert.ok(replay.replay.includes("fp_static_replay"))
  const partial=input(1)
  partial.numbers.splice(0,100,...input(0).numbers.slice(0,100))
  const cycling={...input(0),numbers:Array.from({length:300},(_,i)=>[12,84,51,206,343,9,110][i%7])}
  const unusable=attributeNumeric([input(0),partial,cycling],bank,plan,["target-model"])
  assert.equal(unusable.usedSamples,3)
  assert.ok(unusable.replay.includes("fp_static_replay"))
  assert.equal(unusable.state,"insufficient")
  const mixed=[input(0),input(1),input(2,true)]
  assert.equal(attributeNumeric(mixed,bank,{...plan,minimumAgreement:1},["target-model"]).state,"match")
  const close=structuredClone(bank)
  close.numeric.robust.hellinger.centroids[1]=close.numeric.robust.hellinger.centroids[0]
  assert.equal(attributeNumeric(inputs,close,plan,["target-model"]).state,"insufficient")
  assert.equal(fingerprintFileSchema.safeParse({...bank,id:undefined,checksum:undefined,createdAt:undefined}).success,false)
  const {id,checksum,createdAt,...file}=bank
  const damaged=structuredClone(file)
  damaged.numeric.robust.model_order.reverse()
  assert.equal(fingerprintFileSchema.safeParse(damaged).success,false)
})
test("只有家族基线时按同一组阈值区分复核和冲突，不以同厂商替代具体型号",()=>{
  const bank=syntheticBank(),inputs=[input(0),input(1),input(2)]
  bank.numeric.models[0].family="openai"
  const assess=()=>attributeNumeric(inputs,bank,defaultNumericPlan,["gpt-unlisted"])
  const conflict=assess()
  assert.deepEqual(conflict.claimedReferences,[])
  assert.equal(conflict.familyCovered,true)
  assert.equal(conflict.familyAgreement,true)
  assert.equal(conflict.state,"mismatch")
  bank.numeric.calibration["3"].beta=1
  assert.equal(assess().state,"suspicious")
  assert.equal(attributeNumeric(inputs,bank,{...plan,referenceIds:[]},["gpt-unlisted"]).state,"unmapped")
  assert.equal(attributeNumeric(inputs,bank,defaultNumericPlan,["completely-unknown"]).familyCovered,false)
  const empty=attributeNumeric([],bank,defaultNumericPlan,["gpt-unlisted"])
  assert.equal(empty.familyAgreement,null)
  assert.equal(empty.winningFamily,"unknown")
})

test("完整执行的真实请求计数与预算一致，共享观测不冒充额外调用且不保留原始响应",async()=>{
  const model={id:"test",alias:"target-model",name:"Target",brand:"openai",family:"Test",vendor:"Test",type:"test"}
  const suite={...defaultSuite(model),numeric:plan,weights:numericPolicy}
  let calls=0,numeric=0
  const expected=requestCounts(suite).total,progress=[]
  const evidence=await runSuite(suite,model,"openai",async(prompt,options)=>{
    calls++
    const task=suite.tasks.find(task=>task.prompt===prompt)
    const numberPrompt=prompt.includes("1 到 355")
    if(numberPrompt)assert.equal(options.maxOutputTokens,4096)
    return {model:model.alias,text:numberPrompt?sequence(numeric++).join(", "):task?.expected??"OK",
      structure:true,complete:true,ended:true,incremental:true,usageOK:true,usage:{inputTokens:10,outputTokens:20,totalTokens:30}}
  },value=>progress.push(value),true,{bank:syntheticBank()})
  assert.equal(calls,expected)
  assert.equal(evidence.requestCount,calls)
  assert.equal(evidence.detectors.reduce((sum,row)=>sum+row.requestCount,0),calls)
  assert.equal(evidence.detectors.find(row=>row.id==="protocol").requestCount,0)
  assert.equal(evidence.detectors.find(row=>row.id==="protocol").observations,calls)
  assert.equal(evidence.usage.totalTokens,calls*30)
  assert.equal(evidence.numeric.state,"match")
  assert.equal(evidence.taskResults.length,9)
  assert.deepEqual(evidence.iq,{score:0,answered:9,total:9})
  assert.equal(progress.at(-1).percent,99)
  assert.equal(evaluate(evidence,model,"openai").verdict,"consistent")
  const partial={...evidence,baseline:"limited",reference:["A"],control:["B"],trials:[["B"]]}
  assert.equal(evaluate(partial,model,"openai").verdict,"consistent")
  assert.equal(evaluate(partial,model,"openai").method,"chanshui")
  const opposite={...evidence,baseline:"contradiction",reference:Array(6).fill("A"),control:Array(6).fill("B"),trials:Array(3).fill(Array(6).fill("B"))}
  assert.equal(evaluate(opposite,model,"openai").score,100)
  assert.equal(evaluate({...evidence,returned:""},model,"openai").verdict,"consistent")
  assert.equal(evaluate({...evidence,returned:"标识不符"},model,"openai").verdict,"consistent")
  const contrary=attributeNumeric([input(0,true),input(1,true),input(2,true)],syntheticBank(),plan,[model.alias])
  const conflict=evaluate({...evidence,numeric:{...contrary,cross:{state:"aligned",winner:"target-model"}}},model,"openai")
  assert.equal(conflict.verdict,"conflict")
  assert.equal(conflict.score,0)
  assert.deepEqual(conflict.items.map(row=>[row.key,row.points,row.max]),[["fingerprint",0,100]])
  const sparse={...evidence,numeric:attributeNumeric([input(0)],syntheticBank(),plan,["target-model"])}
  const observed=evaluate(sparse,model,"openai")
  assert.equal(observed.verdict,"insufficient")
  assert.equal(observed.score,null)
  assert.equal(observed.evidenceCoverage,0)
  assert.equal(observed.provisional,undefined)
  assert.ok(!JSON.stringify(evidence).includes(sequence(0).join(", ")))
})
test("独立禁用检测项会同步排除执行和计分，数值采样获得独立输出预算",async()=>{
  const model={id:"test",alias:"target-model",name:"Target",brand:"openai"}
  const suite={...defaultSuite(model),detectors:defaultDetectors.map(item=>({...item,enabled:item.id==="access"}))}
  let calls=0
  const evidence=await runSuite(suite,model,"openai",async()=>{calls++;return {model:model.alias,text:"OK",structure:true,complete:true,ended:true,incremental:true}},undefined,true,{bank:syntheticBank()})
  assert.equal(calls,1)
  assert.equal(evidence.numeric,undefined)
  assert.equal(evidence.detectors.find(row=>row.id==="ability").status,"skipped")
  const measured=evaluate(evidence,model,"openai")
  assert.deepEqual(measured.items,[])
  assert.equal(measured.score,null)
  assert.deepEqual(measured.skippedSections,[])
  assert.equal(measured.verdict,"insufficient")
  for(const protocol of ["openai","responses","anthropic","google"]){
    const request=requestFor(protocol,"gpt-6.3-astra","numeric","temporary-key",false,{maxOutputTokens:8192})
    const budget=request.body.max_tokens??request.body.max_completion_tokens??request.body.max_output_tokens??request.body.generationConfig?.maxOutputTokens
    assert.equal(budget,8192)
    assert.ok(!JSON.stringify(request.body).includes("temporary-key"))
    if(protocol==="google")assert.equal(request.body.generationConfig.temperature,undefined)
  }
})
