import test from "node:test"
import assert from "node:assert/strict"
import {createHash} from "node:crypto"
import {readFileSync} from "node:fs"
import {admin,browser,instance,member} from "./support.mjs"
import {parseDubiasSnapshot} from "../server/fingerprint/dubias.ts"
import {activeBank,installFingerprints,saveBank} from "../server/fingerprint/repository.ts"
import {changeCapture} from "../server/fingerprint/capture-bank.ts"
import {captureMessages} from "../src/capture-types.ts"

const file=JSON.parse(readFileSync(new URL("../server/data/numeric-reference.json",import.meta.url),"utf8"))
const sha="a".repeat(40)
function snapshot(){
  const numeric=structuredClone(file.numeric)
  const r=numeric.robust
  numeric.models=numeric.models.slice(0,2).map(model=>({
    ...model,frequency_references:[model.counts],response_count:1,valid_number_count:model.counts.reduce((sum,n)=>sum+n,0)
  }))
  r.robust_ready=true
  for(const values of [r.model_order,r.hellinger.centroids,r.ordered_blocks.centroids,...r.ordered_blocks.environment_centroids])values.length=2
  return {schema:"robust-number-fingerprint-bank",built_at:"2026-12-22T00:00:00Z",...numeric}
}
function encode(data){
  const raw=Buffer.from(JSON.stringify(data))
  const digest=createHash("sha1").update("blob "+raw.length+"\0").update(raw).digest("hex")
  return {raw,tree:{sha,truncated:false,tree:[{type:"blob",path:"data/unified_bank.json",size:raw.length,sha:digest}]}}
}

test("拒绝校验不符、频数不符、矩阵错位和不完整的 Dubias 快照",()=>{
  const data=snapshot(),{tree,raw}=encode(data)
  assert.equal(parseDubiasSnapshot(tree,raw,sha).numeric.models.length,2)
  assert.throws(()=>parseDubiasSnapshot(tree,raw,"b".repeat(40)))
  assert.throws(()=>parseDubiasSnapshot({...tree,truncated:true},raw,sha))
  for(const change of [
    b=>b.models[0].response_count++,
    b=>b.models[0].frequency_references[0]=Array(355).fill(0),
    b=>b.models[0].valid_number_count++,
    b=>b.robust.model_order.reverse(),
    b=>b.robust.ordered_blocks.centroids[0].pop()
  ]){
    const altered=structuredClone(data)
    change(altered)
    const version=encode(altered)
    assert.throws(()=>parseDubiasSnapshot(version.tree,version.raw,sha))
  }
})

test("从 Dubias 同步受权限和 CSRF 保护，校验失败不写库，成功只暂存并可回退",async t=>{
  const {app,db}=await instance(t,"live","dubias_sync")
  const ops=await admin(app),{request}=await browser(app)
  const start=await ops("ops/fingerprints")
  const {tree,raw}=encode(snapshot())
  const api="https://api.github.com/repos/Ikaleio/dubias"
  const urls=[]
  let corrupt=true
  t.mock.method(globalThis,"fetch",async(url,init)=>{
    assert.equal(init.redirect,"error")
    assert.equal(init.credentials,"omit")
    urls.push(url)
    if(url===api+"/commits/main")return Response.json({sha})
    if(url===api+"/git/trees/"+sha+"?recursive=1")return Response.json(tree)
    assert.equal(url,"https://raw.githubusercontent.com/Ikaleio/dubias/"+sha+"/data/unified_bank.json")
    return new Response(corrupt?Buffer.alloc(raw.length):raw)
  })
  const path="ops/fingerprints/sync"
  const reader=await member(app,"ReferenceReader")
  const {member:{id}}=await reader("account")
  await ops("ops/access",{id,role:"admin",permissions:["messages"]})
  await reader("account/operator",{})
  await reader(path,{},403,{"x-forwarded-for":"198.51.100.239"})
  await request(path,{},401)
  await ops(path,{},403,{"csrf-token":""})
  assert.equal(urls.length,0)
  await ops(path,{},502)
  assert.deepEqual(await ops("ops/fingerprints"),start)
  corrupt=false
  const staged=await ops(path,{})
  assert.equal(staged.sourceCommit,sha)
  assert.notEqual(staged.id,start.activeId)
  assert.equal((await ops(path,{})).id,staged.id)
  const next=await ops("ops/fingerprints")
  assert.equal(next.banks.length,start.banks.length+1)
  assert.ok(next.banks.find(bank=>bank.id===staged.id).changes.missing.includes("claude-opus-5.6"))
  assert.equal(next.activeId,start.activeId)
  assert.equal(next.revision,start.revision)
  await ops("ops/fingerprints/activate",{id:staged.id,revision:start.revision+1},409)
  const current=await ops("ops/fingerprints/activate",{id:staged.id,revision:start.revision})
  assert.equal((await request("verification/library")).sourceCommit,sha)
  assert.ok(current.banks.find(bank=>bank.id===start.activeId).changes.added.includes("claude-sonnet-5.6"))
  assert.deepEqual(current.tokenizerClasses,start.tokenizerClasses)
  assert.ok(current.references.some(ref=>ref.id==="deepseek-v4.1-flash-1214"))
  await ops("ops/fingerprints/activate",{id:start.activeId,revision:current.revision})
  assert.equal((await activeBank(db)).id,start.activeId)
  assert.equal((await db.rows("SELECT event_id FROM audit_events WHERE operation=?",["同步 Dubias 数值参考库"])).length,2)
})

test("默认库可从旧版自动升级，重复启动和手动回退保留管理员选择与历史快照",async t=>{
  const {app,db}=await instance(t,"live","dubias_upgrade")
  const ops=await admin(app)
  const start=await ops("ops/fingerprints")
  assert.equal(start.revision,1)
  assert.equal(start.activeId,"numeric-567fb2bf-4584c05fa449")
  const first="numeric-ff823004-bf5b55fd615c",previous="numeric-329cd9b1-eedc34236571"
  // Recreate the two shipped identifiers without vendoring historical multi-MB files.
  for(const id of [first,previous]){
    const record=await saveBank(db,{...file,label:"Previous release "+id})
    await db.run("UPDATE fingerprint_banks SET bank_id=? WHERE bank_id=?",[id,record.id])
  }
  await db.run("UPDATE fingerprint_settings SET bank_id=?,revision=2 WHERE slot=1",[previous])
  await installFingerprints(db)
  await installFingerprints(db)
  const updated=await ops("ops/fingerprints")
  assert.equal(updated.revision,3)
  assert.equal(updated.activeId,start.activeId)
  assert.deepEqual(updated.banks.map(b=>b.id).sort(),[first,previous,start.activeId].sort())
  await ops("ops/fingerprints/activate",{id:previous,revision:updated.revision})
  await installFingerprints(db)
  assert.equal((await activeBank(db)).id,previous)
  await db.run("UPDATE fingerprint_settings SET revision=2 WHERE slot=1")
  await installFingerprints(db)
  assert.equal((await activeBank(db)).id,previous)
})

test("同步 Dubias 按新矩阵重算自采特征，遇到同名上游别名保留当前库",async t=>{
  const {app,db}=await instance(t,"live","dubias_capture")
  const ops=await admin(app),root="ops/fingerprints"
  const base=await activeBank(db)
  const {items}=JSON.parse(readFileSync(new URL("../server/data/chanshui-supplements.json",import.meta.url),"utf8"))
  const item={id:"qa-only",label:"QA",model:"qa-gateway",protocol:"responses",aliases:["qa-gateway"],
    capturedAt:Date.now(),samples:items[0].samples.slice(0,30)}
  const local=await saveBank(db,changeCapture(base,item.id,item))
  const old=await ops(root+"/activate",{id:local.id,revision:1})
  const next=snapshot()
  next.robust.hellinger.feature_mean[0]+=.15
  const api="https://api.github.com/repos/Ikaleio/dubias"
  t.mock.method(globalThis,"fetch",async url=>{
    if(url===api+"/commits/main")return Response.json({sha})
    const {tree,raw}=encode(next)
    if(url===api+"/git/trees/"+sha+"?recursive=1")return Response.json(tree)
    return new Response(raw)
  })
  next.models[0].aliases=["qa_gateway"]
  assert.equal((await ops(root+"/sync",{},409)).error,captureMessages.syncConflict)
  assert.deepEqual(await ops(root),old)
  delete next.models[0].aliases
  const staged=await ops(root+"/sync",{})
  assert.equal((await activeBank(db)).id,local.id)
  await ops(root+"/activate",{id:staged.id,revision:old.revision})
  const synced=await activeBank(db)
  assert.deepEqual(synced.local.items,[item])
  assert.equal(synced.numeric.models.at(-1).id,item.id)
  assert.deepEqual(synced.numeric.models.at(-1).counts,local.numeric.models.at(-1).counts)
  assert.notDeepEqual(synced.numeric.robust.hellinger.centroids.at(-1),local.numeric.robust.hellinger.centroids.at(-1))
  assert.deepEqual(base.numeric,file.numeric)
})
