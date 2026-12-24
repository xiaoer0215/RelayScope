import test from "node:test"
import assert from "node:assert/strict"
import {EventEmitter} from "node:events"
import {syncBuiltinESMExports} from "node:module"
import dns from "node:dns/promises"
import https from "node:https"
import {mkdir,rm} from "node:fs/promises"
import {resolve,join} from "node:path"
import {pathToFileURL} from "node:url"
import {randomUUID} from "node:crypto"
import {admin,browser,instance} from "./support.mjs"
import {recognize} from "../server/detect.ts"
import {models} from "../src/data.ts"
import {reviewCandidates,nextGroupId} from "../src/ops/review-groups.ts"

async function subAccount(t,fixture){
  const {app,db}=await instance(t,"live","account_group_details")
  const calls=[]
  const token="isolated-upstream-session-for-group-test"
  t.mock.method(dns,"lookup",async hostname=>{
    assert.equal(hostname,"account-fixture.example")
    return {address:"93.184.216.34",family:4}
  })
  syncBuiltinESMExports()
  t.after(()=>{t.mock.restoreAll();syncBuiltinESMExports()})
  t.mock.method(https,"request",(options,receive)=>{
    assert.equal(options.servername,"account-fixture.example")
    const authenticated=options.headers.Authorization==="Bearer "+token
    calls.push({path:options.path,authenticated})
    const request=new EventEmitter()
    request.end=body=>{
      let status=200,payload
      if(options.path==="/")payload="<!doctype html><title>Account fixture</title>"
      else if(options.path==="/api/status")payload={data:{}}
      else if(options.path==="/api/v1/settings/public")payload={data:{site_name:"Account fixture",model_plaza_enabled:true,...fixture.settings}}
      else if(options.path==="/api/v1/auth/login"){
        assert.deepEqual(JSON.parse(body),{email:"isolated-reader@example.test",password:"isolated-password-fixture"})
        payload={code:0,data:{access_token:token}}
      }else if(options.path==="/api/v1/groups/available"){
        assert.equal(authenticated,true)
        status=fixture.groupStatus??200
        payload=fixture.groupPayload??{code:0,data:fixture.groups}
      }else if(options.path==="/api/v1/groups/rates"){
        assert.equal(authenticated,true)
        if(fixture.rateNetworkError){queueMicrotask(()=>request.emit("error",Error("isolated fixture disconnect")));return}
        status=fixture.rateStatus??200
        payload={code:0,data:fixture.rates??{}}
      }else if(options.path==="/api/v1/model-plaza"){
        if(authenticated&&fixture.plazaNetworkError){queueMicrotask(()=>request.emit("error",Error("isolated fixture disconnect")));return}
        status=authenticated?fixture.plazaStatus??200:200
        payload=authenticated?fixture.privatePlaza??{code:0,data:{groups:[]}}:fixture.publicPlaza??{code:0,data:{groups:[]}}
      }else if(options.path==="/api/v1/channels/available"){
        assert.equal(authenticated,true)
        status=fixture.channelsStatus??200
        payload=fixture.channels??{code:0,data:[]}
      }else if(options.path==="/api/v1/announcements")payload={code:0,data:{items:[]}}
      else if(options.path==="/v1/models"){
        assert.equal(options.method,"GET")
        assert.equal(options.headers.Authorization,"Bearer isolated-group-token-fixture")
        assert.equal(authenticated,false)
        payload={data:fixture.keyModels}
      }else if(options.path==="/favicon.ico")status=404
      else assert.fail("Unexpected directory request "+options.path)
      const response=new EventEmitter()
      response.statusCode=status
      response.destroy=()=>{}
      queueMicrotask(()=>{
        receive(response)
        if(payload!==undefined)response.emit("data",Buffer.from(typeof payload==="string"?payload:JSON.stringify(payload)))
        response.emit("end")
      })
    }
    return request
  })
  const {request}=await browser(app)
  const read=(status=200)=>request("detect/account-groups",{
    domain:"account-fixture.example",username:"isolated-reader@example.test",password:"isolated-password-fixture"
  },status)
  return {app,request,read,calls,db}
}

test("关闭公开收录后，后台服务商编辑仍能读取授权分组与型号",async t=>{
  const {app,read,request,calls}=await subAccount(t,{groups:[{id:1,name:"开发",platform:"openai",supported_models:["gpt-5-mini"]}]})
  const ops=await admin(app)
  const {settings}=await ops("ops/dashboard")
  await ops("ops/branding",{...settings.branding,hiddenPages:["submit"]})
  const input={domain:"account-fixture.example",username:"isolated-reader@example.test",password:"isolated-password-fixture"}
  await read(404)
  await request("ops/service/account-groups",input,401)
  assert.equal(calls.length,0)
  const result=await ops("ops/service/account-groups",input)
  assert.deepEqual(result.groups.map(group=>[group.name,group.modelIds]),[["开发",["mini"]]])
})

test("Sub2API 目录兼容已收录的型号展示名，不引入未识别的自由文本",async t=>{
  const group={id:1,name:"开发",platform:"openai",supported_models:[{name:"GPT-5 mini"},{name:"not a model"}]}
  const profile=recognize("account-fixture.example",{plaza:{groups:[group]}},models).data
  assert.deepEqual(profile.groups.map(g=>g.modelIds),[["mini"]])
  assert.deepEqual(profile.unmatched,[])
  const {read}=await subAccount(t,{groups:[group]})
  const authenticated=await read()
  assert.deepEqual(authenticated.groups.map(g=>g.modelIds),[["mini"]])
  assert.deepEqual(authenticated.unmatched,[])
})

test("Sub2API 空兼容字段不遮蔽分组声明，渠道按可见分组映射正确协议",async t=>{
  const {read}=await subAccount(t,{
    groups:[{id:1,name:"甲组",models:[],supported_models:["gpt-5-mini"],platform:"openai"},
      {id:2,name:"乙组",platform:"openai"},{id:3,name:"丙组"}],
    privatePlaza:{data:{groups:[{id:2,models:[],model_list:[{name:"gpt-5.2"}]}]}},
    channels:{data:[{platforms:[],groups:[{id:3,platform:"anthropic",supported_models:["claude-opus-5-6"]}],
      supported_models:["grok-4.5"]}]}
  })
  const profile=await read()
  assert.deepEqual(profile.groups.map(g=>[g.name,g.protocol,g.modelIds]),[
    ["甲组","openai",["mini"]],["乙组","openai",["gpt"]],["丙组","anthropic",["claude-opus-5-6"]]
  ])
})

test("Sub2API 两个型号来源关闭时，前台和后台均可用获准的临时分组令牌补读，不保存令牌",async t=>{
  const groups=[{id:1,name:"Codex 基础",platform:"openai",rate_multiplier:0.03},{id:2,name:"开发",platform:"openai",rate_multiplier:0.2}]
  const rates={"1":0}
  const {app,read,request,calls,db}=await subAccount(t,{
    groups,settings:{model_plaza_enabled:false,available_channels_enabled:false},rates,
    keyModels:[{id:"gpt-5.2"},{id:"gpt-5-mini",supported_endpoint_types:["anthropic"]},
      {id:"gpt-extra"},{id:"isolated-group-token-fixture"},{id:"sk-ignored-credential"}]
  })
  const profile=await read()
  assert.deepEqual(profile.accountRead.sources,{plaza:"disabled",channels:"disabled"})
  assert.ok(!calls.some(c=>c.path.includes("model-plaza")||c.path.includes("channels/available")))
  const {domain,previewId}=profile
  const input={domain,previewId,token:"isolated-group-token-fixture",authorized:true,protocol:"openai",group:groups[0].name}
  const path="detect/account-models"
  const {request:other}=await browser(app)
  await other(path,input,409)
  await request(path,{...input,domain:"other.example"},409)
  await request(path,{...input,group:"隐藏组"},409)
  await request(path,{...input,protocol:"anthropic"},409)
  await request(path,{...input,authorized:false},400)
  await request("ops/review/models",input,401)
  assert.equal(calls.filter(c=>c.path==="/v1/models").length,0)
  const supplemented=await request(path,input)
  assert.notEqual(supplemented.previewId,previewId)
  assert.deepEqual(supplemented.groups.map(g=>[g.name,g.ratio,g.modelIds]),[["Codex 基础",0,["gpt"]]])
  assert.deepEqual(supplemented.accountRead.unlinked.map(g=>g.name),["开发"])
  assert.deepEqual(supplemented.unmatched,["gpt-extra"])
  assert.ok(!JSON.stringify(supplemented).includes(input.token))
  await request(path,input,409)
  const {id}=await request("applications",{domain,previewId:supplemented.previewId})
  const [saved]=await db.rows("SELECT profile FROM applications WHERE application_id=?",[id])
  assert.deepEqual(JSON.parse(saved.profile).detected.groups,supplemented.groups)
  rates["1"]=0.04
  const ops=await admin(app)
  const reread=await ops("ops/review/preview",{domain,id,source:"temporary",authorized:true,
    username:"isolated-reader@example.test",password:"isolated-password-fixture"})
  const review={...input,previewId:reread.previewId,group:groups[1].name}
  await ops(path,review,409)
  const updated=await ops("ops/review/models",review)
  assert.match(updated.info.join(" "),/沿用提交时读取的型号/)
  assert.deepEqual(updated.accountRead.unlinked,[])
  const published=await ops("ops/review",{id,approved:true,note:"",previewId:updated.previewId})
  assert.deepEqual(published.service.groups.map(g=>[g.name,g.ratio,g.modelIds]),[["开发",0.2,["gpt"]],["Codex 基础",0.04,["gpt"]]])
  assert.equal(calls.filter(c=>c.path==="/v1/models").length,2)
  for(const table of ["applications","audit_events","sessions","services","service_groups"]){
    assert.ok(!JSON.stringify(await db.rows("SELECT * FROM "+table)).includes(input.token))
  }
})

test("临时型号列表为空时可重试，未收录的型号保留为待匹配且不生成空路由",async t=>{
  const fixture={groups:[{id:8,name:"开发",rate_multiplier:0.2}],keyModels:[]}
  const {read,request}=await subAccount(t,fixture)
  const {previewId,domain}=await read()
  const input={domain,previewId,token:"isolated-group-token-fixture",authorized:true,protocol:"openai",group:"开发"}
  await request("detect/account-models",input,422)
  fixture.keyModels=[{id:"upstream-future-001"}]
  const updated=await request("detect/account-models",input)
  assert.deepEqual(updated.groups,[])
  assert.deepEqual(updated.accountRead.unlinked,[{name:"开发",ratio:0.2,protocol:"openai",models:["upstream-future-001"],reason:"models-unmatched"}])
})

test("Sub2API 登录后重新读取账号模型广场，长分组名称按稳定标识关联且保留对应协议",async t=>{
  const name="Codex - 特惠不降【0.03x】开发模型调用专属分组名称与倍率"
  assert.ok(name.length>32&&name.length<=50)
  const {read,calls}=await subAccount(t,{
    groups:[{id:11,name,platform:"openai",rate_multiplier:0.03},{id:12,name:"Claude 专属",platform:"anthropic",rate_multiplier:0.8}],
    publicPlaza:{code:0,data:{groups:[{id:14,name:"匿名旧目录",platform:"openai",models:["grok-4.5"]}]}},
    privatePlaza:{code:0,data:{groups:[
      {id:11,name,platform:"openai",rate_multiplier:1,models:[{name:"gpt-5.2"}]},
      {id:12,name:"Claude 专属",platform:"anthropic",is_exclusive:true,models:[{name:"claude-opus-4-6"}]},
      {id:13,name:"无分组权限的专属组",platform:"anthropic",is_exclusive:true,models:[{name:"claude-sonnet-4-5"}]}
    ]}}
  })
  const profile=await read()
  assert.equal(profile.groups.length,2)
  assert.deepEqual(profile.groups.map(g=>[g.name,g.ratio,g.protocol]),[[name.slice(0,32),0.03,"openai"],["Claude 专属",0.8,"anthropic"]])
  assert.equal(profile.accountRead.groups,2)
  assert.equal(profile.accountRead.rates,2)
  assert.equal(profile.accountRead.modelSource,"available")
  assert.deepEqual(profile.accountRead.unlinked,[])
  assert.deepEqual(profile.unmatched,[])
  assert.deepEqual(calls.filter(c=>c.path==="/api/v1/model-plaza").map(c=>c.authenticated),[false,true])
  assert.ok(!JSON.stringify(profile).includes("isolated-upstream-session"))
})

test("从Sub2API授权渠道的supported_models读取分组型号，补足groups接口未返回models的账号",async t=>{
  const groups=[{id:1,name:"Codex - 特惠不降【0.03】",rate_multiplier:0.03},{id:2,name:"Claude 专属",rate_multiplier:0.8}]
  const {read}=await subAccount(t,{groups,channels:{code:0,data:[{name:"用户渠道",platforms:[
    {platform:"openai",groups:[{id:1,name:groups[0].name}],supported_models:[{name:"gpt-5.2"},{name:"grok-4.6"}]},
    {platform:"anthropic",groups:[{id:2,name:groups[1].name}],supported_models:[{name:"claude-opus-5-6"}]}
  ]}]},settings:{model_plaza_require_auth:true}})
  const profile=await read()
  assert.deepEqual(profile.groups.map(g=>[g.name,g.protocol,g.modelIds]),[
    [groups[0].name,"openai",["gpt","grok-4-6"]],[groups[1].name,"anthropic",["claude-opus-5-6"]]
  ])
  assert.equal(profile.accountRead.modelSource,"available")
  assert.deepEqual(profile.accountRead.unlinked,[])
  assert.deepEqual(profile.unmatched,[])
})

test("登录后的完整模型广场可超过 512 KB，按分组 ID 关联 15 个分组的型号和倍率",async t=>{
  const groups=Array.from({length:15},(_,i)=>({id:i+1,name:"分组 "+(i+1),platform:"openai",rate_multiplier:0.1+i/100}))
  const privatePlaza={code:0,data:{groups:groups.map((group,i)=>({
    id:group.id,name:"展示标题 "+group.id,models:[{model_name:i%2?"gpt-5.2":"gpt-5-mini",description:"价格说明".repeat(3100)}]
  }))}}
  assert.ok(Buffer.byteLength(JSON.stringify(privatePlaza))>512000)
  const {read,calls}=await subAccount(t,{groups,privatePlaza,settings:{model_plaza_require_auth:true}})
  const profile=await read()
  assert.deepEqual(profile.groups.map(g=>[g.name,g.ratio,g.modelIds]),groups.map((g,i)=>[g.name,g.rate_multiplier,[i%2?"gpt":"mini"]]))
  assert.deepEqual(profile.accountRead.unlinked,[])
  assert.equal(calls.some(c=>c.path==="/api/v1/channels/available"),false)
  assert.doesNotMatch(JSON.stringify(profile),/价格说明/)
})

test("仅补齐有账号权限的分组，保留复合渠道各自协议并区分缺失和未知模型",async t=>{
  const groups=[{id:1,name:"复合组",platform:"composite"},{id:2,name:"未提供组",platform:"openai"},
    {id:3,name:"未知组",platform:"openai"},{id:4,name:"无协议组"},{id:5,name:"渠道组",platform:"openai"}]
  const privatePlaza={code:0,data:{groups:[
    {id:30,name:"未提供组",is_exclusive:true,platform:"openai",models:["grok-4.5"]},
    {id:3,name:"未知组",models:[{id:"future-123"}]},
    {id:4,name:"无协议组",models:["gpt-5-mini"]},
    {id:5,name:"渠道组",models:[]}
  ]}}
  const channels={code:0,data:[{platforms:[
    {platform:"openai",groups:[{id:1},{id:30,name:"未提供组"}],supported_models:[{id:"gpt-5.2"}]},
    {platform:"anthropic",groups:[{id:1},{id:2}],supported_models:[{name:"claude-opus-5-6"}]},
    {platform:"openai",groups:[{id:5}],supported_models:[{name:"grok-4.6"}]}
  ]}]}
  const {read}=await subAccount(t,{groups,privatePlaza,channels})
  const profile=await read()
  assert.deepEqual(profile.groups.map(g=>[g.protocol,g.modelIds]),[
    ["openai",["gpt"]],["anthropic",["claude-opus-5-6"]],["openai",["grok-4-6"]]
  ])
  assert.deepEqual(profile.unmatched,["future-123"])
  assert.deepEqual(profile.accountRead.unlinked.map(g=>[g.name,g.reason,g.models]),[
    ["未提供组","models-unavailable",[]],["未知组","models-unmatched",["future-123"]],["无协议组","protocol-unavailable",["gpt-5-mini"]]
  ])
})

test("模型广场和可用渠道都是空数组时，提示站方未返回型号，不能把登录成功当成已取得模型",async t=>{
  const {read}=await subAccount(t,{groups:[{id:11,name:"Codex 1",platform:"openai",rate_multiplier:1}]})
  const profile=await read()
  assert.equal(profile.accountRead.modelSource,"empty")
  assert.deepEqual(profile.accountRead.sources,{plaza:"empty",channels:"empty"})
  assert.deepEqual(profile.groups,[])
})

test("登录后广场为空时，只补充公开目录中与账号匹配的普通分组",async t=>{
  const groups=[{id:11,name:"普通组",platform:"openai"},{id:12,name:"未返回组",platform:"openai"}]
  const publicPlaza={data:{groups:[
    {id:11,name:"普通组",platform:"openai",models:["gpt-5-mini"]},
    {id:12,name:"未返回组",platform:"openai",is_exclusive:true,models:["gpt-5.2"]},
    {id:13,name:"其他组",platform:"openai",models:["grok-4.6"]}
  ]}}
  const {read}=await subAccount(t,{groups,publicPlaza})
  const profile=await read()
  assert.deepEqual(profile.groups.map(g=>[g.name,g.modelIds]),[["普通组",["mini"]]])
  assert.deepEqual(profile.accountRead.unlinked.map(g=>g.name),["未返回组"])
})

test("超过模型广场上限仍可读到授权渠道型号，未提供的分组原样保留",async t=>{
  const groups=[{id:1,name:"渠道 1",platform:"openai"},{id:2,name:"渠道 2",platform:"openai"}]
  const {read}=await subAccount(t,{
    groups,settings:{model_plaza_require_auth:true},
    privatePlaza:{data:{description:"x".repeat(4*1024*1024),groups:[]}},
    channels:{data:{channels:[{platform:"openai",group_ids:[2],supported_models:["gpt-5-mini"]}]}}
  })
  const profile=await read()
  assert.deepEqual(profile.groups.map(g=>[g.name,g.modelIds]),[["渠道 2",["mini"]]])
  assert.deepEqual(profile.accountRead.unlinked.map(g=>g.name),["渠道 1"])
  assert.deepEqual(profile.accountRead.sources,{plaza:"oversized",channels:"available"})
})

test("账号返回的型号协议优先于匿名旧目录，登录渠道也优先于旧目录",async t=>{
  const groups=[{id:1,name:"组 A",platform:"composite",models:[{name:"claude-opus-5-6",platform:"anthropic"}]},
    {id:2,name:"组 B",platform:"openai"}]
  const {read}=await subAccount(t,{groups,
    publicPlaza:{data:{groups:groups.map(g=>({id:g.id,name:g.name,platform:"openai",models:["grok-4.5"]}))}},
    channels:{data:[{platforms:[{platform:"openai",groups:[{id:2}],supported_models:[{model_id:79,name:"gpt-5-mini"}]}]}]}
  })
  const profile=await read()
  assert.deepEqual(profile.groups.map(g=>[g.name,g.protocol,g.modelIds]),[
    ["组 A","anthropic",["claude-opus-5-6"]],["组 B","openai",["mini"]]
  ])
  assert.deepEqual(profile.accountRead.unlinked,[])
})

test("账号分组与倍率已读取时保留空型号，并区分未知型号与缺失协议",async t=>{
  const {read}=await subAccount(t,{
    settings:{model_plaza_require_auth:true},
    groups:[
      {id:1,name:"已读分组",platform:"openai",rate_multiplier:0.065},
      {id:2,name:"缺少协议",rate_multiplier:0.06,models:["gpt-5.2"]},
      {id:3,name:"未收录型号",platform:"openai",rate_multiplier:0.5,models:["qa-future-model"]}
    ]
  })
  const profile=await read()
  assert.equal(profile.accountRead.groups,3)
  assert.equal(profile.accountRead.rates,3)
  assert.deepEqual(profile.groups,[])
  assert.deepEqual(profile.accountRead.unlinked,[
    {name:"已读分组",ratio:0.065,models:[],protocol:"openai",reason:"models-unavailable"},
    {name:"缺少协议",ratio:0.06,models:["gpt-5.2"],reason:"protocol-unavailable"},
    {name:"未收录型号",ratio:0.5,models:["qa-future-model"],protocol:"openai",reason:"models-unmatched"}
  ])
  assert.deepEqual(profile.unmatched,["qa-future-model"])
  const candidates=reviewCandidates(profile,models,[])
  assert.equal(candidates.length,3)
  assert.deepEqual(candidates.map(group=>[group.name,group.ratio,group.protocol,group.modelIds]),[
    ["已读分组",0.065,"openai",[]],
    ["缺少协议",0.06,"",[models.find(model=>model.alias==="gpt-5.2").id]],
    ["未收录型号",0.5,"openai",[]]
  ])
  assert.equal(nextGroupId([{id:"g1"},{id:"g3"}]),"g2")
  assert.ok(!profile.info.some(value=>value.includes("未读取到可关联的公开分组")))
})

test("未开放模型广场时完整保留十五个已读分组和倍率，不凭分组名称推测型号",async t=>{
  const groups=Array.from({length:15},(_,i)=>({id:i+1,name:"Codex 已读分组 "+(i+1),platform:"openai",rate_multiplier:0.1+i/100}))
  const {read,calls}=await subAccount(t,{settings:{model_plaza_enabled:false},groups})
  const profile=await read()
  assert.equal(profile.accountRead.modelSource,"disabled")
  assert.equal(profile.accountRead.groups,15)
  assert.equal(profile.accountRead.rates,15)
  assert.equal(profile.accountRead.unlinked.length,15)
  assert.deepEqual(profile.accountRead.unlinked.map(g=>g.ratio),groups.map(g=>g.rate_multiplier))
  assert.ok(profile.accountRead.unlinked.every(g=>g.reason==="models-unavailable"&&!g.models.length))
  assert.deepEqual(profile.groups,[])
  assert.deepEqual(profile.unmatched,[])
  assert.ok(!calls.some(c=>c.path==="/api/v1/model-plaza"))
})

test("模型广场拒绝访问时准确标记权限，分组接口失败不会返回虚假的读取成功",async t=>{
  const {read}=await subAccount(t,{
    settings:{model_plaza_require_auth:true},groups:[{id:1,name:"保留组",rate_multiplier:0.7}],plazaStatus:403
  })
  const profile=await read()
  assert.equal(profile.accountRead.modelSource,"denied")
  assert.deepEqual(profile.accountRead.unlinked,[{name:"保留组",ratio:0.7,models:[],reason:"models-unavailable"}])
})

test("账号登录成功但组接口返回错误时明确报告组权限问题",async t=>{
  const {read}=await subAccount(t,{settings:{model_plaza_require_auth:true},groupPayload:{code:403,message:"denied"}})
  const result=await read(422)
  assert.match(result.error,/账号已登录，但分组读取失败/)
  assert.equal(result.accountRead,undefined)
})

test("专属倍率接口失败时保留组默认倍率并说明来源",async t=>{
  const {read}=await subAccount(t,{
    settings:{model_plaza_enabled:false},groups:[{id:1,name:"默认倍率",rate_multiplier:1.2}],rateStatus:403
  })
  const profile=await read()
  assert.equal(profile.accountRead.unlinked[0].ratio,1.2)
  assert.ok(profile.info.includes("未读取到账号专属倍率，当前显示站方返回的分组倍率。"))
})

test("可选型号和专属倍率读取中断时仍保留已读取的分组，不把中断当成空型号声明",async t=>{
  const {read}=await subAccount(t,{
    settings:{model_plaza_require_auth:true},groups:[{id:1,name:"读取中断",rate_multiplier:0.9}],
    plazaNetworkError:true,rateNetworkError:true
  })
  const profile=await read()
  assert.equal(profile.accountRead.groups,1)
  assert.equal(profile.accountRead.modelSource,"unavailable")
  assert.deepEqual(profile.accountRead.unlinked,[{name:"读取中断",ratio:0.9,models:[],reason:"models-unavailable"}])
  assert.ok(profile.info.includes("未读取到账号专属倍率，当前显示站方返回的分组倍率。"))
})

test("已知型号缺少协议时不误报成模型目录缺少该型号",()=>{
  const {data}=recognize("known-model.example",{
    subSettings:{data:{site_name:"Known"}},plaza:{data:{groups:[{name:"协议缺失",models:["gpt-5.2"]}]}}
  },models)
  assert.deepEqual(data.unmatched,[])
  assert.deepEqual(data.groups,[])
})

test("目录已有 Grok 4.5 和 4.6 时缺少协议只提示协议未提供，不重复列为未收录型号",async t=>{
  const group={id:1,name:"Grok 账号组",models:["grok-4.5","grok-4.6"],rate_multiplier:0.4}
  const {read}=await subAccount(t,{
    settings:{model_plaza_require_auth:true},groups:[group],privatePlaza:{code:0,data:{groups:[group]}}
  })
  const profile=await read()
  assert.deepEqual(profile.unmatched,[])
  assert.deepEqual(profile.groups,[])
  assert.deepEqual(profile.accountRead.unlinked,[{
    name:group.name,ratio:0.4,models:group.models,reason:"protocol-unavailable"
  }])
})

test("旧版审核资料按当前别名重新匹配，保留零倍率，不补造协议和失效型号",()=>{
  const group={name:"旧版分组",ratio:0,models:["vendor/alias-qa","ALIAS-QA","unknown","removed"]}
  const suites=[{model:models[0].id,aliases:["alias-qa"]},{model:"deleted",aliases:["removed"]}]
  const [draft]=reviewCandidates({accountRead:{unlinked:[group]}},models,suites)
  assert.deepEqual(draft.modelIds,[models[0].id])
  assert.equal(draft.use,group.name)
  assert.equal(draft.ratio,0)
  assert.equal(draft.protocol,"")
  assert.deepEqual(reviewCandidates({groups:[]},models,[]),[])
})

test("账号分组预览分别展示已读取、未关联和协议缺失，兼容旧预览并保留真实未知型号",async t=>{
  const [{build},{default:React},{renderToStaticMarkup}]=await Promise.all([import("esbuild"),import("react"),import("react-dom/server")])
  const directory=resolve(".runtime/tmp")
  await mkdir(directory,{recursive:true})
  const output=join(directory,"group-profile-render-"+randomUUID()+".mjs")
  t.after(()=>rm(output,{force:true}))
  await build({entryPoints:["src/submit.tsx"],bundle:true,packages:"external",outfile:output,
    platform:"node",format:"esm",jsx:"automatic",target:"node24"})
  const {DetectedProfile}=await import(pathToFileURL(output).href)
  const data={name:"Account fixture",domain:"account-fixture.example",summary:"",platform:"Sub2API",access:"https://account-fixture.example",
    groups:[],unmatched:["grok-future"],info:[],accountRead:{at:Date.now(),groups:3,rates:3,modelSource:"available",unlinked:[
      {name:"已读分组",ratio:0.065,models:[]},
      {name:"缺少协议",ratio:0.06,models:["gpt-5.2"],reason:"protocol-unavailable"},
      {name:"未匹配组",ratio:0.5,models:["grok-future"],reason:"models-unmatched"}
    ]}}
  const markup=renderToStaticMarkup(React.createElement(DetectedProfile,{data}))
  assert.match(markup,/未返回型号/)
  assert.match(markup,/协议未提供/)
  assert.match(markup,/型号未关联/)
  assert.match(markup,/尚未收录的型号/)
  assert.match(markup,/grok-future/)
  assert.match(markup,/此结果缺少型号来源，请重新读取分组和型号/)
  assert.doesNotMatch(markup,/待核对|账号未返回该分组的可用型号|没有读取到可公开展示/)
  data.accountRead.sources={plaza:"empty",channels:"denied"}
  data.previewId=randomUUID()
  const latest=renderToStaticMarkup(React.createElement(DetectedProfile,{data,supplement:{}}))
  assert.match(latest,/用分组令牌补读型号/)
  assert.match(latest,/account-fixture.example 查询型号列表/)
  assert.match(latest,/已读取型号的分组 2 \/ 3/)
  assert.match(latest,/模型广场 · 未返回型号/)
  assert.match(latest,/可用渠道 · 访问被拒绝/)
  assert.doesNotMatch(latest,/站方未返回的型号列表保留为空|分组已读取/)
})
