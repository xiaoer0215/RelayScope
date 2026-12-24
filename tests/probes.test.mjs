import test from "node:test"
import assert from "node:assert/strict"
import {syncBuiltinESMExports} from "node:module"
import {EventEmitter} from "node:events"
import dns from "node:dns/promises"
import https from "node:https"
import {admin,browser,instance,random,editable,member} from "./support.mjs"
import {executeGrant} from "../server/probe/worker.ts"
import {lookupGrant,unseal} from "../server/probe/consent.ts"
import {websiteStatus} from "../server/probe/website.ts"
import {defaultSuite} from "../server/suites.ts"
import {models} from "../src/data.ts"
import {grantAdvice,grantSummary} from "../src/grant-summary.ts"

const service={name:"连通测试",id:"lab",domain:"lab.example",access:"https://api.lab.example",revision:0,active:true,summary:"测试",topics:["综合接入"],intro:"示例",color:"#445566",notice:"测试",area:"未提供",registration:"邮件",groups:[
  {id:"g1",name:"通用接入",use:"测试",ratio:1,protocol:"openai",modelIds:["gpt","mini"],rpm:null,concurrency:null}]}
const scope={service:"lab",group:"g1",model:"gpt",line:"main"}

test("授权探测区分 HTTP 502 和连接失败，失败时不启动验真，也不暴露上游内容",async t=>{
  const {app,db,env}=await instance(t,"live","probe_error",{PROBE_OPERATOR_TARGETS:"1"})
  const ops=await admin(app)
  await ops("ops/service",service)
  t.mock.method(dns,"lookup",async()=>({address:"93.184.216.34",family:4}))
  syncBuiltinESMExports()
  t.after(()=>{t.mock.restoreAll();syncBuiltinESMExports()})
  let calls=0
  t.mock.method(https,"request",(_,receive)=>{
    const req=new EventEmitter()
    req.end=()=>{
      if(++calls===2){req.emit("error",Error("private-detail"));return}
      const res=Object.assign(new EventEmitter(),{statusCode:502,destroy(){}})
      receive(res)
      res.emit("data",Buffer.from("private-detail"))
      res.emit("end")
    }
    return req
  })
  for(const [model,issue] of [["gpt","HTTP 502 · 上游网关错误"],["mini","无法连接到接口"]]){
    const {id}=await ops("ops/grants",{...scope,model,token:random(),suiteEnabled:true,destination:service.access,confirmed:true})
    const result=await executeGrant(db,env,id)
    assert.equal(result.check,null)
    assert.equal(result.summary,"API 异常 · "+issue+" · API 探测失败，未启动自动验真")
    assert.equal((await lookupGrant(db,"s.grant_id=?",[id])).summary,result.summary)
  }
  assert.equal(calls,2)
  const samples=await db.rows("SELECT payload FROM measurements ORDER BY model_id")
  assert.deepEqual(samples.map(s=>JSON.parse(s.payload).code),["502","NETWORK"])
})

test("站长的型号方案复用每轮连通目标，保留成功采样和上次报告，说明本次验真失败原因",async t=>{
  const {app,db,env}=await instance(t,"live","grant_verify_errors")
  const ops=await admin(app),owner=await member(app,"SuiteOwner1")
  await ops("ops/service",service)
  await ops("ops/probe-policy",{hours:1,revision:1})
  await owner("account/merchant/open",{mainDomain:service.domain})
  const claim=await owner("account/claims",{service:service.id})
  const proof=(await owner("account")).claims[0].proof
  t.mock.method(dns,"resolveTxt",async name=>name==="_relayscope.lab.example"?[[proof]]:[])
  const resolve=t.mock.method(dns,"lookup",async()=>({address:"93.184.216.34",family:4}))
  syncBuiltinESMExports()
  t.after(()=>{t.mock.restoreAll();syncBuiltinESMExports()})
  await owner("account/check-domain",{id:claim.id,method:"dns"})
  const token=random()
  const {id}=await owner("account/grants",{...scope,token,destination:service.access,confirmed:true,suiteEnabled:true,repeatSuite:true,preset:"model"})
  let now=Date.now()+1,calls=0,issue
  t.mock.method(Date,"now",()=>now)
  t.mock.method(https,"request",(options,receive)=>{
    assert.equal(options.servername,"api.lab.example")
    assert.ok(options.headers.Authorization==="Bearer "+token)
    const req=new EventEmitter()
    req.end=()=>{
      const status=++calls===2?issue:undefined
      if(status==="timeout"){
        req.emit("error",Object.assign(Error(token),{code:"ETIMEDOUT"}))
        return
      }
      const res=Object.assign(new EventEmitter(),{statusCode:typeof status==="number"?status:200,destroy(){}})
      receive(res)
      const body=res.statusCode===200?{choices:[{message:{content:status==="empty"?"":"A"},finish_reason:"stop"}]}:
        {error:{code:status===429?"rate_limit_exceeded":"private",message:token}}
      res.emit("data",Buffer.from(JSON.stringify(body)))
      res.emit("end")
    }
    return req
  })
  const first=await owner("account/grants/run",{id})
  assert.ok(first.check,first.summary)
  const report=await owner("verification/"+first.check)
  assert.equal(report.evidence.taskResults.length,9)
  assert.ok(report.evidence.cache)
  assert.equal(report.evidence.preset,undefined)
  const prefix="API 正常返回 · 验真未完成"
  assert.match(grantAdvice(prefix),/旧记录未保存失败原因/)
  for(const [failure,reason,advice] of [
    [401,"401 · 令牌无效",/有效期/],
    [429,"429 · 受到限流",/请求频率/],
    [402,"HTTP 402 · 上游余额不足或计费受限，已停止检测。",/剩余额度/],
    [403,"403 · 访问被拒绝",/型号权限/],
    ["timeout","连接超时",/监测点/],
    ["empty","未收到有效文本，不能据此判断模型身份"],
    ["bank","当前数值参考库不可用"]
  ]){
    issue=failure
    calls=0
    now=(await owner("account/grants"))[0].nextRun
    if(issue==="bank")await db.run("DELETE FROM fingerprint_settings WHERE slot=1")
    const lookups=resolve.mock.callCount()
    const result=await executeGrant(db,env,id)
    assert.equal(resolve.mock.callCount()-lookups,1)
    assert.equal(calls,issue==="bank"?1:2)
    assert.deepEqual(result,{check:null,summary:prefix+" · "+reason})
    const [saved]=await owner("account/grants")
    assert.equal(saved.summary,result.summary)
    assert.equal(saved.reportId,first.check)
    assert.equal(grantSummary(saved.summary),result.summary)
    if(advice)assert.match(grantAdvice(saved.summary),advice)
    const [row]=await db.rows("SELECT payload FROM measurements ORDER BY measured_at DESC LIMIT 1")
    const latest=JSON.parse(row.payload)
    assert.equal(latest.status,"normal")
    assert.equal(latest.probe.startedAt,now)
    assert.equal(latest.probe.reportId,null)
    assert.ok(!JSON.stringify(await db.rows("SELECT summary FROM audit_events")).includes(token))
  }
})

test("官网独立授权且不带密钥。API 和官网分别记录，域名变化或撤回后不能继续采样",async t=>{
  const {app,db,env}=await instance(t,"live","website",{WEB_PROBE_ORIGINS:"https://lab.example"})
  const ops=await admin(app)
  const supplier=await member(app,"ProbeOwner")
  const other=await member(app,"OtherOwner")
  const site=await ops("ops/service",service)
  await supplier("account/merchant/open",{mainDomain:site.domain})
  const claim=await supplier("account/claims",{service:site.id})
  const proof=(await supplier("account")).claims[0].proof
  t.mock.method(dns,"resolveTxt",async name=>name==="_relayscope.lab.example"?[[proof]]:[])
  const token=random()
  const requests=[]
  let status=200
  t.mock.method(dns,"lookup",async()=>({address:"93.184.216.34",family:4}))
  syncBuiltinESMExports()
  t.after(()=>{t.mock.restoreAll();syncBuiltinESMExports()})
  t.mock.method(https,"request",(opts,receive)=>{
    const req=new EventEmitter()
    req.end=body=>{
      const get=opts.method==="GET"
      requests.push(opts.method)
      if(get){
        assert.equal(opts.servername,"lab.example")
        assert.equal(opts.path,"/")
        assert.equal(body,undefined)
        assert.equal(JSON.stringify(opts.headers).includes(token),false)
        assert.deepEqual(Object.keys(opts.headers).sort(),["Accept","Host","User-Agent"])
      }else{
        assert.equal(opts.servername,"api.lab.example")
        assert.equal(opts.headers.Authorization==="Bearer "+token,true)
      }
      const stream=new EventEmitter()
      stream.destroy=()=>{}
      stream.statusCode=get?status:503
      queueMicrotask(()=>{
        receive(stream)
        stream.emit("data",Buffer.from("<!doctype html>"))
        stream.emit("end")
      })
    }
    return req
  })
  await supplier("account/check-domain",{id:claim.id,method:"dns"})
  assert.deepEqual(await supplier("account/probe-options"),[service.domain])
  const input={...scope,destination:service.access,confirmed:true,suiteEnabled:false,token,website:service.domain}
  await supplier("account/grants",{...input,website:"other.example"},409)
  await supplier("account/grants",{...input,confirmed:false},400)
  await supplier("account/grants",{...input,token:""},400)
  await other("account/grants",input,403)
  assert.equal((await db.rows("SELECT * FROM website_probes")).length,0)
  const grant=await supplier("account/grants",input)
  assert.deepEqual(await supplier("account/probe-options"),[])
  await supplier("account/grants",{...input,model:"mini"},409)
  const consent=await lookupGrant(db,"s.grant_id=?",[grant.id])
  const [row]=await db.rows("SELECT ciphertext FROM supplier_consent WHERE grant_id=?",[grant.id])
  assert.throws(()=>unseal(row.ciphertext,{...consent,website:null},env))
  const result=await executeGrant(db,env,grant.id)
  assert.match(result.summary,/API 异常 · 503 · 官网正常/)
  assert.deepEqual(requests.sort(),["GET","POST"])
  const rows=await db.rows("SELECT group_id,payload FROM measurements ORDER BY group_id")
  assert.deepEqual(rows.map(r=>[r.group_id,JSON.parse(r.payload).status]),[["","normal"],["g1","down"]])
  await assert.rejects(executeGrant(db,env,grant.id),/最多一次/)
  const history=(await supplier("account/grants"))[0]
  const replacement=random()
  const rotate={...scope,id:grant.id,confirmed:true,destination:service.access,token:replacement,tokenRevision:history.tokenRevision}
  await other("account/rotate-grant",rotate,403)
  await supplier("account/rotate-grant",{...rotate,model:"mini"},409)
  await supplier("account/rotate-grant",{...rotate,destination:"https://other.example"},409)
  await supplier("account/rotate-grant",{...rotate,suiteEnabled:true},400)
  await supplier("account/rotate-grant",{...rotate,confirmed:false},400)
  await supplier("account/rotate-grant",{...rotate,token:""},400)
  const result2=await supplier("account/rotate-grant",rotate)
  assert.equal(result2.tokenRevision,history.tokenRevision+1)
  await supplier("account/rotate-grant",rotate,409)
  const current=(await supplier("account/grants"))[0]
  assert.deepEqual(current,{...history,tokenRevision:result2.tokenRevision})
  const [secret]=await db.rows("SELECT ciphertext FROM supplier_consent WHERE grant_id=?",[grant.id])
  assert.notEqual(secret.ciphertext,row.ciphertext)
  assert.equal(unseal(secret.ciphertext,current,env).toString()===replacement,true)
  assert.equal(JSON.stringify([current,await ops("ops/dashboard"),await db.rows("SELECT * FROM audit_events")]).includes(replacement),false)
  assert.deepEqual((await db.rows("SELECT group_id,payload FROM measurements ORDER BY group_id")),rows)
  await assert.rejects(executeGrant(db,env,grant.id),/最多一次/)
  const [owner]=await db.rows("SELECT verified_at FROM service_owners WHERE service_id=?",[site.id])
  await db.run("UPDATE service_owners SET verified_at=? WHERE service_id=?",[current.createdAt+1,site.id])
  assert.deepEqual(await supplier("account/grants"),[])
  await supplier("account/rotate-grant",{...rotate,tokenRevision:result2.tokenRevision},403)
  await supplier("account/revoke-grant",{id:grant.id},403)
  await db.run("UPDATE service_owners SET verified_at=? WHERE service_id=?",[owner.verified_at,site.id])
  // A separate worker's result will be dropped after a rotation. Never leave a running status behind.
  await db.run("UPDATE supplier_consent SET summary='检测中' WHERE grant_id=?",[grant.id])
  const nextGrant=await supplier("account/rotate-grant",{...rotate,tokenRevision:result2.tokenRevision,token:random()})
  assert.deepEqual((await supplier("account/grants"))[0],{...current,tokenRevision:nextGrant.tokenRevision,summary:"商家已授权，等待采样"})
  await supplier("account/revoke-grant",{id:grant.id})
  await supplier("account/rotate-grant",{...rotate,tokenRevision:result2.tokenRevision},404)
  await assert.rejects(executeGrant(db,env,grant.id),/授权/)
  assert.equal(requests.length,2)
  assert.deepEqual(await db.rows("SELECT * FROM website_probes"),[])
  const second=await supplier("account/grants",{...input,model:"mini"})
  await ops("ops/service",{...editable(site),domain:"changed.example"})
  await assert.rejects(executeGrant(db,env,second.id),/授权/)
  assert.equal(requests.length,2)
  assert.deepEqual(await db.rows("SELECT * FROM website_probes"),[])
  await assert.rejects(websiteStatus(service.domain,{...env,WEB_PROBE_ORIGINS:""},new AbortController().signal),/授权/)
  status=302
  assert.deepEqual(await websiteStatus(service.domain,env,new AbortController().signal),{code:302,nonempty:false})
  assert.equal(requests.length,3)
})

test("采样端仅能上传当前方案的结构化证据。用量可缺省，伪造对照、缺轮和上游原文不能进入公开报告",async t=>{
  const {app,env}=await instance(t,"live","ingest")
  const ops=await admin(app)
  const {request:user}=await browser(app)
  await ops("ops/service",service)
  const comparison=Array.from({length:6},(_,i)=>({prompt:"task-"+i,target:"ABCD"[i%4],control:"BCDA"[i%4]}))
  const plan=await ops("ops/suites",{...defaultSuite(models.find(m=>m.id==="gpt")),baseline:"fixture",comparison,aliases:["gpt-alt"]})
  const reference=comparison.map(c=>c.target)
  const flags=Array(24).fill(true)
  const evidence={requested:"gpt-5.2",returned:"gpt-alt",protocol:"openai",baseline:plan.baseline,reference,control:comparison.map(c=>c.control),trials:[reference,reference,reference],taskOK:flags.slice(0,6),streamOK:flags,formatOK:flags,usageOK:flags}
  const headers={authorization:"Bearer "+env.COLLECTOR_SECRET}
  const time=Date.now()-60000
  const submit=(patch,status=400)=>user("ingest/verification",{...scope,time,evidence:{...evidence,...patch}},status,headers)
  await submit({reference:evidence.control})
  await submit({usageOK:[true]})
  await submit({formatOK:flags.slice(1)})
  await submit({trials:[reference]})
  await submit({raw:"not allowed"})
  const created=await submit({},200)
  const report=await user("verification/"+created.id)
  assert.equal(report.score,100)
  assert.equal(report.evidence.usageOK.length,24)
  assert.equal(report.evidence.returned,evidence.requested)
  assert.deepEqual(report.evidence.control,[])
  const next=await submit({usageOK:undefined,returned:"untrusted-id"},200)
  const mismatch=await user("verification/"+next.id)
  assert.equal(mismatch.score,59)
  assert.equal(JSON.stringify(mismatch).includes("untrusted-id"),false)
})
