import test from "node:test"
import assert from "node:assert/strict"
import {instance,admin,editable} from "./support.mjs"
import {writeSample} from "../server/probe/service.ts"
import {migrateSampleDays,snapshotMeasurements} from "../server/sample-days.ts"
import {inBeijing,slotMs,utcDay} from "../src/sample-series.ts"
import {installMonitoring,totalsFor,overviewFor,historyFor} from "../src/health.ts"
import {installConfig,initialConfig} from "../src/config.ts"
import {byId} from "../src/data.ts"

test("跨日汇总、迟到采样、空回复、重复写入和旧库回填均保留五分钟原始语义",async t=>{
 const {app,db}=await instance(t,"live","days")
 const ops=await admin(app)
 const site=await ops("ops/service",{name:"QA 对照",id:"cloudpier",summary:"测试",domain:"lab.example",revision:0,active:true,area:"未提供",registration:"邮箱注册",access:"https://api.lab.example",color:"#2788aa",topics:["综合接入"],notice:"测试",intro:"测试组",groups:[
    {id:"g1",name:"通用接入",use:"测试",ratio:1.15,protocol:"openai",modelIds:["gpt","mini"],rpm:null,concurrency:null}]})
 const end=Date.UTC(2025,2,4,0,10)
 const base={target:"api",line:"main",service:site.id,group:"g1",model:"gpt",nonempty:true,code:200}
 const sample=(ago,code=200,nonempty=true)=>({...base,time:end-ago*slotMs,code,nonempty})
 const web={target:"web",line:"main",service:site.id,time:end-slotMs,code:200,nonempty:true}
 const inputs=[sample(3),sample(1),sample(5,"timeout",false),sample(6,200,false),sample(7,429,false),sample(288),sample(289),sample(5*288),sample(30*288),sample(30*288+1),web]
 await db.transaction(async tx=>{for(const row of inputs)assert.ok(await writeSample(tx,row))})
 assert.ok(await db.transaction(tx=>writeSample(tx,sample(2))))
 assert.equal(await db.transaction(tx=>writeSample(tx,sample(2))),false)
 await assert.rejects(db.transaction(tx=>writeSample(tx,sample(2,500,false))),/不能覆盖/)
 const read=()=>snapshotMeasurements(db,[site],"main",end)
 const a=await read()
 assert.equal(a.length,2)
 assert.equal(a.find(v=>v.group==="").sample.note,"页面可访问")
 const api=a.find(v=>v.model==="gpt")
 assert.equal(api.spans.at(-2),3)
 installConfig(initialConfig,"live")
 installMonitoring(inBeijing(end),a)
 const p=byId(site.id),g=p.groups[0],m=g.models.find(m=>m.id==="gpt")
 for(const [period,coverage,passed] of [["day",7,4],["week",9,6],["month",10,7]]){
   const details=historyFor(p,g,"api",period,m)
   const row=overviewFor(p,g,"api",period,m)
   const totals=totalsFor(p,g,"api",period,m)
   for(const metric of [details,row,totals]){
     assert.equal(metric.coverage,coverage)
     assert.equal(metric.successful,passed)
     assert.equal(metric.uptime,passed/coverage*100)
   }
   assert.deepEqual(details.buckets.map(({slices,...b})=>b),row.buckets)
   assert.equal(details.latest.time,inBeijing(end-slotMs))
   assert.deepEqual(details.samples.slice(-7).map(s=>s.note),["请求限流","回复为空","请求超时","未采样","模型正常返回","模型正常返回","模型正常返回"])
 }
 await migrateSampleDays(db,"")
 assert.deepEqual(await read(),a)
 const one=await ops("ops/service",{...editable(site),access:"https://other.lab.example"})
 assert.deepEqual((await read()).map(row=>row.group),[""])
 await ops("ops/service",{...editable(one),domain:"new.example"})
 assert.deepEqual(await read(),[])
 const records=await db.rows("SELECT COUNT(*) AS amount FROM measurements WHERE measured_at>=?",[end-31*utcDay])
 assert.equal(Number(records[0].amount),12)
})

test("样本时段留空、跨日并发和没有权限的目标都不能产生虚假可用率",async t=>{
 const {db}=await instance(t,"demo","concurrent")
 const end=Date.UTC(2025,2,4,0,10)
 const initial={target:"api",line:"main",service:"cloudpier",group:"g1",model:"gpt",nonempty:true,code:200}
 const write=ago=>db.transaction(tx=>writeSample(tx,{...initial,time:end-ago*slotMs}))
 await Promise.all([write(1),write(2),write(4)])
 const visible=[{...byId("cloudpier"),groups:[{id:"g1",modelIds:["gpt"]}]}]
 assert.deepEqual(await snapshotMeasurements(db,[],"main",end),[])
 const [row]=await snapshotMeasurements(db,visible,"main",end)
 assert.deepEqual(row.spans,[inBeijing(end-4*slotMs),1,1200,inBeijing(end-2*slotMs),2,1200])
})
