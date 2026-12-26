import test from "node:test"
import assert from "node:assert/strict"
import {EventEmitter} from "node:events"
import {syncBuiltinESMExports} from "node:module"
import dns from "node:dns/promises"
import https from "node:https"
import {admin,browser,instance,member,random} from "./support.mjs"

function stubModels(t,token,respond=()=>({data:[{id:"gpt-5.2"},{id:"unknown-vendor-model"},{id:token}]})){
  const calls=[]
  t.mock.method(dns,"lookup",async hostname=>{
    assert.equal(hostname,"api.vendor.example")
    return {address:"93.184.216.34",family:4}
  })
  syncBuiltinESMExports()
  t.mock.method(https,"request",(options,receive)=>{
    calls.push(options)
    assert.equal(options.method,"GET")
    assert.equal(options.servername,"api.vendor.example")
    if(token)assert.ok(!String(options.path).includes(token))
    else for(const name of ["Authorization","x-api-key","x-goog-api-key","Cookie"])assert.equal(options.headers[name],undefined)
    const request=new EventEmitter()
    request.end=()=>{
      const response=new EventEmitter()
      const body=respond(options.path)
      response.statusCode=body.status??200
      response.destroy=()=>{}
      response.resume=()=>{}
      queueMicrotask(()=>{
        receive(response)
        response.emit("data",Buffer.from(typeof body==="string"?body:JSON.stringify(body)))
        response.emit("end")
      })
    }
    return request
  })
  t.after(()=>{t.mock.restoreAll();syncBuiltinESMExports()})
  return calls
}

test("审核页可按通用协议读取其他 HTTPS API 的模型并标记目录匹配，不保存令牌",async t=>{
  const {app,db}=await instance(t,"live","api_discovery")
  const request=await admin(app)
  const token=random()
  const calls=stubModels(t,token)
  const result=await request("ops/review/api-discovery",{
    address:"https://api.vendor.example/v1",
    protocol:"openai",
    token
  })
  assert.deepEqual({address:result.address,protocol:result.protocol,modelEndpoint:result.modelEndpoint,models:result.models,known:result.knownModels,unknown:result.unknownModels},
    {address:"https://api.vendor.example",protocol:"openai",modelEndpoint:"/v1/models",models:["gpt-5.2","unknown-vendor-model"],known:["gpt-5.2"],unknown:["unknown-vendor-model"]})
  assert.equal(calls[0].headers.Authorization,"Bearer "+token)
  assert.equal(JSON.stringify(result).includes(token),false)
  const tables=await db.rows(db.driver==="mysql"?"SELECT TABLE_NAME AS name FROM information_schema.tables WHERE TABLE_SCHEMA=DATABASE()":"SELECT name FROM sqlite_master WHERE type='table'")
  for(const {name} of tables){
    const rows=await db.rows("SELECT * FROM "+name)
    assert.equal(JSON.stringify(rows).includes(token),false,name)
  }
})

test("审核页 API 读取拒绝私网地址且未登录不能调用",async t=>{
  const {app}=await instance(t,"live","api_discovery_guard")
  const request=await admin(app)
  await request("ops/review/api-discovery",{address:"https://127.0.0.1/v1",token:random()},400)
  const visitor=await browser(app)
  await visitor.request("ops/review/api-discovery",{address:"https://api.vendor.example/v1",token:random()},401)
  await request("ops/review/api-discovery",{address:"https://api.vendor.example"},403,{"csrf-token":""})
  const staff=await member(app,"ReaderAcct")
  const id=(await staff("account")).member.id
  await request("ops/access",{id,role:"admin",permissions:["services"]})
  await staff("account/operator",{})
  await staff("ops/review/api-discovery",{address:"https://api.vendor.example"},403)
  await request("ops/access",{id,role:"admin",permissions:["applications"]})
  await staff("account/operator",{})
  const calls=stubModels(t,"",path=>path==="/v1/models"?{data:["gpt-5.2",{id:"new-model",supported_endpoint_types:["openai-response"]}]}:"<title>Pricing</title>")
  const result=await staff("ops/review/api-discovery",{address:"https://api.vendor.example/pricing/"})
  assert.deepEqual(calls.map(c=>c.path),["/pricing/v1/models","/v1/models"])
  assert.equal(result.address,"https://api.vendor.example")
  assert.deepEqual(result.knownModels,["gpt-5.2"])
  assert.deepEqual(result.protocols,{"new-model":["responses"]})
})

test("公开目录读取能识别 Gemini 分页，并且不会向匿名目录发送空令牌",async t=>{
  const {app}=await instance(t,"live","review_gemini")
  const request=await admin(app)
  const calls=stubModels(t,"",path=>({
    "/v1/models":{status:404},
    "/v1beta/models":{models:[{name:"models/gemini-3-pro"}],nextPageToken:"page/2"},
    "/v1beta/models?pageToken=page%2F2":{models:[{name:"models/gemini-3-flash"}]}
  })[path])
  const result=await request("ops/review/api-discovery",{address:"api.vendor.example"})
  assert.deepEqual(calls.map(call=>call.path),["/v1/models","/v1beta/models","/v1beta/models?pageToken=page%2F2"])
  assert.equal(result.protocol,"google")
  assert.equal(result.modelEndpoint,"/v1beta/models")
  assert.deepEqual(result.knownModels,["gemini-3-flash","gemini-3-pro"])
})

test("审核页区分上游响应与本站错误，鉴权失败、限流和带密钥的地址均不转发重试",async t=>{
  const {app}=await instance(t,"live","review_failures")
  const request=await admin(app)
  const token=random()
  const statuses=[401,403,429,404,404]
  const calls=stubModels(t,token,()=>({status:statuses[calls.length-1],error:token}))
  for(const [index,expected] of statuses.entries()){
    const input=index===3?{token}:index===4?{protocol:"responses"}:{}
    const failure=await request("ops/review/api-discovery",{address:"api.vendor.example/prefix",...input},502)
    assert.equal(failure.upstreamStatus,expected)
    assert.equal(JSON.stringify(failure).includes(token),false)
    assert.equal(calls.length,index+1)
    assert.equal(calls[index].path,"/prefix/v1/models")
  }
})

test("演示环境不接受第三方目录查询",async t=>{
  const {app}=await instance(t,"demo","review_disabled")
  const request=await admin(app)
  const calls=stubModels(t,"")
  await request("ops/review/api-discovery",{address:"api.vendor.example"},404)
  assert.equal(calls.length,0)
})
