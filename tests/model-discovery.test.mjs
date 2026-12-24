import test from "node:test"
import assert from "node:assert/strict"
import {EventEmitter} from "node:events"
import {syncBuiltinESMExports} from "node:module"
import dns from "node:dns/promises"
import https from "node:https"
import {browser,instance,random} from "./support.mjs"
import {selectProtocol} from "../src/endpoint.ts"

function stubCatalog(t,token,pages){
  const requests=[]
  t.mock.method(dns,"lookup",async hostname=>{
    assert.equal(hostname,"api.vendor.example")
    return {address:"93.184.216.34",family:4}
  })
  syncBuiltinESMExports()
  t.after(()=>{t.mock.restoreAll();syncBuiltinESMExports()})
  t.mock.method(https,"request",(options,receive)=>{
    requests.push(options.path)
    assert.equal(options.method,"GET")
    assert.equal(options.servername,"api.vendor.example")
    assert.equal(options.headers.Host,"api.vendor.example")
    assert.ok(!options.path.includes(token))
    const auth=options.headers["x-api-key"]??options.headers["x-goog-api-key"]??options.headers.Authorization?.slice(7)
    assert.equal(auth,token)
    const request=new EventEmitter()
    request.end=()=>{
      const body=pages[options.path]
      assert.ok(body,"unexpected model-list path "+options.path)
      const response=new EventEmitter()
      if(body instanceof Error){queueMicrotask(()=>request.emit("error",body));return}
      response.statusCode=body.httpStatus??200
      response.destroy=()=>{}
      response.resume=()=>{}
      queueMicrotask(()=>{
        receive(response)
        response.emit("data",Buffer.from(JSON.stringify(body)))
        response.emit("end")
      })
    }
    return request
  })
  return requests
}

test("获取型号会真实走对应 HTTPS 协议、处理 Google 分页并且不持久化令牌",async t=>{
  const {app,db}=await instance(t,"demo","model_discovery")
  const {request}=await browser(app)
  const gpt=(await request("verification/plans")).find(plan=>plan.model==="gpt")
  assert.deepEqual({brand:gpt.brand,vendor:gpt.vendor,name:gpt.name,alias:gpt.alias},
    {brand:"openai",vendor:"OpenAI",name:"GPT-5.2",alias:"gpt-5.2"})
  const token=random()
  const requests=stubCatalog(t,token,{
    "/v1/models":{data:[{id:"gpt-5.2",supported_endpoint_types:["openai-response","https://other.example/path",token,"constructor"]},
      {id:"gpt-5.2",supported_endpoint_types:["openai","openai-response"]},{id:"invalid id"},{name:"not-an-id!"},{id:"deepseek/v3.2"}]},
    "/v1beta/models":{models:[{name:"models/gemini-3-pro",supportedGenerationMethods:["generateContent"]}],nextPageToken:"page/2"},
    "/v1beta/models?pageToken=page%2F2":{models:[{name:"models/gemini-3-flash"}]}
  })
  const openai=await request("verification/models",{address:"https://api.vendor.example/v1",protocol:"openai",token})
  assert.deepEqual(openai.models,["deepseek/v3.2","gpt-5.2"])
  assert.deepEqual(openai.protocols,{"gpt-5.2":["responses","openai"]})
  const anthropic=await request("verification/models",{address:"https://api.vendor.example/v1",protocol:"anthropic",token})
  assert.deepEqual(anthropic.models,["deepseek/v3.2","gpt-5.2"])
  const google=await request("verification/models",{address:"https://api.vendor.example",protocol:"google",token})
  assert.deepEqual(google.models,["gemini-3-flash","gemini-3-pro"])
  assert.deepEqual(google.protocols,{"gemini-3-pro":["google"]})
  assert.deepEqual(requests,["/v1/models","/v1/models","/v1beta/models","/v1beta/models?pageToken=page%2F2"])
  const tables=await db.rows(db.driver==="mysql"?"SELECT TABLE_NAME AS name FROM information_schema.tables WHERE TABLE_SCHEMA=DATABASE()":"SELECT name FROM sqlite_master WHERE type='table'")
  for(const {name} of tables){
    const rows=await db.rows("SELECT * FROM "+name)
    assert.equal(JSON.stringify(rows).includes(token),false,name)
  }
})

test("检测协议尊重完整地址和网关声明，无声明时按型号识别原生协议",()=>{
  const base="https://api.vendor.example/team/v1"
  for(const [id,declared,expected,backup] of [
    ["anthropic/claude-opus-5-5",[],"anthropic","openai"],
    ["claude-opus-5-5",["openai","anthropic"],"anthropic","openai"],
    ["claude-opus-5-5",["openai"],"openai"],
    ["gemini-3-pro",["google"],"google"],
    ["google/gemini-3-pro",[],"google","openai"],
    ["gpt-5.2-codex",[],"responses","openai"],
    ["gpt-5.2",["responses"],"responses"],
    ["gpt-5.2",[],"openai"],
    ["constructor",[],"openai"]
  ]){
    const result=selectProtocol(base,id,undefined,declared)
    assert.equal(result.protocol,expected,id)
    assert.equal(result.fallback,backup,id)
  }
  assert.deepEqual(selectProtocol(base+"/chat/completions","claude-opus-5-5","claude",["anthropic"]),{protocol:"openai",source:"address"})
  assert.deepEqual(selectProtocol("https://api.anthropic.com/v1","claude-sonnet-4-5"),{protocol:"anthropic",source:"address"})
  assert.deepEqual(selectProtocol(base,"custom",undefined,[],"responses"),{protocol:"responses",source:"group"})
  assert.equal(selectProtocol(base,"gpt-6.3-astra","openai",["responses","openai"],"openai").protocol,"openai")
  assert.equal(selectProtocol(base,"gpt-6.3-astra","openai",["responses"],"openai").protocol,"responses")
})

test("令牌模型按原协议读取，支持游标、网关字符串列表和自定义路径，过滤不可验真的标识",async t=>{
  const {app}=await instance(t,"live","model_catalog_aliases")
  const {request}=await browser(app)
  const token=random()
  const calls=stubCatalog(t,token,{
    "/relay/v1/models":{data:["gpt-X","qwen/plus",{id:"claude-new"},null,token,"bad//id","/invalid"],has_more:true,last_id:"claude-new"},
    "/relay/v1/models?after_id=claude-new":{data:[{id:"claude-older"}],has_more:true,last_id:"claude-new"},
    "/vendor/v1/models":{models:["custom/a",{name:"custom/b"}]},
    "/empty/v1/models":{data:[]},
    "/bad/v1/models":{error:{message:token}}
  })
  const list=(slug,protocol,status=200)=>request("verification/models",{address:"https://api.vendor.example/"+slug+"/v1",protocol,token},status)
  assert.deepEqual((await list("relay","anthropic")).models,["claude-new","claude-older","gpt-X","qwen/plus"])
  assert.deepEqual((await list("vendor","responses")).models,["custom/a","custom/b"])
  assert.deepEqual((await list("empty","openai")).models,[])
  const problem=await list("bad","openai",502)
  assert.equal(problem.upstreamStatus,200)
  assert.equal(JSON.stringify(problem).includes(token),false)
  assert.deepEqual(calls,["/relay/v1/models","/relay/v1/models?after_id=claude-new","/vendor/v1/models","/empty/v1/models","/bad/v1/models"])
})

test("读取型号只公开上游状态码，不混淆本站错误或回显上游正文",async t=>{
  const {app}=await instance(t,"live","catalog_status")
  const {request}=await browser(app)
  const token=random()
  const statuses=[401,403,404,429,503]
  const pages=Object.fromEntries(statuses.map(httpStatus=>["/"+httpStatus+"/v1/models",{httpStatus,error:{message:token}}]))
  pages["/network/v1/models"]=new Error("connection closed")
  stubCatalog(t,token,pages)
  for(const status of [...statuses,null]){
    const problem=await request("verification/models",{address:"https://api.vendor.example/"+(status??"network"),protocol:"openai",token},502)
    assert.equal(problem.upstreamStatus,status)
    assert.deepEqual(Object.keys(problem).sort(),["error","upstreamStatus"])
    assert.equal(JSON.stringify(problem).includes(token),false)
  }
  const local=await request("verification/models",{address:"https://127.0.0.1/v1",protocol:"openai",token},400)
  assert.equal(Object.hasOwn(local,"upstreamStatus"),false)
})

test("型号读取只接受公开 HTTPS 域名并限制到支持的字段",async t=>{
  const {app}=await instance(t,"live","model_discovery_input")
  const {request}=await browser(app)
  const token=random()
  await request("verification/models",{address:"https://127.0.0.1/v1",protocol:"openai",token},400)
  await request("verification/models",{address:"https://api.vendor.example/v1",protocol:"openai",token,extra:"ignored"},400)
})
