import assert from "node:assert/strict"
import test from "node:test"
import {randomUUID} from "node:crypto"
import {admin,browser,instance,member,random} from "./support.mjs"
import {projectGptReport} from "../server/fingerprint/waiver.ts"
import {makeEvidence} from "../server/fixtures.ts"
import {saveService} from "../server/repository.ts"
import {classifyIdentity,formatWeight} from "../src/identity-samples.ts"
import {evaluate} from "../src/verification.ts"
import {channelCalculation} from "../src/chanshui-score.ts"

const a="gpt-6.3-astra",b="gpt-6.2-astra",c="gpt-6.2-sol"
const rules={revision:1,pairs:[[a,b]],waiveAbove90:false}
const threshold={revision:1,pairs:[],waiveAbove90:true}
const endpoint="ops/fingerprints/gpt-rules"

function report(target=.8446308834161497,runnerUp=.14799059372147855,failed=false){
  const model={alias:a,id:"gpt"}
  const candidates=[{id:a,weight:target,claimed:true},{id:b,weight:runnerUp,claimed:false}]
    .map(row=>({...row,label:row.id,family:"gpt",familyName:"OpenAI GPT",similarity:.914075,score:0}))
  const evidence={...makeEvidence(model,"openai","aligned",0),kind:"full",engine:"chanshui",preset:"deep",
    vision:{strict:true,recognized:true,score:100},toolCheck:{state:failed?"invalid":"passed",requests:2},
    cache:{known:false,passed:false,requests:1},reference:[],control:[],trials:[],
    numeric:{method:"chanshui",bankId:"sample",referenceNumbers:100,minimumSamples:3,usedSamples:10,targetWeight:target,
      claimedReferences:[a],replay:[],familyAgreement:true,winningFamily:"gpt",familyCovered:true,variantConflict:false,
      state:"match",topWeight:target,candidates,reason:"首选候选与目标型号一致。",samples:[]}}
  const details=evaluate(evidence,model,"openai")
  return {id:randomUUID(),kind:"full",origin:"user",custom:true,private:true,published:false,
    score:details.score,verdict:details.verdict,scoreKind:"channel",suite:details.version,ability:100,testedAt:Date.now()-1000,
    service:"自定义接口",group:"",model:model.id,line:"",modelAlias:a,details,evidence}
}

test("相近 GPT 仅免除已通过核对的指纹项，保留原始权重、覆盖、缺测和其他失分",()=>{
  const raw=report(),copy=structuredClone(raw),adjusted=projectGptReport(raw,rules)
  assert.equal(raw.score,90)
  assert.equal(adjusted.score,100)
  assert.equal(adjusted.details.gptWaiver,"pair")
  assert.equal(adjusted.details.evidenceCoverage,92)
  assert.deepEqual(adjusted.details.skippedSections,["缓存读写"])
  assert.deepEqual(channelCalculation(adjusted.details).items.map(x=>[x.key,x.points]),[["fingerprint",59],["vision",25],["tools",16]])
  assert.equal(adjusted.evidence,raw.evidence)
  assert.deepEqual(raw,copy)
  assert.equal(projectGptReport(raw,threshold),raw)
  const failed=report(.72,.25,true)
  const reviewed=projectGptReport(failed,{...rules,pairs:[[b,a]]})
  assert.equal(reviewed.score,84)
  assert.deepEqual(reviewed.details.items.slice(1),failed.details.items.slice(1))
  assert.equal(projectGptReport(report(.61,.29),rules).gptWaiver,"pair")
  for(const record of [report(.2,.8),report(.6,.2999),report(.8,.15),report(.65,.25)]){
    assert.equal(projectGptReport(record,{...rules,pairs:[[a,c],[c,b]]}),record)
  }
  const notEnough=report(.6,.2999)
  assert.equal(projectGptReport(notEnough,rules),notEnough)
})

test("只看所测型号未舍入的权重，排除回放、冲突、其他家族、快测和缺证",()=>{
  const both={...rules,waiveAbove90:true}
  for(const [weight,expected] of [[.89999999,undefined],[.9,undefined],[.9000000000000001,"above90"]]){
    assert.equal(projectGptReport(report(weight,.08),threshold).gptWaiver,expected)
  }
  assert.equal(formatWeight(.9000000000000001),">90%")
  for(const change of [
    r=>{r.kind="quick"},r=>{r.evidence.kind="quick"},r=>{r.evidence.partial="upstream"},
    r=>{r.details.abilityOnly=true},r=>{r.evidence.numeric.usedSamples=2},r=>{r.evidence.numeric.minimumSamples=11},
    r=>{r.evidence.numeric.replay=["fp_cyclic_wrap"]},r=>{r.evidence.numeric.variantConflict=true},
    r=>{r.evidence.numeric.cross={state:"substituted"}},r=>{r.evidence.numeric.familyAgreement=false},
    r=>{r.evidence.numeric.winningFamily="claude"},r=>{r.evidence.numeric.candidates[0].family="claude"},
    r=>{r.evidence.requested="claude-opus-5.5"},r=>{r.evidence.returned="gpt-6.2-sol"},
    r=>{r.evidence.numeric.claimedReferences=[a,b]},r=>{r.evidence.numeric.targetWeight=.2},
    r=>{r.details.items[0].points--},r=>{r.details.version="Unknown"},r=>{r.verdict="conflict"},
    r=>{r.evidence.numeric.state="suspicious"},r=>{r.evidence.numeric.candidates.reverse()}
  ]){
    const current=report(.92,.07)
    change(current)
    assert.equal(projectGptReport(current,both),current,String(change))
  }
  const other=report(.2,.8)
  other.evidence.numeric.candidates.reverse()
  other.evidence.numeric.topWeight=.8
  assert.equal(projectGptReport(other,both),other)
})

test("免令牌核对也仅在目标明确且样本达标时采用配置，自动识别与系列识别保持原分",()=>{
  const families=new Map([[a,"gpt"],[b,"gpt"]])
  const ranking={engine:"chanshui",winner:a,decision:"ranked",used:4,individual:[a,b,a,a],
    candidates:[{id:a,weight:.84},{id:b,weight:.15}],winningFamily:"gpt"}
  assert.equal(classifyIdentity(ranking,a,families,rules).score,100)
  assert.equal(classifyIdentity(ranking,a,families,threshold).score,84)
  assert.equal(classifyIdentity(ranking,"",families,rules).score,84)
  assert.equal(classifyIdentity(ranking,b,families,rules).score,15)
  assert.equal(classifyIdentity({...ranking,decision:"partial",used:2},a,families,rules).score,null)
  assert.equal(classifyIdentity({...ranking,replay:["fp_cyclic_wrap"]},a,families,rules).score,0)
  const series={...ranking,candidates:[{id:"gpt",weight:.95}]}
  assert.equal(classifyIdentity(series,"gpt",new Map([["gpt","gpt"]]),threshold).score,95)
})

test("管理权限、版本冲突与规则存储，历史详情、摘要与两种已签发证书一致",async t=>{
  const {app,db}=await instance(t,"live","gpt_rules")
  const ops=await admin(app),{request}=await browser(app)
  const review=await member(app,"RulesReviewer")
  await ops("ops/access",{id:(await review("account")).member.id,role:"admin",permissions:["reviews"]})
  await review("account/operator",{})
  await request(endpoint,undefined,401)
  await review(endpoint,undefined,403)
  await review(endpoint,rules,403)
  await ops(endpoint,rules,403,{"csrf-token":""})
  const start=await ops(endpoint)
  assert.deepEqual([start.revision,start.pairs,start.waiveAbove90],[1,[],false])
  assert.ok(start.models.some(row=>row.id===a)&&start.models.some(row=>row.id===b))
  assert.ok(start.models.every(row=>/^gpt/.test(row.id)))
  for(const pairs of [[[a,a]],[[a,b],[b,a]],[[a,"claude-opus-5-5"]],[[a,"gpt-made-up"]],[[a,b,c]]])
    await ops(endpoint,{...rules,pairs},400)
  assert.deepEqual(await ops(endpoint),start)
  const current=report(),high=report(.9000000000000001,.08),edge=report(.9,.08)
  const site={id:"gpt-rules",revision:0,active:true,name:"相近型号测试",domain:"gpt-rules.example",area:"未提供",registration:"邮件",access:"https://gpt-rules.example",summary:"测评",intro:"测试",notice:"无公告",topics:["综合接入"],color:"#123123",
    groups:[{id:"default",name:"标准分组",use:"测试",ratio:1,protocol:"openai",modelIds:["gpt"],rpm:null,concurrency:null}]}
  await db.transaction(async tx=>{
    await saveService(tx,site,"QA")
    for(const r of [current,high,edge]){
      const {details,evidence,...brief}=r
      await tx.run("INSERT INTO private_runs(run_id,viewer_hash,model_id,tested_at,brief,report) VALUES(?,?,?,?,?,?)",
        [r.id,random(),r.model,r.testedAt,JSON.stringify(brief),JSON.stringify(r)])
      await tx.run("INSERT INTO run_visibility(run_id,is_shared,expires_at) VALUES(?,1,0)",[r.id])
    }
    await tx.run("INSERT INTO model_checks(run_id,service_id,group_id,model_id,line_id,tested_at,is_published,origin,evidence) VALUES('platform-gpt',?,'default','gpt','main',?,1,'supplier',?)",
      [site.id,current.testedAt,JSON.stringify(current.evidence)])
    await tx.run("INSERT INTO report_scores(run_id,suite_num,version_label,verdict,score,ability,assessment) VALUES('platform-gpt',1,?,?,90,100,?)",
      [current.suite,current.verdict,JSON.stringify(current.details)])
  })
  const url="verification/"+current.id
  const before=await request(url),catalog=await request("catalog")
  const saved=await ops(endpoint,rules)
  assert.equal(saved.revision,2)
  await ops(endpoint,rules,409)
  const updated=await request("catalog")
  assert.ok(updated.revision>catalog.revision)
  assert.deepEqual(updated.settings.gptFingerprint.pairs,[[b,a]])
  const revised=await request(url)
  assert.deepEqual([before.score,revised.score,revised.gptWaiver],[90,100,"pair"])
  for(const row of [await ops("ops/checks/"+current.id),await ops("ops/checks/platform-gpt"),await request("verification/platform-gpt"),
    updated.checks[0],(await request("verification/public-reports?source=platform")).rows[0]]){
    assert.deepEqual([row.score,row.gptWaiver],[100,"pair"])
  }
  for(const rows of [(await request("verification/public-reports?verdict=consistent")).rows,await request("verification/shared"),(await ops("ops/checks")).rows]){
    const row=rows.find(r=>r.id===current.id)
    assert.deepEqual([row.score,row.gptWaiver],[100,"pair"])
    assert.doesNotMatch(JSON.stringify(rows),/claimedReferences|candidates|rawPoints|targetWeight/)
  }
  const prior=await request(url+"?verify="+before.certificate.signature)
  assert.deepEqual([prior.certificate.verified,prior.score,prior.gptWaiver],[true,90,undefined])
  const cfg=await ops(endpoint,{...threshold,revision:2})
  const withThreshold=await request("verification/"+high.id)
  assert.equal(withThreshold.gptWaiver,"above90")
  assert.equal((await request(url)).score,90)
  const legacyRows=(await request("verification/public-reports")).rows
  assert.equal(legacyRows.find(row=>row.id===high.id).score,100)
  assert.equal(legacyRows.find(row=>row.id===edge.id).score,edge.score)
  await ops("ops/branding",{...updated.settings.branding,subtitle:"本机测试"})
  assert.deepEqual(await ops(endpoint),cfg)
  await ops(endpoint,{revision:3,waiveAbove90:false,pairs:[]})
  for(const report of [revised,withThreshold]){
    const archived=await request("verification/"+report.id+"?verify="+report.certificate.signature)
    assert.equal(archived.certificate.verified,true)
    assert.deepEqual(archived.details,report.details)
    assert.equal(archived.score,100)
  }
  assert.equal((await request(url+"?verify="+"0".repeat(64))).certificate.verified,false)
  assert.equal((await request(url)).score,90)
  const [row]=await db.rows("SELECT report FROM private_runs WHERE run_id=?",[current.id])
  assert.equal(row.report,JSON.stringify(current))
  const [platform]=await db.rows("SELECT score,assessment FROM report_scores WHERE run_id='platform-gpt'")
  assert.equal(platform.score,90)
  assert.deepEqual(JSON.parse(platform.assessment),current.details)
  assert.equal((await db.rows("SELECT operation FROM audit_events WHERE operation='更新 GPT 指纹规则'")).length,3)
})
