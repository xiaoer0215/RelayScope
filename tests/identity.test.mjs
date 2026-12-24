import test from "node:test"
import assert from "node:assert/strict"
import {readFileSync} from "node:fs"
import {createHash} from "node:crypto"
import {createIdentityEngine,loadIdentityReference} from "../src/identity-engine.ts"
import {scoreTone,targetTone} from "../src/report-rating.ts"
import {classifyIdentity,familyOnlyModels,familyRanking,formatWeight,manualNumbers,validateSamples} from "../src/identity-samples.ts"
import {attributeNumeric} from "../server/fingerprint/math.ts"
import {runSuite} from "../server/probe/run.ts"
import {chanshui} from "../server/fingerprint/chanshui.ts"
import {ProbeFailure} from "../server/probe/transport.ts"
import {defaultSuite} from "../server/suites.ts"
import {defaultNumericPlan,requestCounts} from "../src/detection.ts"
import {evaluate} from "../src/verification.ts"
import index from "../src/chanshui-index.json" with {type:"json"}
import fixture from "./fixtures/dubias-opus.json" with {type:"json"}
import claude56 from "./fixtures/dubias-claude-56.json" with {type:"json"}

const read=name=>readFileSync(new URL("../server/data/"+name,import.meta.url))
const raw=read("numeric-reference.json")
const bank=JSON.parse(read("numeric-reference.json"))
const samples=fixture.samples
const inputs=samples.map(s=>({...s,durationMs:10}))
const target="claude-opus-5.5"
const families=new Map(index.models.map(model=>[model.id,model.family]))
const analyze=createIdentityEngine(raw)

test("Dubias 两款 Claude 5.6 留出样本在 API 与免令牌自测中同判，低置信组保留证据不足",()=>{
  for(const {model,group,samples} of claude56.groups){
    const manual=analyze(samples)
    const api=attributeNumeric(samples.map(s=>({...s,durationMs:0})),bank,defaultNumericPlan,[model])
    const weak=model==="claude-opus-5.6"&&group==="group-1"
    assert.equal(manual.winner,model)
    assert.equal(api.candidates[0].id,model)
    assert.equal(api.topWeight,manual.candidates[0].weight)
    assert.equal(api.usedSamples,3)
    assert.equal(api.referenceSamples,36)
    assert.equal(api.referenceNumbers,model==="claude-opus-5.6"?10582:10439)
    assert.equal(api.state,weak?"insufficient":"match")
    assert.equal(classifyIdentity(manual,model,families).decision,weak?"unclear":"aligned")
    assert.equal(api.topWeight>=.6,!weak)
    assert.ok(!api.replay?.length)
  }
})

test("夜间过桥的灯固定，题目参数和失败类型可以解释，原始回答不会写入报告",async()=>{
  const engine=chanshui(),bridge=engine.paper(121).find(q=>q.ID==="Q9")
  assert.ok(bridge.Tags.includes("实例:1,2,7,10"))
  assert.equal(engine.judge(bridge,"最终答案: 10").Earned,12)
  assert.ok(engine.judge(bridge,"最终答案: 17").Tags.includes("忽略定向支架"))
  const model={id:"opus",alias:target,brand:"claude",name:"Opus"}
  const updates=[]
  const report=await runSuite(defaultSuite(model),model,"anthropic",async()=>({
    model:target,text:"internal-reply-marker\n最终答案: 99999",complete:true,structure:true
  }),p=>updates.push(p),false,{personal:true})
  const row=report.taskResults.find(q=>q.index===9)
  assert.equal(row.passed,false)
  assert.equal(row.bridge.times.length,4)
  assert.equal(row.bridge.minutes,Math.max(...row.bridge.times))
  assert.equal(row.bridge.issue,"answer")
  assert.deepEqual(updates.at(-1).tasks[8].bridge,row.bridge)
  assert.equal(JSON.stringify([report,updates]).includes("internal-reply-marker"),false)
})

test("跨阶段共用请求额度，首个请求成功前不并发，遇上游限流后不再发出排队任务",async()=>{
  const model={id:"opus",alias:target,brand:"claude",name:"Opus"}
  const release=Promise.withResolvers(),seen=Promise.withResolvers()
  let count=0,active=0
  const updates=[]
  const result=runSuite(defaultSuite(model),model,"anthropic",async prompt=>{
    const sequence=++count
    if(sequence===1)return {text:"OK",model:target,complete:true,structure:true}
    if(++active===4)seen.resolve()
    await release.promise
    if(sequence===2)throw new ProbeFailure(429,"limit")
    await new Promise(setImmediate)
    return {text:prompt.includes("355")?samples[0].numbers.join(","):"ok",model:target,complete:true,structure:true}
  },p=>updates.push(p),true,{bank,personal:true,tokenizer:true,extension:7})
  assert.equal(count,1)
  await seen.promise
  assert.equal(count,5)
  assert.equal(updates.at(-1).tasks[0].completed,1)
  release.resolve()
  const report=await result
  assert.equal(count,5)
  assert.equal(report.requestCount,count)
  assert.equal(report.partial,"upstream")
  assert.equal(report.calls.length,count)
  assert.equal(report.calls.filter(c=>c.status==="failed").length,1)
  assert.deepEqual(report.numeric.adaptive,{base:3,limit:10,recovery:0})
  assert.equal(report.numeric.usedSamples,2)
  assert.equal(updates.at(-1).detectors.find(row=>row.id==="numeric").valid,2)
})

test("浏览器和 API 的留出样本同源同判，指纹分与候选权重分列",()=>{
  assert.equal(loadIdentityReference(raw).index.engine,"chanshui")
  assert.equal(createHash("sha256").update(raw).digest("hex"),index.checksum)
  for(const count of [1,2,3]){
    const manual=analyze(samples.slice(0,count))
    const api=attributeNumeric(inputs.slice(0,count),bank,defaultNumericPlan,[target])
    const result=classifyIdentity(manual,target,families)
    assert.equal(manual.winner,target)
    assert.equal(manual.version,index.commit)
    assert.equal(manual.used,api.usedSamples)
    assert.equal(manual.candidates[0].weight,api.topWeight)
    assert.equal(result.complete,count===3)
    assert.equal(result.score,count===3?100:null)
    assert.equal(result.decision,count===3?"aligned":"partial")
    assert.equal(api.state,count===3?"match":"insufficient")
  }
  const ranking=analyze(samples)
  assert.equal(classifyIdentity(ranking,"",families).decision,"identified")
  assert.equal(classifyIdentity(ranking,"unknown",families),undefined)
  assert.equal(classifyIdentity(ranking,"gpt-5.4",families).decision,"substituted")
  const uncertain={...ranking,candidates:[{id:target,weight:.9989},{id:"gpt-5.4",weight:.0011}]}
  assert.equal(classifyIdentity(uncertain,"gpt-5.4",families).decision,"suspicious")
  const strong={...ranking,candidates:[{id:target,weight:.999},{id:"gpt-5.4",weight:.001}]}
  assert.equal(classifyIdentity(strong,"gpt-5.4",families).decision,"substituted")
  assert.equal(classifyIdentity(strong,"claude-haiku-4.5",families).decision,"substituted")
  assert.equal(classifyIdentity(strong,"claude-opus-4.8",families).decision,"substituted")
  assert.equal(classifyIdentity(strong,"gpt-5.4",families).score,0)
  assert.throws(()=>analyze(Array(11).fill(samples[0])))
  assert.throws(()=>createIdentityEngine(raw.subarray(0,64)))
})

test("免令牌自测只向缺少专属参考的版本开放系列核对，出现实测别名后恢复型号核对",()=>{
  const catalog=["claude-opus-5-6","claude-sonnet-5-6","claude-opus-5-5","unlisted-fixture"].map(alias=>({id:alias,name:alias,alias}))
  const references=[{id:"claude-opus-5.5",family:"claude",family_name:"Claude",aliases:[]}]
  const initial=familyOnlyModels(catalog,references)
  assert.deepEqual(initial.map(m=>[m.alias,m.family,m.count]),[["claude-opus-5-6","claude",1],["claude-sonnet-5-6","claude",1]])
  const next=familyOnlyModels(catalog,[...references,{...references[0],id:"opus-latest",aliases:["claude-opus-5.6"]}])
  assert.deepEqual(next.map(m=>[m.alias,m.family,m.count]),[["claude-sonnet-5-6","claude",2]])
  assert.deepEqual(familyOnlyModels(catalog,[]),[])
})

test("自动识别显示首选权重，指定系列和具体型号分别按对应目标折算指纹分",()=>{
  const rank={decision:"ranked",version:"fixture",used:3,winner:"gpt-6.2-sol",individual:["gpt-6.2-astra","gpt-6-luna","gpt-6.2-sol"],
    candidates:[["gpt-6.2-sol",.612],["gpt-6.3-astra",.153],["gpt-6.2-astra",.109],["gpt-6-astra",.096],["gpt-4o",.017],["claude-opus-5.5",.013]].map(([id,weight])=>({id,weight}))}
  const labels=new Map(rank.candidates.map(({id})=>[id,id.startsWith("gpt")?"gpt":"claude"]))
  const result=classifyIdentity(rank,"",labels)
  assert.deepEqual([result.weight,result.votes,result.decision],[.612,1,"identified"])
  const grouped=familyRanking(rank,labels),keys=new Map([["gpt","gpt"],["claude","claude"]])
  assert.equal(classifyIdentity(grouped,"gpt",keys).decision,"aligned")
  assert.equal(classifyIdentity(grouped,"claude",keys).decision,"suspicious")
  assert.equal(classifyIdentity(rank,"gpt-6.3-astra",labels).decision,"suspicious")
  assert.equal(classifyIdentity(rank,"gpt-6.3-astra",labels).score,15)
  assert.equal(classifyIdentity(grouped,"gpt",keys).score,99)
  assert.equal(classifyIdentity(grouped,"claude",keys).score,1)
  const low={...rank,candidates:[{id:"gpt-6.2-sol",weight:.8},{id:"gpt-6.3-astra",weight:.2}]}
  assert.equal(classifyIdentity(low,"gpt-6.3-astra",labels).score,20)
  assert.equal(classifyIdentity(low,"",labels).score,80)
  assert.equal(classifyIdentity(familyRanking(analyze(samples.slice(0,2)),families),"claude",keys).decision,"partial")
})

test("未知家族不能通过自动识别或系列核对，显示权重不可跨过判定线",()=>{
  const unknown={...analyze(samples),winningFamily:"unknown"}
  assert.equal(classifyIdentity(unknown,"",families).decision,"unclear")
  const group=familyRanking(unknown,families)
  assert.equal(classifyIdentity(group,"claude",new Map([["claude","claude"]])).decision,"unclear")
  assert.deepEqual([0,.000001,.2601,.599999,.6,.899999,.9,.998999,.999,.999999,1].map(formatWeight),
    ["0%","<0.01%","26.01%","<60%","60%","<90%","90%","<99.9%","99.9%",">99.99%","100%"])
})

test("渠道分与目标权重分别着色，50 和 80 归入下档，缺少样本或参考时不标红",()=>{
  const n={claimedReferences:["model"],usedSamples:3,targetWeight:.5}
  assert.deepEqual([0,49,50,51,80,81,100,null].map(scoreTone),["red","red","red","orange","orange","green","green","neutral"])
  assert.deepEqual([.01,.5,.500001,.5525,.8,.800001,1].map(targetWeight=>targetTone({...n,targetWeight})),["red","red","orange","orange","orange","green","green"])
  assert.deepEqual([.5,.500001,.8,.800001].map(formatWeight),["50%",">50%","80%",">80%"])
  assert.equal(targetTone({...n,usedSamples:0}),"neutral")
  assert.equal(targetTone({...n,claimedReferences:[]}),"neutral")
  assert.equal(targetTone(),"neutral")
})

test("自测检查数字数量、重复前缀及规律样本，兼容全角和说明文字",()=>{
  assert.deepEqual(manualNumbers("前言 22 个。数列为：２１，４７， 15\n355,0,356,91。结束"),[21,47,15,355,91])
  const data=samples[0].numbers
  const rows=[[],data.slice(0,45),Array.from({length:300},(_,i)=>i+1),Array.from({length:300},(_,i)=>data[i%58]),data,[...data.slice(0,100),...samples[1].numbers.slice(100)]]
  const checks=validateSamples(rows.map(numbers=>({numbers,requested:320})))
  assert.deepEqual(checks.map(s=>s.issue),["empty","short",undefined,undefined,undefined,undefined])
  assert.deepEqual(checks.map(s=>s.warning),[undefined,undefined,"pattern","pattern",undefined,"repeated"])
  const repeated=[samples[0],samples[0],samples[0]]
  const rank=analyze(repeated)
  const api=attributeNumeric(repeated,bank,defaultNumericPlan,[target])
  assert.equal(rank.used,3)
  assert.equal(rank.candidates[0].weight,api.topWeight)
  assert.deepEqual(rank.replay,api.replay)
  assert.ok(rank.replay.includes("fp_static_replay"))
  assert.equal(classifyIdentity(rank,target,families).decision,"replay")
  assert.equal(classifyIdentity(rank,target,families).score,0)
  assert.equal(evaluate({requested:target,returned:target,protocol:"anthropic",numeric:api,engine:"chanshui",formatOK:[],streamOK:[],reference:[],control:[],trials:[],taskOK:[],baseline:""},{alias:target},"anthropic").score,0)
})

test("完整 API 验真使用同一批数值指纹，达到停止线后不再发起附加调用",async()=>{
  const model={id:"opus",alias:target,brand:"claude",name:"Opus"}
  const suite=defaultSuite(model)
  let cursor=0
  const evidence=await runSuite(suite,model,"anthropic",async prompt=>{
    const text=prompt.includes("1 到 355")?samples[cursor++].numbers.join(","):"No answer"
    return {text,model:target,structure:true,incremental:true,complete:true,ended:true,usageOK:true}
  },undefined,true,{bank,extension:7,recovery:2})
  assert.equal(cursor,3)
  assert.equal(evidence.requestCount,requestCounts(suite).total)
  assert.equal(evidence.numeric.topWeight,analyze(samples).candidates[0].weight)
  assert.ok(!JSON.stringify(evidence).includes(samples[0].numbers.slice(0,6).join(",")))
  const result=evaluate(evidence,model,"anthropic")
  assert.equal(result.score,100)
  assert.equal(result.verdict,"consistent")
  assert.equal(evidence.numeric.cross,undefined)
})
