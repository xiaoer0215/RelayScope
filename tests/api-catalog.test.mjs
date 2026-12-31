import test from "node:test"
import assert from "node:assert/strict"
import {EventEmitter} from "node:events"
import {syncBuiltinESMExports} from "node:module"
import dns from "node:dns/promises"
import https from "node:https"
import {runApiCatalogJobs} from "../server/api-catalog.ts"
import {catalogFeed,catalogGroupSuggestions,readCatalog} from "../server/catalog-feed.ts"
import {models as catalogModels} from "../src/data.ts"
import {shouldGroupCatalogByVendor} from "../src/api-catalog.ts"
import {applyVendorGroupSuggestions} from "../src/ops/review-groups.ts"
import {serviceGroup as groupInput} from "../server/validation.ts"
import {migrate} from "../server/schema.ts"
import {admin,browser,editable,instance,member,random} from "./support.mjs"

const application={manual:true,name:"目录测试",domain:"vendor.example",summary:"手工审核服务商的模型目录"}
const standard={id:"g1",name:"标准组",use:"对话",ratio:0.5,protocol:"openai",modelIds:["gpt"],concurrency:2,rpm:10}
const groups=[standard,{...standard,id:"g2",name:"手动维护组"},{...standard,id:"g3",name:"原生组",protocol:"anthropic",modelIds:["sonnet"]}]
const source={enabled:true,address:"https://api.vendor.example/gateway/v1",protocol:"openai",token:"",intervalHours:6,groupIds:["g1"]}
const hour=3600000

function mockCatalog(t,respond,host="api.vendor.example"){
  const expectedHost=host
  const requests=[]
  t.mock.method(dns,"lookup",async host=>{
    assert.equal(host,expectedHost)
    return [{address:"93.184.216.34",family:4}]
  })
  t.mock.method(https,"request",(options,receive)=>{
    const call={...options}
    requests.push(call)
    const request=new EventEmitter()
    request.end=payload=>queueMicrotask(()=>{
      call.payload=payload
      const {status=200,body}=respond(requests.length,call)
      const response=new EventEmitter()
      response.statusCode=status
      response.destroy=()=>{}
      receive(response)
      response.emit("data",Buffer.from(typeof body==="string"?body:JSON.stringify(body)))
      response.emit("end")
    })
    return request
  })
  syncBuiltinESMExports()
  t.after(()=>{t.mock.restoreAll();syncBuiltinESMExports()})
  return requests
}

async function pendingReview(t,schema,overrides){
  const {app,db,env}=await instance(t,"live",schema,overrides)
  const owner=await admin(app)
  const {request:visitor}=await browser(app)
  const {id}=await visitor("applications",application)
  const review={id,approved:true,note:"已核实",groups}
  const run=(signal=new AbortController().signal)=>runApiCatalogJobs(db,env,signal)
  return {app,db,owner,visitor,review,run}
}

test("审核后首次到期即同步，密钥仅用于请求，限制协议与指定分组，重复调度不改写资料",async t=>{
  const token=random()
  const calls=mockCatalog(t,()=>({body:{data:[
    {id:"gpt-5-mini",supported_endpoint_types:["openai"]},
    {id:"gpt-5-mini"},
    {id:"gpt-5.4",supported_endpoint_types:["openai-response"]},
    {id:"not-in-catalog"},{id:token}
  ]}}))
  const {db,owner,visitor,review,run}=await pendingReview(t,"catalog_sync")
  const result=await owner("ops/review",{...review,apiCatalog:{...source,token}})
  const id=result.service.id
  const [stored]=await db.rows("SELECT * FROM api_catalog_sources WHERE service_id=?",[id])
  assert.ok(stored.ciphertext)
  assert.ok(stored.next_run<=Date.now())
  // DDL can finish before the migration marker is written. A retry must
  // preserve the configured endpoint, encrypted key and original schedule.
  await db.run("DELETE FROM schema_log WHERE version_num=46")
  await migrate(db)
  assert.deepEqual(await db.rows("SELECT * FROM api_catalog_sources WHERE service_id=?",[id]),[stored])
  assert.equal(calls.length,0)
  await Promise.all([run(),run()])
  assert.equal(calls.length,1)
  assert.equal(calls[0].method,"GET")
  assert.equal(calls[0].servername,"api.vendor.example")
  assert.equal(calls[0].path,"/gateway/v1/models")
  assert.equal(calls[0].headers.Authorization,"Bearer "+token)
  const dashboard=await owner("ops/dashboard")
  const site=dashboard.services.find(item=>item.id===id)
  assert.deepEqual(site.groups,[{...standard,modelIds:["gpt","mini"]},...groups.slice(1)])
  const [completed]=await db.rows("SELECT * FROM api_catalog_sources WHERE service_id=?",[id])
  const status=JSON.parse(completed.last_result)
  assert.equal(status.outcome,"ok")
  assert.equal(status.added,1)
  assert.equal(completed.next_run-completed.last_run,source.intervalHours*hour)
  assert.equal(completed.lease_until,0)
  const statusView=await owner("ops/service/api-catalog?service="+id)
  assert.equal(statusView.source.hasToken,true)
  assert.deepEqual(statusView.source.result,status)
  const responses=JSON.stringify([result,dashboard,statusView,await visitor("catalog")])
  assert.equal(responses.includes(stored.ciphertext),false)
  assert.equal(responses.includes(token),false)
  const saved=[stored,completed,await db.rows("SELECT * FROM applications"),await db.rows("SELECT * FROM audit_events")]
  assert.equal(JSON.stringify(saved).includes(token),false)
  await run()
  assert.equal(calls.length,1)
  await db.run("UPDATE api_catalog_sources SET next_run=1 WHERE service_id=?",[id])
  await run()
  assert.equal(calls.length,2)
  assert.equal((await owner("ops/dashboard")).services.find(item=>item.id===id).revision,site.revision)
})

test("任务中止释放租约，不记录失败或写入迟到结果，恢复后继续更新勾选的多个分组",async t=>{
  const stop=new AbortController()
  const calls=mockCatalog(t,n=>{
    if(n===1)stop.abort()
    return {body:{data:["gpt-5-mini"]}}
  })
  const {owner,review,run}=await pendingReview(t,"catalog_cancel")
  const {service}=await owner("ops/review",{...review,apiCatalog:{...source,groupIds:["g1","g2"]}})
  await run(stop.signal)
  assert.equal(calls.length,1)
  const {source:cancelled}=await owner("ops/service/api-catalog?service="+service.id)
  assert.equal(cancelled.running,false)
  assert.equal(cancelled.result,null)
  assert.equal(cancelled.lastRun,null)
  assert.deepEqual((await owner("ops/dashboard")).services.find(item=>item.id===service.id).groups,groups)
  await run()
  assert.equal(calls.length,2)
  const saved=(await owner("ops/dashboard")).services.find(item=>item.id===service.id)
  assert.deepEqual(saved.groups.map(group=>group.modelIds),[["gpt","mini"],["gpt","mini"],["sonnet"]])
})

test("上游拒绝时不记录响应正文、不改动分组，一小时后重试成功恢复原周期",async t=>{
  const token=random()
  const calls=mockCatalog(t,n=>n===1?{status:401,body:{error:"private upstream detail "+token}}:{body:{data:["gpt-5-mini"]}})
  const {db,owner,review,run}=await pendingReview(t,"catalog_retry")
  const {service}=await owner("ops/review",{...review,apiCatalog:{...source,token,intervalHours:24}})
  await run()
  const [failed]=await db.rows("SELECT * FROM api_catalog_sources WHERE service_id=?",[service.id])
  assert.equal(JSON.parse(failed.last_result).outcome,"failed")
  assert.equal(JSON.parse(failed.last_result).upstreamStatus,401)
  assert.equal(failed.last_result.includes(token),false)
  assert.doesNotMatch(failed.last_result,/private upstream detail/)
  assert.equal(failed.next_run-failed.last_run,hour)
  assert.equal(failed.lease_until,0)
  assert.deepEqual((await owner("ops/dashboard")).services.find(item=>item.id===service.id).groups,groups)
  await run()
  assert.equal(calls.length,1)
  await db.run("UPDATE api_catalog_sources SET next_run=1 WHERE service_id=?",[service.id])
  await run()
  assert.equal(calls.length,2)
  const [success]=await db.rows("SELECT * FROM api_catalog_sources WHERE service_id=?",[service.id])
  assert.equal(JSON.parse(success.last_result).outcome,"ok")
  assert.equal(success.next_run-success.last_run,24*hour)
  assert.deepEqual((await owner("ops/dashboard")).services.find(item=>item.id===service.id).groups[0].modelIds,["gpt","mini"])
})

test("未配托管密钥时带密钥的审核回滚，公开自定义目录按指定路径和字段同步且不发送鉴权信息",async t=>{
  const calls=mockCatalog(t,()=>({body:{result:{items:[{model:{name:"gpt-5-mini"}}]}}}))
  const {db,owner,review,run}=await pendingReview(t,"catalog_public",{SUPPLIER_KEY:""})
  await owner("ops/review",{...review,apiCatalog:{...source,token:random()}},503)
  assert.equal((await db.rows("SELECT stage FROM applications WHERE application_id=?",[review.id]))[0].stage,"pending")
  assert.deepEqual(await db.rows("SELECT service_id FROM services WHERE domain=?",[application.domain]),[])
  assert.deepEqual(await db.rows("SELECT service_id FROM api_catalog_sources"),[])
  const apiCatalog={...source,address:"https://api.vendor.example/public/directory",feed:{method:"POST",listPath:"result.items",idPath:"model.name"}}
  const {service}=await owner("ops/review",{...review,apiCatalog})
  await run()
  assert.equal(calls.length,1)
  assert.equal(calls[0].method,"POST")
  assert.equal(calls[0].path,"/public/directory")
  assert.equal(calls[0].payload,"{}")
  for(const key of ["Authorization","x-api-key","x-goog-api-key","Cookie"])assert.equal(calls[0].headers[key],undefined)
  assert.deepEqual((await owner("ops/dashboard")).services.find(item=>item.id===service.id).groups[0].modelIds,["gpt","mini"])
})

test("审核拒绝非法地址、协议、周期和空缺、重复、越界或协议不符的分组，申请仍可正常处理",async t=>{
  const calls=mockCatalog(t,()=>({body:{data:[]}}))
  const {db,owner,review}=await pendingReview(t,"catalog_invalid")
  for(const invalid of [
    {address:"http://api.vendor.example"},{address:"https://127.0.0.1"},{address:"https://api.vendor.example:8080"},
    {address:"https://user@api.vendor.example"},{address:"https://api.vendor.example/v1?key=private"},
    {address:"https://api.vendor.example/v1/messages"},{protocol:"bogus"},{intervalHours:0},{intervalHours:7},
    {groupIds:[]},{groupIds:["g1","g1"]},{groupIds:["g1","missing"]},{groupIds:["g1","g3"]}
  ]){
    await owner("ops/review",{...review,apiCatalog:{...source,...invalid}},400)
  }
  assert.deepEqual(await db.rows("SELECT service_id FROM api_catalog_sources"),[])
  const result=await owner("ops/review",review)
  assert.deepEqual(result.service.groups,groups)
  assert.deepEqual(await db.rows("SELECT service_id FROM api_catalog_sources"),[])
  assert.equal(calls.length,0)
})

test("访客和未获审核权限的管理员不能创建同步，驳回后无密钥和待执行任务",async t=>{
  const calls=mockCatalog(t,()=>({body:{data:[]}}))
  const {app,db,owner,visitor,review,run}=await pendingReview(t,"catalog_rejected")
  const token=random(),input={...review,apiCatalog:{...source,token}}
  await visitor("ops/review",input,401)
  await owner("ops/review",input,403,{"csrf-token":""})
  const staff=await member(app,"CatalogReader")
  await owner("ops/access",{id:(await staff("account")).member.id,role:"admin",permissions:["services"]})
  await staff("account/operator",{})
  await staff("ops/review",input,403)
  const decision=await owner("ops/review",{...input,approved:false})
  assert.equal(decision.stage,"rejected")
  assert.deepEqual(await db.rows("SELECT service_id FROM api_catalog_sources"),[])
  assert.equal(JSON.stringify([decision,await owner("ops/dashboard"),await db.rows("SELECT * FROM applications")]).includes(token),false)
  await run()
  assert.equal(calls.length,0)
})

test("自动识别 API 软件接口的请求方式、字段路径和价格字段",async t=>{
  const calls=mockCatalog(t,(n,call)=>call.method==="GET"?{status:405,body:{}}:{body:{status:0,data:{data:[
    {model_name:"gpt-5-mini",enable_groups:["codex"],supported_endpoint_types:["openai"],model_ratio:2.5,completion_ratio:1,model_price:0},
    {model_name:"sk-ignored",enable_groups:[],supported_endpoint_types:["unknown"]}
  ],group_ratio:{codex:0.7}}}})
  const result=await readCatalog("https://api.vendor.example/api/app_admin/models/pricing","openai","",new AbortController().signal,{kind:"auto",method:"auto",listPath:"",idPath:""})
  assert.deepEqual(result.models,["gpt-5-mini"])
  assert.equal(result.protocols["gpt-5-mini"][0],"openai")
  assert.deepEqual(result.feed,{kind:"auto",method:"POST",listPath:"data.data",idPath:"model_name",allowPublicSignature:true})
  assert.deepEqual(result.meta.groups,[{name:"codex",discount:0.7}])
  assert.deepEqual(result.meta.models[0],{id:"gpt-5-mini",groups:["codex"],prices:{model_ratio:2.5,completion_ratio:1,model_price:0}})
  assert.deepEqual(calls.map(call=>[call.method,call.path]),[["GET","/api/app_admin/models/pricing"],["POST","/api/app_admin/models/pricing"]])
  assert.equal(calls[1].payload,"{}")
})

test("自动 API 按已收录型号厂商创建本地分组并采用其可用协议",()=>{
  const suggestions=catalogGroupSuggestions({models:["gpt-5.2","claude-sonnet-4-5","gemini-3-pro","new-private-model"],protocols:{
    "gpt-5.2":["openai"],"claude-sonnet-4-5":["anthropic","openai"],"gemini-3-pro":["google"]
  }},catalogModels)
  assert.deepEqual(suggestions,[
    {name:"OpenAI Chat",protocol:"openai",modelIds:["gpt"]},
    {name:"Claude",protocol:"anthropic",modelIds:["sonnet"]},
    {name:"Gemini",protocol:"google",modelIds:["gemini"]}
  ])
})

test("读到上游分组的自动接口仍使用厂商分组，手动字段映射不启用",()=>{
  assert.equal(shouldGroupCatalogByVendor({kind:"auto",method:"POST",listPath:"data.data",idPath:"model_name"}),true)
  assert.equal(shouldGroupCatalogByVendor({method:"GET",listPath:"data",idPath:"id"}),false)
})

test("同厂商不同协议生成不同本地组名并分配对应型号",()=>{
  const suggestions=catalogGroupSuggestions({models:["gpt-5.2","gpt-5-mini"],protocols:{
    "gpt-5.2":["openai"],"gpt-5-mini":["responses"]
  }},catalogModels)
  assert.deepEqual(suggestions,[
    {name:"OpenAI Chat",protocol:"openai",modelIds:["gpt"]},
    {name:"OpenAI Responses",protocol:"responses",modelIds:["mini"]}
  ])
})

test("未知型号仍自动创建按厂商和协议区分的待补型号分组",()=>{
  const suggestions=catalogGroupSuggestions({models:["gpt-6.3-astra","claude-opus-5-5","gemini-4-neon"],protocols:{
    "gpt-6.3-astra":["openai","responses"],"claude-opus-5-5":["anthropic","openai"],"gemini-4-neon":["google"]
  }},catalogModels)
  assert.deepEqual(suggestions,[
    {name:"OpenAI Responses",protocol:"responses",modelIds:[]},
    {name:"Claude",protocol:"anthropic",modelIds:[]},
    {name:"Gemini",protocol:"google",modelIds:[]}
  ])
  const result=applyVendorGroupSuggestions([],suggestions)
  assert.deepEqual(result.groups.map(group=>[group.name,group.protocol,group.modelIds,group.catalogAutoGroup]),[
    ["OpenAI Responses","responses",[],true],["Claude","anthropic",[],true],["Gemini","google",[],true]
  ])
  assert.equal(result.created.length,3)
  assert.ok(result.created.every(item=>groupInput.safeParse(item).success))
  assert.equal(groupInput.safeParse({...result.created[0],catalogAutoGroup:false}).success,false)
})

test("厂商分组预览保留手工倍率、限额、现有型号和无关分组",()=>{
  const openai={...standard,name:"OpenAI Chat",hidden:true,ratio:3.5,concurrency:9,rpm:80}
  const unrelated={...standard,id:"g4",name:"人工分组",protocol:"openai",modelIds:["gpt"]}
  const preview=[openai,unrelated,{...standard,id:"g5",name:"",use:"",modelIds:[],protocol:"",ratio:null,concurrency:null,rpm:null}]
  const result=applyVendorGroupSuggestions(preview,[
    {name:"OpenAI Chat",protocol:"openai",modelIds:["gpt","mini"]},
    {name:"Claude",protocol:"anthropic",modelIds:["sonnet"]}
  ],[{groupId:"g1",name:"OpenAI Chat",protocol:"openai"}])
  assert.deepEqual(result.groups.map(group=>[group.name,group.protocol,group.modelIds]),[
    ["OpenAI Chat","openai",["gpt","mini"]],["人工分组","openai",["gpt"]],["Claude","anthropic",["sonnet"]]
  ])
  assert.equal(result.groups[0].ratio,3.5)
  assert.equal(result.groups[0].concurrency,9)
  assert.equal(result.groups[0].rpm,80)
  assert.equal(result.groups[0].hidden,true)
  assert.deepEqual(result.routes,[
    {groupId:"g1",name:"OpenAI Chat",protocol:"openai"},{groupId:"g2",name:"Claude",protocol:"anthropic"}
  ])
  assert.equal(result.added,2)
})

test("自动组名升级保留原 OpenAI Chat 分组和定时同步映射",()=>{
  const previous={groupId:"g1",name:"OpenAI",protocol:"openai"}
  const current={...standard,name:"OpenAI",use:"OpenAI",modelIds:["gpt"]}
  const result=applyVendorGroupSuggestions([current],[
    {name:"OpenAI Chat",protocol:"openai",modelIds:["gpt","mini"]}
  ],[previous])
  assert.deepEqual(result.groups.map(group=>[group.name,group.use,group.modelIds]),[
    ["OpenAI Chat","OpenAI Chat",["gpt","mini"]]
  ])
  assert.deepEqual(result.routes,[{groupId:"g1",name:"OpenAI Chat",protocol:"openai"}])
})

test("厂商协议分组与已有同名异协议组冲突时保持名称唯一",()=>{
  const existing={...standard,name:"OpenAI Responses",protocol:"openai",modelIds:["gpt"]}
  const result=applyVendorGroupSuggestions([existing],[
    {name:"OpenAI Responses",protocol:"responses",modelIds:["mini"]}
  ])
  assert.deepEqual(result.groups.map(group=>[group.name,group.protocol,group.modelIds]),[
    ["OpenAI Responses","openai",["gpt"]],
    ["OpenAI Responses (2)","responses",["mini"]]
  ])
  assert.deepEqual(result.routes,[{groupId:"g2",name:"OpenAI Responses",protocol:"responses"}])
})

test("审核可保存已识别协议但本地目录尚无型号的厂商分组",async t=>{
  const {owner,review}=await pendingReview(t,"catalog_empty_vendor_group")
  const pendingGroup={id:"g4",name:"OpenAI Responses",use:"OpenAI Responses",protocol:"responses",ratio:null,
    modelIds:[],concurrency:null,rpm:null,catalogAutoGroup:true,autoAddModels:false}
  const {service}=await owner("ops/review",{...review,groups:[...groups,pendingGroup]})
  const saved=(await owner("ops/dashboard")).services.find(item=>item.id===service.id)
  assert.deepEqual(saved.groups.at(-1),pendingGroup)
})

test("定时同步按自动分组映射隔离同一接口返回的多厂商型号",async t=>{
  const calls=mockCatalog(t,()=>({body:{data:[
    {id:"gpt-5-mini",supported_endpoint_types:["openai"]},
    {id:"claude-sonnet-4-5",supported_endpoint_types:["anthropic","openai"]},
    {id:"gemini-3-pro",supported_endpoint_types:["google"]}
  ]}}))
  const {db,owner,review,run}=await pendingReview(t,"catalog_vendor_groups")
  const feed={kind:"auto",method:"GET",listPath:"data",idPath:"id",groupByVendor:true,vendorGroups:[
    {groupId:"g1",name:"OpenAI Chat",protocol:"openai"},{groupId:"g3",name:"Claude",protocol:"anthropic"}
  ]}
  const {service}=await owner("ops/review",{...review,apiCatalog:{...source,feed,groupIds:["g1","g3"]}})
  await run()
  const rows=await db.rows("SELECT group_id,profile FROM service_groups WHERE service_id=? ORDER BY position_num",[service.id])
  const saved=new Map(rows.map(row=>[row.group_id,JSON.parse(row.profile).modelIds]))
  assert.deepEqual(saved.get("g1"),["gpt","mini"])
  assert.deepEqual(saved.get("g3"),["sonnet"])
  assert.deepEqual(calls.map(call=>call.method),["GET"])
})

test("配置厂商分组映射沿用相同 API 请求配置的加密令牌",async t=>{
  const token=random()
  const calls=mockCatalog(t,()=>({body:{data:[{id:"gpt-5-mini",supported_endpoint_types:["openai"]}]}}))
  const {owner,review}=await pendingReview(t,"catalog_vendor_groups_keep_token")
  const oldFeed={kind:"auto",method:"GET",listPath:"data",idPath:"id"}
  const {service}=await owner("ops/review",{...review,apiCatalog:{...source,token,feed:oldFeed}})
  const {source:before}=await owner("ops/service/api-catalog?service="+service.id)
  assert.equal(before.hasToken,true)
  const current=(await owner("ops/dashboard")).services.find(item=>item.id===service.id)
  assert.ok(current)
  const vendorFeed={...oldFeed,groupByVendor:true,vendorGroups:[{groupId:"g1",name:"OpenAI Chat",protocol:"openai"}]}
  await owner("ops/service",{...editable(current),apiCatalog:{...source,token:undefined,feed:vendorFeed}})
  const {source:saved}=await owner("ops/service/api-catalog?service="+service.id)
  assert.equal(saved.hasToken,true)
  assert.deepEqual(saved.feed,vendorFeed)
  const result=await owner("ops/service/api-discovery",{address:source.address,protocol:"openai",feed:vendorFeed,storedService:service.id})
  assert.deepEqual(result.models,["gpt-5-mini"])
  assert.equal(result.catalogFeed.groupByVendor,true)
  assert.deepEqual(result.catalogFeed.vendorGroups,vendorFeed.vendorGroups)
  assert.equal(calls.length,1)
  assert.equal(calls[0].headers.Authorization,"Bearer "+token)
})

test("定时同步兼容已保存的公开签名配置并复用它读取型号",async t=>{
  const signature={algorithm:"md5",timestampHeader:"T",signatureHeader:"S",suffix:"vendor-web"}
  const calls=mockCatalog(t,(n,call)=>{
    assert.equal(call.method,"POST")
    assert.match(call.headers.T,/^\d{10}$/)
    assert.match(call.headers.S,/^[a-f0-9]{32}$/)
    return {body:{data:[{id:"gpt",supported_endpoint_types:["openai"]}]}}
  })
  const {owner,review,run}=await pendingReview(t,"catalog_public_signature")
  const feed={kind:"auto",method:"POST",listPath:"data",idPath:"id",signature}
  const {service}=await owner("ops/review",{...review,apiCatalog:{...source,feed}})
  await run()
  assert.equal(calls.length,1)
  const {source:saved}=await owner("ops/service/api-catalog?service="+service.id)
  assert.deepEqual(saved.feed,feed)
  assert.equal(saved.result.outcome,"ok")
})

test("公开只读接口拒绝未签名请求时，可从同站公开页面识别签名并读取型号",async t=>{
  const calls=mockCatalog(t,(n,call)=>{
    if(call.path==="/")return {body:'<script>localStorage.getItem("vendor-user-login")</script>'}
    if(call.method==="GET")return {status:405,body:{}}
    if(call.headers.T&&call.headers.S)return {body:{data:{data:[
      {model_name:"gpt-5-mini",supported_endpoint_types:["openai"],enable_groups:["codex"],model_ratio:1.5}
    ]}}}
    return {status:403,body:{}}
  })
  const feed=catalogFeed.parse({kind:"auto",method:"auto",listPath:"",idPath:"",allowPublicSignature:true})
  const result=await readCatalog("https://api.vendor.example/api/app_admin/models/pricing","openai","",
    new AbortController().signal,feed)
  assert.deepEqual(result.models,["gpt-5-mini"])
  assert.deepEqual(result.feed,{kind:"auto",method:"POST",listPath:"data.data",idPath:"model_name",allowPublicSignature:true,
    signature:{algorithm:"md5",timestampHeader:"T",signatureHeader:"S",suffix:"vendor-web"}})
  assert.deepEqual(calls.map(call=>[call.method,call.path]),[
    ["GET","/api/app_admin/models/pricing"],["POST","/api/app_admin/models/pricing"],["GET","/"],
    ["POST","/api/app_admin/models/pricing"]
  ])
  assert.equal(calls[2].headers.Authorization,undefined)
  assert.match(calls[3].headers.T,/^\d{10}$/)
  assert.match(calls[3].headers.S,/^[a-f0-9]{32}$/)
  assert.equal(calls[3].payload,"{}")
})

test("HTTP 403 stops API discovery without homepage requests or guessed signatures and accepts saved legacy settings",async t=>{
  const calls=mockCatalog(t,(n,call)=>call.method==="GET"?{status:405,body:{}}:{status:403,body:{error:"permission denied"}})
  const feed=catalogFeed.parse({kind:"auto",method:"auto",listPath:"",idPath:"",allowPublicSignature:false,
    signature:{algorithm:"md5",timestampHeader:"T",signatureHeader:"S",suffix:"legacy-web"}})
  await assert.rejects(readCatalog("https://api.vendor.example/catalog/pricing","openai","",new AbortController().signal,feed),error=>{
    assert.equal(error.upstreamStatus,403)
    return true
  })
  assert.deepEqual(calls.map(call=>[call.method,call.path]),[["GET","/catalog/pricing"],["POST","/catalog/pricing"]])
  for(const key of ["T","S"])assert.equal(calls[1].headers[key],undefined)
})
