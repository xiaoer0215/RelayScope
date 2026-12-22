import test from "node:test"
import assert from "node:assert/strict"
import {syncBuiltinESMExports} from "node:module"
import {EventEmitter} from "node:events"
import dns from "node:dns/promises"
import https from "node:https"
import {instance,admin,browser,editable,random} from "./support.mjs"
import {defaultSuite} from "../server/suites.ts"
import {byId,models} from "../src/data.ts"
import {installConfig,initialConfig} from "../src/config.ts"
import {installMonitoring,overviewFor,historyFor,totalsFor} from "../src/health.ts"
import {snapshotMeasurements} from "../server/sample-days.ts"
import {inBeijing,slotMs} from "../src/sample-series.ts"
import {nextTick} from "../server/probe/schedule.ts"
import {executeGrant} from "../server/probe/worker.ts"
import {lookupGrant} from "../server/probe/consent.ts"

const service={name:"授权调度",id:"cloudpier",domain:"lab.example",access:"https://api.lab.example",revision:0,active:true,summary:"测试",topics:["综合接入"],intro:"示例",color:"#445566",notice:"测试",area:"未提供",registration:"邮件",groups:[
  {id:"g1",name:"通用接入",use:"测试",ratio:1,protocol:"openai",modelIds:["gpt","mini"],rpm:null,concurrency:null}]}
const scope={service:"cloudpier",group:"g1",model:"gpt",line:"main"}
const hour=3600000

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


test("手动提交不向保留地址发送账号，公开申请只能含基本资料，补充接入分组后才可上架",async t=>{
 const {app}=await instance(t,"live","manual_public")
 const ops=await admin(app)
 const {request:guest}=await browser(app)
 t.mock.method(dns,"lookup",async()=>({address:"198.18.1.5",family:4}))
 syncBuiltinESMExports()
 t.after(()=>{t.mock.restoreAll();syncBuiltinESMExports()})
 const transport=t.mock.method(https,"request",()=>{throw Error("不应访问保留地址")})
 const commerce={currency:"USD",methods:["alipay","card"],refunds:"yes",invoices:"conditional",rechargeRatio:1}
 const item={manual:true,domain:"unresolved.example",name:"待核对",summary:"官网资料需核对",commerce,contactEmail:"private@support.example"}
 await guest("applications",{...item,contacts:{telegram:"@team_support"}},400)
 const error=await guest("detect",{domain:item.domain},422)
 assert.match(error.error,/保留的测试地址/)
 await guest("detect/account-groups",{domain:item.domain,username:"fixture",password:random()},422)
 await guest("applications",{...item,groups:service.groups},400)
 await guest("applications",{...item,domain:"test.localhost"},400)
 await guest("applications",{...item,previewId:"2bf1e6a5-f432-4859-8aba-bac513f95323"},400)
 await guest("applications",{...item,commerce:{...commerce,methods:["card","card"]}},400)
 await guest("applications",{...item,commerce:{...commerce,currency:"ABC"}},400)
 await guest("applications",{...item,commerce:{...commerce,rechargeRatio:100001}},400)
 const {id}=await guest("applications",item)
 const draft=(await ops("ops/dashboard")).applications.find(a=>a.id===id)
 assert.deepEqual(draft.commerce,commerce)
 assert.equal(draft.contacts,undefined)
 assert.equal(draft.contactEmail,item.contactEmail)
 assert.deepEqual(draft.detected.groups,[])
 assert.equal(draft.detected.access,"https://"+item.domain)
 await ops("ops/review",{id,approved:true,note:""},409)
 const corrected={...commerce,currency:"CNY",rechargeRatio:6.7}
 const contacts={telegram:"@verified_team",email:"team@support.example"}
 const reviewed=await ops("ops/review",{id,approved:true,note:"已核查",groups:service.groups,commerce:corrected,contacts})
 assert.deepEqual((await guest("catalog")).services.find(p=>p.id===reviewed.service.id).contacts,contacts)
 assert.deepEqual(reviewed.service.commerce,corrected)
 assert.deepEqual((await guest("catalog")).services.find(p=>p.id===reviewed.service.id).commerce,corrected)
 assert.equal(reviewed.service.verifiedOwner,false)
 assert.equal(transport.mock.callCount(),0)
})

test("后台托管只接受经确认的目标，按每份授权首次运行错峰，改频率后使用同一锚点，撤销后停止",async t=>{
 const {app,db,env}=await instance(t,"live","probe_schedule",{PROBE_OPERATOR_TARGETS:"1",PROBE_ORIGINS:""})
 const ops=await admin(app)
 const {request:guest}=await browser(app)
 const site=await ops("ops/service",service)
 const token=random(),input={...scope,token,suiteEnabled:true,destination:site.access,confirmed:true}
 const calls=fakeProvider(t,token)
 const origin=Date.UTC(2026,11,18,1,12,7)
 let now=origin
 t.mock.method(Date,"now",()=>now)
 const read=id=>lookupGrant(db,"s.grant_id=?",[id])
 await guest("ops/grants",input,401)
 await guest("ops/probe-policy",{hours:6,revision:1},401)
 await guest("ops/probe-results",undefined,401)
 await ops("ops/grants",{...input,confirmed:false},400)
 await ops("ops/grants",{...input,destination:"https://other.example"},409)
 await ops("ops/grants",{...input,group:"not-in-site"},404)
 const {id}=await ops("ops/grants",input)
 assert.equal((await read(id)).firstRun,null)
 await ops("ops/grants",input,409)
 const first=await ops("ops/run",{id})
 assert.ok(first.check)
 assert.ok(calls.length>1)
 assert.ok(calls.every(call=>call.ok&&call.destination==="api.lab.example"))
 const run=await read(id)
 assert.equal(run.firstRun,origin)
 assert.equal(run.lastRun,origin)
 assert.equal(run.nextRun,origin+6*hour)
 assert.equal(run.nextSuite,run.nextRun)
 assert.equal(run.reportId,first.check)
 assert.equal(run.reportPublished,1)
 assert.equal((await guest("verification/"+first.check)).origin,"supplier")
 await ops("ops/run",{id},409)
 now+=17*60000
 const second=await ops("ops/grants",{...input,model:"mini",suiteEnabled:false})
 assert.equal((await ops("ops/run",second)).check,null)
 for(const hours of [0,169,1.25])await ops("ops/probe-policy",{hours,revision:1},400)
 await ops("ops/probe-policy",{hours:1,revision:1,service:site.id},400)
 const updated=await ops("ops/probe-policy",{hours:1,revision:1})
 assert.deepEqual(updated,{hours:1,revision:2})
 await ops("ops/probe-policy",{hours:6,revision:1},409)
 assert.equal((await read(id)).nextRun,origin+hour)
 assert.equal((await read(second.id)).nextRun,origin+hour+17*60000)
 assert.equal((await read(second.id)).nextSuite,null)
 now=origin+hour+4000
 const after=await executeGrant(db,env,id)
 assert.notEqual(after.check,first.check)
 assert.equal((await read(id)).nextRun,origin+hour*2)
 assert.equal((await read(id)).firstRun,origin)
 assert.equal(nextTick(origin,origin+73*hour+5000,6),origin+78*hour)
 for(const table of ["model_checks","supplier_consent","grant_access","probe_schedule","sessions","audit_events","report_scores"]){
   assert.equal(JSON.stringify(await db.rows("SELECT * FROM "+table)).includes(token),false,table)
 }
 const snapshot=await ops("ops/probe-results")
 assert.equal(JSON.stringify(snapshot).includes(token),false)
 assert.equal(snapshot.find(x=>x.id===id).reportId,after.check)
 now=origin+3*hour+slotMs
 const samples=await snapshotMeasurements(db,[site],"main",Math.floor(now/slotMs)*slotMs)
 installConfig(initialConfig,"live")
 installMonitoring(inBeijing(Math.floor(now/slotMs)*slotMs),samples)
 const p=byId("cloudpier"),group=p.groups[0],model=group.models.find(m=>m.id==="gpt")
 const full=historyFor(p,group,"api","day",model)
 const row=overviewFor(p,group,"api","day",model)
 const totals=totalsFor(p,group,"api","day",model)
 for(const data of [full,row,totals]){
   assert.equal(data.expected,4)
   assert.equal(data.coverage,2)
   assert.equal(data.uptime,100)
 }
 assert.equal(full.events.length,2)
 assert.equal(row.latest.time,inBeijing(Math.floor((origin+hour)/slotMs)*slotMs))
 assert.equal(full.samples.length,4)
 assert.deepEqual(full.buckets.map(({slices,...b})=>b),row.buckets)
 await ops("ops/revoke",{id})
 await assert.rejects(executeGrant(db,env,id),/授权/)
 assert.equal((await db.rows("SELECT ciphertext FROM supplier_consent WHERE grant_id=?",[id]))[0].ciphertext,null)
 const foreign=await ops("ops/service",{...editable(site),access:"https://lab.example.other.example"})
 await ops("ops/grants",{...input,destination:foreign.access},409)
 assert.ok((await read(second.id)).revokedAt)
})

test("同一小时有迟到和漏采时，列表、详情和综合排名按相同的时段统计",()=>{
 installConfig(initialConfig,"live")
 const p=byId("cloudpier"),g=p.groups[0],m=g.models.find(item=>item.id==="gpt")
 const end=Date.UTC(2026,11,18,10)
 const first=end-2*hour,late=first+hour+2*slotMs
 const sample={time:late,status:"normal",code:"200",note:"模型正常返回"}
 for(const spans of [undefined,[first,1,1200,late,1,1200]]){
   installMonitoring(end,[{...scope,sample,spans,schedule:[first,hour,2]}])
   for(const period of ["day","week","month"]){
     const row=overviewFor(p,g,"api",period,m)
     const full=historyFor(p,g,"api",period,m)
     const totals=totalsFor(p,g,"api",period,m)
     for(const data of [row,full,totals]){
       assert.equal(data.expected,3)
       assert.equal(data.coverage,spans?2:1)
     }
     assert.deepEqual(full.buckets.map(({slices,...b})=>b),row.buckets)
   }
 }
})

test("未配置独立托管密钥时拒绝保存令牌",async t=>{
 const {app,db}=await instance(t,"live","probe_missing_key",{SUPPLIER_KEY:""})
 const ops=await admin(app)
 await ops("ops/service",service)
 const result=await ops("ops/grants",{...scope,destination:service.access,confirmed:true,token:random(),suiteEnabled:true},409)
 assert.match(result.error,/托管未配置/)
 assert.deepEqual(await db.rows("SELECT grant_id FROM supplier_consent"),[])
})

test("停用的型号、未获部署授权的来源不能启动后台探测",async t=>{
 const {app}=await instance(t,"live","probe_denied",{PROBE_ORIGINS:""})
 const ops=await admin(app)
 await ops("ops/service",service)
 const request={...scope,destination:service.access,confirmed:true,token:random(),suiteEnabled:true}
 await ops("ops/grants",request,409)
 const disabled=await ops("ops/suites",{...defaultSuite(models.find(m=>m.id==="gpt")),enabled:false})
 assert.equal(disabled.enabled,false)
 await ops("ops/grants",request,409)
 assert.deepEqual(await ops("ops/probe-results"),[])
})
