import test from "node:test"
import assert from "node:assert/strict"
import {EventEmitter} from "node:events"
import {Readable} from "node:stream"
import {syncBuiltinESMExports} from "node:module"
import dns from "node:dns/promises"
import https from "node:https"
import {monitorRequest,publicHost} from "../server/network.ts"
import {websiteStatus} from "../server/probe/website.ts"
import {readPublic} from "../server/detect.ts"
import {discoverModels} from "../server/probe/models.ts"

function syntheticDns(t){
  const previous=process.env.RS_PUBLIC_DNS
  process.env.RS_PUBLIC_DNS="1"
  t.mock.method(dns,"lookup",async()=>({address:"198.18.1.132",family:4}))
  syncBuiltinESMExports()
  t.after(()=>{
    t.mock.restoreAll()
    syncBuiltinESMExports()
    if(previous===undefined)delete process.env.RS_PUBLIC_DNS
    else process.env.RS_PUBLIC_DNS=previous
  })
}
const name="api.catalog-vendor.com"
const record=(address="93.184.216.34")=>({Status:0,Question:[{name,type:1}],Answer:[{name,type:1,data:address}]})
const response=body=>new Response(JSON.stringify(body),{headers:{"content-type":"application/dns-json"}})

test("独立官网线路只代理公开请求，固定已验证的公网地址并保留 TLS 证书校验",async t=>{
  const oldProxy=process.env.RS_MONITOR_PROXY,oldDNS=process.env.RS_PUBLIC_DNS
  process.env.RS_MONITOR_PROXY="http://127.0.0.1:32100"
  process.env.RS_PUBLIC_DNS="1"
  t.after(()=>{
    if(oldProxy===undefined)delete process.env.RS_MONITOR_PROXY
    else process.env.RS_MONITOR_PROXY=oldProxy
    if(oldDNS===undefined)delete process.env.RS_PUBLIC_DNS
    else process.env.RS_PUBLIC_DNS=oldDNS
    t.mock.restoreAll()
    syncBuiltinESMExports()
  })
  let local=["93.184.216.36"],resolved="93.184.216.34"
  t.mock.method(dns,"lookup",async()=>local.map(address=>({address,family:4})))
  syncBuiltinESMExports()
  const calls=[],resolvers=[]
  t.mock.method(https,"get",(options,receive)=>{
    resolvers.push(options)
    assert.ok(["8.8.8.8","1.1.1.1"].includes(options.host))
    assert.equal(options.rejectUnauthorized,true)
    assert.equal(options.headers.Host,options.servername)
    assert.deepEqual(Object.keys(options.headers).sort(),["Accept","Host"])
    assert.equal(new URL(options.path,"https://"+options.servername).searchParams.get("name"),name)
    receive(Object.assign(Readable.from([Buffer.from(JSON.stringify(record(resolved)))]),{statusCode:200,headers:{}}))
    return new EventEmitter()
  })
  t.mock.method(https,"request",(options,receive)=>{
    calls.push(options)
    const req=new EventEmitter()
    req.end=()=>{
      const reply=new EventEmitter()
      reply.statusCode=200
      reply.destroy=()=>{}
      receive(reply)
      reply.emit("data",Buffer.from("OK"))
      reply.emit("end")
    }
    return req
  })
  const signal=AbortSignal.timeout(4000)
  const raw=await publicHost(name,signal)
  const [page,doc,direct]=await Promise.all([
    websiteStatus(name,{WEB_PROBE_ORIGINS:"https://"+name},signal),
    readPublic(raw,"/api/status",signal),publicHost(name,signal)
  ])
  assert.equal(page.code,200)
  assert.equal(doc.toString(),"OK")
  assert.equal(direct.agent,false)
  assert.equal(direct.host,local[0])
  assert.equal(calls.length,2)
  for(const row of calls){
    assert.equal(row.host,resolved)
    assert.equal(row.servername,name)
    assert.equal(row.headers.Host,name)
    assert.equal(row.rejectUnauthorized,true)
    assert.ok(row.agent instanceof https.Agent)
    assert.equal(row.agent.options.proxyEnv.HTTPS_PROXY,process.env.RS_MONITOR_PROXY)
    assert.deepEqual(Object.keys(row.headers).sort(),["Accept","Host","User-Agent"])
  }
  await readPublic(raw,"/.well-known/relayscope.txt",signal)
  assert.equal(calls.at(-1).agent,false)
  const count=resolvers.length
  local=["93.184.216.36","127.0.0.1"]
  await assert.rejects(monitorRequest(()=>publicHost(name,signal)),error=>error.statusCode===400)
  assert.equal(resolvers.length,count)
  local=["93.184.216.36"]
  resolved="169.254.1.1"
  await assert.rejects(monitorRequest(()=>publicHost(name,signal)),error=>error.statusCode===422)
  for(const value of ["http://example.com:7890","http://name@127.0.0.1:3128","http://127.0.0.1:99999","http://127.0.0.1:777/?a=1"]){
    process.env.RS_MONITOR_PROXY=value
    await assert.rejects(monitorRequest(()=>publicHost(name,signal)),error=>error.statusCode===503)
  }
  assert.equal(calls.length,3)
})

test("代理虚拟地址通过备用公共 DNS 获取模型，公网 IP 固定且令牌仅发往原域名",async t=>{
  syntheticDns(t)
  const token="fixture-only-model-discovery-token",lookups=[]
  const dnsCalls=t.mock.method(globalThis,"fetch",async(url,options)=>{
    lookups.push({url:String(url),signal:options.signal})
    assert.equal(options.redirect,"error")
    assert.equal(options.credentials,"omit")
    assert.equal(String(url).includes(token),false)
    assert.equal(new URL(url).searchParams.get("name"),name)
    if(new URL(url).hostname==="dns.google")throw Error("DNS provider unavailable")
    const answer=record()
    answer.Question={name:name+".",type:1}
    return response(answer)
  })
  t.mock.method(https,"request",(options,receive)=>{
    assert.equal(options.host,"93.184.216.34")
    assert.equal(options.servername,name)
    assert.equal(options.headers.Host,name)
    assert.equal(options.rejectUnauthorized,true)
    assert.equal(options.headers.Authorization,"Bearer "+token)
    assert.equal(options.path,"/v1/models")
    const request=new EventEmitter()
    request.end=()=>queueMicrotask(()=>{
      const reply=new EventEmitter()
      reply.statusCode=200
      reply.destroy=()=>{}
      receive(reply)
      reply.emit("data",Buffer.from(JSON.stringify({data:[{id:"gpt-catalog-test"}]})))
      reply.emit("end")
    })
    return request
  })
  const result=await discoverModels("https://"+name+"/v1","openai",token,AbortSignal.timeout(1500))
  assert.deepEqual(result.models,["gpt-catalog-test"])
  assert.equal(dnsCalls.mock.callCount(),2)
  assert.ok(lookups.every(item=>item.signal.aborted))
})

test("公共 DNS 必须核对问题与 CNAME 链，并拒绝内网、混合和非法答案",async t=>{
  for(const answer of [record("127.0.0.1"),record("198.19.1.8"),record("10.0.0.8"),
    {...record(),Question:[{name:"unrelated.com",type:1}]},
    {...record(),Question:[{name,type:28}]},
    {...record(),Answer:[...record().Answer,{name,type:1,data:"192.168.0.1"}]},
    {...record(),Answer:[{name:"unrelated.com",type:1,data:"93.184.216.34"}]},
    {...record(),Status:3},null]){
    await t.test(JSON.stringify(answer),async t=>{
      syntheticDns(t)
      t.mock.method(globalThis,"fetch",async()=>response(answer))
      await assert.rejects(publicHost(name,AbortSignal.timeout(1500)),error=>error.statusCode===422)
    })
  }
  await t.test("有效别名链",async t=>{
    syntheticDns(t)
    t.mock.method(globalThis,"fetch",async()=>response({...record(),Answer:[
      {name,type:5,data:"edge.catalog-vendor.com."},
      {name:"edge.catalog-vendor.com.",type:1,data:"93.184.216.34"}
    ]}))
    assert.equal((await publicHost(name,AbortSignal.timeout(1500))).host,"93.184.216.34")
  })
})

test("解析失败不缓存，重试能恢复，调用方取消会取消所有公共解析",async t=>{
  syntheticDns(t)
  let available=false
  t.mock.method(globalThis,"fetch",async()=>{
    if(!available)throw Error("temporary network failure")
    return response(record())
  })
  await assert.rejects(publicHost(name,AbortSignal.timeout(1500)),error=>error.statusCode===422)
  available=true
  assert.equal((await publicHost(name,AbortSignal.timeout(1500))).host,"93.184.216.34")
  const controller=new AbortController(),signals=[]
  let started
  const ready=new Promise(resolve=>{started=resolve})
  t.mock.method(globalThis,"fetch",(url,{signal})=>new Promise((resolve,reject)=>{
    signals.push(signal)
    if(signals.length===2)started()
    signal.addEventListener("abort",()=>reject(signal.reason),{once:true})
  }))
  const pending=publicHost(name,controller.signal)
  const rejected=assert.rejects(pending,error=>error.name==="AbortError")
  await ready
  controller.abort()
  await rejected
  assert.equal(signals.length,2)
  assert.ok(signals.every(signal=>signal.aborted))
})

test("私网、保留测试域名和禁用回退均不会请求公共 DNS 或发出模型请求",async t=>{
  syntheticDns(t)
  const external=t.mock.method(globalThis,"fetch",()=>assert.fail("blocked host must not leave this process"))
  await assert.rejects(publicHost("unresolved.example",AbortSignal.timeout(1500)),error=>error.statusCode===422)
  process.env.RS_PUBLIC_DNS="0"
  await assert.rejects(publicHost(name,AbortSignal.timeout(1500)),error=>error.statusCode===422)
  t.mock.method(dns,"lookup",async()=>({address:"10.0.0.8",family:4}))
  syncBuiltinESMExports()
  await assert.rejects(publicHost(name,AbortSignal.timeout(1500)),error=>error.statusCode===400)
  assert.equal(external.mock.callCount(),0)
})
