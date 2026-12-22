import test from "node:test"
import assert from "node:assert/strict"
import {byId,groupModel} from "../src/data.ts"
import {historyFor,latestFor,overviewFor,percent,dateTime,summarize} from "../src/health.ts"

const cloud=byId("cloudpier")
const general=cloud.groups[0]

test("官网未采样只影响覆盖，慢响应和失败都降低可用率，API 不受官网时限影响",()=>{
  const onTime={time:1,status:"normal",code:"200",note:"页面可访问",latencyMs:4999}
  const slow={...onTime,time:2,status:"degraded",latencyMs:5000}
  const missed={time:3,status:"unknown",code:"—",note:"未采样"}
  const delayed={...onTime,time:4,status:"down",latencyMs:10000}
  const web=summarize([onTime,slow,missed],"web")
  assert.equal(web.expected,3)
  assert.equal(web.coverage,2)
  assert.equal(web.successful,2)
  assert.equal(web.qualified,1)
  assert.equal(web.failed,0)
  assert.equal(web.slow,1)
  assert.equal(web.uptime,50)
  assert.equal(web.status,"degraded")
  assert.equal(summarize([missed],"web").uptime,null)
  assert.equal(summarize([slow],"web").uptime,0)
  assert.equal(summarize([onTime,delayed],"web").uptime,50)
  assert.equal(summarize([onTime,slow,missed],"api").uptime,100)
  assert.equal(percent(99999/100000*100),"99.99%")
  assert.equal(percent(100),"100.00%")
})

test("官网正常时，模型可以在最后一小时全部失败",()=>{
  const p=byId("ninegrid")
  const api=historyFor(p,p.groups[0],"api","day")
  assert.equal(api.latest.status,"down")
  assert.equal(api.buckets[23].coverage,12)
  assert.equal(api.buckets[23].successful,0)
  assert.equal(api.buckets[23].status,"down")
  assert.ok(api.buckets[23].slices.every(s=>s.code==="503"))
  assert.equal(latestFor(p,p.groups[0],"web").status,"normal")
})

test("部分失败、空回复和缺测各自使用正确的可用率口径",()=>{
  const api=historyFor(cloud,general,"api","day")
  assert.equal(percent(api.uptime),"98.26%")
  const hour=api.buckets[20]
  assert.equal(dateTime(hour.start),"12/17 08:00")
  assert.equal(dateTime(hour.end),"12/17 09:00")
  assert.equal(hour.status,"degraded")
  assert.equal(hour.successful,11)
  assert.equal(hour.failed,1)
  assert.equal(hour.slices.filter(s=>s.note==="请求超时").length,1)
  const empty=api.buckets[10]
  assert.equal(empty.status,"degraded")
  assert.equal(empty.slices.filter(s=>s.note==="回复为空").length,4)
  assert.equal(api.coverage,288)
  assert.equal(api.successful,283)
  const p=byId("quartz")
  const unknown=historyFor(p,p.groups[0],"api","day")
  assert.equal(unknown.status,"unknown")
  assert.equal(unknown.uptime,null)
  assert.equal(unknown.coverage,0)
  const mixed=summarize([...hour.slices,...unknown.buckets[0].slices])
  assert.equal(mixed.expected,24)
  assert.equal(mixed.coverage,12)
  assert.equal(mixed.uptime,hour.uptime)
  assert.equal(mixed.failed,1)
})

test("同组不同模型的结果独立，HTTP 200 空内容仍视为失败",()=>{
  const sonnet=groupModel(general,"sonnet")
  const result=historyFor(cloud,general,"api","day",sonnet)
  assert.equal(result.latest.code,"200")
  assert.equal(result.latest.note,"回复为空")
  assert.equal(result.latest.status,"down")
  assert.equal(result.buckets.at(-1).successful,9)
  assert.equal(latestFor(cloud,general,"api").status,"normal")
  assert.equal(latestFor(cloud,cloud.groups[2],"api").status,"down")
  assert.deepEqual(latestFor(cloud,general,"web",sonnet),latestFor(cloud,cloud.groups[2],"web"))
})

test("切换日期范围仍能追溯同一时刻的模拟原始采样",()=>{
  const day=historyFor(cloud,general,"api","day")
  const week=historyFor(cloud,general,"api","week")
  const month=historyFor(cloud,general,"api","month")
  assert.deepEqual([day.buckets.length,week.buckets.length,month.buckets.length],[24,28,30])
  assert.deepEqual(month.samples.slice(-week.samples.length),week.samples)
  assert.deepEqual(week.samples.slice(-day.samples.length),day.samples)
  assert.equal(month.buckets.at(-1).uptime,day.uptime)
})

test("目录的轻量统计与详细记录逐格一致，包括非首模型、重叠事件和未采样",()=>{
  for(const [slug,number,id] of [["cloudpier",0,"sonnet"],["cloudpier",2,"gpt"],["ninegrid",0,"deepseek"],["hexalink",1,"flash"],["relay1024",0,""]]){
    const p=byId(slug),g=p.groups[number],m=groupModel(g,id)
    for(const target of ["api","web"]){
      for(const period of ["day","week","month"]){
        const row=overviewFor(p,g,target,period,m)
        const h=historyFor(p,g,target,period,m)
        for(const key of ["successful","coverage","uptime","expected","latest"])assert.deepEqual(row[key],h[key],[slug,period,target,key].join(" "))
        assert.equal(row.buckets.length,h.buckets.length)
        row.buckets.forEach((bucket,i)=>{
          for(const key of Object.keys(bucket))assert.equal(bucket[key],h.buckets[i][key],[slug,period,target,i,key].join(" "))
        })
      }
    }
  }
})
