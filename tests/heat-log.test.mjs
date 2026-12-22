import test from "node:test"
import assert from "node:assert/strict"
import {randomUUID} from "node:crypto"
import {admin,browser,instance,member} from "./support.mjs"
import {dateOf} from "../server/repository.ts"
import {recordPersonalHeat,recordProbeHeat,recordRating} from "../server/heat.ts"
import {migrate} from "../server/schema.ts"

const service="nexora"
const ops="ops/traffic/heat?service="+service
const merchant="account/site-heat?service="+service
const risk="ops/risk/heat"
const day=86400000

async function fixture(t,schema){
  t.mock.timers.enable({apis:["Date"],now:Date.parse("2026-12-21T23:59:30+08:00")})
  const {app,db}=await instance(t,"live",schema,{DB_CLIENT:"sqlite",SQLITE_PATH:":memory:",SAMPLE_CATALOG:"1"})
  const owner=await admin(app)
  const [{domain}]=await db.rows("SELECT domain FROM services WHERE service_id=?",[service])
  return {app,db,owner,domain}
}
async function count(db,offset,n){
  await db.run("INSERT INTO visit_counts(day_label,scope_id,visitors) VALUES(?,?,?)",[dateOf(Date.now()-offset*day),"heat:"+service,n])
}
async function visit(app,ip,action="view"){
  const {request}=await browser(app)
  return request("visits",{service,action},200,{"x-forwarded-for":"203.0.113."+ip})
}
async function reconcile(owner,expected){
  const directory=(await owner("directory-stats"))[service]
  const log=await owner(ops+"&size=100")
  assert.equal(log.heat,expected)
  assert.equal(log.heat,directory?.heat??0)
  assert.equal(log.frozen,!!directory?.dishonest)
  assert.equal(log.rows.length,log.total)
  assert.equal(log.rows.reduce((n,x)=>n+x.credited,0),expected)
  assert.equal(log.credited,expected)
  return log
}

test("热度日志只允许当前认证站长和有访问统计权限的管理员读取，不暴露内部字段",async t=>{
  const {app,db,owner,domain}=await fixture(t,"heatlog_auth")
  const {request}=await browser(app)
  await request(merchant,undefined,401)
  await request(ops,undefined,401)
  const user=await member(app,"HeatViewer")
  const other=await member(app,"HeatGuest")
  const id=(await user("account")).member.id
  const now=Date.now(),claim=randomUUID()
  await user(merchant,undefined,403)
  await db.run("INSERT INTO service_claims(claim_id,member_id,service_id,domain,proof,stage,created_at,verified_at,updated_at,note) VALUES(?,?,?,?,?,'approved',?,?,?,'')",
    [claim,id,service,domain,"qa-verified",now,now,now])
  await db.run("INSERT INTO service_owners(service_id,member_id,claim_id,domain,verified_at) VALUES(?,?,?,?,?)",[service,id,claim,domain,now])
  await visit(app,1)
  const log=await user(merchant)
  assert.deepEqual(log,await owner(ops))
  assert.deepEqual(log.rows,[{at:now,day:dateOf(now),effectiveDay:dateOf(now),source:"visit",amount:50,credited:50}])
  assert.doesNotMatch(JSON.stringify(log),/signature|203\.0\.113|actor|reason|member_id|claim_id|grant_id|proof|run_id/)
  await other(merchant,undefined,403)
  await user("account/site-heat?service=cloudpier",undefined,403)
  await owner("ops/access",{id,role:"admin",permissions:["services"]})
  await user("account/operator",{})
  await user(ops,undefined,403)
  await owner("ops/access",{id,role:"admin",permissions:["traffic"]})
  await user("account/operator",{})
  assert.deepEqual(await user(ops),log)
  for(const args of ["&size=0","&size=101","&source=bogus","&from=2026-02-30","&page=0","&to=2026-12-22","&from=2025-01-01","&member=other"])
    await user(merchant+args,undefined,400)
  await db.run("UPDATE service_claims SET proof='demo-only' WHERE claim_id=?",[claim])
  await user(merchant,undefined,403)
  await db.run("UPDATE service_claims SET proof='verified',domain='former.example' WHERE claim_id=?",[claim])
  await user(merchant,undefined,403)
  await db.run("UPDATE service_claims SET domain=? WHERE claim_id=?",[domain,claim])
  await db.run("UPDATE services SET active=0 WHERE service_id=?",[service])
  await user(merchant,undefined,403)
  await owner(ops,undefined,404)
})

test("逐笔明细与历史日汇总混排，翻页不重复，分组日限、最高档、跨日撤回和月初扣减与目录相符",async t=>{
  const {app,db,owner}=await fixture(t,"heatlog_days")
  await count(db,21,206)
  await count(db,0,3)
  await visit(app,1)
  await visit(app,1,"outbound")
  await visit(app,2,"outbound")
  await recordRating(db,service,0,5)
  const now=Date.now()
  const brief={id:randomUUID(),model:"gpt",testedAt:now,origin:"user",kind:"full",score:90,verdict:"consistent"}
  await db.run("INSERT INTO private_runs(run_id,viewer_hash,model_id,tested_at,brief,report) VALUES(?,?,?,?,?,'{}')",[brief.id,"test","gpt",now,JSON.stringify(brief)])
  await recordPersonalHeat(db,service,brief,1)
  for(const score of [90,93,95,100]){
    const id=randomUUID()
    await db.run("INSERT INTO model_checks(run_id,service_id,group_id,model_id,line_id,tested_at,is_published,origin,evidence) VALUES(?,?,?,?,?,?,1,'supplier','{}')",[id,service,"g1","gpt","main",now])
    await db.run("INSERT INTO report_scores(run_id,suite_num,version_label,verdict,score,assessment) VALUES(?,1,'v1','consistent',?,'{}')",[id,score])
    await recordProbeHeat(db,service,id,now)
  }
  for(const group of ["a","b","b","c","d","e","f"]){
    const id=randomUUID()
    await db.run("INSERT INTO supplier_consent(grant_id,expires_at,service_id,group_id,model_id,line_id,base_url,protocol_name,model_alias,created_at,agreed_at,revoked_at,summary) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)",
      [id,now+day,service,group,"gpt","main","https://lab.example","chat","test",now,now,null,""])
    await db.run("INSERT INTO probe_schedule(grant_id,source_name,repeat_suite,has_website) VALUES(?,'merchant',0,0)",[id])
  }
  await reconcile(owner,10300-1000+250+20+1+10+25)
  t.mock.timers.tick(60000)
  await recordPersonalHeat(db,service,brief,-1)
  await recordPersonalHeat(db,service,brief,-1)
  await visit(app,3)
  const full=await reconcile(owner,10300-1000+300+20+10+50)
  assert.equal(full.rawVisitHeat,10600)
  assert.deepEqual(full.rows.filter(x=>x.source==="probe_score").map(x=>x.credited),[5,5])
  assert.deepEqual(full.rows.filter(x=>x.source==="grants").map(x=>x.credited),[25,25])
  assert.deepEqual(full.rows.filter(x=>x.source==="monthly").map(x=>[x.day,x.credited]),[["2026-12-01",-1000]])
  assert.equal(full.rows.filter(x=>x.source==="visit"&&x.at===null).length,2)
  const rows=[]
  for(let page=1;page<=Math.ceil(full.total/3);page++)rows.push(...(await owner(ops+"&size=3&page="+page)).rows)
  assert.deepEqual(rows,full.rows)
  const filtered=await owner(ops+"&source=personal&from=2026-12-22")
  assert.deepEqual(filtered.rows,[{day:"2026-12-22",effectiveDay:"2026-12-21",at:Date.now(),source:"personal",amount:-1,credited:-1}])
  assert.equal(filtered.heat,full.heat)
  assert.equal(filtered.credited,-1)
  assert.equal(filtered.rawVisitHeat,50)
})

test("首犯、再犯、冻结中的新增访问及评价和逐层恢复均按实际入账，访客数据保留",async t=>{
  const {app,db,owner}=await fixture(t,"heatlog_risk")
  const decide=async(action)=>{
    const [row]=await owner(risk+"?view="+(action==="confirm"?"alerts":"sanctions"))
    const {service,domain,heat,imposedAt,alertId}=row
    return owner(risk,{service,domain,expectedHeat:heat,action,imposedAt,alertId,reason:"本地核对独立访问与计分变化",confirmed:true})
  }
  for(const [i,n] of [49,20,10].entries())await count(db,i,n)
  await visit(app,1)
  await decide("confirm")
  await visit(app,2)
  const first=await reconcile(owner,1500)
  assert.equal(first.rawVisitHeat,4050)
  assert.equal(first.rows.find(x=>x.source==="revoke").credited,-2500)
  assert.ok(first.rows.some(x=>x.source==="visit"&&x.amount===50&&x.credited===0))
  t.mock.timers.tick(60000)
  await count(db,0,129)
  await visit(app,3)
  await decide("confirm")
  await visit(app,4)
  await recordRating(db,service,0,4)
  const frozen=await reconcile(owner,-8000)
  assert.equal(frozen.rows.find(x=>x.source==="freeze").credited,-16000)
  assert.equal(frozen.rows.find(x=>x.source==="ratings").credited,0)
  assert.equal(frozen.frozen,true)
  await decide("restore")
  await reconcile(owner,8060)
  await decide("restore")
  const restored=await reconcile(owner,10610)
  assert.deepEqual(restored.rows.filter(x=>x.source==="restore").map(x=>x.credited),[2550,16060])
  assert.doesNotMatch(JSON.stringify(restored),/本地核对|reason|actor|visitor_id/)
})

test("旧库升级保留已知处置时间，扣减不会在迁移和再次查询时重复",async t=>{
  const {db,domain,owner}=await fixture(t,"heatlog_legacy")
  const now=Date.now()
  await count(db,1,200)
  await count(db,0,3)
  await db.run("INSERT INTO heat_alert_adjustments(service_id,domain,day_label,amount,created_at,actor,reason) VALUES(?,?,?,?,?,'ops','hidden')",[service,domain,dateOf(now),150,now-1])
  await db.run("INSERT INTO heat_sanctions(service_id,domain,amount,imposed_at,actor,reason) VALUES(?,?,?,?,'ops','hidden')",[service,domain,10000,now])
  await db.run("DELETE FROM schema_log WHERE version_num>=32")
  await db.run("DROP TABLE heat_entries")
  await migrate(db)
  await migrate(db)
  const log=await reconcile(owner,-10000)
  assert.equal(log.rows.length,4)
  assert.deepEqual(log.rows.slice(0,2).map(x=>[x.source,x.at]),[["freeze",now],["revoke",now-1]])
  assert.deepEqual(await owner(ops+"&size=100"),log)
})
