import assert from "node:assert/strict"
import {createRequire} from "node:module"
import test from "node:test"
import {compileFunction} from "node:vm"
import {build} from "esbuild"
import {encodeCatalogSummary} from "../src/catalog-codec.ts"
import {initialConfig} from "../src/config.ts"
import {decodeOutcome,inBeijing,slotMs} from "../src/sample-series.ts"

// Give each client its own real catalog and monitoring stores. Only fetch is
// supplied by the test, so delayed responses can complete even after abort.
const {outputFiles:[bundle]}=await build({
  stdin:{contents:[
    'export {bootCatalog,preloadCatalogMeasurements,loadPageCatalog,pageCatalogReady,hasSiteMeasurements} from "./src/api"',
    'export {byId} from "./src/data"',
    'export {overviewFor,historyFor,webAccessStatus,latestFor} from "./src/health"'
  ].join("\n"),resolveDir:process.cwd()},
  bundle:true,write:false,packages:"external",platform:"node",format:"cjs",target:"node24",jsx:"automatic"
})
const run=compileFunction(bundle.text,["module","require","fetch"],{filename:"catalog-client.cjs"})
const directory="/api/v1/catalog/summary?format=compact"
const allHistory="/api/v1/catalog/measurements"
const detail=id=>"/api/v1/catalog/services/"+id
const history=id=>detail(id)+"/measurements"
const now=Date.UTC(2026,11,24,0),end=inBeijing(now)
const model={id:"test",name:"Test",alias:"test",family:"Test",brand:"test",vendor:"Test",type:"通用"}
const group={id:"main",name:"默认组",protocol:"openai",ratio:1}
const sites=["alpha","beta"].map(id=>({id,name:id,domain:id+".example",revision:1,active:true,simulated:false}))
const profile=site=>Response.json({...site,intro:site.name+" 详情",notice:"",
  groups:[{...group,modelIds:[model.id],use:group.name,concurrency:null,rpm:null}]})
function summary(revision=1,currentWeb={},records=sites){
  return Response.json(encodeCatalogSummary({
    revision,mode:"live",settings:initialConfig,models:[model],end,checks:[],currentWeb,measurements:[],
    services:records.map(site=>({...site,groups:[{...group,modelRefs:[0]}]}))
  }),{headers:{etag:'"summary-'+revision+'"'}})
}
function measurements(service,revision=1,currentWeb={}){
  const last=end-slotMs,code=revision===1?0:1200
  return {revision,end,currentWeb,measurements:[
    {service,line:"main",group:group.id,model:model.id,schedule:[last-slotMs,slotMs,2],
      spans:[last-slotMs,1,1200,last,1,code],sample:decodeOutcome(code,false,last)},
    {service,line:"main",group:"",model:"",spans:[end-300*slotMs,300,0],sample:decodeOutcome(0,true,last)}
  ]}
}
function client(routes={}){
  const requests=[],module={exports:{}}
  const handlers={[directory]:()=>summary(),...routes}
  run(module,createRequire(import.meta.url),async (url,options)=>{
    requests.push(url)
    assert.ok(handlers[url],"意外请求 "+url)
    return handlers[url](new Headers(options?.headers),options?.signal)
  })
  return {...module.exports,requests}
}
function checkMonitoring(app,id,uptime,access){
  const site=app.byId(id),group=site.groups[0]
  for(const read of [app.overviewFor,app.historyFor]){
    const data=read(site,group,"api","week")
    assert.deepEqual([data.coverage,data.expected,data.uptime],[2,2,uptime])
  }
  assert.equal(app.webAccessStatus(site),access)
}

test("目录启动只取摘要，登录和验真页跳过历史，详情只读当前站点，首页按需补全监测",async ()=>{
  const app=client({
    [detail("alpha")]:()=>profile(sites[0]),
    [history("alpha")]:()=>Response.json(measurements("alpha")),
    [allHistory]:()=>Response.json({...measurements("alpha"),measurements:sites.flatMap(site=>measurements(site.id).measurements)})
  })
  const {signal}=new AbortController()
  for(const path of ["login","verify","check/example","account/merchant"])app.preloadCatalogMeasurements(path,signal)
  await app.bootCatalog()
  for(const page of ["login","verify","check"]){
    assert.equal(app.pageCatalogReady({page}),true)
    await app.loadPageCatalog({page})
  }
  assert.deepEqual(app.requests,[directory])
  assert.equal(app.byId("alpha").groups[0].models[0].id,model.id)
  app.preloadCatalogMeasurements("site/alpha/alpha.example?target=web",signal)
  const route={page:"site",site:app.byId("alpha")}
  assert.equal(app.pageCatalogReady(route),false)
  await app.loadPageCatalog(route)
  assert.equal(app.pageCatalogReady(route),true)
  assert.deepEqual(app.requests.slice(1).sort(),[detail("alpha"),history("alpha")])
  assert.equal(app.byId("alpha").intro,"alpha 详情")
  checkMonitoring(app,"alpha",50,"paused")
  assert.equal(app.pageCatalogReady({page:"home"}),false)
  await app.loadPageCatalog({page:"home"})
  assert.equal(app.pageCatalogReady({page:"home"}),true)
  assert.equal(app.pageCatalogReady({page:"site",site:app.byId("beta")}),false)
  assert.equal(app.pageCatalogReady({page:"report",site:app.byId("beta")}),true)
  await app.loadPageCatalog({page:"report",site:app.byId("beta")})
  assert.deepEqual(app.requests.slice(3),[allHistory])
  checkMonitoring(app,"beta",50,"paused")
})

test("单站预取命中旧缓存时重新读取，仍不匹配的历史不能安装到新目录",async ()=>{
  for(const fresh of [true,false]){
    let reads=0
    const app=client({
      [directory]:()=>summary(2),
      [history("alpha")]:()=>{
        reads++
        return Response.json(measurements("alpha",fresh&&reads>1?2:1))
      }
    })
    app.preloadCatalogMeasurements("report/alpha",new AbortController().signal)
    await app.bootCatalog()
    const show=app.loadPageCatalog({page:"report",site:app.byId("alpha")})
    if(fresh){
      await show
      checkMonitoring(app,"alpha",100,"paused")
    }else{
      await assert.rejects(show,{status:409})
      const site=app.byId("alpha")
      assert.equal(app.overviewFor(site,site.groups[0],"api","week").coverage,0)
    }
    assert.deepEqual(app.requests,[history("alpha"),directory,history("alpha")])
  }
})

test("站长管理只读取已认领且在目录中的站点，多站历史和官网状态独立合并",async ()=>{
  const app=client({
    [history("alpha")]:()=>Response.json(measurements("alpha")),
    [history("beta")]:()=>Response.json(measurements("beta",1,{beta:decodeOutcome(1200,true,now)}))
  })
  await app.bootCatalog()
  await app.loadPageCatalog({page:"account",account:"merchant"},["alpha","missing","beta"])
  assert.deepEqual(app.requests.slice(1).sort(),[history("alpha"),history("beta")])
  checkMonitoring(app,"alpha",50,"paused")
  checkMonitoring(app,"beta",50,"open")
})

test("摘要轮询 304 复用历史，200 保留已知覆盖率并刷新当前官网状态和单站样本",async ()=>{
  let revision=1
  const current=()=>revision===1?{}:{alpha:decodeOutcome(1200,true,now)}
  const app=client({
    [directory]:headers=>headers.get("if-none-match")==='"summary-'+revision+'"'
      ?new Response(null,{status:304}):summary(revision,current()),
    [history("alpha")]:()=>Response.json(measurements("alpha",revision,current()))
  })
  const report={page:"report",site:{id:"alpha"}}
  assert.equal(await app.bootCatalog(),true)
  await app.loadPageCatalog(report)
  checkMonitoring(app,"alpha",50,"paused")
  assert.equal(await app.bootCatalog(),false)
  assert.equal(app.pageCatalogReady(report),true)
  await app.loadPageCatalog(report)
  assert.deepEqual(app.requests,[directory,history("alpha"),directory])
  checkMonitoring(app,"alpha",50,"paused")
  revision=2
  assert.equal(await app.bootCatalog(),true)
  assert.equal(app.pageCatalogReady(report),false)
  checkMonitoring(app,"alpha",50,"open")
  await app.loadPageCatalog(report)
  assert.equal(app.pageCatalogReady(report),true)
  checkMonitoring(app,"alpha",100,"open")
  assert.equal(app.latestFor(app.byId("alpha"),undefined,"web").time,end)
  assert.deepEqual(app.requests.slice(3),[directory,history("alpha")])
})

test("切换站点后，已取消的旧请求即使最后返回也不能覆盖新站点的记录和当前官网状态",async ()=>{
  const delayed=Promise.withResolvers(),started=Promise.withResolvers()
  const current={beta:decodeOutcome(1200,true,now)}
  const app=client({
    [history("alpha")]:()=>{started.resolve();return delayed.promise},
    [history("beta")]:()=>Response.json(measurements("beta",1,current))
  })
  await app.bootCatalog()
  const controller=new AbortController()
  const old=app.loadPageCatalog({page:"report",site:app.byId("alpha")},[],controller.signal)
  await started.promise
  controller.abort()
  await app.loadPageCatalog({page:"report",site:app.byId("beta")})
  checkMonitoring(app,"beta",50,"open")
  delayed.resolve(Response.json(measurements("alpha")))
  await assert.rejects(old,{name:"AbortError"})
  assert.equal(app.pageCatalogReady({page:"report",site:app.byId("alpha")}),false)
  assert.equal(app.pageCatalogReady({page:"report",site:app.byId("beta")}),true)
  checkMonitoring(app,"beta",50,"open")
  assert.equal(app.latestFor(app.byId("beta"),undefined,"web").status,"normal")
})

test("摘要返回 404 或服务错误时保留错误状态，不回退到完整目录",async ()=>{
  for(const status of [404,503]){
    const app=client({[directory]:()=>new Response(null,{status})})
    await assert.rejects(app.bootCatalog(),{status})
    assert.deepEqual(app.requests,[directory])
  }
})

test("首页与摘要同时预取，首次历史请求失败后只重试历史",async ()=>{
  let reads=0
  const app=client({[allHistory]:()=>++reads===1?new Response(null,{status:503}):Response.json(measurements("alpha"))})
  app.preloadCatalogMeasurements("?target=api",new AbortController().signal)
  await app.bootCatalog()
  assert.equal(app.hasSiteMeasurements("alpha"),false)
  assert.deepEqual(app.requests,[allHistory,directory])
  await app.loadPageCatalog({page:"home"})
  assert.equal(app.hasSiteMeasurements("alpha"),true)
  checkMonitoring(app,"alpha",50,"paused")
  assert.deepEqual(app.requests,[allHistory,directory,allHistory])
})

test("页面超时会取消正在等待的预取，后续重试不复用已取消的请求",async ()=>{
  let reads=0
  const app=client({[allHistory]:(_,signal)=>++reads>1?Response.json(measurements("alpha")):
    new Promise((_,reject)=>signal.addEventListener("abort",()=>reject(signal.reason),{once:true}))})
  const controller=new AbortController()
  app.preloadCatalogMeasurements("",new AbortController().signal)
  await app.bootCatalog()
  const pending=app.loadPageCatalog({page:"home"},[],controller.signal)
  controller.abort()
  await assert.rejects(pending,{name:"AbortError"})
  assert.equal(app.pageCatalogReady({page:"home"}),false)
  assert.equal(app.hasSiteMeasurements("alpha"),false)
  assert.deepEqual(app.requests,[allHistory,directory])
  await app.loadPageCatalog({page:"home"})
  checkMonitoring(app,"alpha",50,"paused")
  assert.equal(reads,2)
})

test("同站变更域名后不得沿用旧监测或旧详情，重试只补缺失的资料",async ()=>{
  let revision=1,stale=true
  const next={...sites[0],domain:"new.example",revision:2}
  const app=client({
    [directory]:()=>revision===1?summary():summary(2,{},[next]),
    [history("alpha")]:()=>Response.json(measurements("alpha",revision)),
    [detail("alpha")]:()=>profile(stale?sites[0]:next)
  })
  const route={page:"site",site:{id:"alpha"}}
  await app.bootCatalog()
  await app.loadPageCatalog(route)
  assert.equal(app.hasSiteMeasurements("alpha"),true)
  revision=2
  await app.bootCatalog()
  assert.equal(app.hasSiteMeasurements("alpha"),false)
  assert.equal(app.webAccessStatus(app.byId("alpha")),"open")
  await assert.rejects(app.loadPageCatalog(route),{status:409})
  assert.equal(app.byId("alpha").intro,"")
  assert.equal(app.pageCatalogReady(route),false)
  assert.equal(app.hasSiteMeasurements("alpha"),true)
  stale=false
  const offset=app.requests.length
  await app.loadPageCatalog(route)
  assert.deepEqual(app.requests.slice(offset),[detail("alpha")])
  assert.equal(app.byId("alpha").domain,"new.example")
  assert.equal(app.pageCatalogReady(route),true)
})
