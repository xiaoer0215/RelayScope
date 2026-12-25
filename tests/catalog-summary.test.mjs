import test from "node:test"
import assert from "node:assert/strict"
import {instance} from "./support.mjs"
import {gzipSync} from "node:zlib"
import {cacheDirectoryMetadata} from "../server/directory-cache.ts"
import {saveService,slotOf} from "../server/repository.ts"
import {writeSample} from "../server/probe/service.ts"
import {decodeCatalogSummary} from "../src/catalog-codec.ts"
import {catalogResults} from "../src/catalog.ts"
import {defaults,groupsForModel,installCatalog,models,providers,sitePath} from "../src/data.ts"
import {installConfig} from "../src/config.ts"
import {installMonitoring} from "../src/health.ts"
import {rankings} from "../src/ranking.ts"
import {priceRows} from "../src/market-prices.ts"
import {loadBriefs} from "../src/verification.ts"
import {slotMs} from "../src/sample-series.ts"

test("catalog summary omits long provider profile fields and detail endpoint restores them",async t=>{
  const {app}=await instance(t,"demo","catalog_summary")
  const summary=await app.inject("/api/v1/catalog/summary")
  assert.equal(summary.statusCode,200)
  assert.equal(summary.headers["cache-control"],"public, max-age=30, stale-while-revalidate=300")
  const index=summary.json()
  assert.ok(index.services.length>0)
  const site=index.services[0]
  for(const field of ["intro","notice","contacts","announcements"])assert.equal(Object.hasOwn(site,field),false,field)
  assert.ok(site.groups.length>0)
  for(const group of site.groups){
    assert.equal(Object.hasOwn(group,"modelIds"),false)
    assert.ok(Array.isArray(group.modelRefs))
    assert.ok(group.modelRefs.every(index=>Number.isInteger(index)&&index>=0))
  }
  assert.deepEqual(index.measurements,[])
  const unchanged=await app.inject({url:"/api/v1/catalog/summary",headers:{"if-none-match":summary.headers.etag}})
  assert.equal(unchanged.statusCode,304)

  const detail=await app.inject("/api/v1/catalog/services/"+encodeURIComponent(site.id))
  assert.equal(detail.statusCode,200)
  const full=detail.json()
  assert.equal(full.id,site.id)
  assert.equal(typeof full.intro,"string")
  assert.equal(typeof full.notice,"string")
  assert.ok(full.groups[0].modelIds?.length)
  assert.equal(detail.headers["cache-control"],"public, max-age=60, stale-while-revalidate=300")
  const detailUnchanged=await app.inject({url:"/api/v1/catalog/services/"+encodeURIComponent(site.id),headers:{"if-none-match":detail.headers.etag}})
  assert.equal(detailUnchanged.statusCode,304)

  const measurements=await app.inject("/api/v1/catalog/measurements")
  assert.equal(measurements.statusCode,200)
  assert.ok(Array.isArray(measurements.json().measurements))
  const measurementsUnchanged=await app.inject({url:"/api/v1/catalog/measurements",headers:{"if-none-match":measurements.headers.etag}})
  assert.equal(measurementsUnchanged.statusCode,304)
})

test("catalog detail rejects unknown or malformed service ids",async t=>{
  const {app}=await instance(t,"live","catalog_summary_invalid")
  assert.equal((await app.inject("/api/v1/catalog/services/not%20valid")).statusCode,404)
  assert.equal((await app.inject("/api/v1/catalog/services/missing")).statusCode,404)
})

const compact="/api/v1/catalog/summary?format=compact"
const site={
  name:"星云服務 𠮷",domain:"star.example",id:"star",revision:0,active:true,area:"未提供",
  registration:"邮件",access:"https://api.star.example",color:"#2788aa",topics:["综合接入"],
  summary:"简体、繁體與日本語",notice:"服务公告",intro:"仅在详情加载",
  groups:[
    {id:"g1",protocol:"openai",name:"对话",use:"知识库检索",modelIds:["gpt","mini"],ratio:0,rpm:90,concurrency:5},
    {id:"g2",protocol:"anthropic",name:"编程",use:"编程",modelIds:["sonnet"],ratio:null,rpm:null,concurrency:null},
    {id:"hidden",protocol:"responses",name:"隐藏路线",use:"隐藏路线",modelIds:["gpt"],ratio:3,rpm:null,concurrency:null,hidden:true}
  ]
}

test("紧凑目录与旧接口的搜索、分组、选中型号、价格和榜单一致，详情保留限额",async t=>{
  const {app}=await instance(t,"demo","compact_directory")
  const reference=await app.inject("/api/v1/catalog")
  const index=reference.json()
  const summary=await app.inject("/api/v1/catalog/summary")
  const result=await app.inject(compact)
  assert.equal(result.statusCode,200)
  assert.equal(result.headers["set-cookie"],undefined)
  assert.notEqual(summary.headers.etag,result.headers.etag)
  assert.equal((await app.inject({url:compact,headers:{"if-none-match":result.headers.etag}})).statusCode,304)
  assert.equal((await app.inject({url:compact,headers:{"if-none-match":summary.headers.etag}})).statusCode,200)
  assert.ok(result.rawPayload.length<summary.rawPayload.length)
  assert.ok(gzipSync(result.rawPayload).length<gzipSync(summary.rawPayload).length)
  const packed=result.json()
  assert.ok(packed.services.every(s=>!s.groups&&!s.intro&&!s.contacts&&!s.notice))
  assert.deepEqual(packed.measurements,[])
  const decoded=decodeCatalogSummary(packed)
  function view(catalog){
    installConfig(catalog.settings,catalog.mode)
    installCatalog(catalog.services,catalog.models,catalog!==index)
    installMonitoring(catalog.end,index.measurements,index.currentWeb)
    loadBriefs(catalog.checks)
    const rows=options=>catalogResults({...defaults,metric:"",reverse:false,target:"api",health:"",...options})
      .map(({p,group,model})=>[p.id,sitePath(p,group,model)])
    return {
      matches:[{}, {q:"Codex"}, {q:"翻译"}, {q:"GPT-5 mini"}, {family:"claude",protocol:"responses"},
        {protocol:"anthropic",variant:"sonnet"}, {target:"web",metric:"rate"}].map(rows),
      routes:models.map(m=>groupsForModel(m).map(({p,groups})=>[p.id,groups.map(g=>g.id)])),
      ranking:rankings().list.map(r=>[r.p.id,r.group?.id,r.model?.id,r.score,r.rank]),
      prices:providers.map(p=>priceRows(p,models).map(r=>[r.groupId,r.name,r.ratio]))
    }
  }
  const expected=view(index)
  assert.ok(expected.matches[2].length)
  assert.deepEqual(view(decoded),expected)
  assert.deepEqual(view(decodeCatalogSummary(summary.json())),expected)
  view(index)
})

test("按站查询历史隔离站点、隐藏分组和当前读数，公告变更更新详情缓存，下架后不可再读",async t=>{
  const {app,db}=await instance(t,"live","compact_measurements")
  const first=await db.transaction(tx=>saveService(tx,site,"QA"))
  const second=await db.transaction(tx=>saveService(tx,{...site,id:"other",domain:"second.example",name:"第二站",
    groups:[{...site.groups[0],name:"另一个同名 ID",modelIds:["mini","gpt"],ratio:1.25}]},"QA"))
  const now=slotOf(Date.now())
  await db.transaction(async tx=>{
    for(const service of [first.id,second.id]){
      const sample={service,line:"main",time:now-slotMs,nonempty:true,code:200}
      await writeSample(tx,{...sample,target:"api",group:"g1",model:"gpt"})
      await writeSample(tx,{...sample,target:"web"})
      await writeSample(tx,{...sample,target:"web",time:now})
    }
    await writeSample(tx,{service:first.id,line:"main",time:now-slotMs,target:"api",group:"hidden",model:"gpt",nonempty:true,code:200})
  })
  const url="/api/v1/catalog/services/star"
  const history=url+"/measurements"
  const [all,one,other,initial,short]=await Promise.all([
    app.inject("/api/v1/catalog/measurements"),app.inject(history),app.inject("/api/v1/catalog/services/other/measurements"),
    app.inject(url),app.inject(compact)
  ])
  const decoded=decodeCatalogSummary(short.json())
  assert.equal(decoded.services[0].name,site.name)
  assert.equal(decoded.services[0].summary,site.summary)
  assert.deepEqual(decoded.services.map(s=>s.groups.map(g=>[g.name,g.ratio,g.modelRefs.map(i=>decoded.models[i].id)])),
    [[["对话",0,["gpt","mini"]],["编程",null,["sonnet"]]],[["另一个同名 ID",1.25,["mini","gpt"]]]])
  assert.equal(decoded.services[0].groups[0].use,"知识库检索")
  assert.equal(initial.json().groups[0].rpm,90)
  assert.equal(initial.json().groups[0].concurrency,5)
  assert.equal(initial.json().intro,site.intro)
  assert.notEqual(one.headers.etag,other.headers.etag)
  assert.equal(one.headers["set-cookie"],undefined)
  const data=one.json()
  assert.equal(data.revision,decoded.revision)
  assert.deepEqual(Object.keys(data.currentWeb),[first.id])
  assert.deepEqual(data.measurements,all.json().measurements.filter(m=>m.service===first.id))
  assert.deepEqual(data.measurements.map(m=>m.group).sort(),["","g1"])
  assert.ok(other.json().measurements.every(m=>m.service===second.id))
  const validate=(url,previous)=>app.inject({url,headers:{"if-none-match":previous.headers.etag}})
  assert.equal((await validate(history,one)).statusCode,304)
  await db.transaction(tx=>cacheDirectoryMetadata(tx,first,{domain:first.domain,announcements:["繁體公告 𠮷"],paymentMethods:["alipay"]}))
  const detail=await validate(url,initial)
  assert.equal(detail.statusCode,200)
  assert.equal(detail.json().publicNoticeCount,1)
  assert.deepEqual(detail.json().publicPaymentMethods,["alipay"])
  assert.equal((await validate(compact,short)).statusCode,200)
  await db.transaction(tx=>saveService(tx,{...site,revision:first.revision,active:false},"QA"))
  for(const request of [validate(history,one),validate(url,detail),app.inject("/api/v1/catalog/services/bad%20id/measurements")]){
    const response=await request
    assert.equal(response.statusCode,404)
    assert.equal(response.headers["cache-control"],"no-store")
  }
})
