import {test} from "node:test"
import assert from "node:assert/strict"
import {admin,browser,instance,login,member} from "./support.mjs"
import {batchInsert} from "../server/database.ts"
import {recordPersonalHeat} from "../server/heat.ts"

const commit="ops/checks/cleanup",preview=commit+"/preview"
const start=Date.parse("2026-03-29T00:00:00+08:00"),end=start+86400000-1

async function fixture(t,name,reports){
  const {app,db}=await instance(t,"live",name,{SAMPLE_CATALOG:"1"})
  const ops=await admin(app)
  const briefs=reports.map(({id,model="gpt",modelAlias,domain,testedAt=start,group="a",line="main",kind="full"})=>({
    id,service:"自定义接口",model,modelAlias,domain,testedAt,group,line,kind,custom:true,origin:"user",score:95,verdict:"consistent"
  }))
  await db.transaction(async tx=>{
    await batchInsert(tx,"INSERT INTO private_runs(run_id,viewer_hash,model_id,tested_at,brief,report)",
      briefs.map(b=>[b.id,"private-viewer",b.model,b.testedAt,JSON.stringify(b),'{"evidence":"private-evidence"}']))
    await batchInsert(tx,"INSERT INTO run_visibility(run_id,is_shared,service_id,bound_domain,expires_at)",
      reports.map(({id,shared=true,service=null,bound=null,expires=0})=>[id,+shared,service,bound,expires]))
  })
  return {app,db,ops,briefs}
}

test("分型号限额按旧到新各删除 20 份，预览包含各型号实际份数，保留其余 30 和 10 份",async t=>{
  const reports=(model,n)=>Array.from({length:n},(_,i)=>({id:model+"-"+String(i).padStart(2,"0"),model,modelAlias:"gpt-"+model,domain:"example.org",testedAt:start+i}))
  const {db,ops}=await fixture(t,"cleanupquota",[...reports("6.3",50),...reports("6.2",30)])
  const plan=await ops(preview,{models:[{model:"gpt-6.3",limit:20},{model:"6.2",limit:20},{model:"other",limit:2}],dedupe:true})
  assert.equal(plan.total,40)
  assert.deepEqual(plan.byModel,[{model:"gpt-6.3",count:20},{model:"6.2",count:20},{model:"other",count:0}])
  assert.deepEqual(plan.rows.map(row=>row.id),Array.from({length:20},(_,i)=>["6.2-","6.3-"].map(prefix=>prefix+String(i).padStart(2,"0"))).flat())
  assert.doesNotMatch(JSON.stringify(plan),/private-viewer|private-evidence/)
  assert.equal((await db.rows("SELECT COUNT(*) AS n FROM private_runs"))[0].n,80)
  const result=await ops(commit,{previewId:plan.previewId})
  assert.equal(result.deleted,40)
  const remaining=await db.rows("SELECT model_id,COUNT(*) AS n,MIN(tested_at) AS oldest,MAX(tested_at) AS latest FROM private_runs GROUP BY model_id ORDER BY model_id")
  assert.deepEqual(remaining.map(row=>[row.model_id,row.n,row.oldest,row.latest]),[["6.2",10,start+20,start+29],["6.3",30,start+20,start+49]])
})

test("去重在日期和类型范围内保留最新及单例，区分实际绑定的站点、域名、分组和线路",async t=>{
  const site={service:"nexora",bound:"site.example"}
  const {ops,db,briefs}=await fixture(t,"cleanupdedupe",[
    {...site,id:"a"},{...site,id:"b"},{...site,id:"c",testedAt:end},
    {...site,id:"out-before",testedAt:start-1},{...site,id:"out-after",testedAt:end+1},
    {...site,id:"quick",kind:"quick"},{...site,id:"private",shared:false},{...site,id:"expired",expires:1},
    {...site,id:"other-site",service:"other"},{...site,id:"other-domain",bound:"second.example"},
    {...site,id:"other-group",group:"b"},{...site,id:"other-line",line:"backup"},
    {id:"unlisted-a",domain:"A.example",testedAt:end},{id:"unlisted-b",domain:"a.example",testedAt:end},
    {id:"unlisted-c",domain:"b.example"},{id:"unknown-a"},{id:"unknown-b"},
    {...site,id:"unknown-model-a",model:""},{...site,id:"unknown-model-b",model:""}
  ])
  await db.run("INSERT INTO run_illustrations(run_id,image_data) VALUES('a','{}'),('c','{}')")
  await db.transaction(tx=>recordPersonalHeat(tx,site.service,briefs[0],1))
  const dates={from:"2026-03-29",to:"2026-03-29",kind:"full"}
  const plan=await ops(preview,{...dates,dedupe:true})
  assert.deepEqual(plan.rows.map(r=>r.id),["a","b","unlisted-a"])
  assert.equal(plan.rows[0].service,site.service)
  assert.equal(plan.rows[0].domain,site.bound)
  assert.equal((await ops(commit,{previewId:plan.previewId})).deleted,3)
  assert.equal((await ops(preview,{...dates,dedupe:true})).total,0)
  assert.equal((await db.rows("SELECT COUNT(*) AS n FROM private_runs"))[0].n,briefs.length-3)
  assert.deepEqual((await db.rows("SELECT run_id FROM run_illustrations")).map(r=>r.run_id),["c"])
  assert.equal((await db.rows("SELECT COUNT(*) AS n FROM run_heat"))[0].n,0)
  assert.equal(String((await db.rows("SELECT SUM(personal) AS n FROM service_heat WHERE service_id='nexora'"))[0].n),"0")
  const legacy=await ops(preview,{model:"gpt",from:String(end),to:end,kind:"full",limit:"1"})
  assert.deepEqual(legacy.rows.map(r=>r.id),["c"])
  assert.equal((await ops(preview,{...dates,kind:"quick"})).rows[0].id,"quick")
})

test("拒绝空白、重复或重叠型号、无效日期、越界及含糊的数量",async t=>{
  const {ops}=await fixture(t,"cleanupinput",[{id:"one",modelAlias:"gpt-6"}])
  const row={model:"gpt",limit:10}
  for(const payload of [
    {model:" "},{models:[]},{models:[{model:"",limit:1}]},{models:[row,row]},{models:[row,{model:" GPT ",limit:2}]},
    {models:[row,{model:"gpt-6",limit:1}]},{models:[row],limit:10},{models:[row],model:"x"},
    {models:[row,{model:"other",limit:491}]},{from:"2026-02-29"},{to:"2026-04-31"},{from:"2026-04-04",to:"2026-04-03"},
    {from:false},{to:""},{limit:true},{limit:0},{limit:501},{limit:1.5},{models:[{model:"gpt",limit:""}]}
  ])await ops(preview,payload,400)
})

test("候选撤回、过期、绑定变化或预览过期后拒绝删除，事务失败完整回滚",async t=>{
  const {ops,db}=await fixture(t,"cleanupstale",[{id:"a"},{id:"b"},{id:"c"}])
  for(const change of ["is_shared=0","expires_at=1","bound_domain='changed.example'"]){
    const {previewId}=await ops(preview,{limit:2})
    await db.run("UPDATE run_visibility SET "+change+" WHERE run_id='b'")
    await ops(commit,{previewId},409)
    assert.equal((await db.rows("SELECT COUNT(*) AS n FROM private_runs"))[0].n,3)
    await db.run("UPDATE run_visibility SET is_shared=1,expires_at=0,bound_domain=NULL WHERE run_id='b'")
  }
  const invalid=await ops(preview,{limit:1})
  await db.run("UPDATE report_cleanup_previews SET expires_at=1 WHERE preview_id=?",[invalid.previewId])
  await ops(commit,{previewId:invalid.previewId},409)
  const {previewId}=await ops(preview,{limit:2})
  await db.run("CREATE TABLE cleanup_guard (run_id VARCHAR(70) PRIMARY KEY,FOREIGN KEY(run_id) REFERENCES private_runs(run_id))")
  await db.run("INSERT INTO cleanup_guard(run_id) VALUES('b')")
  await ops(commit,{previewId},500)
  assert.equal((await db.rows("SELECT COUNT(*) AS n FROM run_visibility"))[0].n,3)
  assert.equal((await db.rows("SELECT COUNT(*) AS n FROM private_runs"))[0].n,3)
  await db.run("DROP TABLE cleanup_guard")
  assert.equal((await ops(commit,{previewId})).deleted,2)
})

test("仅获授权的预览会话可以确认，并发确认只执行一次且只记一次审计",async t=>{
  const {ops,app,db}=await fixture(t,"cleanupaccess",[{id:"a"},{id:"b"}])
  const {previewId}=await ops(preview,{limit:1})
  const guest=(await browser(app)).request
  await guest(preview,{},401)
  await guest(commit,{previewId},401)
  const reader=await member(app,"CleanupReader")
  const {member:{id}}=await reader("account")
  await ops("ops/access",{id,role:"admin",permissions:["messages"]})
  await reader("account/operator",{})
  await reader(preview,{},403)
  await reader(commit,{previewId},403)
  await ops("ops/access",{id,role:"admin",permissions:["checks"]})
  await reader(commit,{previewId},409)
  const second=(await browser(app)).request
  await second("session/login",login)
  await second(commit,{previewId},409)
  await ops(commit,{previewId},403,{"csrf-token":""})
  const responses=await Promise.all([1,2].map(()=>ops(commit,{previewId},[200,409])))
  assert.equal(responses.filter(r=>r.deleted===1).length,1)
  assert.deepEqual((await db.rows("SELECT run_id FROM private_runs")).map(r=>r.run_id),["b"])
  assert.equal((await db.rows("SELECT COUNT(*) AS n FROM audit_events WHERE resource=?",[previewId]))[0].n,1)
})
