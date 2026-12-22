import test from "node:test"
import assert from "node:assert/strict"
import {randomBytes} from "node:crypto"
import {existsSync,mkdirSync,mkdtempSync,readFileSync,rmSync,unlinkSync} from "node:fs"
import {join,resolve} from "node:path"
import {createRuntime} from "../server/install.ts"
import {installationFile,installedEnvironment,saveInstallation} from "../server/install-config.ts"
import {browser} from "./support.mjs"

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
test("custom MySQL credentials are encrypted, existing deployment secrets remain external",t=>{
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
  assert.equal(installedEnvironment({...env,MYSQL_SOCKET:"/run/db.sock"}).MYSQL_SOCKET,"/run/db.sock")
})
async function installer(app){
  const url=await app.listen({host:"127.0.0.1",port:0})
  const endpoint=url+"/api/v1/install"
  const response=await fetch(endpoint)
  const state=await response.json()
  const cookie=response.headers.getSetCookie().map(s=>s.split(";")[0]).join("; ")
  const post=(path,body,extra={})=>fetch(endpoint+"/"+path,{method:"POST",
    headers:{"Content-Type":"application/json","csrf-token":state.csrf,cookie,origin:url,...extra},body:JSON.stringify(body)})
  return {url,state,post}
}
test("first run gates business routes, verifies storage and creates exactly one persistent owner",async t=>{
  const env=fixture(t)
  const app=await start(env)
  const login={login:"QaRoot",password:random()}
  try{
    const {url,state,post}=await installer(app)
    assert.equal(state.needsCode,false)
    assert.equal(state.configured,false)
    assert.equal(existsSync(env.SQLITE_PATH),false)
    assert.deepEqual(await (await fetch(url+"/healthz")).json(),{ok:true,setupRequired:true})
    for(const path of ["/api/v1/catalog","/api/v1/session","/api/v1/session/setup","/api/v1/account/register"]){
      const result=await fetch(url+path,{method:path.endsWith("setup")||path.endsWith("register")?"POST":"GET"})
      assert.equal(result.status,503,path)
    }
    const choice={driver:"sqlite"}
    assert.equal((await post("database",{choice},{"csrf-token":"invalid"})).status,403)
    assert.equal((await post("database",{choice},{origin:"https://other.example"})).status,403)
    assert.equal((await post("finish",{...login,ticket:"a".repeat(48)})).status,403)
    const unavailable={driver:"mysql",connection:{host:"127.0.0.1",port:1,user:"qa",database:"qa",password:random()}}
    const failure=await post("database",{choice:unavailable})
    assert.equal(failure.status,400)
    assert.equal((await failure.text()).includes(unavailable.connection.password),false)
    assert.equal(existsSync(installationFile(env)),false)
    const result=await post("database",{choice})
    assert.equal(result.status,200)
    const {ticket}=await result.json()
    const other=await fetch(url+"/api/v1/install")
    const cookie=other.headers.getSetCookie().map(s=>s.split(";")[0]).join("; ")
    assert.equal((await post("finish",{...login,ticket},{cookie,"csrf-token":(await other.json()).csrf})).status,403)
    assert.equal((await post("finish",{login:login.login,password:"short",ticket})).status,400)
    assert.equal((await fetch(url+"/api/v1/catalog")).status,503)
    const finishes=await Promise.all([post("finish",{...login,ticket}),post("finish",{...login,ticket})])
    assert.deepEqual(finishes.map(r=>r.status).sort(),[200,409])
    assert.equal((await fetch(url+"/api/v1/install")).status,404)
    assert.equal((await fetch(url+"/api/v1/catalog")).status,200)
    assert.equal((await (await fetch(url+"/api/v1/session")).json()).initialized,true)
    assert.deepEqual(JSON.parse(readFileSync(installationFile(env),"utf8")),choice)
  }finally{await app.close()}
  // Saved SQLite overrides the default MySQL engine in a fresh container.
  for(const restore of [true,false]){
    if(!restore)unlinkSync(installationFile(env))
    const restarted=await start(restore?{...env,DB_CLIENT:"mysql"}:env)
    try{
      const {state,request}=await browser(restarted)
      assert.equal(state.initialized,true)
      assert.equal((await request("session/login",login)).access.role,"owner")
      await request("session/setup",login,409)
    }finally{await restarted.close()}
  }
})
test("remote first run requires a setup code before testing database connections",async t=>{
  const env={...fixture(t),HOST:"0.0.0.0",PUBLIC_ORIGIN:"https://setup.example",TRUST_PROXY:"1"}
  await assert.rejects(start(env),/OPS_SETUP_CODE/)
  env.OPS_SETUP_CODE=random()
  const app=await start(env)
  try{
    const res=await app.inject({url:"/api/v1/install"})
    assert.equal(res.json().needsCode,true)
    const headers={origin:env.PUBLIC_ORIGIN,"csrf-token":res.json().csrf,cookie:res.cookies.map(c=>c.name+"="+c.value).join("; ")}
    const attempt=code=>app.inject({method:"POST",url:"/api/v1/install/database",headers,payload:{choice:{driver:"sqlite"},code}})
    assert.equal((await attempt(random())).statusCode,403)
    assert.equal(existsSync(env.SQLITE_PATH),false)
    assert.equal((await attempt(env.OPS_SETUP_CODE)).statusCode,200)
  }finally{await app.close()}
})
