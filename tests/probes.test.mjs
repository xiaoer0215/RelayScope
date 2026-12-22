import test from "node:test"
import assert from "node:assert/strict"
import {syncBuiltinESMExports} from "node:module"
import {EventEmitter} from "node:events"
import dns from "node:dns/promises"
import https from "node:https"
import {admin,browser,instance,random,editable} from "./support.mjs"
import {executeGrant} from "../server/probe/worker.ts"
import {lookupGrant,unseal} from "../server/probe/consent.ts"
import {websiteStatus} from "../server/probe/website.ts"
import {defaultSuite} from "../server/suites.ts"
import {models} from "../src/data.ts"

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

test("官网独立授权且不带密钥。API 和官网分别记录，域名变化或撤回后不能继续采样",async t=>{
  const {app,db,env}=await instance(t,"live","website",{WEB_PROBE_ORIGINS:"https://lab.example"})
  const ops=await admin(app)
  const {request:supplier}=await browser(app)
  const site=await ops("ops/service",service)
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
  const grant=await ops("ops/invites",scope)
  const preview=await supplier("supplier/preview",{code:grant.code})
  assert.equal(preview.website,service.domain)
  const input={id:grant.id,code:grant.code,confirmed:true,suiteEnabled:false,token}
  await supplier("supplier/accept",{...input,website:"other.example"},409)
  assert.equal((await db.rows("SELECT * FROM website_probes")).length,0)
  const {revokeCode}=await supplier("supplier/accept",{...input,website:service.domain})
  const second=await ops("ops/invites",{...scope,model:"mini"})
  assert.equal((await supplier("supplier/preview",{code:second.code})).website,null)
  await supplier("supplier/accept",{...input,code:second.code,id:second.id,website:service.domain},409)
  const consent=await lookupGrant(db,"s.grant_id=?",[grant.id])
  const [row]=await db.rows("SELECT ciphertext FROM supplier_consent WHERE grant_id=?",[grant.id])
  assert.throws(()=>unseal(row.ciphertext,{...consent,website:null},env))
  const result=await executeGrant(db,env,grant.id)
  assert.match(result.summary,/API 异常 · 503 · 官网正常/)
  assert.deepEqual(requests.sort(),["GET","POST"])
  const rows=await db.rows("SELECT group_id,payload FROM measurements ORDER BY group_id")
  assert.deepEqual(rows.map(r=>[r.group_id,JSON.parse(r.payload).status]),[["","normal"],["g1","down"]])
  await assert.rejects(executeGrant(db,env,grant.id),/最多一次/)
  await supplier("supplier/revoke",{code:revokeCode})
  await assert.rejects(executeGrant(db,env,grant.id),/授权/)
  assert.equal(requests.length,2)
  assert.deepEqual(await db.rows("SELECT * FROM website_probes"),[])
  await supplier("supplier/accept",{...input,code:second.code,id:second.id,website:service.domain})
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
