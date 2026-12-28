import {ownershipBadge} from "../src/ownership-badge.ts"
import {containsBadge} from "../server/ownership-badge.ts"
import test from "node:test"
import assert from "node:assert/strict"
import {EventEmitter} from "node:events"
import {syncBuiltinESMExports} from "node:module"
import dns from "node:dns/promises"
import https from "node:https"
import {instance,admin,member,browser} from "./support.mjs"
import {saveService,getServices,getModels,publicSummarySnapshot} from "../server/repository.ts"
import {getSuites} from "../server/suites.ts"
import {installCatalogModels} from "../server/model-catalog.ts"
import {publicAnnouncements,recognize} from "../server/detect.ts"
import {recordApprovedSelections,ownerModelLists} from "../server/directory-models.ts"
import {siteLogoUrl,proofHosts} from "../src/ownership-host.ts"
import {applyDiscovery} from "../server/directory-profile.ts"
import {publicService} from "../server/group-visibility.ts"
import {planModels,priceRows} from "../src/market-prices.ts"
import {directoryProgress,runDirectory,scheduleDirectory} from "../server/directory-jobs.ts"
import {landingRedirect} from "../server/public-landing.ts"
import {readWebsite} from "../server/probe/directory-web.ts"
import {writeSample} from "../server/probe/service.ts"
import {snapshotMeasurements} from "../server/sample-days.ts"
import {inBeijing,slotMs,decodeOutcome,outcome,websiteTone} from "../src/sample-series.ts"
import {historyFor,installMonitoring,overviewFor,totalsFor} from "../src/health.ts"
import {installConfig,initialConfig} from "../src/config.ts"
import {defaults,groupMatcher,hydrateProvider,planCount,publishedGroup,publishedGroups,sitePath} from "../src/data.ts"
import {monitorPath} from "../src/catalog.ts"
import {orderDirectoryMetric,catalogResults} from "../src/catalog.ts"

const group={id:"g1",name:"通用组",use:"问答",ratio:1,protocol:"openai",modelIds:["gpt"],rpm:null,concurrency:null}
const site={name:"云舟",id:"directory-12",summary:"测试云舟",domain:"www.boat.example",revision:0,active:true,area:"未提供",registration:"邮箱注册",access:"https://www.boat.example",color:"#2788aa",topics:["综合接入"],notice:"测试",intro:"测试站点",groups:[group]}
const save=(db,s=site)=>db.transaction(tx=>saveService(tx,s,"QA"))
const hour=3600000

test("正式模式在公开目录和运营后台隐藏样例服务，同时保留数据库记录",async t=>{
  const {app,db}=await instance(t,"live","live_sample_visibility")
  const real=await save(db)
  const sample={...site,id:"sample-only",index:999,domain:"sample-only.example",simulated:true}
  await db.run("INSERT INTO services (service_id,ordinal_num,domain,active,revision,profile) VALUES(?,?,?,?,?,?)",
    [sample.id,sample.index,sample.domain,1,1,JSON.stringify(sample)])
  await db.run("INSERT INTO service_groups (service_id,group_id,position_num,profile) VALUES(?,?,?,?)",
    [sample.id,group.id,0,JSON.stringify(group)])

  const visible=await getServices(db,true)
  assert.deepEqual(visible.map(item=>item.id),[real.id,sample.id])
  assert.deepEqual((await getServices(db,true,undefined,true)).map(item=>item.id),[real.id])
  assert.deepEqual((await publicSummarySnapshot(db)).services.map(item=>item.id),[real.id])

  const {request}=await browser(app)
  const catalog=await request("catalog/summary?format=compact")
  assert.deepEqual(catalog.services.map(item=>item.id),[real.id])
  const current=await app.inject({url:"/api/v1/catalog/summary?format=compact"})
  const stale=await app.inject({url:"/api/v1/catalog/summary?format=compact",headers:{"if-none-match":current.headers.etag.replace("catalog-v21-","catalog-v20-")}})
  assert.equal(stale.statusCode,200)
  assert.deepEqual(stale.json().services.map(item=>item.id),[real.id])
  const ops=await admin(app)
  const dashboard=await ops("ops/dashboard")
  assert.deepEqual(dashboard.services.map(item=>item.id),[real.id])
  assert.equal((await db.rows("SELECT service_id FROM services WHERE service_id=?",[sample.id])).length,1)
})

test("广告与管理员置顶保留在首页和服务商库，其他榜单维持自然排序",()=>{
  installConfig(initialConfig,"live")
  const list=["alpha","bravo","charlie","delta"].map((id,i)=>hydrateProvider({...site,id,domain:id+".example",index:i,listedAt:100-i}))
  const [down,online,pinned,ad]=list
  ad.adOrder=1
  ad.adUntil=500
  pinned.pinOrder=10
  const end=Date.UTC(2026,11,18,12)
  const web=(p,status)=>({line:"main",service:p.id,group:"",model:"",sample:{time:end-slotMs,status,code:status==="normal"?"200":"500",note:""}})
  installMonitoring(end,[web(down,"down"),web(online,"normal")])
  const ids=(extra={},at=200,promotions=false)=>catalogResults({...defaults,target:"api",metric:"",reverse:false,health:"",...extra},list,{alpha:{heat:50000,rating:5}},at,promotions).map(x=>x.p.id)
  assert.equal(ids()[0],"bravo")
  assert.deepEqual(ids({},200,true).slice(0,3),["delta","charlie","bravo"])
  assert.deepEqual(ids({order:"newest"},200,true),["alpha","bravo","charlie","delta"])
  assert.deepEqual(ids({order:"newest"}),["alpha","bravo","charlie","delta"])
  assert.equal(ids({},500)[0],"bravo")
  assert.equal(ids({},500,true)[0],"charlie")
  pinned.pinOrder=0
  assert.equal(ids({},501)[0],"bravo")
})

test("官网响应时间按 1.2 秒与 6 秒分色，10 秒及以上仍判为超时",()=>{
  for(const [ms,status,tone] of [[1,"normal","normal"],[100,"normal","normal"],[1200,"normal","normal"],[1201,"degraded","degraded"],[5999,"degraded","degraded"],[6000,"degraded","severe"],[9999,"degraded","severe"],[10000,"down","down"],[11999,"down","down"]]){
    const sample=decodeOutcome(outcome(200,true,ms),true,1)
    assert.equal(sample.status,status)
    assert.equal(websiteTone(sample),tone)
    assert.equal(sample.latencyMs,ms)
  }
  assert.equal(decodeOutcome(outcome("timeout",false),true,1).status,"down")
})

test("官网慢响应计入连通但不计为达标，历史、列表、当前时段和统计同口径",async t=>{
  const {db}=await instance(t,"live","directory_slow")
  const s=await save(db),p=hydrateProvider(s)
  const end=Date.UTC(2026,11,18,12)
  const web={line:"main",target:"web",service:s.id,code:200,nonempty:true}
  await db.transaction(async tx=>{
    await writeSample(tx,{...web,time:end-hour*4,code:502,nonempty:false})
    await writeSample(tx,{...web,time:end-hour*3,latencyMs:1200})
    await writeSample(tx,{...web,time:end-hour*2,latencyMs:5000})
    await writeSample(tx,{...web,time:end-hour,latencyMs:9999})
    await writeSample(tx,{...web,time:end-hour,target:"api",group:"g1",model:"gpt",latencyMs:4100})
  })
  const snapshot=await snapshotMeasurements(db,[s],"main",end)
  assert.equal(snapshot.find(row=>row.group).sample.latencyMs,undefined)
  installConfig(initialConfig,"live")
  installMonitoring(inBeijing(end),snapshot,{[s.id]:{status:"degraded",code:"200",note:"慢",time:end,latencyMs:5100}})
  const timeline=historyFor(p,undefined,"web","day")
  const row=overviewFor(p,undefined,"web","day")
  assert.deepEqual(timeline.buckets.slice(-4).map(b=>b.status),["down","normal","degraded","degraded"])
  assert.deepEqual(row.buckets.map(b=>[b.status,b.coverage,b.latencyMs]),timeline.buckets.map(b=>[b.status,b.coverage,b.latencyMs]))
  for(const period of ["day","week","month"]){
    const detail=historyFor(p,undefined,"web",period)
    const list=overviewFor(p,undefined,"web",period)
    assert.deepEqual(list.buckets,detail.buckets.map(({slices,...bucket})=>bucket))
    for(const item of [detail,list,totalsFor(p,undefined,"web",period)]){
      assert.equal(item.successful,4)
      assert.equal(item.qualified,1)
      assert.equal(item.slow,3)
      assert.equal(item.failed,1)
      assert.equal(item.coverage,5)
      assert.equal(item.uptime,20)
    }
    if(period==="day")assert.deepEqual(list.buckets.slice(-4).map(b=>b.uptime),[0,100,0,0])
    else assert.equal(list.buckets.at(-1).status,"down")
  }
  assert.equal(row.buckets.at(-1).latencyMs,9999)
  assert.equal(row.buckets.at(-1).slow,2)
  assert.equal(row.buckets.at(-1).failed,0)
})

test("后台任务和详情共用每小时一次的匿名官网请求，同站跳转重新解析",async t=>{
  const {db,app}=await instance(t,"live","directory_hour")
  const {request}=await browser(app)
  await request("ops/directory-jobs",undefined,401)
  await request("ops/directory-jobs",{},401)
  await save(db)
  await save(db,{...site,id:"disabled",domain:"off.example",active:false})
  const look=dns.lookup,original=https.request
  const requests=[]
  t.after(()=>{dns.lookup=look;https.request=original;syncBuiltinESMExports()})
  dns.lookup=async()=>({address:"93.184.216.34",family:4})
  https.request=(options,callback)=>{
    requests.push(options)
    const req=new EventEmitter()
    req.end=()=>queueMicrotask(()=>{
      const reply=new EventEmitter()
      reply.statusCode=options.path==="/"?301:200
      reply.headers={location:"https://boat.example/welcome"}
      reply.destroy=()=>{}
      callback(reply)
      reply.emit("data",Buffer.from("<title>Boat</title>"))
      reply.emit("end")
    })
    return req
  }
  syncBuiltinESMExports()
  const now=Date.UTC(2026,11,18,12,13,45)
  t.mock.timers.enable({apis:["Date"],now})
  const signal=new AbortController().signal
  assert.equal(await scheduleDirectory(db,"web","QA"),1)
  assert.equal(await scheduleDirectory(db,"web","QA"),0)
  assert.equal(await runDirectory(db,"web",signal),1)
  const [job]=await directoryProgress(db)
  assert.equal(job.result.code,"200")
  assert.equal(job.result.checkedAt,now)
  assert.equal(job.result.time,Date.UTC(2026,11,18,12,10))
  assert.ok(job.result.latencyMs>0)
  assert.equal(job.next,now+hour)
  t.mock.timers.tick(hour-1)
  await readWebsite(db,site.id,site.domain,signal)
  assert.equal(await runDirectory(db,"web",signal),0)
  assert.deepEqual(requests.map(o=>o.servername),["www.boat.example","boat.example"])
  assert.ok(requests.every(o=>!o.headers.Authorization&&!o.headers.Cookie))
  t.mock.timers.tick(1)
  assert.deepEqual((await Promise.all([runDirectory(db,"web",signal),runDirectory(db,"web",signal)])).sort(),[0,1])
  assert.equal(requests.length,4)
  t.mock.timers.tick(hour+31000)
  const detail=await readWebsite(db,site.id,site.domain,signal)
  t.mock.timers.tick(55000)
  await runDirectory(db,"web",signal)
  assert.equal(requests.length,6)
  assert.equal((await directoryProgress(db))[0].next,detail.checkedAt+hour)
  const url=new URL("https://www.boat.example")
  for(const next of ["https://other.example","http://boat.example","https://boat.example:8999","https://u@boat.example","//127.0.0.1/"])
    assert.equal(landingRedirect(site.domain,url,next),undefined)
})

test("资料识别保留人工分组和已授权线路，不覆盖域名已变更或已隐藏的记录",async t=>{
  const {db}=await instance(t,"live","directory_profile")
  await save(db,{...site,pinOrder:7})
  const automatic={...group,id:"auto",name:"自动组",ratio:1.5}
  const manual={...group,id:"curated",name:"修订组",ratio:2}
  const profile={domain:site.domain,platform:"New API",groups:[{...group,ratio:8},automatic,manual],unmatched:[]}
  const apply=p=>db.transaction(tx=>applyDiscovery(tx,site.id,p))
  await apply(profile)
  const [current]=await getServices(db,true,site.id)
  assert.deepEqual(current.groups.map(g=>g.ratio),[1,1.5,2])
  assert.equal(current.pinOrder,7)
  const changed=current.groups.map(g=>g.id==="curated"?{...g,ratio:1.25}:g)
  await save(db,{...current,groups:changed})
  await db.run("INSERT INTO supplier_consent(grant_id,expires_at,service_id,group_id,model_id,line_id,base_url,protocol_name,model_alias,created_at,agreed_at,summary) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)",["grant-1",Date.now()+hour,site.id,"auto","gpt","main",site.access,"openai","gpt-5.2",Date.now(),Date.now(),"QA"])
  await apply({...profile,groups:[{...automatic,ratio:.2,modelIds:["mini"]},manual]})
  await apply({...profile,groups:[]})
  const [after]=await getServices(db,true,site.id)
  assert.deepEqual(after.groups.find(g=>g.id==="auto"),automatic)
  assert.equal(after.groups.find(g=>g.id==="curated").ratio,1.25)
  assert.equal(after.groups.find(g=>g.id==="g1").ratio,1)
  assert.equal(planCount({...after,listing:{plans:[{name:"另一个旧分组"}]}}),3)
  await assert.rejects(apply({...profile,domain:"other.example"}),/官网已变更/)
  await save(db,{...after,active:false})
  await assert.rejects(apply(profile),/官网已变更/)
})

test("已审核采集组仅补充同协议型号，保留手填倍率、隐藏标记、默认顺序和授权，单列未关联的公开型号",async t=>{
  const {db}=await instance(t,"live","approved_discovery")
  const id="s-12345678-abc"
  const models=await getModels(db)
  const original={...group,id:"grp-4cf98a91570e",name:"Plus"}
  const locked={...original,id:"grp-02e52c7a7c4c",name:"Active"}
  const data={domain:site.domain,platform:"New API",groups:[original,locked],accountRead:{groups:2},unmatched:[]}
  const approved={...site,id,groups:[{...original,ratio:.04,hidden:true},locked]}
  await save(db,approved)
  await db.run("INSERT INTO applications(application_id,domain,profile,stage,review_note,created_at,updated_at) VALUES(?,?,?,?,?,?,?)",["12345678-abcd-4123-9876-123456789abc",site.domain,JSON.stringify({detected:data}),"approved","",1,1])
  await db.run("INSERT INTO supplier_consent(grant_id,expires_at,service_id,group_id,model_id,line_id,base_url,protocol_name,model_alias,created_at,agreed_at,summary) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)",["grant-1",Date.now()+hour,id,locked.id,"gpt","main",site.access,"openai","gpt-5.2",Date.now(),Date.now(),"QA"])
  const {declarations}=recognize(site.domain,{pricing:{usable_group:{IG:"图片"},data:[
    {model_name:"gpt-image-2.6",enable_groups:["IG"],supported_endpoint_types:["image-generation","openai"]},
    {model_name:"gpt-image-2.6",enable_groups:["IG"]},{model_name:"private-model",enable_groups:["restricted"]}
  ]}},models)
  const apply=(groups,declared)=>db.transaction(tx=>applyDiscovery(tx,id,{...data,groups},undefined,declared))
  await apply([{...locked,modelIds:["gpt","mini"]},{...original,modelIds:["mini","gpt"]}],declarations)
  await apply([])
  await apply([{...original,protocol:"anthropic",modelIds:["opus"]}])
  const [first]=await getServices(db,true,id)
  assert.deepEqual(first.groups,[{...approved.groups[0],modelIds:["gpt","mini"]},locked])
  const owner=await ownerModelLists(db,first)
  assert.deepEqual(owner.declarations,[{name:"IG",aliases:["gpt-image-2.6"]}])
  assert.deepEqual(owner.groups[0].modelIds,["gpt","mini"])
  await apply([{...original,modelIds:["kimi"]}])
  const [second]=await getServices(db,true,id)
  assert.deepEqual(second.groups[0].modelIds,["gpt","mini","kimi"])
  await save(db,{...second,groups:[{...second.groups[0],modelIds:["mini"]},locked]})
  await apply([{...original,modelIds:["gpt","mini"]}])
  assert.deepEqual((await getServices(db,true,id))[0].groups[0].modelIds,["mini"])
})

test("新审核保留人工选定型号，后续刷新不随上游重排或在空结果中清除资料",async t=>{
  const {db}=await instance(t,"live","review_selected_models")
  const original={...group,id:"grp-01abcdef1234"}
  const manual={...original,modelIds:["mini"]}
  const current=await save(db,{...site,groups:[manual]})
  const data={domain:site.domain,platform:"New API",groups:[original],unmatched:[]}
  await recordApprovedSelections(db,current,data)
  const a={...group,id:"auto-a",name:"A",modelIds:["mini","gpt"]}
  const b={...group,id:"auto-b",name:"B"}
  const apply=groups=>db.transaction(tx=>applyDiscovery(tx,site.id,{...data,groups}))
  await apply([a,b,original])
  await apply([b,{...a,modelIds:["gpt","mini"]},original])
  await apply([])
  assert.deepEqual((await getServices(db,true,site.id))[0].groups,[manual,a,b])
})

function multiProtocolPricing(alias,protocols=["anthropic","openai"]){
  return {pricing:{usable_group:{Max:"Max"},group_ratio:{Max:1.2},data:[
    {model_name:"claude-opus-4-5",enable_groups:["Max"],supported_endpoint_types:protocols},
    {model_name:alias,enable_groups:["Max"],supported_endpoint_types:["anthropic"]},
  ]}}
}

test("同一公开组保留协议深链，分组和价格去重，隐藏历史档且不合并另定价的线路",()=>{
  const models=[{id:"opus",name:"Claude Opus 4.5",alias:"claude-opus-4-5",brand:"claude"},
    {id:"future",name:"Claude Opus 8.6",alias:"claude-opus-8-6",brand:"claude"}]
  const {data}=recognize(site.domain,multiProtocolPricing("claude-opus-8.6"),models)
  const listing={plans:[{name:"旧组",models:["test"]}],modelIds:["test"],brands:["old"]}
  const service={...site,groups:data.groups,listing}
  const p=hydrateProvider(publicService(service,models),models)
  assert.equal(planCount(p),1)
  assert.deepEqual(publishedGroups(p.groups)[0].map(g=>g.protocol),["anthropic"])
  assert.equal(p.groups[1].id,data.groups[1].id)
  assert.equal(publishedGroup(p,p.groups[1].id,"opus").protocol,"anthropic")
  assert.equal(sitePath(p,p.groups[1],models[0]),"site/"+p.id+"?group="+p.groups[0].id)
  const snapshot=new URL(monitorPath(p,p.groups[1],"api","week",0,models[0]),"https://qa.example/")
  assert.deepEqual(Object.fromEntries(snapshot.searchParams),{group:p.groups[1].id,probe:"opus",target:"api",period:"week",section:"checks",hour:"0"})
  assert.deepEqual(planModels(publishedGroups(p.groups)[0]).map(o=>[o.model.id,o.group.protocol]),[["opus","anthropic"],["future","anthropic"]])
  assert.deepEqual(priceRows(p,models).map(r=>[r.group,r.groupId,r.model.id]),[["Max",data.groups[0].id,"opus"],["Max",data.groups[0].id,"future"]])
  assert.equal(p.listing.plans.length,0)
  assert.equal(service.listing.plans.length,1)
  const hidden=publicService({...service,groups:service.groups.map(g=>({...g,hidden:true}))},models)
  assert.equal(planCount(hidden),0)
  assert.deepEqual(hidden.listing.modelIds,[])
  assert.equal(planCount(publicService({...service,groups:[]},models)),1)
  service.groups[1].ratio=.2
  assert.equal(planCount(publicService(service,models)),2)
  const separate=hydrateProvider(publicService(service,models),models)
  assert.equal(publishedGroup(separate,p.groups[1].id,"opus").protocol,"openai")
})

test("双协议顺序变化和混合分组按型号分配，单协议兼容型号保留，历史探测仍按实际接口查询",()=>{
  const models=[
    {id:"opus",name:"Claude Opus 4.5",alias:"claude-opus-4-5",brand:"claude"},
    {id:"gpt",name:"GPT-5.2",alias:"gpt-5.2",brand:"openai"},
    {id:"other",name:"Claude Other",alias:"claude-other",brand:"claude"},
    {id:"gemini",name:"Gemini 3 Pro",alias:"gemini-3-pro",brand:"gemini"}
  ]
  for(const order of [["openai","anthropic"],["anthropic","openai"]]){
    const docs=multiProtocolPricing("gpt-5.2",order)
    docs.pricing.data[1].supported_endpoint_types=order
    docs.pricing.data.push(
      {model_name:"claude-other",enable_groups:["Max"],supported_endpoint_types:["openai"]},
      {model_name:"gemini-3-pro",enable_groups:["Max"],supported_endpoint_types:["openai","gemini"]}
    )
    const {data}=recognize(site.domain,docs,models)
    const p=hydrateProvider(publicService({...site,groups:data.groups},models),models)
    const chat=p.groups.find(g=>g.protocol==="openai"),native=p.groups.find(g=>g.protocol==="anthropic")
    assert.equal(planCount(p),1)
    assert.equal(publishedGroups(p.groups).length,1)
    assert.equal(publishedGroup(p,chat.id,"opus").id,native.id)
    assert.equal(publishedGroup(p,native.id,"gpt").id,chat.id)
    assert.equal(publishedGroup(p,chat.id,"other").id,chat.id)
    assert.equal(publishedGroup(p,chat.id,"gemini").protocol,"google")
    assert.equal(sitePath(p,chat,models[1]),"site/"+p.id+"?group="+chat.id+"&probe=gpt")
    assert.deepEqual(groupMatcher({...defaults,protocol:"openai"})(p)[0].models.map(m=>m.id),["gpt","other"])
    assert.deepEqual(groupMatcher({...defaults,protocol:"openai"},true)(p)[0].models.map(m=>m.id),["opus","gpt","other","gemini"])
    assert.deepEqual(Object.fromEntries(priceRows(p,models).map(r=>[r.model.id,p.groups.find(g=>g.id===r.groupId).protocol])),
      {opus:"anthropic",gpt:"openai",other:"openai",gemini:"google"})
    assert.equal(priceRows(p,models).length,4)
    const hidden=hydrateProvider(publicService({...site,groups:data.groups.map(g=>({...g,hidden:g.protocol==="anthropic"}))},models),models)
    assert.equal(publishedGroup(hidden,chat.id,"opus").protocol,"openai")
    assert.equal(planCount(hidden),1)
    assert.equal(priceRows(hidden,models).filter(r=>r.model.id==="opus").length,1)
  }
})

test("新型号按近期公开缓存的分组、协议和 Claude 版本别名自动补齐，来源重排不变更线路",async t=>{
  const {app,db}=await instance(t,"live","directory_linked")
  const ops=await admin(app)
  const model={name:"Claude Opus 8.6",alias:"claude-opus-8-6",id:"claude-opus-8-6",family:"Claude",brand:"claude",vendor:"Anthropic",type:"编程与推理"}
  await save(db)
  const sampled=recognize(site.domain,multiProtocolPricing("claude-opus-8.6"),await getModels(db))
  await db.transaction(tx=>applyDiscovery(tx,site.id,sampled.data,undefined,sampled.declarations))
  const [before]=await getServices(db,true,site.id)
  assert.deepEqual((await ownerModelLists(db,before)).declarations,[{name:"Max",aliases:["claude-opus-8.6"]}])
  await save(db,{...before,groups:before.groups.map(g=>g.name==="Max"?{...g,ratio:.32}:g)})
  await ops("ops/models",model)
  const [after]=await getServices(db,true,site.id)
  assert.deepEqual(after.groups.map(g=>g.modelIds),[["gpt"],["opus",model.id],["opus"]])
  assert.equal(after.groups[1].ratio,.32)
  assert.deepEqual((await ownerModelLists(db,after)).declarations,[])
  const reversed=recognize(site.domain,multiProtocolPricing(model.alias,["openai","anthropic"]),await getModels(db))
  await db.transaction(tx=>applyDiscovery(tx,site.id,reversed.data,undefined,reversed.declarations))
  assert.deepEqual((await getServices(db,true,site.id))[0].groups,after.groups)
  const key=after.groups[1].id
  const additional={...model,id:"claude-opus-8-7",name:"Claude Opus 8.7",alias:"claude-opus-8-7"}
  const rescan=recognize(site.domain,multiProtocolPricing(additional.alias),await getModels(db))
  await db.transaction(tx=>applyDiscovery(tx,site.id,rescan.data,undefined,rescan.declarations))
  await db.run("INSERT INTO supplier_consent(grant_id,expires_at,service_id,group_id,model_id,line_id,base_url,protocol_name,model_alias,created_at,agreed_at,summary) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)",
    ["retain",Date.now()+hour,site.id,key,"opus","main",site.access,"anthropic","claude-opus-4-5",Date.now(),Date.now(),"QA"])
  await ops("ops/models",additional)
  const [locked]=await getServices(db,true,site.id)
  assert.deepEqual(locked.groups[1],after.groups[1])
  assert.deepEqual((await ownerModelLists(db,locked)).declarations,[{name:"Max",aliases:[additional.alias]}])
  const older={...additional,id:"claude-opus-8-8",alias:"claude-opus-8-8",name:"Claude Opus 8.8"}
  await db.run("UPDATE directory_model_lists SET unlinked=? WHERE service_id=?",[JSON.stringify([{name:"Max",aliases:[older.alias]}]),site.id])
  await scheduleDirectory(db,"profile","QA",site.id)
  await db.run("UPDATE directory_jobs SET due_at=0 WHERE service_id=? AND job_kind='profile'",[site.id])
  await ops("ops/models",older)
  assert.equal((await directoryProgress(db)).find(row=>row.id===site.id).next,1)
  assert.deepEqual((await getServices(db,true,site.id))[0].groups,locked.groups)
})

test("老目录补充最后一次编辑后新增的型号，保留人工价格和删减的型号，目录失败提前重试",async t=>{
  const {app,db}=await instance(t,"live","directory_imported")
  const ops=await admin(app)
  const id="legacy-12"
  const model={name:"Claude Opus 8.6",alias:"claude-opus-8-6",id:"claude-opus-8-6",family:"Claude",brand:"claude",vendor:"Anthropic",type:"编程与推理"}
  const original=recognize(site.domain,multiProtocolPricing(model.alias),await getModels(db)).data.groups
  await save(db,{...site,id,groups:original.map(g=>({...g,ratio:1.1}))})
  await db.run("INSERT INTO directory_imports(service_id,domain,auto_groups,previous_profile) VALUES(?,?,?,?)",[id,site.domain,JSON.stringify(Object.fromEntries(original.map(g=>[g.id,"legacy-hash"]))),"{}"])
  await db.run("UPDATE audit_events SET happened_at=? WHERE resource=?",[Date.now()-60000,id])
  await db.transaction(tx=>applyDiscovery(tx,id,{domain:site.domain,platform:"未识别",groups:[],unmatched:[]}))
  await ops("ops/models",model)
  const read=recognize(site.domain,multiProtocolPricing(model.alias),await getModels(db))
  read.data.groups[1].modelIds.push("mini")
  await db.run("UPDATE verification_suites SET created_at=1 WHERE model_id='mini'")
  await db.transaction(tx=>applyDiscovery(tx,id,read.data,undefined,read.declarations))
  const [after]=await getServices(db,true,id)
  assert.deepEqual(after.groups.map(g=>g.modelIds),[["opus",model.id],["opus"]])
  assert.deepEqual(after.groups.map(g=>g.ratio),[1.1,1.1])
  await scheduleDirectory(db,"profile","QA",id)
  await db.run("UPDATE directory_jobs SET completed_at=?,last_result=?,due_at=0 WHERE service_id=?",[Date.now()-2*hour,JSON.stringify({outcome:"updated"}),id])
  assert.equal(await scheduleDirectory(db,"profile","QA",id,false,true),0)
  await db.run("UPDATE directory_jobs SET last_result=? WHERE service_id=?",[JSON.stringify({outcome:"failed"}),id])
  assert.equal(await scheduleDirectory(db,"profile","QA",id,false,true),1)
})

test("目录增量安装不覆盖已有方案，不用默认题冒充身份基线",async t=>{
  const {db}=await instance(t,"live","directory_models")
  const models=await getModels(db)
  const suites=await getSuites(db,models)
  for(const alias of ["gpt-6.3-astra","claude-fable-5-2","gemini-4-carbon","deepseek-v4.1-flash"]){
    const m=models.find(m=>m.alias===alias)
    assert.ok(m,alias)
    const plan=suites.find(s=>s.model===m.id)
    assert.ok(plan.tasks.length>=3)
    assert.equal(plan.baseline,"")
    assert.deepEqual(plan.comparison,[])
  }
  assert.equal(await installCatalogModels(db),0)
  assert.deepEqual(await getSuites(db,await getModels(db)),suites)
})

test("删除型号会保护现有分组，重启后不会重新安装已删除的内置型号",async t=>{
  const {app,db}=await instance(t,"live","directory_removal")
  const ops=await admin(app)
  await save(db)
  await ops("ops/models/delete",{id:"gpt"},409)
  const id="gpt-6-3-astra"
  await ops("ops/models/delete",{id})
  await ops("ops/suites/"+id,undefined,404)
  assert.equal(await installCatalogModels(db),0)
  const catalog=await getModels(db)
  assert.ok(catalog.some(model=>model.id==="gpt"))
  assert.ok(!catalog.some(model=>model.id===id))
})

test("公告展示位、已读、撤回及站内信收件人隔离",async t=>{
  const {app}=await instance(t,"live","directory_messages")
  const ops=await admin(app)
  const owner=await member(app,"FirstUser")
  const other=await member(app,"OtherUser")
  const {request}=await browser(app)
  const input={kind:"announcement",title:"上线通知",body:"已更新站点目录",topBar:true,popup:true}
  const {id}=await ops("ops/messages",input)
  await request("ops/messages/withdraw",{id},401)
  const direct={...input,kind:"direct",memberHandle:"FirstUser",title:"单独提醒"}
  await ops("ops/messages",direct,400)
  const letter=await ops("ops/messages",{...direct,popup:false,topBar:false})
  const visible=await request("announcements")
  assert.deepEqual(visible.map(n=>[n.id,n.topBar,n.popup]),[[id,1,1]])
  assert.ok((await owner("account")).messages.some(m=>m.id===letter.id))
  assert.ok(!(await other("account")).messages.some(m=>m.id===letter.id))
  await other("account/messages/read",{id:letter.id},404)
  await owner("account/messages/read",{id})
  assert.equal((await owner("account")).messages.find(m=>m.id===id).read,true)
  assert.equal((await other("account")).messages.find(m=>m.id===id).read,false)
  await ops("ops/messages/withdraw",{id:letter.id},404)
  await ops("ops/messages/withdraw",{id})
  assert.deepEqual(await request("announcements"),[])
  assert.ok(!(await other("account")).messages.some(m=>m.id===id))
})

test("正式认领列表不混入样例、旧域名或过期凭据",async t=>{
  const {app,db}=await instance(t,"live","directory_claims")
  const user=await member(app,"ClaimTester")
  await save(db)
  await user("account/merchant/open",{mainDomain:site.domain})
  const {id}=await user("account/claims",{service:site.id})
  const read=async()=>(await user("account")).claims
  assert.ok((await read())[0].proof)
  await db.run("UPDATE service_claims SET created_at=? WHERE claim_id=?",[Date.now()-8*86400000,id])
  const [expired]=await read()
  assert.equal(expired.proof,undefined)
  assert.equal(expired.stage,"revoked")
  await db.run("UPDATE services SET profile=? WHERE service_id=?",[JSON.stringify({...site,simulated:true}),site.id])
  assert.deepEqual(await read(),[])
  await db.run("UPDATE services SET profile=?,domain=? WHERE service_id=?",[JSON.stringify(site),"other.example",site.id])
  assert.deepEqual(await read(),[])
})

test("站方多条公告独立保留、去重并移除非公开项目",()=>{
  const status={announcements:[{title:"升级",content:"时间<br>说明"},{title:"结束",body:"恢复使用"},{published:false,notice:"草稿"}]}
  const config={site_notice:"公告",announcements:[{content:"公告"}]}
  assert.deepEqual(publicAnnouncements(status,config,{success:true,data:"<p>官网通知</p>"}),["升级 · 时间\n说明","结束 · 恢复使用","公告","官网通知"])
  assert.deepEqual(publicAnnouncements({...status,announcements_enabled:false},{},{success:false,data:"错误"}),[])
  assert.deepEqual(publicAnnouncements({announcements:["password=temporary-secret","有效内容"]},{},{}),["有效内容"])
  const long="服务时间调整。".repeat(300)+"结束。"
  const archive=[long,...Array.from({length:14},(_,i)=>"第 "+i+" 次调整")]
  assert.deepEqual(publicAnnouncements({announcements:archive},{},{data:long}),archive)
  assert.deepEqual(publicAnnouncements({announcements:["a".repeat(9000),"公开说明"]},{},{}),["公开说明"])
})

test("网页徽章仅认可本次申请的公开图片，错误链接、模板、过期和跨账号请求不授予权限",async t=>{
  const origin="https://directory.example"
  const {app,db}=await instance(t,"live","sitebadge",{PUBLIC_ORIGIN:origin})
  await save(db)
  const owner=await member(app,"BadgeOwner"),other=await member(app,"NewOwner")
  await owner("account/merchant/open",{mainDomain:site.domain})
  const {id}=await owner("account/claims",{service:site.id})
  const {proof}=(await owner("account")).claims[0]
  const badge=ownershipBadge(origin,site,proof)
  const imgResponse=await app.inject({url:new URL(badge.image).pathname+new URL(badge.image).search})
  assert.equal(imgResponse.statusCode,200)
  assert.equal(imgResponse.headers["set-cookie"],undefined)
  assert.match(imgResponse.headers["content-type"],/^image\/svg\+xml/)
  assert.ok(!imgResponse.body.includes(proof.slice(11)))
  for(const html of [badge.image,"<!--"+badge.html+"-->","<script>"+badge.html+"</script>","<div hidden>"+badge.html+"</div>",
     "<code>"+badge.html+"</code>","<template>"+badge.html+"</template>",badge.html.replace(badge.link,origin+"/site/unrelated"),
     badge.html.replace(badge.image,badge.image+"1"),badge.html.replace('height="30"','height="0"'),badge.html.replace('src=','data-src=')])
    assert.equal(containsBadge(html,badge),false)
  assert.equal(containsBadge('<img src="'+badge.image+'"/>',badge),true)
  const submit={id,method:"badge"}
  await other("account/check-domain",submit,403)
  let html="<p>尚未添加徽章</p>"
  t.mock.method(dns,"lookup",async()=>({address:"93.184.216.34",family:4}))
  syncBuiltinESMExports()
  t.after(()=>{t.mock.restoreAll();syncBuiltinESMExports()})
  const transport=t.mock.method(https,"request",(opts,recv)=>{
    const req=new EventEmitter()
    req.end=()=>{
      assert.equal(opts.servername,site.domain)
      assert.equal(opts.path,"/")
      const res=new EventEmitter()
      res.statusCode=200
      res.destroy=()=>{}
      recv(res)
      res.emit("data",Buffer.from(html))
      res.emit("end")
    }
    return req
  })
  await owner("account/check-domain",submit,409)
  html="<footer>"+badge.html+"</footer>"
  const createdAt=(await owner("account")).claims[0].createdAt
  await db.run("UPDATE service_claims SET created_at=? WHERE claim_id=?",[1,id])
  await owner("account/check-domain",submit,410)
  await db.run("UPDATE service_claims SET created_at=? WHERE claim_id=?",[createdAt,id])
  await owner("account/check-domain",submit)
  const account=await owner("account")
  assert.equal(account.claims[0].stage,"approved")
  assert.equal(account.claims[0].proof,undefined)
  assert.deepEqual(account.owned,[site.id])
  await owner("account/check-domain",submit,403)
  await other("account/merchant/open",{mainDomain:"separate-owner.example"})
  await other("account/claims",{service:site.id},409)
  assert.equal(transport.mock.callCount(),2)
})

test("根域 TXT 与旧 www 记录兼容，商家站标校验归属且不被自动识别覆盖",async t=>{
  const {app,db}=await instance(t,"live","domain_logo")
  const user=await member(app,"CompanyManager")
  const other=await member(app,"SecondManager")
  const ops=await admin(app)
  await save(db,{...site,commerce:{currency:"CNY",methods:["wechat"],refunds:"unknown",invoices:"no"}})
  assert.deepEqual(proofHosts(site.domain),["_relayscope.boat.example","_relayscope.www.boat.example"])
  assert.deepEqual(proofHosts("vendor.boat.example"),["_relayscope.vendor.boat.example"])
  for(const raw of ["data:image/png;base64,A","http://boat.example/i.png","https://boat.example.invalid/i","https://api.boat.example/i","https://boat.example/i?key=1","https://boat.example@web.example/i"])
    assert.equal(siteLogoUrl(raw,site.domain),undefined)
  await user("account/merchant/open",{mainDomain:site.domain})
  const {id}=await user("account/claims",{service:site.id})
  const proof=(await user("account")).claims[0].proof
  const logo={service:site.id,url:"https://boat.example/icon.png"}
  await user("account/site-logo",logo,403)
  let valid=""
  const image=await (await import("sharp")).default({create:{width:32,height:32,channels:3,background:"#0077aa"}}).png().toBuffer()
  t.mock.method(dns,"lookup",async()=>({address:"93.184.216.34",family:4}))
  t.mock.method(dns,"resolveTxt",async name=>name===valid?[[proof.slice(0,5),proof.slice(5)]]:[])
  syncBuiltinESMExports()
  t.after(()=>{t.mock.restoreAll();syncBuiltinESMExports()})
  t.mock.method(https,"request",(opts,receive)=>{
    const req=new EventEmitter()
    req.end=()=>{
      assert.equal(opts.servername,"boat.example")
      assert.equal(opts.path,"/icon.png")
      const res=new EventEmitter()
      res.statusCode=200
      res.destroy=()=>{}
      receive(res)
      res.emit("data",image)
      res.emit("end")
    }
    return req
  })
  await user("account/check-domain",{id,method:"dns"},409)
  valid="_relayscope.boat.example"
  await user("account/check-domain",{id,method:"dns"})
  assert.deepEqual((await user("account")).owned,[site.id])
  await ops("ops/claims",{id,approved:true,note:"确认归属"},409)
  await other("account/site-logo",logo,403)
  await user("account/site-logo",{...logo,url:"https://other.example/icon.png"},400)
  const {logoId}=await user("account/site-logo",logo)
  assert.match(logoId,/^[0-9a-f]{64}$/)
  const terms={methods:["card","alipay","wechat","google_pay","apple_pay","stripe","crypto"],refunds:"conditional",invoices:"yes",rechargeRatio:6.7}
  const revision=(await getServices(db,false,site.id))[0].revision
  const contacts={qq:"11223344",wechat:"help_desk",discord:"https://discord.gg/Example1",telegram:"https://t.me/help_desk",ticket:"https://help.boat.example/tickets"}
  const edit={name:"云舟 API",service:site.id,revision,terms,contacts,url:logo.url}
  await other("account/site-profile",edit,403)
  await user("account/site-profile",{...edit,domain:"other.example"},400)
  await user("account/site-profile",{...edit,terms:{...terms,currency:"USD"}},400)
  await user("account/site-profile",{...edit,terms:{...terms,rechargeRatio:0}},400)
  await user("account/site-profile",{...edit,url:"https://other.example/icon.png"},400)
  await user("account/site-profile",{...edit,contacts:{ticket:"http://boat.example/ticket"}},400)
  await user("account/site-profile",{...edit,contacts:{ticket:"https://user@boat.example/ticket"}},400)
  await user("account/site-profile",{...edit,contacts:{discord:"https://discord.gg.extra.example/test"}},400)
  const saved=await user("account/site-profile",edit)
  assert.deepEqual(saved.contacts,{...contacts,telegram:"@help_desk"})
  assert.deepEqual(saved.commerce,{currency:"CNY",...terms})
  assert.equal(saved.profileRevision,revision+1)
  await user("account/site-profile",edit,409)
  await db.transaction(tx=>applyDiscovery(tx,site.id,{domain:site.domain,groups:[],unmatched:[],logoId:"f".repeat(64),announcements:["第一条","第二条"],platform:"New API",rechargeRatio:1}))
  const [p]=await getServices(db,false,site.id)
  assert.equal(p.commerce.rechargeRatio,6.7)
  assert.equal(p.logoId,logoId)
  assert.equal(p.name,edit.name)
  assert.equal(p.domain,site.domain)
  assert.deepEqual(p.commerce,saved.commerce)
  assert.deepEqual(p.contacts,saved.contacts)
  assert.deepEqual(p.announcements,["第一条","第二条"])
  assert.equal(p.notice,site.notice)
  const path="account/site-groups",lookup=path+"?service="+site.id
  await other(lookup,undefined,403)
  const view=await user(lookup)
  assert.deepEqual(view.groups.map(g=>g.modelIds),p.groups.map(g=>g.modelIds))
  const body={service:site.id,revision:view.revision,hidden:view.groups.map(g=>g.id)}
  await other(path,body,403)
  await user(path,{...body,hidden:["not-a-group"]},400)
  await user(path,{...body,ratio:0},400)
  const after=await user(path,body)
  await user(path,body,409)
  const published=async()=>(await other("catalog")).services.find(s=>s.id===site.id)
  assert.deepEqual((await published()).groups,[])
  assert.ok((await user(lookup)).groups.every(g=>g.hidden))
  await user("verification?service="+site.id+"&group="+p.groups[0].id+"&model="+p.groups[0].modelIds[0]+"&line=hk",undefined,404)
  await user(path,{...body,revision:after.revision,hidden:[]})
  assert.deepEqual((await published()).groups,p.groups)
  const {data}=recognize(site.domain,multiProtocolPricing("claude-sonnet-4-5"),await getModels(db))
  await db.transaction(tx=>applyDiscovery(tx,site.id,{...data,groups:data.groups.slice(0,1)}))
  const sync=await user(lookup)
  const primary=data.groups[0].id
  await user(path,{service:site.id,revision:sync.revision,hidden:[primary]})
  await db.transaction(tx=>applyDiscovery(tx,site.id,data))
  assert.deepEqual((await published()).groups,p.groups)
  const protocols=await user(lookup)
  assert.deepEqual(protocols.groups.slice(-2).map(g=>[g.name,g.planId??g.id,g.hidden]),[["Max",primary,true],["Max",primary,true]])
  const restore=await user(path,{service:site.id,revision:protocols.revision,hidden:[]})
  assert.equal((await published()).groups.length,p.groups.length+2)
  await user(path,{service:site.id,revision:restore.revision,hidden:[primary]})
  assert.deepEqual((await published()).groups,p.groups)
})

test("游客可单独授权审核查看专用账号，驳回清除，通过后仅可在服务商管理读取",async t=>{
  const {app,db}=await instance(t,"live","application_custody",{PROBE_OPERATOR_TARGETS:"1"})
  const ops=await admin(app),{request:guest}=await browser(app)
  const dedicated={authorized:true,username:"qa-only-login",password:"qa-only-not-a-real-password"}
  for(const approved of [true,false]){
    const domain=(approved?"good":"reject")+".example"
    const payload={manual:true,name:"测试站",domain,summary:"用于测试资料审核",dedicated}
    const {id}=await guest("applications",payload)
    const read={domain,id}
    await guest("ops/application-account",read,401)
    const list=await ops("ops/dashboard")
    assert.ok(list.applications.find(a=>a.id===id).hasDedicated)
    const plain=JSON.stringify([list,await db.rows("SELECT * FROM applications"),await db.rows("SELECT * FROM application_accounts")])
    for(const value of [dedicated.username,dedicated.password])assert.equal(plain.includes(value),false)
    const auth=await ops("ops/application-account",read)
    assert.deepEqual(auth,{username:dedicated.username,password:dedicated.password})
    const result=await ops("ops/review",{id,approved,note:"处理",groups:approved?[group]:undefined})
    await ops("ops/application-account",read,404)
    assert.deepEqual(await db.rows("SELECT * FROM application_accounts WHERE application_id=?",[id]),[])
    if(approved){
      const scope={service:result.service.id,domain}
      const {version}=await ops("ops/probe-account",{action:"status",...scope})
      assert.equal((await ops("ops/probe-account",{action:"view",...scope,version})).password,dedicated.password)
    }else assert.deepEqual(await db.rows("SELECT * FROM operator_accounts WHERE domain=?",[domain]),[])
  }
})

test("广告最多前五，验真同分才优先，置顶和广告都不能越过更高真实度",()=>{
  const items=Array.from({length:8},(_,i)=>({p:{id:String(i+1),domain:"site"+i+".example"}}))
  const placements=["3","4","5","6","7","8"]
  function sort(metric,values,slots=placements,reverse=false,pins=[]){
    const rows=items.slice(0,values.length)
    orderDirectoryMetric(rows,new Map(rows.map((row,i)=>[row,values[i]])),metric,reverse,slots,pins)
    return rows.map(i=>i.p.id)
  }
  assert.equal(sort("verification",[100,100,100])[0],"3")
  assert.equal(sort("verification",[100,100,99])[2],"3")
  assert.equal(sort("verification",[100,99,null])[2],"3")
  assert.deepEqual(sort("verification",[100,99,98],placements,false,["2"]),["1","2","3"])
  assert.deepEqual(sort("heat",[300,200,100],placements,false,["2"]),["3","2","1"])
  assert.deepEqual(sort("heat",[200,100,1,2,3,4,5,7]),["3","4","5","6","7","1","2","8"])
  assert.deepEqual(sort("heat",[200,100,1],[]),["1","2","3"])
  assert.deepEqual(sort("heat",[200,100,-10]),["1","2","3"])
  assert.deepEqual(sort("heat",[200,100,250],placements,true),["2","1","3"])
  assert.deepEqual(sort("rating",[5,4,2]),["1","2","3"])
  assert.deepEqual(sort("rate",[99,98,97]),["1","2","3"])
})
