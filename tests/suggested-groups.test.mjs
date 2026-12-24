import test from "node:test"
import assert from "node:assert/strict"
import {instance,admin,browser,editable} from "./support.mjs"
import {models} from "../src/data.ts"
import {mergeGroupEdits,reviewGroups} from "../src/ops/review-groups.ts"

const manual={manual:true,name:"分组申请",domain:"manual-groups.example",summary:"手动补充的接口分组"}
const first={name:"标准组",protocol:"openai",ratio:0,modelIds:["gpt"],autoAddModels:true}

test("十五个缺少型号的分组和完整分组同时进入审核，保留已读倍率、人工勾选和后续修改",()=>{
  const complete={...first,id:"g1",name:"现有",use:"现有",ratio:1,concurrency:null,rpm:null}
  const unlinked=Array.from({length:15},(_,i)=>({name:"分组"+i,models:[],ratio:i/10,protocol:"openai"}))
  const profile={groups:[complete],accountRead:{unlinked}}
  const [candidate]=unlinked
  const suggested=[{...first,name:candidate.name,ratio:2,autoAddModels:false}]
  const review=reviewGroups(profile,models,[],suggested)
  assert.equal(review.length,16)
  assert.equal(new Set(review.map(g=>g.id)).size,16)
  assert.deepEqual(review.slice(1).map(g=>g.ratio),unlinked.map(g=>g.ratio))
  assert.deepEqual(review[1].modelIds,["gpt"])
  assert.equal(review[1].autoAddModels,false)
  assert.ok(review.slice(2).every(g=>!g.modelIds.length&&g.autoAddModels))
  const changed=review.map((g,i)=>i===1?{...g,ratio:0.33}:g)
  const reloaded=reviewGroups({groups:[complete,{...complete,id:"grp-new",name:candidate.name,modelIds:["mini"]}],accountRead:{unlinked:unlinked.slice(1)}},models,[],suggested)
  const merged=mergeGroupEdits(review,changed,reloaded)
  assert.equal(merged.length,16)
  assert.equal(merged[1].id,"grp-new")
  assert.equal(merged[1].ratio,0.33)
  assert.deepEqual(merged[1].modelIds,["mini"])
  assert.equal(merged[1].autoAddModels,false)
  assert.equal(new Set(merged.map(g=>g.id)).size,16)
})

test("补读和撤销预览只保留已编辑分组，长名称不与完整分组或其他候选冲突",()=>{
  const name="a".repeat(32)
  const source={groups:[{...first,id:"g1",name,use:name,rpm:null,concurrency:null}],
    accountRead:{unlinked:["1","2"].map(id=>({name:name+id,ratio:0,protocol:"openai",models:[]}))}}
  const groups=reviewGroups(source,models,[])
  assert.equal(new Set(groups.map(g=>g.name)).size,3)
  assert.ok(groups.every(g=>g.name.length<=32))
  const original=reviewGroups({groups:[]},models,[])
  const edited=groups.map((g,i)=>i===2?{...g,modelIds:["mini"]}:g)
  const restored=mergeGroupEdits(groups,edited,original)
  assert.equal(restored.length,1)
  assert.deepEqual(restored[0].modelIds,["mini"])
})

test("手动分组单独核对并发布，新增同协议型号只补到启用分组，不重选旧型号或发起探测",async t=>{
  const {app,db}=await instance(t,"live","suggested_groups")
  const ops=await admin(app)
  const {request:guest}=await browser(app)
  const suggestedGroups=[first,{...first,name:"固定组",autoAddModels:false},
    {...first,name:"原生组",protocol:"anthropic",modelIds:["sonnet"]},
    {...first,name:"响应组",protocol:"responses"}]
  for(const invalid of [{hidden:true},{modelIds:["missing-fixture"]},{modelIds:[]},{name:"https://secret.example"}]){
    await guest("applications",{...manual,suggestedGroups:[{...first,...invalid}]},400)
  }
  const {id}=await guest("applications",{...manual,suggestedGroups})
  const dashboard=await ops("ops/dashboard")
  const application=dashboard.applications.find(a=>a.id===id)
  assert.deepEqual(application.suggestedGroups,suggestedGroups)
  assert.deepEqual(application.detected.groups,[])
  await ops("ops/review",{id,approved:true,note:""},409)
  const groups=reviewGroups(application.detected,dashboard.models,dashboard.suites,application.suggestedGroups)
  const {service}=await ops("ops/review",{id,approved:true,note:"已核实",groups})
  assert.deepEqual(service.groups.map(g=>g.modelIds),suggestedGroups.map(g=>g.modelIds))
  const model={id:"qa-next",name:"QA Next",alias:"gpt-5-qa-next",brand:"openai",family:"GPT",vendor:"OpenAI",type:"通用对话"}
  await guest("ops/models",model,[401,403])
  await ops("ops/models",model)
  await ops("ops/models",{...model,id:"qa-codex",name:"QA Codex",alias:"gpt-6-qa-codex"})
  await ops("ops/models",{...model,id:"qa-claude",name:"QA Claude",alias:"claude-qa",brand:"claude"})
  await ops("ops/models",{...model,id:"qa-unknown",name:"QA Unknown",alias:"qa-unidentified",brand:"other"})
  const view=async()=> (await guest("catalog")).services.find(s=>s.id===service.id)
  const live=await view()
  assert.deepEqual(live.groups.map(g=>g.modelIds),[["gpt","qa-next"],["gpt"],["sonnet","qa-claude"],["gpt","qa-codex"]])
  const current=(await ops("ops/dashboard")).services.find(s=>s.id===service.id)
  current.groups[0].modelIds=["gpt"]
  await ops("ops/service",editable(current))
  await ops("ops/models/edit",{...model,name:"QA Renamed"})
  assert.deepEqual((await view()).groups[0].modelIds,["gpt"])
  assert.equal((await db.rows("SELECT grant_id FROM supplier_consent WHERE service_id=?",[service.id])).length,0)
})
