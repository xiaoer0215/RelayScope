import assert from "node:assert/strict"
import {randomUUID} from "node:crypto"
import {EventEmitter} from "node:events"
import dns from "node:dns/promises"
import https from "node:https"
import {syncBuiltinESMExports} from "node:module"
import test from "node:test"
import Fastify from "fastify"
import {instance,member} from "./support.mjs"
import {registerDirectoryJobs,scheduleDirectory} from "../server/directory-jobs.ts"
import {saveService,publicSnapshot} from "../server/repository.ts"
import {writeSample} from "../server/probe/service.ts"
import {installConfig} from "../src/config.ts"
import {hydrateProvider} from "../src/data.ts"
import {installMonitoring,webAccessStatus} from "../src/health.ts"

const hour=3600000
const site={name:"测试官网",id:"online-1",summary:"官网检测",domain:"online.example",revision:0,active:true,area:"未提供",
  registration:"邮箱注册",access:"https://online.example",color:"#2788aa",topics:["综合接入"],notice:"",intro:"测试站点",
  groups:[{id:"g1",name:"通用组",use:"问答",ratio:1,protocol:"openai",modelIds:["gpt"],rpm:null,concurrency:null}]}

async function setup(t,schema){
  const {app,db}=await instance(t,"live",schema)
  const service=await db.transaction(tx=>saveService(tx,site,"QA"))
  const owner=await member(app,"TestOwner1")
  const ownerId=(await owner("account")).member.id
  const claim=randomUUID()
  await db.run("INSERT INTO service_claims(claim_id,member_id,service_id,domain,proof,stage,created_at,verified_at,updated_at,note) VALUES(?,?,?,?,'verified','approved',1,1,1,'')",[claim,ownerId,service.id,service.domain])
  await db.run("INSERT INTO service_owners(service_id,member_id,claim_id,domain,verified_at) VALUES(?,?,?,?,1)",[service.id,ownerId,claim,service.domain])
  const notices=()=>db.rows("SELECT m.member_id,m.body,n.destination FROM platform_messages m JOIN message_targets n ON n.message_id=m.message_id WHERE n.section_name='merchant' ORDER BY m.created_at")
  const observe=(code=503,line="main")=>db.transaction(tx=>writeSample(tx,{service:service.id,target:"web",line,code,time:Date.now(),nonempty:code===200}))
  t.mock.timers.enable({apis:["Date"],now:Date.UTC(2026,11,25,11,0)})
  const status=async()=>{
    const catalog=await db.transaction(publicSnapshot)
    installConfig(catalog.settings,"live")
    installMonitoring(catalog.end,catalog.measurements,catalog.currentWeb)
    return webAccessStatus(hydrateProvider(service))
  }
  return {db,service,ownerId,claim,notices,observe,status}
}

test("官网连续失败满一天才通知当前站长，故障期间只发一次，恢复后重新计时",async t=>{
  const {ownerId,notices,observe,status}=await setup(t,"website_notice")
  async function day(){
    const before=await notices()
    for(let i=0;i<24;i++){
      await observe()
      if(i!==23)t.mock.timers.tick(hour)
    }
    assert.equal(await status(),"open")
    assert.deepEqual(await notices(),before)
    t.mock.timers.tick(hour)
    await observe()
    assert.equal(await status(),"paused")
  }
  await day()
  const first=await notices()
  assert.equal(first.length,1)
  assert.equal(first[0].member_id,ownerId)
  assert.equal(first[0].destination,"account/merchant")
  assert.match(first[0].body,/online\.example.*24 小时/)
  t.mock.timers.tick(hour)
  await observe(200,"other")
  await observe()
  assert.deepEqual(await notices(),first)
  t.mock.timers.tick(hour)
  await observe(200)
  assert.equal(await status(),"open")
  t.mock.timers.tick(hour)
  await day()
  assert.equal((await notices()).length,2)
})

test("断采不累计失败时长，撤销、演示和域名不符的认证均不接收站长通知",async t=>{
  const {db,claim,notices,observe,status}=await setup(t,"website_gap")
  await observe()
  t.mock.timers.tick(25*hour)
  await observe()
  assert.equal(await status(),"open")
  assert.deepEqual(await notices(),[])
  await db.run("UPDATE service_claims SET stage='revoked' WHERE claim_id=?",[claim])
  for(let i=0;i<4;i++){
    t.mock.timers.tick(6*hour)
    await observe()
  }
  assert.equal(await status(),"paused")
  assert.deepEqual(await notices(),[])
  await db.run("UPDATE service_claims SET stage='approved',proof='demo-only' WHERE claim_id=?",[claim])
  t.mock.timers.tick(hour)
  await observe()
  assert.deepEqual(await notices(),[])
  await db.run("UPDATE service_claims SET proof='verified',domain='old.example' WHERE claim_id=?",[claim])
  t.mock.timers.tick(hour)
  await observe()
  assert.deepEqual(await notices(),[])
  await db.run("UPDATE service_claims SET domain=? WHERE claim_id=?",[site.domain,claim])
  t.mock.timers.tick(hour)
  await observe()
  assert.equal((await notices()).length,1)
})

for(const [worker,schema,label] of [[true,"website_auto","官网队列"],["web","website_preview","仅官网采样的副本"]]){
test(label+"在没有详情访问或 API 探测授权的情况下自动恢复并按小时更新",async t=>{
  const {db}=await instance(t,"live",schema)
  await db.transaction(tx=>saveService(tx,site,"QA"))
  await scheduleDirectory(db,"web","系统")
  await db.run("UPDATE directory_jobs SET due_at=0 WHERE job_kind='web'")
  // Leave a due profile job in the web-only fixture to verify that it stays queued.
  await scheduleDirectory(db,"profile","系统")
  const now=Date.UTC(2026,11,25,11,0)
  if(worker===true)await db.run("UPDATE directory_jobs SET due_at=0,completed_at=? WHERE job_kind='profile'",[now])
  const calls=[]
  const lookup=dns.lookup,original=https.request
  t.after(()=>{dns.lookup=lookup;https.request=original;syncBuiltinESMExports()})
  dns.lookup=async()=>({address:"93.184.216.34",family:4})
  https.request=(options,callback)=>{
    calls.push(options)
    const request=new EventEmitter()
    request.end=()=>queueMicrotask(()=>{
      const result=new EventEmitter()
      result.statusCode=200
      result.destroy=()=>{}
      callback(result)
      result.emit("data",Buffer.from("online"))
      result.emit("end")
    })
    return request
  }
  syncBuiltinESMExports()
  t.mock.timers.enable({apis:["Date","setInterval"],now})
  const waitForCompletion=completed=>t.waitFor(async()=>{
    const [job]=await db.rows("SELECT completed_at,lease_until FROM directory_jobs WHERE job_kind='web' AND service_id=?",[site.id])
    assert.equal(Number(job.completed_at),completed)
    assert.equal(Number(job.lease_until),0)
  },{timeout:5000})
  const scheduler=Fastify()
  registerDirectoryJobs(scheduler,db,{DATA_MODE:"live",DIRECTORY_WEB_CHECKS:"1",PROBE_WORKER:"0"},worker)
  try{
    await scheduler.ready()
    await waitForCompletion(now)
    assert.equal(calls.length,1)
    assert.equal(calls[0].servername,site.domain)
    assert.equal(calls[0].headers.Authorization,undefined)
    assert.equal(calls[0].headers.Cookie,undefined)
    const first=await db.transaction(publicSnapshot)
    assert.equal(first.currentWeb[site.id].status,"normal")
    t.mock.timers.tick(hour-20000)
    await new Promise(resolve=>setImmediate(resolve))
    assert.equal(calls.length,1)
    t.mock.timers.tick(20000)
    await waitForCompletion(now+hour)
    assert.equal(calls.length,2)
    const next=await db.transaction(publicSnapshot)
    assert.equal(next.currentWeb[site.id].time-first.currentWeb[site.id].time,hour)
    assert.equal(next.measurements.find(row=>row.service===site.id).sample.status,"normal")
    if(worker==="web"){
      const [profile]=await db.rows("SELECT due_at,completed_at,lease_until FROM directory_jobs WHERE job_kind='profile'")
      assert.equal(Number(profile.due_at),1)
      assert.equal(profile.completed_at,null)
      assert.equal(Number(profile.lease_until),0)
    }
  }finally{
    await scheduler.close()
  }
})
}
