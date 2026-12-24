import test from "node:test"
import assert from "node:assert/strict"
import {randomBytes} from "node:crypto"
import {existsSync,mkdirSync,mkdtempSync,readFileSync,rmSync} from "node:fs"
import {join,resolve} from "node:path"
import Fastify from "fastify"
import limiter from "@fastify/rate-limit"
import {createRuntime} from "../server/install.ts"
import {openDatabase} from "../server/database.ts"
import {installationFile} from "../server/install-config.ts"
import {openRateStore} from "../server/rate-store.ts"
import {browser} from "./support.mjs"
import {setupBrowser} from "./install-browser.mjs"

const enabled=process.env.RS_INSTALL_MANAGED_TEST==="1"
const random=()=>randomBytes(32).toString("hex")

function managedEnvironment(t,suffix=""){
  const database=process.env.MYSQL_DATABASE
  assert.match(database??"",/^rs_install_qa_[a-z0-9_]{2,30}$/,"Use a fresh, isolated rs_install_qa_* database")
  assert.ok(process.env.MYSQL_HOST||process.env.MYSQL_SOCKET,"Set the isolated MySQL endpoint explicitly")
  assert.ok(process.env.MYSQL_USER,"Set the isolated MySQL account explicitly")
  assert.ok(process.env.REDIS_URL||process.env.REDIS_SOCKET,"Set the isolated Redis endpoint explicitly")
  const base=resolve(".runtime")
  mkdirSync(base,{recursive:true})
  const directory=mkdtempSync(join(base,"test-managed-install-"))
  t.after(()=>rmSync(directory,{recursive:true,force:true}))
  return {
    DB_CLIENT:"mysql",MYSQL_SOCKET:process.env.MYSQL_SOCKET,MYSQL_HOST:process.env.MYSQL_HOST??"localhost",MYSQL_PORT:process.env.MYSQL_PORT,
    MYSQL_USER:process.env.MYSQL_USER,MYSQL_PASSWORD:process.env.MYSQL_PASSWORD,
    MYSQL_CA_FILE:process.env.MYSQL_CA_FILE,MYSQL_VERIFY_IDENTITY:process.env.MYSQL_VERIFY_IDENTITY,
    MYSQL_PASSWORD_FILE:process.env.MYSQL_PASSWORD_FILE,MYSQL_DATABASE:database+suffix,
    REDIS_URL:process.env.REDIS_URL,REDIS_SOCKET:process.env.REDIS_SOCKET,
    SQLITE_PATH:join(directory,"test.db"),SESSION_SECRET:random(),AUTH_KEY:random(),
    COMPANY_KEY:random(),SUPPLIER_KEY:random(),PROBE_WORKER:"0",DIRECTORY_WEB_CHECKS:"0"
  }
}

async function session(app){
  const url=await app.listen({host:"127.0.0.1",port:0})
  const response=await fetch(url+"/api/v1/install")
  assert.equal(response.status,200)
  const state=await response.json()
  const cookie=response.headers.getSetCookie().map(value=>value.split(";")[0]).join("; ")
  const post=(path,payload)=>fetch(url+"/api/v1/install/"+path,{method:"POST",
    headers:{"Content-Type":"application/json","csrf-token":state.csrf,cookie,origin:url},body:JSON.stringify(payload)})
  return {url,state,post}
}

test("managed MySQL installation checks read/write access, creates one owner and remains locked after restart",{skip:!enabled},async t=>{
  const env=managedEnvironment(t)
  const connection=await openDatabase(env)
  assert.deepEqual(await connection.rows("SHOW TABLES"),[],"The integration database must be new and empty")
  await connection.close()
  const origin="https://setup.example",ip="198.51.100.8"
  const app=await createRuntime({env:{...env,HOST:"0.0.0.0",PUBLIC_ORIGIN:origin,TRUST_PROXY:"1",SETUP_ADMIN_IP:ip},worker:false,staticFiles:false})
  const owner={login:"QaManagedRoot",password:random(),mode:"live"}
  try{
    const url=await app.listen({host:"127.0.0.1",port:0})
    const {client,cookies,calls}=setupBrowser(url,{origin,forwarded:{"x-forwarded-host":"setup.example","x-forwarded-proto":"https","x-forwarded-for":ip}})
    let state=await client.status()
    assert.equal(state.driver,"mysql")
    assert.deepEqual(state.available,["sqlite","mysql"])
    assert.equal(state.redis,true)
    assert.equal(state.needsCode,undefined)
    assert.equal(state.requiresHttps,true)
    cookies.clear()
    const {ticket,driver,redis}=await client.check(state,"mysql",next=>{state=next})
    assert.deepEqual(calls,[["install",200],["database",403],["install",200],["database",200]])
    assert.equal(driver,"mysql")
    assert.equal(redis,true)
    assert.match(ticket,/^[a-f0-9]{48}$/)
    const checkedDb=await openDatabase(env)
    assert.deepEqual(await checkedDb.rows("SHOW TABLES"),[],"The connection check must not create the application schema")
    await checkedDb.close()
    assert.deepEqual(await client.finish(state,{...owner,ticket}),{ok:true})
    assert.equal(cookies.size,0)
    assert.deepEqual(calls.at(-1),["finish",200])
    assert.equal((await fetch(url+"/api/v1/install")).status,404)
    assert.equal((await fetch(url+"/api/v1/catalog")).status,200)
    assert.deepEqual(JSON.parse(readFileSync(installationFile(env),"utf8")),{driver:"mysql",mode:"live"})
    const verifiedDb=await openDatabase(env)
    assert.equal((await verifiedDb.rows("SELECT COUNT(*) AS n FROM operators"))[0].n,1)
    await verifiedDb.close()
    assert.equal(existsSync(env.SQLITE_PATH),false,"MySQL must not initialize an unused SQLite database")
  }finally{await app.close()}
  const restarted=await createRuntime({env:{...env,DB_CLIENT:"sqlite"},worker:false,staticFiles:false})
  try{
    const {state,request}=await browser(restarted)
    assert.equal(state.initialized,true)
    assert.equal((await request("session/login",{login:owner.login,password:owner.password})).access.role,"owner")
    assert.equal((await restarted.inject({url:"/api/v1/install"})).statusCode,404)
    await request("session/setup",{login:owner.login,password:owner.password},409)
  }finally{await restarted.close()}
})

test("managed installation refuses unavailable Redis while local SQLite ignores Redis configuration",{skip:!enabled},async t=>{
  const env={...managedEnvironment(t,"_failure"),REDIS_SOCKET:"/qa/no-such-redis.sock",REDIS_URL:undefined}
  const app=await createRuntime({env,worker:false,staticFiles:false})
  try{
    const {post}=await session(app)
    const result=await post("database",{driver:"mysql"})
    assert.equal(result.status,503)
    assert.match((await result.json()).error,/Redis/)
    assert.equal((await post("finish",{ticket:"a".repeat(48),login:"QaManagedRoot",password:random(),mode:"live"})).status,403)
    assert.equal(existsSync(installationFile(env)),false)
  }finally{await app.close()}
  assert.equal(await openRateStore({...env,DB_CLIENT:"sqlite"}),undefined)
  const local=await createRuntime({env:{...env,DB_CLIENT:"sqlite"},worker:false,staticFiles:false})
  try{
    const {state,post}=await session(local)
    assert.equal(state.redis,false)
    assert.equal((await post("database",{driver:"sqlite"})).status,200)
  }finally{await local.close()}
})

test("Fastify instances share real Redis rate-limit counters",{skip:!enabled},async t=>{
  const env=managedEnvironment(t)
  const stores=await Promise.all([openRateStore(env),openRateStore(env)])
  assert.equal(await stores[0].ping(),"PONG")
  const namespace="relayscope:install-qa:"+random()+":"
  const apps=[]
  try{
    for(const redis of stores){
      const app=Fastify()
      apps.push(app)
      await app.register(limiter,{max:2,timeWindow:60000,redis,nameSpace:namespace})
      app.get("/probe",async()=>({ok:true}))
      await app.ready()
    }
    const first=await apps[0].inject({url:"/probe"})
    const second=await apps[1].inject({url:"/probe"})
    assert.equal(first.statusCode,200)
    assert.equal(Number(first.headers["x-ratelimit-remaining"]),1)
    assert.equal(second.statusCode,200)
    assert.equal(Number(second.headers["x-ratelimit-remaining"]),0)
    assert.equal((await apps[0].inject({url:"/probe"})).statusCode,429)
    assert.equal((await apps[1].inject({url:"/probe"})).statusCode,429)
  }finally{
    await Promise.all(apps.map(app=>app.close()))
    const keys=await stores[0].keys(namespace+"*")
    if(keys.length)await stores[0].del(...keys)
    for(const redis of stores)redis.disconnect()
  }
})
