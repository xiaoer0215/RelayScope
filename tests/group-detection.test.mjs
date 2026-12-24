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
import {build} from "esbuild"
import React from "react"
import {renderToStaticMarkup} from "react-dom/server"
import {browser,instance} from "./support.mjs"
import {recognize} from "../server/detect.ts"
import {models} from "../src/data.ts"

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
  return {read,calls,db}
}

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
    {name:"已读分组",ratio:0.065,models:[],reason:"models-unavailable"},
    {name:"缺少协议",ratio:0.06,models:["gpt-5.2"],reason:"protocol-unavailable"},
    {name:"未收录型号",ratio:0.5,models:["qa-future-model"],reason:"models-unmatched"}
  ])
  assert.deepEqual(profile.unmatched,["qa-future-model"])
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

test("账号分组预览分别展示已读取、未关联和协议缺失，兼容旧预览并保留真实未知型号",async t=>{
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
  assert.match(markup,/分组已读取/)
  assert.match(markup,/协议未提供/)
  assert.match(markup,/型号未关联/)
  assert.match(markup,/尚未收录的型号/)
  assert.match(markup,/grok-future/)
  assert.match(markup,/站方未返回的型号列表保留为空/)
  assert.doesNotMatch(markup,/待核对|账号未返回该分组的可用型号|没有读取到可公开展示/)
})
