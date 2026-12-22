import test from "node:test"
import assert from "node:assert/strict"
import {admin,instance,member} from "./support.mjs"
import {dateOf} from "../server/repository.ts"
import {heatBalances,settledHeat} from "../server/heat.ts"

test("站长与供应商授权按 UTC+8 每组每天计 5，重复授权去重，每站每天最多五组",async t=>{
  const {db}=await instance(t,"live","heatgroups",{SAMPLE_CATALOG:"1"})
  const midnight=Date.parse("2026-12-01T00:00:00+08:00")
  const day=86400000
  let serial=0
  async function grant(group,from,until,source="merchant",site="nexora"){
    const id="heat-"+ ++serial
    await db.run("INSERT INTO supplier_consent(grant_id,expires_at,service_id,group_id,model_id,line_id,base_url,protocol_name,model_alias,created_at,agreed_at,revoked_at,summary) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)",
      [id,midnight+10*day,site,group,"model-"+serial,"main","https://lab.example","chat","test",midnight-day,from,until,""])
    await db.run("INSERT INTO probe_schedule(grant_id,source_name,repeat_suite,has_website) VALUES(?,?,0,0)",[id,source])
  }
  await grant("a",midnight-2000,midnight)
  await grant("b",midnight-1000,midnight+1000,"supplier")
  await grant("b",midnight-500,midnight+500)
  await grant("b",midnight+2000,null)
  await grant("ops",midnight-2000,null,"operator")
  await grant("empty",midnight,midnight)
  await grant("pending",null,null)
  await grant("future",midnight+3*day,null)
  for(const group of ["c","d","e","f","g"])await grant(group,midnight+day,midnight+2*day)
  await grant("b",midnight+day,null,"merchant","cloudpier")
  const history=new Map()
  const balances=await heatBalances(db,history,midnight+2*day)
  assert.equal(history.get("nexora").get(2026*12+10),10)
  assert.equal(history.get("nexora").get(2026*12+11),5+25+5)
  assert.equal(balances.get("nexora"),45)
  assert.equal(balances.get("cloudpier"),10)
})

test("刷热度处置按服务器当前余额取负，重复处置、越权复核、旧状态及隐私隔离",async t=>{
  const {app,db}=await instance(t,"live","heatflags",{SAMPLE_CATALOG:"1"})
  const owner=await admin(app),staff=await member(app,"HeatReviewer")
  const id=(await staff("account")).member.id
  const service="nexora"
  const [site]=await db.rows("SELECT domain FROM services WHERE service_id=?",[service])
  const current=(await owner("directory-stats"))[service]?.heat??0
  await db.run("INSERT INTO service_heat(service_id,day_label,ratings,personal,probe_score) VALUES(?,?,?,?,?)",[service,dateOf(Date.now()),10256-current,0,0])
  const before=(await owner("directory-stats"))[service]
  assert.equal(before.heat,10256)
  const input={service,domain:site.domain,action:"penalize",expectedHeat:10256,reason:"内部人工比对确认重复刷量记录",confirmed:true}
  await staff("ops/risk/heat",input,401)
  await owner("ops/access",{id,role:"admin",permissions:["services"]})
  await staff("account/operator",{})
  await staff("ops/risk/heat",input,403)
  await owner("ops/access",{id,role:"admin",permissions:["risk"]})
  await staff("account/operator",{})
  await staff("ops/risk/heat",{...input,domain:"wrong.example"},409)
  await staff("ops/risk/heat",{...input,confirmed:false},400)
  await staff("ops/risk/heat",{...input,expectedHeat:999},409)
  const result=await staff("ops/risk/heat",input)
  assert.deepEqual(result,{heat:-10256,dishonest:true})
  await staff("ops/risk/heat",input,409)
  await staff("ops/risk/heat",{...input,expectedHeat:-10256},409)
  const updated=(await staff("ops/risk/heat")).find(s=>s.service===service)
  assert.equal(updated.heat,-10256)
  assert.equal(updated.reason,input.reason)
  await db.run("UPDATE service_heat SET personal=personal+1 WHERE service_id=?",[service])
  const publicData=(await owner("directory-stats"))[service]
  assert.equal(publicData.heat,-10256)
  assert.equal(publicData.dishonest,true)
  assert.equal(publicData.reason,undefined)
  const restore={...input,action:"restore",imposedAt:updated.imposedAt,expectedHeat:-10256,reason:"核对平台去重记录后撤销处置"}
  await staff("ops/risk/heat",restore,403)
  await owner("ops/risk/heat",{...restore,imposedAt:updated.imposedAt-100},409)
  assert.deepEqual(await owner("ops/risk/heat",restore),{heat:10257,dishonest:false})
  await owner("ops/risk/heat",restore,409)
  assert.equal((await owner("directory-stats"))[service].dishonest,undefined)
  const events=await db.rows("SELECT operation FROM audit_events WHERE resource=? AND operation IN ('查实刷热度','撤销热度处置')",[service])
  assert.equal(events.length,2)
})
test("热度跨自然月只扣达到的最高档，未达到起点不扣",()=>{
  const m=2026*12+10
  for(const [balance,next] of [[9999,9999],[10000,9000],[99999,98999],[100000,90000],[10256,9256]]){
    assert.equal(settledHeat(new Map([[m,balance]]),"2026-12-01"),next)
  }
})
