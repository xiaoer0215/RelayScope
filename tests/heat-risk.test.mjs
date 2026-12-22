import assert from "node:assert/strict"
import {randomUUID} from "node:crypto"
import test from "node:test"
import {admin,browser,instance,member} from "./support.mjs"
import {dateOf} from "../server/repository.ts"

const risk="ops/risk/heat"
const alerts=risk+"?view=alerts", normal=risk+"?view=normal", sanctions=risk+"?view=sanctions"
const service="nexora", other="cloudpier"
const day=86400000

async function fixture(t,schema){
  // Cross a UTC+8 day boundary in a minute without expiring the signed-in sessions.
  t.mock.timers.enable({apis:["Date"],now:Date.parse("2026-12-21T23:59:30+08:00")})
  const {app,db}=await instance(t,"live",schema,{DB_CLIENT:"sqlite",SQLITE_PATH:":memory:",SAMPLE_CATALOG:"1"})
  const owner=await admin(app)
  const sites=await owner(normal)
  const site=sites.find(row=>row.service===service)
  const another=sites.find(row=>row.service===other)
  assert.ok(site?.domain&&another?.domain)
  return {app,db,owner,site,another}
}

async function bindSite(db,site,memberId,domain=site.domain){
  const id=randomUUID(), now=Date.now()
  await db.run("INSERT INTO service_claims(claim_id,member_id,service_id,domain,proof,stage,created_at,verified_at,updated_at,note) VALUES(?,?,?,?,?,'approved',?,?,?,'')",
    [id,memberId,site.service,domain,"qa-verified",now,now,now])
  await db.run("INSERT INTO service_owners(service_id,member_id,claim_id,domain,verified_at) VALUES(?,?,?,?,?)",
    [site.service,memberId,id,domain,now])
}

async function seedCounts(db,id,values=[10,20,49]){
  for(const [i,n] of values.entries()){
    const label=dateOf(Date.now()-(values.length-1-i)*day)
    await db.run("INSERT INTO visit_counts(day_label,scope_id,visitors) VALUES(?,?,?)",[label,"heat:"+id,n])
  }
}

async function visit(app,id,octet,action="view"){
  const {request}=await browser(app)
  return request("visits",{service:id,action},200,{"x-forwarded-for":"203.0.113."+octet})
}

function decision(row,action="confirm"){
  const {service,domain,heat,alertId,imposedAt}=row
  const ref=action==="restore"?{imposedAt}:{alertId}
  return {service,domain,expectedHeat:heat,action,...ref,confirmed:true,reason:"核对独立访客记录和站长提供的流量来源"}
}

async function checkPublic(request,id,heat,dishonest=false){
  const stats=(await request("directory-stats"))[id]
  assert.equal(stats.heat,heat)
  assert.equal(!!stats.dishonest,dishonest)
  for(const key of ["alertId","offenses","reason","imposedAt","penalty"])assert.equal(stats[key],undefined)
}

test("第 50 位独立访客触发 10/20/50 预警，同 IP 并发去重，仅当前认证站长收到一封可读的站内信",async t=>{
  const {app,db,owner,site}=await fixture(t,"heatnotify")
  const webmaster=await member(app,"HeatSiteOwner"), stranger=await member(app,"HeatObserver")
  const before=await webmaster("account")
  await bindSite(db,site,before.member.id)
  await seedCounts(db,service)
  assert.deepEqual(await owner(alerts),[])
  await checkPublic(owner,service,3950)
  const pair=await Promise.all([visit(app,service,1),visit(app,service,1,"outbound")])
  assert.deepEqual(pair.map(row=>row.addedHeat).sort((a,b)=>a-b),[0,50])
  const queue=await owner(alerts)
  assert.equal(queue.length,1)
  const [alert]=queue
  assert.ok(alert.alertId)
  assert.deepEqual([alert.service,alert.domain,alert.name,alert.dayLabel,alert.beforeYesterday,alert.yesterday,alert.today,alert.heat,alert.offenses],
    [service,site.domain,site.name,dateOf(Date.now()),10,20,50,4000,0])
  assert.deepEqual(await owner(sanctions),[])
  await checkPublic(owner,service,4000)
  await visit(app,service,2)
  assert.deepEqual((await owner(alerts)).map(row=>row.alertId),[alert.alertId])
  await checkPublic(owner,service,4050)
  const messages=(await webmaster("account")).messages.filter(row=>!before.messages.some(old=>old.id===row.id))
  assert.equal(messages.length,1)
  const [message]=messages
  assert.equal(message.kind,"direct")
  assert.match(message.title+message.body,/热度/)
  assert.match(message.body,/复核|核查|审核/)
  assert.equal(message.read,false)
  assert.equal((await stranger("account")).messages.some(row=>row.id===message.id),false)
  await stranger("account/messages/read",{id:message.id},404)
  await webmaster("account/messages/read",{id:message.id})
  assert.equal((await webmaster("account")).messages.find(row=>row.id===message.id).read,true)
  await owner(risk,decision(alert),409)
  assert.deepEqual(await owner(sanctions),[])
})

test("未达阈值不预警，域名变更后旧站长不再接收通知，失效预警不能复核",async t=>{
  const {app,db,owner,site,another}=await fixture(t,"heatdomain")
  const former=await member(app,"PriorSiteOwner")
  const before=await former("account")
  await bindSite(db,site,before.member.id,"old.example")
  await seedCounts(db,service,[10,20,48])
  await seedCounts(db,other,[10,21,49])
  await visit(app,service,1)
  await visit(app,other,2)
  assert.deepEqual(await owner(alerts),[])
  await visit(app,service,3)
  const [alert]=await owner(alerts)
  assert.equal(alert.service,site.service)
  assert.equal(alert.today,50)
  assert.deepEqual((await former("account")).messages,before.messages)
  await db.run("UPDATE services SET domain=? WHERE service_id=?",["replacement.example",service])
  await owner(risk,decision(alert),409)
  await owner(risk,{...decision(alert,"dismiss"),domain:"replacement.example"},409)
  assert.deepEqual(await owner(alerts),[])
  assert.deepEqual(await owner(sanctions),[])
  await checkPublic(owner,another.service,4050)
})

test("无权操作、绕过复核、跨站编号及旧热度都会被拒绝，排除后同日访问不重复预警",async t=>{
  const {app,db,owner,site}=await fixture(t,"heatdismiss")
  const staff=await member(app,"HeatSparrow")
  const {member:{id},messages}=await staff("account")
  await staff(alerts,undefined,401)
  await owner("ops/access",{id,role:"admin",permissions:["services"]})
  await staff("account/operator",{})
  await staff(alerts,undefined,403)
  await owner("ops/access",{id,role:"admin",permissions:["risk"]})
  await staff("account/operator",{})
  await staff(sanctions,undefined,403)
  await staff(risk,{...decision(site),action:"penalize"},[400,403,409])
  for(const id of [service,other]){
    await seedCounts(db,id)
    await visit(app,id,1)
  }
  const queue=await staff(alerts)
  assert.equal(queue.length,2)
  const first=queue.find(row=>row.service===service), second=queue.find(row=>row.service===other)
  assert.ok(first.alertId&&second.alertId&&first.alertId!==second.alertId)
  assert.equal(first.heat,second.heat)
  for(const action of ["confirm","dismiss"]){
    const input=decision(first,action)
    await staff(risk,{...input,alertId:second.alertId},409)
    await staff(risk,{...input,domain:second.domain},409)
    await staff(risk,{...input,expectedHeat:first.heat-50},409)
    await staff(risk,{...input,alertId:undefined},[400,409])
  }
  await staff(risk,{...decision(first),action:"penalize"},[400,403,409])
  await staff(risk,decision(first,"dismiss"))
  await staff(risk,decision(first),409)
  await visit(app,service,2)
  await checkPublic(owner,service,4050)
  assert.deepEqual((await owner(alerts)).map(row=>row.alertId),[second.alertId])
  assert.deepEqual(await owner(sanctions),[])
  const cleared=(await owner(normal)).find(row=>row.service===service)
  assert.equal(cleared.offenses,0)
  assert.equal(cleared.heat,4050)
  assert.deepEqual((await staff("account")).messages,messages)
  assert.equal((await db.rows("SELECT message_id FROM platform_messages WHERE kind='direct'")).length,messages.length)
})

test("首次并发复核只扣异常日访问并冻结当日增量，次日再犯冻结负热度，按最近一次逐层撤销",async t=>{
  const {app,db,owner,site}=await fixture(t,"heatundo")
  const staff=await member(app,"HeatReviewer")
  const id=(await staff("account")).member.id
  await owner("ops/access",{id,role:"admin",permissions:["risk"]})
  await staff("account/operator",{})
  await bindSite(db,site,id)
  await seedCounts(db,service)
  // A negative review, verified reports and probe credits must all survive the deduction.
  await db.run("INSERT INTO service_heat(service_id,day_label,ratings,personal,probe_score) VALUES(?,?,?,?,?)",[service,dateOf(Date.now()),-20,3,10])
  await visit(app,service,1)
  await visit(app,service,2)
  const [alert]=await owner(alerts)
  assert.equal(alert.heat,4043)
  const input=decision(alert)
  await staff(risk,input,403)
  const outcomes=await Promise.all([owner(risk,input,[200,409]),owner(risk,input,[200,409])])
  assert.equal(outcomes.filter(row=>row.heat===1493).length,1)
  assert.equal(outcomes.filter(row=>row.error).length,1)
  await checkPublic(owner,service,1493)
  await visit(app,service,3)
  await checkPublic(owner,service,1493)
  const [first]=await owner(sanctions)
  assert.deepEqual([first.service,first.penalty,first.offenses,first.heat],[service,"first",1,1493])
  assert.ok(first.imposedAt)
  assert.deepEqual(await owner(alerts),[])
  assert.equal((await owner(normal)).some(row=>row.service===service),false)
  t.mock.timers.tick(60000)
  await seedCounts(db,service,[129])
  await visit(app,service,4)
  const [repeat]=await owner(alerts)
  assert.deepEqual([repeat.dayLabel,repeat.beforeYesterday,repeat.yesterday,repeat.today,repeat.offenses,repeat.heat],
    [dateOf(Date.now()),20,52,130,1,7993])
  assert.notEqual(repeat.alertId,alert.alertId)
  await checkPublic(owner,service,7993)
  await owner(risk,decision(repeat))
  await checkPublic(owner,service,-7993,true)
  await visit(app,service,5)
  await checkPublic(owner,service,-7993,true)
  assert.deepEqual(await owner(alerts),[])
  assert.equal((await owner(normal)).some(row=>row.service===service),false)
  const [last]=await owner(sanctions)
  assert.deepEqual([last.service,last.penalty,last.offenses,last.heat],[service,"repeat",2,-7993])
  assert.ok(last.imposedAt>first.imposedAt)
  const undo=decision(last,"restore")
  await staff(risk,undo,403)
  await owner(risk,{...undo,imposedAt:first.imposedAt},409)
  await owner(risk,{...undo,expectedHeat:-7992},409)
  await owner(risk,undo)
  await owner(risk,undo,409)
  await checkPublic(owner,service,8043)
  const [remaining]=await owner(sanctions)
  assert.deepEqual([remaining.penalty,remaining.offenses,remaining.imposedAt],["first",1,first.imposedAt])
  const supervisor=await member(app,"HeatHeron")
  await owner("ops/access",{id:(await supervisor("account")).member.id,role:"superadmin"})
  await supervisor("account/operator",{})
  await supervisor(risk,decision(remaining,"restore"))
  await checkPublic(owner,service,10643)
  assert.deepEqual(await owner(sanctions),[])
  assert.equal((await owner(normal)).find(row=>row.service===service).offenses,0)
})

test("同站跨日挂起多条预警，只有最早一条能被确认或排除",async t=>{
  const {app,db,owner}=await fixture(t,"heatorder")
  await seedCounts(db,service)
  await visit(app,service,1)
  const [first]=await owner(alerts)
  t.mock.timers.tick(60000)
  await seedCounts(db,service,[124])
  await visit(app,service,2)
  const [newer]=await db.rows("SELECT alert_id FROM heat_alerts WHERE service_id=? AND day_label=?",[service,dateOf(Date.now())])
  assert.ok(newer?.alert_id&&newer.alert_id!==first.alertId)
  const {heat}=(await owner("directory-stats"))[service]
  const earlier={...first,heat}
  for(const action of ["dismiss","confirm"]){
    await owner(risk,{...decision(earlier,action),alertId:newer.alert_id},409)
  }
  await owner(risk,decision(earlier,"dismiss"))
  const [next]=await owner(alerts)
  assert.equal(next.alertId,newer.alert_id)
  assert.equal(next.offenses,0)
  await owner(risk,decision(next))
  await checkPublic(owner,service,4000)
  const [penalty]=await owner(sanctions)
  assert.equal(penalty.penalty,"first")
})
