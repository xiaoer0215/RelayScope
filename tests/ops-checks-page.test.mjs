import {test} from "node:test"
import assert from "node:assert/strict"
import {admin,browser,instance,member} from "./support.mjs"
import {batchInsert} from "../server/database.ts"

test("验真工作台跨来源分页和搜索超过千条的旧记录，屏蔽过期报告及无权限账号",async t=>{
  const {app,db}=await instance(t,"live","opscheckpage",{SAMPLE_CATALOG:"1"})
  const ops=await admin(app)
  const guest=(await browser(app)).request
  await guest("ops/checks",undefined,401)
  const reader=await member(app,"CheckReader")
  const {member:{id}}=await reader("account")
  await ops("ops/access",{id,role:"admin",permissions:["messages"]})
  await reader("account/operator",{})
  await reader("ops/checks",undefined,403)
  await ops("ops/access",{id,role:"admin",permissions:["checks"]})
  const now=Date.now()
  const ids=Array.from({length:1002},(_,i)=>"personal_"+String(i).padStart(4,"0"))
  const active=now+86400000
  const checks=["platform_older","platform_published","platform_withdrawn","platform_demo","legacy_user"]
  await db.transaction(async tx=>{
    await batchInsert(tx,"INSERT INTO private_runs(run_id,viewer_hash,model_id,tested_at,brief,report)",ids.map((run,i)=>{
      const brief={id:run,service:"自定义接口",group:"",model:"gpt",testedAt:now+i,origin:"user",custom:true,
        kind:"full",suite:i===0?"旧方案":"常规方案",score:100,scoreKind:"channel",verdict:i===0?"insufficient":"consistent"}
      return [run,"not-for-display","gpt",now+i,JSON.stringify(brief),'{"secret":"must-not-be-read"}']
    }))
    await batchInsert(tx,"INSERT INTO run_visibility(run_id,is_shared,expires_at)",ids.map((run,i)=>[run,Number(i!==1),i===2?now-1000:active]))
    await batchInsert(tx,"INSERT INTO model_checks(run_id,service_id,group_id,model_id,line_id,tested_at,is_published,origin,evidence)",
      checks.map((run,i)=>[run,"nexora","default","gpt","main",i===0?now-10:now+1001,Number(i!==2),i===3?"demo":i===4?"user":"supplier",'{"secret":"must-not-be-read"}']))
    await batchInsert(tx,"INSERT INTO report_scores(run_id,suite_num,version_label,verdict,score,ability,assessment)",
      checks.map(run=>[run,1,"QA","review",82,90,"{}"]))
    await tx.run("INSERT INTO user_checks(run_id,viewer_hash) VALUES(?,?)",[checks[4],"not-for-display"])
  })
  const all=await reader("ops/checks?size=10")
  assert.equal(all.total,1005)
  assert.equal(all.pages,101)
  assert.equal(all.rows.length,10)
  assert.deepEqual(all.rows.slice(0,4).map(r=>r.id),["platform_withdrawn","platform_published","personal_1001","legacy_user"])
  assert.doesNotMatch(JSON.stringify(all),/must-not-be-read|not-for-display/)
  const last=await ops("ops/checks?size=10&page=101")
  assert.deepEqual(last.rows.map(row=>row.id),["personal_0004","personal_0003","personal_0001","personal_0000","platform_older"])
  assert.equal((await ops("ops/checks?size=100&page=500")).page,11)
  assert.equal((await ops("ops/checks?scope=public")).total,1002)
  assert.equal((await ops("ops/checks?scope=private")).total,2)
  assert.equal((await ops("ops/checks?scope=personal")).total,1002)
  assert.deepEqual((await ops("ops/checks?scope=hidden")).rows.map(r=>r.id),["platform_withdrawn"])
  const older=await ops("ops/checks?scope=public&verdict=insufficient&q="+encodeURIComponent("旧方案"))
  assert.equal(older.total,1)
  assert.equal(older.rows[0].score,100)
  assert.equal(older.rows[0].id,ids[0])
  assert.equal((await ops("ops/checks?q=PLATFORM_OLDER")).total,1)
  assert.equal((await ops("ops/checks?q=%25")).total,0)
  assert.equal((await ops("ops/checks?q=Gpt")).total,1005)
  assert.equal((await ops("ops/checks?q=nexora")).total,4)
  assert.equal((await ops("ops/checks?q=personal_0002")).total,0)
  for(const query of ["size=1000","page=0","verdict=other","scope=all&admin=true"])
    await ops("ops/checks?"+query,undefined,400)
})
