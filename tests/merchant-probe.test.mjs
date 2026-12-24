import assert from "node:assert/strict"
import {randomUUID} from "node:crypto"
import dns from "node:dns/promises"
import {EventEmitter} from "node:events"
import https from "node:https"
import {syncBuiltinESMExports} from "node:module"
import test from "node:test"
import {lookupGrant} from "../server/probe/consent.ts"
import {executeGrant} from "../server/probe/worker.ts"
import {models} from "../src/data.ts"
import {admin,browser,instance,member,random} from "./support.mjs"

const site={name:"Atlas",id:"atlas-lab",domain:"atlas.example",access:"https://api.atlas.example",revision:0,active:true,
  summary:"测试",topics:["综合接入"],intro:"示例",color:"#445566",notice:"测试",area:"未提供",registration:"邮件",groups:[
    {id:"g1",name:"Atlas",use:"测试",ratio:1,protocol:"openai",modelIds:["gpt","mini"],rpm:null,concurrency:null}]}
const testPath="account/grants/test",runPath="account/grants/run-now"

async function fixture(t,name){
  const {app,db,env}=await instance(t,"live",name,{PROBE_ORIGINS:""})
  const ops=await admin(app),owner=await member(app,"AtlasOwner"),other=await member(app,"OtherOwner")
  const {request:guest}=await browser(app)
  await ops("ops/service",site)
  const user=(await owner("account")).member.id,claim=randomUUID()
  await db.run("INSERT INTO service_claims(claim_id,member_id,service_id,domain,proof,stage,created_at,verified_at,updated_at,note) VALUES(?,?,?,?,'verified','approved',1,1,1,'')",[claim,user,site.id,site.domain])
  await db.run("INSERT INTO service_owners(service_id,member_id,claim_id,domain,verified_at) VALUES(?,?,?,?,1)",[site.id,user,claim,site.domain])
  const token=random(),calls=[]
  const input={service:site.id,group:"g1",model:"gpt",line:"main",destination:site.access,token,confirmed:true}
  const grant=()=>owner("account/grants",{...input,suiteEnabled:true,repeatSuite:true,preset:"quick"})
  const upstream={status:200,text:"hello",beforeReply:undefined}
  t.mock.method(dns,"lookup",async()=>({address:"93.184.216.34",family:4}))
  t.mock.method(https,"request",(options,receive)=>{
    const req=new EventEmitter()
    req.end=body=>{
      assert.equal(options.servername,"api.atlas.example")
      assert.ok(options.headers.Authorization==="Bearer "+token)
      const {model,messages}=JSON.parse(body)
      calls.push({model,messages})
      queueMicrotask(async()=>{
        await upstream.beforeReply?.()
        const stream=Object.assign(new EventEmitter(),{statusCode:upstream.status,destroy(){}})
        receive(stream)
        stream.emit("data",Buffer.from(JSON.stringify(upstream.status===200?
          {model,choices:[{message:{role:"assistant",content:upstream.text},finish_reason:"stop"}]}:
          {error:{message:"private provider detail "+token}})))
        stream.emit("end")
      })
    }
    return req
  })
  syncBuiltinESMExports()
  t.after(()=>{t.mock.restoreAll();syncBuiltinESMExports()})
  return {owner,other,guest,db,env,calls,input,grant,upstream}
}

test("站长测试草稿和托管令牌只发送一次 hi，不保存内容、不改变授权和采样",async t=>{
  const {owner,other,guest,db,calls,input,grant,upstream}=await fixture(t,"owner_hi")
  await guest(testPath,input,401,{"x-forwarded-for":"198.51.100.10"})
  await other(testPath,input,403,{"x-forwarded-for":"198.51.100.11"})
  await owner(testPath,{...input,destination:"https://other.example"},409)
  await owner(testPath,{...input,prompt:"unexpected"},400)
  await owner(testPath,{...input,confirmed:false},400)
  assert.equal(calls.length,0)
  upstream.text="private provider detail "+input.token
  const result=await owner(testPath,{...input,model:"mini"})
  assert.equal(result.ok,true)
  assert.ok(Number.isInteger(result.elapsedMs))
  assert.deepEqual(Object.keys(result).sort(),["elapsedMs","ok"])
  assert.deepEqual(calls,[{model:models.find(model=>model.id==="mini").alias,messages:[{role:"user",content:"hi"}]}])
  assert.deepEqual(await owner("account/grants"),[])
  const {id}=await grant()
  const saved={id,tokenRevision:1,confirmed:true}
  const before=await owner("account/grants")
  await other(testPath,saved,403,{"x-forwarded-for":"198.51.100.11"})
  await owner(testPath,{...saved,tokenRevision:2},409)
  assert.equal((await owner(testPath,saved)).ok,true)
  assert.deepEqual(calls[1].messages,[{role:"user",content:"hi"}])
  upstream.status=401
  assert.deepEqual(await owner(testPath,saved),{ok:false,reason:"401 · 令牌无效"})
  upstream.status=200
  upstream.text=" "
  const empty=await owner(testPath,saved)
  assert.equal(empty.ok,false)
  assert.match(empty.reason,/回复为空/)
  assert.equal(calls.length,4)
  assert.deepEqual(await owner("account/grants"),before)
  for(const table of ["model_checks","measurements"])assert.deepEqual(await db.rows("SELECT * FROM "+table),[])
  // A stale marker left by a terminated worker must not block a new
  // connection check after the worker recovery window.
  upstream.text="restored"
  await db.run("UPDATE supplier_consent SET summary='检测中' WHERE grant_id=?",[id])
  await db.run("UPDATE probe_schedule SET last_run=? WHERE grant_id=?",[Date.now()-12*60000,id])
  assert.equal((await owner(testPath,saved)).ok,true)
  assert.equal(calls.length,5)
  await owner("account/revoke-grant",{id})
  await owner(testPath,saved,404)
  assert.equal(calls.length,5)
})

test("额外手动探测按所选方案生成报告，保留定时采样与热度，拒绝并发和过期请求",async t=>{
  const {owner,other,db,env,calls,grant,upstream}=await fixture(t,"owner_extra")
  const {id}=await grant()
  const read=()=>lookupGrant(db,"s.grant_id=?",[id])
  const first=await owner("account/grants/run",{id})
  assert.ok(first.check)
  const before=await read()
  const snapshot=async()=>[await db.rows("SELECT * FROM measurements"),await db.rows("SELECT * FROM heat_entries")]
  const samples=await snapshot()
  const input={id,tokenRevision:before.tokenRevision,lastRun:before.lastRun,confirmed:true}
  await other(runPath,input,403,{"x-forwarded-for":"198.51.100.11"})
  await owner(runPath,{...input,confirmed:false},400)
  assert.equal(calls.length,4)
  const ready=Promise.withResolvers(),release=Promise.withResolvers()
  upstream.beforeReply=()=>{ready.resolve();return release.promise}
  try{
    const acknowledged=await owner(runPath,input,202)
    assert.deepEqual(acknowledged,{id,started:true})
    await ready.promise
    assert.equal((await read()).summary,"检测中")
    await owner(runPath,input,409)
    await owner(testPath,{id,tokenRevision:1,confirmed:true},409)
    await assert.rejects(executeGrant(db,env,id),/正在进行/)
    assert.equal(calls.length,5)
  }finally{release.resolve()}
  await t.waitFor(async()=>assert.match((await read()).summary,/已验真/),{timeout:5000})
  const after=await read()
  assert.equal(calls.length,8)
  assert.notEqual(after.reportId,first.check)
  assert.equal(after.nextRun,before.nextRun)
  assert.equal(after.nextSuite,before.nextSuite)
  assert.equal(after.firstRun,before.firstRun)
  assert.deepEqual(await snapshot(),samples)
  await owner(runPath,input,409)
  await assert.rejects(executeGrant(db,env,id),/最多一次/)
  t.mock.method(Date,"now",()=>before.nextRun)
  assert.ok((await executeGrant(db,env,id)).check)
  assert.equal(calls.length,12)
  assert.equal((await read()).nextRun,before.nextRun+6*3600000)
})
