import test from "node:test"
import assert from "node:assert/strict"
import {syncBuiltinESMExports} from "node:module"
import {EventEmitter} from "node:events"
import dns from "node:dns/promises"
import https from "node:https"
import {randomUUID} from "node:crypto"
import {digest,freshId} from "../server/auth.ts"
import {migrate} from "../server/schema.ts"
import {createApp} from "../server/app.ts"
import {slotOf,intervalMs,initialize} from "../server/repository.ts"
import {lookupGrant,seal,unseal} from "../server/probe/consent.ts"
import {executeGrant} from "../server/probe/worker.ts"
import {defaultSuite} from "../server/suites.ts"
import {models} from "../src/data.ts"

const scope={service:"cloudpier",group:"g1",model:"gpt",line:"main"}
const comparisonChannel={vision:true,web:false,cache:true,tools:true,native:true,injection:false}
const selected={...scope,destination:"https://api.cloudpier.example",suiteNumber:1,acknowledged:true}
import {random,instance,browser,login,admin,editable,member} from "./support.mjs"
const application={name:"QA 平台",domain:"lab.example",summary:"测试核对接口与调用结果"}
// An older installation could already have an active supplier grant and an
// unused invitation. Only the former must survive the self-service upgrade.
async function legacySupplier(db,env,scope,token,suiteEnabled){
 const id=randomUUID(),now=Date.now(),revokeCode=freshId()
 const [site]=await db.rows("SELECT profile FROM services WHERE service_id=?",[scope.service])
 const base=JSON.parse(site.profile).access
 await db.run("INSERT INTO supplier_consent(grant_id,expires_at,service_id,group_id,model_id,line_id,base_url,protocol_name,model_alias,created_at,agreed_at,next_run,summary) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)",
   [id,now,scope.service,scope.group,scope.model,scope.line,base,"openai","gpt-5.2",now,now,now,"已授权，等待采样"])
 await db.run("INSERT INTO grant_access(grant_id,revoke_hash,suite_enabled,next_suite) VALUES(?,?,?,?)",[id,digest(revokeCode),+suiteEnabled,suiteEnabled?now:null])
 await db.run("INSERT INTO probe_schedule(grant_id,source_name,repeat_suite,has_website) VALUES(?,?,0,0)",[id,"supplier"])
 const grant=await lookupGrant(db,"s.grant_id=?",[id])
 await db.run("UPDATE supplier_consent SET ciphertext=? WHERE grant_id=?",[seal(token,grant,env),id])
 return {id,grant,revokeCode}
}
async function enroll(ops,visitor){
  await visitor("detect",{domain:application.domain})
  await visitor("account/register",{handle:"QaSubmitter",password:random()})
  await visitor("session")
  const detected=await visitor("detect",{domain:application.domain})
  assert.equal(detected.platform,"New API")
  assert.equal(detected.groups.length,3)
  assert.ok(detected.logoId)
  await visitor("applications",{...application,ratio:1},400)
  const {id}=await visitor("applications",application)
  await visitor("applications",application,409)
  await visitor("ops/review",{id,approved:true,note:""},401)
  const {service}=await ops("ops/review",{id,approved:true,note:"已人工核对"})
  await ops("ops/review",{id,approved:false,note:""},409)
  assert.equal(service.groups[0].ratio,1)
  assert.deepEqual(service.groups,detected.groups)
  assert.equal(service.simulated,false)
  const item=await ops("ops/service",{...editable(service),access:"https://api.lab.example"})
  await ops("ops/service",editable(service),409)
  return item
}
test("游客无需登录即可读取网站资料并提交收录申请",async t=>{
 const {app}=await instance(t,"demo","guest-submission")
 const {request:visitor}=await browser(app)
 const domain="guest-submit.example"
 const profile=await visitor("detect",{domain})
 assert.equal(profile.platform,"New API")
 assert.ok(profile.groups.length>0)
 const {id}=await visitor("applications",{domain})
 assert.equal((await visitor("account")).member,null)
 const ops=await admin(app)
 const application=(await ops("ops/dashboard")).applications.find(item=>item.id===id)
 assert.equal(application.domain,domain)
 assert.equal(application.submittedBy,undefined)
})
test("账号辅助识别只临时读取 New API 分组，密码和登录会话不落库",async t=>{
 const {app,db}=await instance(t,"live","private-group-detection")
 const username="temporary-reader"
 const password="password-used-once-2026"
 const temporaryToken="temporary-upstream-session-token"
 const calls=[]
 t.mock.method(dns,"lookup",async host=>{
  assert.equal(host,"private-groups.example")
  return {address:"93.184.216.34",family:4}
 })
 syncBuiltinESMExports()
 t.after(()=>{t.mock.restoreAll();syncBuiltinESMExports()})
 t.mock.method(https,"request",(options,receive)=>{
  assert.equal(options.servername,"private-groups.example")
  const call={path:options.path,method:options.method,authorization:options.headers.Authorization}
  calls.push(call)
  const request=new EventEmitter()
  request.end=body=>{
   let status=200,payload={}
   if(options.path==="/")payload="<!doctype html><title>Private Groups API</title>"
   else if(options.path==="/api/v1/settings/public")payload={data:{}}
   else if(options.path==="/api/status")payload={data:{system_name:"Private Groups API",system_notice:"服务公告仍公开"}}
   else if(options.path==="/api/notice"){
    assert.equal(options.headers.Authorization,undefined)
    payload={success:true,data:"审核重读的公开公告"}
   }
    else if(options.path==="/api/pricing"){
     const pricing={usable_group:{basic:"日常接入"},user_group_display_names:{basic:"基础组"},group_ratio:{basic:1},data:[{model_name:"gpt-5.2",enable_groups:["basic"],supported_endpoint_types:["openai"]}]}
     payload=options.headers.Authorization?{success:true,data:pricing}:pricing
    }
   else if(options.path==="/api/user/login"){
    assert.deepEqual(JSON.parse(body),{username,password})
    payload={success:true,data:{access_token:temporaryToken,user:{id:21}}}
   }else if(options.path==="/api/user/self/groups"){
    assert.equal(options.headers.Authorization,"Bearer "+temporaryToken)
    assert.equal(options.headers["New-Api-User"],"21")
    payload={success:true,data:{groups:[{name:"basic",rate:0.4,description:"个人可用组"},{id:27,name:"专属组",models:["gpt-5-mini",{name:"gpt-5.2"}],ratio:0.65}]}}
   }else if(options.path==="/favicon.ico"){
    status=404
   }else throw Error("Unexpected detection request "+options.path)
   const response=new EventEmitter()
   response.statusCode=status
   response.destroy=()=>{}
   queueMicrotask(()=>{
    receive(response)
    if(status===200)response.emit("data",Buffer.from(typeof payload==="string"?payload:JSON.stringify(payload)))
    response.emit("end")
   })
  }
  return request
 })
 const {request:visitor}=await browser(app)
 const profile=await visitor("detect/account-groups",{domain:"private-groups.example",username,password})
 assert.equal(profile.platform,"New API")
 assert.equal(profile.groups.find(group=>group.name==="基础组").ratio,0.4)
 const accountGroup=profile.groups.find(group=>group.name==="专属组")
 assert.equal(accountGroup.ratio,0.65)
 assert.deepEqual(accountGroup.modelIds,["mini","gpt"])
 assert.equal(profile.accountRead.groups,2)
 assert.match(profile.announcements.join(" "),/服务公告仍公开/)
 assert.ok(calls.some(call=>call.path==="/api/user/self/groups"&&call.authorization==="Bearer "+temporaryToken))
 assert.ok(!JSON.stringify(profile).includes(password))
 assert.ok(!JSON.stringify(profile).includes(temporaryToken))
 await visitor("applications",{domain:"private-groups.example",name:profile.name,summary:profile.summary,username,password},400)
 const application={domain:profile.domain,previewId:profile.previewId}
 const other=await browser(app)
 await other.request("applications",application,409)
 await visitor("applications",{...application,domain:"other.example"},409)
 const {id}=await visitor("applications",application)
 const saved=JSON.parse((await db.rows("SELECT profile FROM applications WHERE application_id=?",[id]))[0].profile)
 assert.equal(saved.detected.groups[0].ratio,0.4)
 assert.equal(saved.ratio,0.4)
 assert.ok(!JSON.stringify(saved).includes(profile.previewId))
 await visitor("applications",application,409)
 const ops=await admin(app)
 const reread={id,domain:profile.domain,source:"temporary",username,password,authorized:true}
 await visitor("ops/review/preview",reread,401)
 await ops("ops/review/preview",{...reread,authorized:false},400)
 await ops("ops/review/preview",{...reread,domain:"other.example"},409)
 const preview=await ops("ops/review/preview",reread)
 assert.equal(preview.groups.find(group=>group.name==="专属组").ratio,0.65)
 assert.match(preview.announcements.join(" "),/审核重读的公开公告/)
 assert.ok(!JSON.stringify(preview).includes(password))
 assert.deepEqual(JSON.parse((await db.rows("SELECT profile FROM applications WHERE application_id=?",[id]))[0].profile),saved)
 const review={id,approved:true,note:"已核对",previewId:preview.previewId,groups:[{...preview.groups[0],ratio:0.123}]}
 await ops("applications",{domain:profile.domain,previewId:preview.previewId},409)
 const otherOps=(await browser(app)).request
 await otherOps("session/login",login)
 await otherOps("ops/review",review,409)
 await ops("ops/review",{...review,previewId:profile.previewId},409)
 const approved=await ops("ops/review",review)
 assert.equal(approved.service.groups[0].ratio,0.123)
 assert.equal(approved.service.groups.length,1)
 assert.deepEqual(await db.rows("SELECT * FROM operator_accounts"),[])
 await ops("ops/review/preview",reread,409)
 for(const table of ["members","applications","audit_events","sessions","services","service_groups"]){
  const rows=await db.rows("SELECT * FROM "+table)
  assert.equal(JSON.stringify(rows).includes(password),false,table+" contains the upstream password")
  assert.equal(JSON.stringify(rows).includes(temporaryToken),false,table+" contains the temporary session")
 }
})
test("Sub2API 登录后读取可见分组倍率并关联模型广场，临时会话不落库",async t=>{
 const {app,db}=await instance(t,"live","sub2api-private-groups",{PROBE_OPERATOR_TARGETS:"1"})
 const username="private-user@example.test"
 const password="another-password-used-once"
 const temporaryToken="sub2api-temporary-session"
 t.mock.method(dns,"lookup",async host=>{
  assert.equal(host,"sub-private.example")
  return {address:"93.184.216.34",family:4}
 })
 syncBuiltinESMExports()
 t.after(()=>{t.mock.restoreAll();syncBuiltinESMExports()})
 t.mock.method(https,"request",(options,receive)=>{
  assert.equal(options.servername,"sub-private.example")
  const request=new EventEmitter()
  request.end=body=>{
   let status=200,payload={}
   if(options.path==="/")payload="<!doctype html><title>Sub Private</title>"
   else if(options.path==="/api/v1/settings/public")payload={data:{site_name:"Sub Private",model_plaza_enabled:true,model_plaza_require_auth:true}}
   else if(options.path==="/api/status")payload={data:{system_name:"Sub Private",system_notice:"平台服务公告"}}
   else if(options.path==="/api/v1/announcements"){
    assert.equal(options.headers.Authorization,undefined)
    payload={data:{items:[{title:"审核公告",content:"正式发布",published_at:"2026-12-10T14:20:00Z"}]}}
   }
   else if(options.path==="/api/v1/auth/login"){
    assert.deepEqual(JSON.parse(body),{email:username,password})
    payload={success:true,data:{access_token:temporaryToken}}
   }else if(options.path==="/api/v1/groups/available"){
    assert.equal(options.headers.Authorization,"Bearer "+temporaryToken)
    payload=[{id:12,name:"Developer",description:"开发模型",rate_multiplier:null},
      {id:13,name:"Private",platform:"openai",models:["gpt-5-mini"]},
      {id:14,name:"Pending",models:["qa-unknown"]}]
   }else if(options.path==="/api/v1/groups/rates"){
    assert.equal(options.headers.Authorization,"Bearer "+temporaryToken)
    payload={"12":0.72,"13":0.065,"14":0.06}
   }else if(options.path==="/api/v1/model-plaza"){
    assert.equal(options.headers.Authorization,"Bearer "+temporaryToken)
    payload={data:{groups:[{name:"Developer",platform:"openai",rate_multiplier:1.5,models:[{name:"gpt-5.2"}]}]}}
   }else if(options.path==="/favicon.ico")status=404
   else throw Error("Unexpected Sub2API detection request "+options.path)
   const response=new EventEmitter()
   response.statusCode=status
   response.destroy=()=>{}
   queueMicrotask(()=>{
    receive(response)
    if(status===200)response.emit("data",Buffer.from(typeof payload==="string"?payload:JSON.stringify(payload)))
    response.emit("end")
   })
  }
  return request
 })
 const {request:visitor}=await browser(app)
 const profile=await visitor("detect/account-groups",{domain:"sub-private.example",username,password})
 assert.equal(profile.platform,"Sub2API")
 assert.deepEqual(profile.groups.map(group=>[group.name,group.ratio,group.modelIds]),[["Developer",0.72,["gpt"]],["Private",0.065,["mini"]]])
 assert.ok(profile.announcements.some(item=>item.includes("平台服务公告")))
 assert.equal(profile.accountRead.rates,3)
 assert.deepEqual(profile.accountRead.unlinked,[{name:"Pending",ratio:0.06,models:["qa-unknown"],reason:"protocol-unavailable"}])
 assert.ok(!profile.info.some(item=>item.includes("未读取到可关联的公开分组")))
 assert.ok(!profile.info.some(item=>item.includes("未读取非公开内容")))
 const {id}=await visitor("applications",{domain:profile.domain,previewId:profile.previewId,dedicated:{authorized:true,username,password}})
 const saved=JSON.parse((await db.rows("SELECT profile FROM applications WHERE application_id=?",[id]))[0].profile)
 assert.deepEqual(saved.detected.groups,profile.groups)
 assert.equal(saved.ratio,0.72)
 const ops=await admin(app)
 const preview=await ops("ops/review/preview",{domain:profile.domain,id,source:"managed"})
 assert.match(JSON.stringify(preview.archive),/审核公告/)
 assert.ok(!JSON.stringify(preview).includes(password))
 const approved=await ops("ops/review",{id,approved:true,note:"核对",previewId:preview.previewId})
 assert.equal(approved.service.groups[1].ratio,0.065)
 const [cached]=await db.rows("SELECT notices FROM directory_metadata WHERE service_id=?",[approved.service.id])
 assert.match(cached.notices,/审核公告/)
 assert.match(cached.notices,/publishedAt/)
 assert.ok(!JSON.stringify(profile).includes(password))
 assert.ok(!JSON.stringify(profile).includes(temporaryToken))
 for(const table of ["members","applications","audit_events","sessions","services","service_groups"]){
  const rows=await db.rows("SELECT * FROM "+table)
  assert.equal(JSON.stringify(rows).includes(password),false,table+" contains the upstream password")
  assert.equal(JSON.stringify(rows).includes(temporaryToken),false,table+" contains the temporary session")
 }
})
test("演示库的会话、审核、并发版本、验真隐私、方案发布和授权撤销",async t=>{
 const {app,db,env}=await instance(t,"demo")
 await assert.rejects(initialize(db,"live"),/切换演示/)
 const ops=await admin(app)
 const {request:visitor}=await browser(app)
 const {request:other}=await browser(app)
 const data=await visitor("catalog")
 assert.equal(data.services.length,1024)
 assert.equal(data.services.reduce((n,p)=>n+p.groups.length,0),2731)
 assert.equal(data.mode,"demo")
 const before=await visitor("directory-stats")
 assert.equal(before.cloudpier.reviews,5)
 assert.equal(before.cloudpier.heat%50,0)
 assert.ok(before.cloudpier.heat>0)
  assert.deepEqual(await visitor("offers"),[])
 await initialize(db,"demo")
  assert.deepEqual(await visitor("offers"),[])
 assert.deepEqual((await visitor("directory-stats")).cloudpier,before.cloudpier)
 const item=await enroll(ops,visitor)
 assert.equal((await visitor("catalog")).services.at(-1).access,item.access)

  await visitor("verification",selected,400)
  assert.equal((await visitor("verification?service=cloudpier&group=g1&model=gpt&line=main")).ready,true)
  const probeToken=random()
  const providerCalls=fakeProvider(t,probeToken)
  const {id}=await visitor("verification",{...selected,token:probeToken})
 const report=await visitor("verification/"+id)
 assert.equal(report.private,true)
 assert.equal(report.published,false)
  assert.equal(report.verdict,"insufficient")
  assert.equal(providerCalls.length,report.evidence.calls.length)
  assert.equal(report.details.method,"chanshui")
  assert.equal(report.evidence.numeric.samples.length,10)
  assert.equal(report.evidence.injection.state,"failed")
  assert.equal(report.evidence.injection.issue,"usage")
  assert.ok(report.evidence.calls.some(c=>c.stage==="vision"))
 await other("verification/"+id,undefined,404)
 assert.equal((await other("my-checks")).length,0)
 const legacyRow=(await visitor("my-checks"))[0]
 assert.equal(legacyRow.id,id)
 assert.equal(legacyRow.score,report.score)
 assert.equal(legacyRow.verdict,report.verdict)
 assert.equal(legacyRow.ability,report.ability)
  assert.equal((await ops("ops/checks/"+id)).score,report.score)
 await ops("ops/publication",{id,published:true},403)
 const publicData=await visitor("catalog")
 assert.ok(!publicData.checks.some(c=>c.id===id||c.private))
 const original=publicData.checks.find(c=>c.service==="cloudpier"&&c.group==="g1"&&c.model==="gpt"&&c.line==="main")
 const previous=await visitor("verification/"+original.id+"/history")
 assert.ok(previous.entries.length>=2)
 for(const row of previous.entries){
   assert.deepEqual(Object.keys(row).sort(),["id","score","testedAt","verdict"])
   assert.ok(Number.isInteger(row.score)&&row.score>=0&&row.score<=100)
   assert.ok(["consistent","review","insufficient","conflict"].includes(row.verdict))
   assert.ok(row.testedAt<original.testedAt)
 }
 await ops("ops/publication",{id:original.id,published:false})
 await visitor("verification/"+original.id,undefined,404)
 await ops("ops/publication",{id:original.id,published:true})
 assert.equal((await visitor("verification/"+original.id)).published,true)

 const snapshot=await ops("ops/dashboard")
 const gpt=snapshot.suites.find(s=>s.model==="gpt")
 const comparison=Array.from({length:6},(_,i)=>({prompt:"平台对照 "+i,target:"A",control:"B"}))
 const version=await ops("ops/suites",{...gpt,channel:comparisonChannel,label:"第二套检测",baseline:"qa-platform-v2",comparison})
 assert.equal(version.number,2)
 await ops("ops/suites",gpt,409)
 const history=await ops("ops/suites/gpt")
 assert.deepEqual(history.map(v=>v.suite.number),[2,1])
  await visitor("verification",{...selected,token:probeToken},409)
  const newRun=await visitor("verification",{...selected,suiteNumber:2,token:probeToken})
  const secondReport=await visitor("verification/"+newRun.id)
  assert.equal(secondReport.score,0)
  assert.equal(providerCalls.length,report.evidence.calls.length+secondReport.evidence.calls.length)
  assert.equal(secondReport.evidence.calls.filter(c=>c.stage==="fingerprint").length,18)
  assert.equal(secondReport.evidence.injection,undefined)
  const beforeScheduled=providerCalls.length
 assert.equal((await visitor("verification/"+id)).suite,report.suite)
 await ops("ops/suites",{...version,enabled:false})
 await visitor("verification?service=cloudpier&group=g1&model=gpt&line=main",undefined,409)
 await ops("ops/suites",{...version,number:3,enabled:true})

 const confirmation=await legacySupplier(db,env,scope,probeToken,true)
 const {grant}=confirmation
 const pending=randomUUID(),code=freshId(),now=Date.now()
 await db.run("INSERT INTO supplier_consent(grant_id,invite_hash,expires_at,service_id,group_id,model_id,line_id,base_url,protocol_name,model_alias,created_at,summary) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)",
   [pending,digest(code),now+60000,scope.service,scope.group,"mini",scope.line,selected.destination,"openai","gpt-5-mini",now,"等待供应商确认"])
 await db.run("DELETE FROM schema_log WHERE version_num>=38")
 await migrate(db)
 const [stopped]=await db.rows("SELECT revoked_at,invite_hash FROM supplier_consent WHERE grant_id=?",[pending])
 assert.ok(stopped.revoked_at)
 assert.equal(stopped.invite_hash,null)
 await ops("ops/invites",scope,410)
 await other("supplier/preview",{code},410)
 await other("supplier/accept",{id:pending,code,confirmed:true,suiteEnabled:false,token:probeToken},410)
 const result=await ops("ops/run",{id:grant.id})
  const scheduled=await visitor("verification/"+result.check)
  assert.equal(providerCalls.length-beforeScheduled,scheduled.evidence.calls.length+1)
  assert.ok(providerCalls.length-beforeScheduled<=63)
  assert.equal(scheduled.details.method,"chanshui")
  assert.equal(scheduled.evidence.numeric.bankId,report.evidence.numeric.bankId)
  assert.deepEqual(scheduled.details.items,secondReport.details.items)
 assert.ok(result.check)
 assert.equal((await visitor("verification/"+result.check)).published,true)
 await ops("ops/run",{id:grant.id},409)
 await other("supplier/revoke",{code:confirmation.revokeCode})
 await other("supplier/revoke",{code:confirmation.revokeCode},404)
 await ops("ops/run",{id:grant.id},404)
 const [row]=await db.rows("SELECT ciphertext,invite_hash,next_run FROM supplier_consent WHERE grant_id=?",[grant.id])
 assert.ok(Object.values(row).every(v=>v===null))
 assert.ok(!(JSON.stringify(await ops("ops/dashboard"))).includes(confirmation.revokeCode))
 await ops("session/logout",{})
 await ops("ops/dashboard",undefined,401)
 const fresh=await browser(app)
 assert.ok((await fresh.request("session/login",login)).loggedIn)
})

test("本机正式逻辑接管已有演示库时保留真实账号与评价并隔离样例结果",async t=>{
 const {app,db}=await instance(t,"demo","promotion")
 const ops=await admin(app)
 const visitor=await member(app,"RetainedMember")
 await visitor("reviews",{service:"cloudpier",stars:5,body:"接入步骤清楚，分组和倍率容易核对。"})
 const before=await visitor("catalog")
 assert.equal(before.mode,"demo")
 assert.equal(before.services.length,1024)
 assert.ok(before.checks.length>0)
 assert.ok((await visitor("directory-stats")).cloudpier.heat>0)

 await assert.rejects(initialize(db,"live"),/切换演示/)
 await initialize(db,"live",{promoteDemo:true})

 const current=await visitor("catalog")
 assert.equal(current.mode,"live")
 assert.equal(current.services.length,before.services.length)
 assert.equal(current.checks.length,0)
 const reviews=await visitor("reviews/cloudpier")
 assert.equal(reviews.length,1)
 assert.equal(reviews[0].author,(await visitor("account")).profile.id)
 assert.match(reviews[0].author,/^Max_(?=[A-Z0-9]*[A-Z])(?=[A-Z0-9]*\d)[A-Z0-9]{5}$/)
 assert.ok(!JSON.stringify(reviews).includes("RetainedMember"))
 assert.equal(reviews[0].stars,5)
 assert.equal((await visitor("offers")).length,0)
 assert.equal((await visitor("directory-stats")).cloudpier.heat,20)
 assert.equal((await visitor("account")).member.handle,"RetainedMember")
 assert.equal((await visitor("visits",{service:"cloudpier"})).addedHeat,50)
 assert.equal((await visitor("directory-stats")).cloudpier.heat,70)

 const dashboard=await ops("ops/dashboard")
 assert.equal(dashboard.mode,"live")
 assert.equal(dashboard.checkTotals.public,0)
 assert.deepEqual(dashboard.community.members.map(item=>item.handle),["RetainedMember"])
 assert.equal(dashboard.community.offers.length,0)
 assert.ok(!dashboard.applications.some(item=>item.domain==="clarity.example"))
 assert.ok(Number((await db.rows("SELECT COUNT(*) AS n FROM model_checks WHERE origin='demo'"))[0].n)>0)
})

function fakeProvider(t,token){
 const replies=defaultSuite(models.find(m=>m.id==="gpt")).tasks
 const calls=[]
 t.mock.method(dns,"lookup",async()=>({address:"93.184.216.34",family:4}))
 syncBuiltinESMExports()
 t.after(()=>{t.mock.restoreAll();syncBuiltinESMExports()})
 t.mock.method(https,"request",(options,handle)=>{
   calls.push({destination:options.servername,ok:options.headers.Authorization==="Bearer "+token})
   const req=new EventEmitter()
   req.end=body=>{
     const stream=new EventEmitter()
     stream.statusCode=200
     stream.headers={"content-type":"text/event-stream; charset=utf-8"}
     stream.destroy=()=>{}
     const prompt=JSON.parse(body).messages[0].content
     const task=replies.find(item=>item.prompt===prompt)
     const text=task?task.expected:"A"
     const chunks=[
       {choices:[{delta:{content:text},finish_reason:"stop"}],model:"gpt-5.2",untrusted:token},
       {usage:{completion_tokens:5},choices:[]}
     ]
     queueMicrotask(()=>{
       handle(stream)
       for(const row of chunks)stream.emit("data",Buffer.from("data: "+JSON.stringify(row)+"\n\n"))
       stream.emit("data",Buffer.from("data: [DONE]\n\n"))
       stream.emit("end")
     })
   }
   return req
 })
 return calls
}

test("正式模式使用内存协议替身，普通令牌不落库，授权内容加密并绑定检测对象",async t=>{
 const {app,db,env}=await instance(t,"live")
 const ops=await admin(app)
 const {request:user}=await browser(app)
 const {request:supplier}=await browser(app)
 assert.equal((await user("catalog")).services.length,0)
 const item=await ops("ops/service",{...application,id:"lab",revision:0,active:true,area:"未提供",registration:"邮箱注册",access:"https://api.lab.example",color:"#2788aa",topics:["综合接入"],notice:"测试",intro:application.summary,groups:[
  {id:"g1",name:"通用接入",use:"测试",ratio:1.15,protocol:"openai",modelIds:["gpt","mini"],rpm:null,concurrency:null}]})
 const current={...scope,service:item.id}
 const value=random()
 const calls=fakeProvider(t,value)
 const request={...selected,service:item.id,destination:item.access,token:value}
 await user("verification",{...request,line:"us"},404)
 await user("verification",{...request,scenario:"aligned"},400)
 await user("verification",{...request,save:true},400)
 assert.equal(calls.length,0)
 const run=await user("verification",request)
 const report=await user("verification/"+run.id)
 assert.equal(report.ability,0)
 assert.deepEqual(report.evidence.iq,{score:0,answered:9,total:9})
 assert.equal(report.verdict,"insufficient")
 assert.equal(calls.length,report.evidence.calls.length)
 assert.ok(calls.length<=62)
 assert.ok(calls.every(c=>c.ok&&c.destination==="api.lab.example"))
 assert.equal((await user("catalog")).checks.length,0)
 assert.equal((await db.rows("SELECT * FROM supplier_consent")).length,0)
 const plan=defaultSuite(models.find(m=>m.id==="gpt"))
 const comparison=Array.from({length:6},(_,i)=>({prompt:"distinct "+i,target:"A",control:"B"}))
 await ops("ops/suites",{...plan,channel:comparisonChannel,comparison,baseline:"qa-reference-1"})
 const second=await user("verification",{...request,suiteNumber:2})
 assert.equal((await user("verification/"+second.id)).score,0)
 await supplier("verification/"+second.id,undefined,404)
 const secondReport=await user("verification/"+second.id)
 assert.equal(calls.length,report.evidence.calls.length+secondReport.evidence.calls.length)
 const beforeGrant=calls.length
 const dashboard=await ops("ops/dashboard")
 assert.equal(dashboard.checks.length,2)
 assert.ok(!JSON.stringify(dashboard).includes(value))
 for(const table of ["sessions","model_checks","user_checks","audit_events","measurements","applications","supplier_consent","verification_suites","services","service_groups"]){
   assert.equal(JSON.stringify(await db.rows("SELECT * FROM "+table)).includes(value),false,table)
 }
 const probe={...current,target:"api",time:slotOf(Date.now())-intervalMs,code:200,nonempty:false}
 const headers={authorization:"Bearer "+env.COLLECTOR_SECRET}
 await user("ingest/samples",[probe],401)
 const website={service:item.id,target:"web",line:"main",time:probe.time,code:200,nonempty:true}
 assert.equal((await user("ingest/samples",[probe,website],200,headers)).inserted,2)
 assert.equal((await user("ingest/samples",[probe],200,headers)).inserted,0)
 await user("ingest/samples",[{...probe,nonempty:true}],409,headers)
 const snapshot=await user("catalog")
 assert.equal(snapshot.measurements.length,2)
 assert.equal(snapshot.measurements.find(m=>m.group).sample.status,"down")
 assert.equal(snapshot.measurements.find(m=>!m.group).sample.status,"normal")

 const invite=await legacySupplier(db,env,current,value,false)
 const {grant}=invite
 const [row]=await db.rows("SELECT ciphertext FROM supplier_consent WHERE grant_id=?",[invite.id])
 assert.ok(row.ciphertext&&!row.ciphertext.includes(value))
 assert.ok(!JSON.stringify(await ops("ops/dashboard")).includes(row.ciphertext))
 assert.equal(unseal(row.ciphertext,grant,env).toString()===value,true)
 assert.throws(()=>unseal(row.ciphertext,{...grant,group:"g2"},env))
 assert.throws(()=>unseal(row.ciphertext,{...grant,suiteEnabled:true},env))
 assert.throws(()=>unseal(row.ciphertext,grant,{...env,SUPPLIER_KEY:random()}))
 const result=await executeGrant(db,env,invite.id)
 assert.equal(result.check,null)
 assert.equal(calls.length,beforeGrant+1)
 await ops("ops/service",{...editable(item),access:"https://v2.lab.example"})
 const [old]=await db.rows("SELECT ciphertext,revoked_at FROM supplier_consent WHERE grant_id=?",[invite.id])
 assert.equal(old.ciphertext,null)
 assert.ok(old.revoked_at)
 await supplier("supplier/revoke",{code:invite.revokeCode},404)
 await ops("ops/run",{id:invite.id},404)
 assert.equal(calls.length,beforeGrant+1)
})

test("网络部署只允许带安装授权码首次初始化，正式环境要求 HTTPS",async t=>{
 await assert.rejects(createApp({env:{HOST:"0.0.0.0",SQLITE_PATH:":memory:",DATA_MODE:"live",SESSION_SECRET:random()},staticFiles:false}),/HTTPS/)
 const env={HOST:"0.0.0.0",SQLITE_PATH:":memory:",DATA_MODE:"live",OPS_SETUP_CODE:random(),SESSION_SECRET:random(),TRUST_PROXY:"1",PUBLIC_ORIGIN:"https://test.example"}
 const {app}=await createApp({env,staticFiles:false})
 t.after(()=>app.close())
 const res=await app.inject({url:"/api/v1/session",headers:{"x-forwarded-proto":"https"}})
 const state=res.json()
 const sessionCookie=res.cookies.find(cookie=>cookie.name==="rs_session")
 assert.ok(state.needsCode&&sessionCookie?.secure&&sessionCookie?.httpOnly)
 const headers={"x-forwarded-proto":"https",cookie:res.cookies.map(cookie=>cookie.name+"="+cookie.value).join("; "),"csrf-token":state.csrf,origin:env.PUBLIC_ORIGIN}
 const submit=payload=>app.inject({method:"POST",url:"/api/v1/session/setup",headers,payload})
 assert.equal((await submit(login)).statusCode,403)
 assert.equal((await submit({...login,code:env.OPS_SETUP_CODE})).statusCode,200)
})
