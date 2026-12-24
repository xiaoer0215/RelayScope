import test from "node:test"
import assert from "node:assert/strict"
import {randomBytes} from "node:crypto"
import {existsSync,mkdirSync,mkdtempSync,readFileSync,rmSync,unlinkSync,writeFileSync} from "node:fs"
import {join,resolve} from "node:path"
import {createRuntime} from "../server/install.ts"
import {createApp} from "../server/app.ts"
import {installationFile,installedEnvironment,saveInstallation} from "../server/install-config.ts"
import {browser} from "./support.mjs"
import {setupBrowser} from "./install-browser.mjs"

const random=()=>randomBytes(32).toString("hex")
function fixture(t){
  const base=resolve(".runtime")
  mkdirSync(base,{recursive:true})
  const dir=mkdtempSync(join(base,"test-install-"))
  const env={SQLITE_PATH:join(dir,"test.db"),SESSION_SECRET:random(),AUTH_KEY:random(),COMPANY_KEY:random(),SUPPLIER_KEY:random()}
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  return env
}
const start=env=>createRuntime({env,worker:false,staticFiles:false})

test("custom MySQL credentials are encrypted and installation metadata is durable",t=>{
  const env=fixture(t)
  const connection={host:"db.example",port:3307,user:"application",database:"relayscope",password:random()}
  saveInstallation(env,{driver:"mysql",connection})
  const file=installationFile(env)
  assert.equal(readFileSync(file,"utf8").includes(connection.password),false)
  const selected=installedEnvironment({...env,MYSQL_SOCKET:"/run/db.sock",MYSQL_PASSWORD_FILE:"unused"})
  assert.equal(selected.MYSQL_SOCKET,undefined)
  assert.equal(selected.MYSQL_PASSWORD_FILE,undefined)
  assert.equal(selected.MYSQL_PASSWORD,connection.password)
  assert.equal(selected.MYSQL_PORT,"3307")
  assert.throws(()=>installedEnvironment({...env,AUTH_KEY:random()}),/安装配置/)
  assert.throws(()=>saveInstallation(env,{driver:"sqlite"}),{code:"EEXIST"})
  assert.equal(installedEnvironment(env).DB_CLIENT,"mysql")
  unlinkSync(file)
  saveInstallation(env,{driver:"mysql"})
  assert.deepEqual(JSON.parse(readFileSync(file,"utf8")),{driver:"mysql"})
})

async function installationSession(url){
  const endpoint=url+"/api/v1/install"
  const response=await fetch(endpoint)
  const state=await response.json()
  const cookie=response.headers.getSetCookie().map(s=>s.split(";")[0]).join("; ")
  const post=(path,body,extra={})=>fetch(endpoint+"/"+path,{method:"POST",headers:{"Content-Type":"application/json","csrf-token":state.csrf,cookie,origin:url,...extra},body:JSON.stringify(body)})
  return {url,state,post,cookie,response}
}
async function installer(app){
  return installationSession(await app.listen({host:"127.0.0.1",port:0}))
}

test("首次安装隔离同一主机的不同端口，刷新、丢失会话后只重试一次数据库检查",async t=>{
  const env=fixture(t)
  const first=await start(env),second=await start(fixture(t))
  try{
    const address=await first.listen({host:"127.0.0.1",port:0})
    const {client,cookies,calls}=setupBrowser(address)
    let current=await client.status()
    assert.equal(current.requiresHttps,false)
    assert.equal(cookies.size,1)
    const secondary=setupBrowser(await second.listen({host:"127.0.0.1",port:0}),{cookies})
    await secondary.client.status()
    assert.equal(cookies.size,2)
    const refresh=session=>{current=session}
    await client.check(current,"sqlite",refresh)
    assert.deepEqual(calls,[["install",200],["database",200]])
    current=await client.status()
    const original=current.csrf
    cookies.clear()
    const checked=await client.check(current,"sqlite",refresh)
    assert.notEqual(current.csrf,original)
    assert.deepEqual(calls.slice(-4),[["install",200],["database",403],["install",200],["database",200]])
    const owner={login:"QaRoot",password:random(),mode:"live"}
    cookies.clear()
    await assert.rejects(client.finish(current,{...owner,ticket:checked.ticket}),{status:403,code:"INSTALL_SESSION_INVALID",recheck:true})
    assert.equal(calls.filter(([name])=>name==="finish").length,1)
    assert.equal(existsSync(installationFile(env)),false)
    const renewed=await client.check(current,"sqlite",refresh)
    await assert.rejects(client.finish(current,{...owner,ticket:checked.ticket}),{status:403,code:"INSTALL_CHECK_EXPIRED",recheck:true})
    assert.deepEqual(await client.finish(current,{...owner,ticket:renewed.ticket}),{ok:true})
    assert.equal(cookies.size,0)
    assert.deepEqual((await (await fetch(address+"/api/v1/session")).json()).initialized,true)
  }finally{await Promise.all([first.close(),second.close()])}
})

test("可信 HTTPS 反向代理可恢复安装会话，错误协议、被禁 Cookie 和不匹配管理员不会被反复提交",async t=>{
  const origin="https://setup.example",ip="198.51.100.11"
  const env={...fixture(t),HOST:"0.0.0.0",PUBLIC_ORIGIN:origin,TRUST_PROXY:"1",SETUP_ADMIN_IP:ip}
  const app=await start(env)
  try{
    const address=await app.listen({host:"127.0.0.1",port:0})
    const forwarded={"x-forwarded-for":ip,"x-forwarded-host":"setup.example","x-forwarded-proto":"https"}
    const insecure=setupBrowser(address,{origin:"http://setup.example",forwarded})
    await assert.rejects(insecure.client.status(),/HTTPS/)
    assert.equal(insecure.cookies.size,0)
    assert.deepEqual(insecure.calls,[["install",200]])
    const rejected=setupBrowser(address,{origin,forwarded:{...forwarded,"x-forwarded-proto":"http"}})
    await assert.rejects(rejected.client.status(),/HTTPS/)
    assert.equal(rejected.cookies.size,0)
    const blocked=setupBrowser(address,{origin,forwarded,block:true})
    await assert.rejects(blocked.client.check(await blocked.client.status(),"sqlite",()=>{}),{status:403,code:"INSTALL_SESSION_INVALID"})
    assert.deepEqual(blocked.calls,[["install",200],["database",403],["install",200],["database",403]])
    assert.equal(existsSync(env.SQLITE_PATH),false)
    const {client,calls,cookies}=setupBrowser(address,{origin,forwarded})
    const session=await client.status()
    forwarded["x-forwarded-for"]="198.51.100.12"
    await assert.rejects(client.check(session,"sqlite",()=>assert.fail("must not refresh on access denial")),{status:403,recheck:false})
    assert.deepEqual(calls,[["install",200],["database",403]])
    forwarded["x-forwarded-for"]=ip
    let current=session
    const salt=[...cookies.keys()][0]
    cookies.set(salt,"invalid-signature")
    const {ticket}=await client.check(session,"sqlite",next=>{current=next})
    assert.deepEqual(calls.slice(-3),[["database",403],["install",200],["database",200]])
    const owner={login:"QaProxy",password:random(),mode:"live",ticket}
    assert.deepEqual(await client.finish(current,owner),{ok:true})
    assert.equal(cookies.size,0)
    assert.equal((await fetch(address+"/api/v1/install")).status,404)
  }finally{await app.close()}
})

test("first run checks SQLite, keeps the four-step ticket and creates one persistent owner",async t=>{
  const env=fixture(t)
  const app=await start(env)
  const login={login:"QaRoot",password:random(),mode:"live"}
  try{
    const {url,state,post}=await installer(app)
    assert.equal(state.driver,"sqlite")
    assert.deepEqual(state.available,["sqlite"])
    assert.equal(state.redis,false)
    assert.equal(state.defaultMode,"live")
    assert.equal(state.needsCode,undefined)
    assert.equal(existsSync(env.SQLITE_PATH),false)
    assert.deepEqual(await (await fetch(url+"/healthz")).json(),{ok:true,setupRequired:true})
    for(const path of ["catalog","session","session/setup","account/register"]){
      const result=await fetch(url+"/api/v1/"+path,{method:path.endsWith("setup")||path.endsWith("register")?"POST":"GET"})
      assert.equal(result.status,503,path+" must be unavailable before installation")
    }
    assert.equal((await post("database",{driver:"sqlite"},{"csrf-token":"invalid"})).status,403)
    assert.equal((await post("database",{driver:"sqlite"},{origin:"https://other.example"})).status,403)
    assert.equal((await post("finish",{...login,ticket:"a".repeat(48)})).status,403)
    const result=await post("database",{driver:"sqlite"})
    assert.equal(result.status,200)
    const {ticket}=await result.json()
    assert.match(ticket,/^[a-f0-9]{48}$/)
    assert.equal((await post("finish",{...login,ticket,password:"short"})).status,400)
    const finishes=await Promise.all([post("finish",{...login,ticket}),post("finish",{...login,ticket})])
    assert.deepEqual(finishes.map(r=>r.status).sort(),[200,409])
    assert.equal((await fetch(url+"/api/v1/install")).status,404)
    assert.equal((await fetch(url+"/api/v1/catalog")).status,200)
    assert.equal((await (await fetch(url+"/api/v1/session")).json()).initialized,true)
    assert.deepEqual(JSON.parse(readFileSync(installationFile(env),"utf8")),{driver:"sqlite",mode:"live"})
  }finally{await app.close()}
  const restarted=await start({...env,DB_CLIENT:"mysql"})
  try{
    const {state,request}=await browser(restarted)
    assert.equal(state.initialized,true)
    assert.equal((await request("session/login",{login:login.login,password:login.password})).access.role,"owner")
    await request("session/setup",{login:login.login,password:login.password},409)
    assert.equal((await restarted.inject({url:"/api/v1/install"})).statusCode,404)
  }finally{await restarted.close()}
})

test("database checks reject unsupported input and invalidate the previous ticket after failure",async t=>{
  const env=fixture(t)
  const app=await start(env)
  try{
    const {post}=await installer(app)
    const body={login:"QaRoot",password:random(),mode:"live",ticket:"a".repeat(48)}
    assert.equal((await post("finish",body)).status,403)
    assert.equal((await post("database",{driver:"sqlite",code:"unused"})).status,400)
    assert.equal((await post("database",{driver:"sqlite",connection:{user:"root",password:"ignored"}})).status,400)
    const {ticket}=await (await post("database",{driver:"sqlite"})).json()
    assert.equal((await post("database",{driver:"mysql"})).status,400)
    const rejected=await post("finish",{...body,ticket})
    assert.equal(rejected.status,403)
    assert.match((await rejected.json()).error,/测试数据库/)
    assert.equal(existsSync(installationFile(env)),false)
    assert.equal((await app.inject({url:"/healthz"})).json().setupRequired,true)
  }finally{await app.close()}
})

test("installation tickets belong to one session and newer successful checks replace older tickets",async t=>{
  const env=fixture(t)
  const app=await start(env)
  try{
    const first=await installer(app)
    const second=await installationSession(first.url)
    const owner={login:"QaRoot",password:random(),mode:"live"}
    const {ticket}=await (await first.post("database",{driver:"sqlite"})).json()
    assert.equal((await second.post("finish",{...owner,ticket})).status,403)
    const {ticket:newTicket}=await (await first.post("database",{driver:"sqlite"})).json()
    assert.notEqual(newTicket,ticket)
    assert.equal((await first.post("finish",{...owner,ticket})).status,403)
    assert.equal((await first.post("finish",{...owner,ticket:newTicket,code:"not-needed"})).status,400)
    assert.equal(existsSync(installationFile(env)),false)
  }finally{await app.close()}
})

test("expired database proof requires a fresh successful check",async t=>{
  const env=fixture(t)
  const app=await start(env)
  try{
    const {post}=await installer(app)
    const {ticket}=await (await post("database",{driver:"sqlite"})).json()
    const now=Date.now()
    t.mock.method(Date,"now",()=>now+15*60000+1)
    const expired=await post("finish",{login:"QaRoot",password:random(),mode:"live",ticket})
    assert.equal(expired.status,403)
    assert.match((await expired.json()).error,/测试数据库/)
    assert.equal(existsSync(installationFile(env)),false)
    t.mock.restoreAll()
    const {ticket:renewed}=await (await post("database",{driver:"sqlite"})).json()
    assert.notEqual(ticket,renewed)
  }finally{await app.close()}
})

test("existing demo data retains its mode during initialization and after restart",async t=>{
  const env=fixture(t)
  const prepared=await createApp({env:{...env,DATA_MODE:"demo"},worker:false,staticFiles:false})
  await prepared.app.close()
  const app=await start(env)
  const owner={login:"QaDemoRoot",password:random()}
  try{
    const {url,state,post}=await installer(app)
    assert.equal(state.defaultMode,"live")
    const result=await post("database",{driver:"sqlite"})
    assert.equal(result.status,200)
    const {ticket,mode}=await result.json()
    assert.equal(mode,"demo")
    assert.equal((await post("finish",{...owner,ticket,mode:"live"})).status,403)
    assert.equal((await post("finish",{...owner,ticket,mode:"demo"})).status,200)
    assert.equal((await (await fetch(url+"/api/v1/catalog")).json()).mode,"demo")
    assert.deepEqual(JSON.parse(readFileSync(installationFile(env),"utf8")),{driver:"sqlite",mode:"demo"})
  }finally{await app.close()}
  const restarted=await start({...env,DATA_MODE:"live"})
  try{
    const {state,request}=await browser(restarted)
    assert.equal(state.initialized,true)
    assert.equal((await request("catalog")).mode,"demo")
    assert.equal((await request("session/login",owner)).access.role,"owner")
  }finally{await restarted.close()}
})

test("corrupt or missing initialized SQLite data fails closed instead of exposing first-run setup",async t=>{
  const env=fixture(t)
  const corrupt=Buffer.from("This is deliberately not a SQLite database.")
  writeFileSync(env.SQLITE_PATH,corrupt)
  await assert.rejects(start(env),/database|数据库/i)
  assert.deepEqual(readFileSync(env.SQLITE_PATH),corrupt)
  assert.equal(existsSync(installationFile(env)),false)
  unlinkSync(env.SQLITE_PATH)
  saveInstallation(env,{driver:"sqlite",mode:"live"})
  await assert.rejects(start(env),/恢复原数据库/)
})

test("loopback installation rejects nonlocal hosts, remote peers, forwarded headers and cross-site posts",async t=>{
  const env=fixture(t)
  const app=await start(env)
  try{
    const {post}=await installer(app)
    for(const [remoteAddress,headers] of [
      ["198.51.100.11",{host:"localhost"}],
      ["127.0.0.1",{host:"unrelated.example"}],
      ["127.0.0.1",{host:"localhost",forwarded:"for=198.51.100.11"}],
      ["127.0.0.1",{host:"localhost","x-forwarded-for":"127.0.0.1"}],
      ["127.0.0.1",{host:"localhost","x-forwarded-host":"localhost"}],
      ["127.0.0.1",{host:"localhost","x-forwarded-proto":"https"}],
      ["127.0.0.1",{host:"localhost","x-real-ip":"127.0.0.1"}],
    ]){
      const result=await app.inject({url:"/api/v1/install",remoteAddress,headers})
      assert.equal(result.statusCode,403,JSON.stringify({remoteAddress,headers}))
      assert.equal(result.json().csrf,undefined)
    }
    assert.equal((await post("database",{driver:"sqlite"},{origin:"https://unrelated.example"})).status,403)
    assert.equal(existsSync(env.SQLITE_PATH),false)
  }finally{await app.close()}
})

test("loopback-published containers require the configured host and reject proxy headers",async t=>{
  const env={...fixture(t),HOST:"0.0.0.0",PUBLIC_ORIGIN:"http://127.0.0.1:18878",TRUST_PROXY:"0",RS_LOOPBACK_PUBLISH:"1"}
  const app=await start(env)
  const remoteAddress="172.18.0.1",host="127.0.0.1:18878"
  try{
    const allowed=await app.inject({url:"/api/v1/install",remoteAddress,headers:{host}})
    assert.equal(allowed.statusCode,200)
    assert.equal(allowed.json().needsCode,undefined)
    const headers={host,origin:env.PUBLIC_ORIGIN,"csrf-token":allowed.json().csrf,
      cookie:allowed.cookies.map(c=>c.name+"="+c.value).join("; ")}
    const checked=await app.inject({method:"POST",url:"/api/v1/install/database",remoteAddress,headers,payload:{driver:"sqlite"}})
    assert.equal(checked.statusCode,200)
    assert.match(checked.json().ticket,/^[a-f0-9]{48}$/)
    for(const variation of [
      {host:"127.0.0.1:18879"},{host:"localhost:18878"},{host:"unrelated.example"},
      {forwarded:"for=127.0.0.1"},{"x-forwarded-for":"127.0.0.1"},
      {"x-forwarded-host":host},{"x-forwarded-proto":"http"},{"x-real-ip":"127.0.0.1"},
    ]){
      const denied=await app.inject({url:"/api/v1/install",remoteAddress,headers:{host,...variation}})
      assert.equal(denied.statusCode,403,JSON.stringify(variation))
      assert.equal(denied.json().csrf,undefined)
    }
    const crossed=await app.inject({method:"POST",url:"/api/v1/install/database",remoteAddress,
      headers:{...headers,origin:"https://unrelated.example"},payload:{driver:"sqlite"}})
    assert.equal(crossed.statusCode,403)
  }finally{await app.close()}
})

test("remote first run uses the configured administrator IP and does not ask for an installation code",async t=>{
  const env={...fixture(t),HOST:"0.0.0.0",PUBLIC_ORIGIN:"https://setup.example",TRUST_PROXY:"1",SETUP_ADMIN_IP:"198.51.100.10"}
  const app=await start(env)
  try{
    const res=await app.inject({url:"/api/v1/install",headers:{"x-forwarded-for":"198.51.100.10","x-forwarded-proto":"https","host":"setup.example"}})
    assert.equal(res.statusCode,200)
    assert.equal(res.json().needsCode,undefined)
    assert.equal(res.cookies.length,1)
    assert.match(res.cookies[0].name,/^rs_install_/)
    assert.equal(res.cookies[0].secure,true)
    assert.equal(res.cookies[0].httpOnly,true)
    assert.equal(res.cookies[0].sameSite,"Strict")
    assert.equal(res.cookies[0].path,"/api/v1/install")
    const headers={origin:env.PUBLIC_ORIGIN,"csrf-token":res.json().csrf,cookie:res.cookies.map(c=>c.name+"="+c.value).join("; "),"x-forwarded-for":"198.51.100.10","x-forwarded-proto":"https","host":"setup.example"}
    const selected=await app.inject({method:"POST",url:"/api/v1/install/database",headers,payload:{driver:"sqlite"}})
    assert.equal(selected.statusCode,200)
    for(const variation of [
      {"x-forwarded-for":"198.51.100.11"},
      {"x-forwarded-proto":"http"},
      {host:"unrelated.example"},
    ]){
      const denied=await app.inject({url:"/api/v1/install",headers:{...headers,...variation}})
      assert.equal(denied.statusCode,403)
    }
    assert.equal((await app.inject({method:"POST",url:"/api/v1/install/database",headers:{...headers,origin:"https://unrelated.example"},payload:{driver:"sqlite"}})).statusCode,403)
  }finally{await app.close()}
})
