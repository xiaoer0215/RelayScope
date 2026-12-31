import test from "node:test"
import assert from "node:assert/strict"
import {EventEmitter,once} from "node:events"
import {syncBuiltinESMExports} from "node:module"
import {randomUUID} from "node:crypto"
import {tmpdir} from "node:os"
import {join} from "node:path"
import dns from "node:dns/promises"
import https from "node:https"
import {createServer} from "node:http"
import {admin,browser,instance,member} from "./support.mjs"
import {applicationRepository,appVersion} from "../src/version.ts"

const path="ops/updates"
const target={version:"99.1.0",commit:"8".repeat(40)}
const fixtureSocket=()=>process.platform==="win32"?"\\\\.\\pipe\\rs-updates-"+randomUUID():join(tmpdir(),"rs-"+randomUUID()+".sock")
function releases(t){
  const state={
    info:{tag_name:"v"+target.version,draft:false,prerelease:false,published_at:"2026-12-01T03:02:01Z"},
    ref:{object:{type:"commit",sha:target.commit}},
    requests:[]
  }
  t.mock.method(dns,"lookup",async()=>({address:"93.184.216.34",family:4}))
  t.mock.method(https,"request",(options,receive)=>{
    state.requests.push(options)
    const request=new EventEmitter()
    request.end=()=>{
      const response=new EventEmitter()
      response.statusCode=200
      response.destroy=()=>response.emit("close")
      receive(response)
      const result=options.path.endsWith("/releases/latest")?state.info:
        options.path.includes("/git/tags/")?{object:{type:"commit",sha:target.commit}}:state.ref
      response.emit("data",Buffer.from(JSON.stringify(result)))
      response.emit("end")
    }
    return request
  })
  syncBuiltinESMExports()
  t.after(()=>{t.mock.restoreAll();syncBuiltinESMExports()})
  return state
}

test("应用更新仅系统主可用，未接入宿主更新器时仍能检查正式版",async t=>{
  const {app}=await instance(t,"live","update_access")
  const owner=await admin(app)
  const visitor=await browser(app)
  const user=await member(app,"ReleaseManager")
  const id=(await user("account")).member.id
  await owner("ops/access",{id,role:"superadmin"})
  await user("account/operator",{})
  await visitor.request(path,undefined,401)
  await user(path,undefined,403)
  await user(path+"/check",{},403)
  await user(path+"/apply",target,403)
  await owner(path+"/check",{},403,{"csrf-token":""})
  await owner(path+"/apply",target,403,{"csrf-token":""})
  assert.deepEqual(await owner(path),{state:"offline"})
  const source=releases(t)
  await owner(path+"/apply",target,503)
  await owner(path+"/check",{repository:"other/untrusted"},400)
  assert.equal(source.requests.length,0)
  source.info.tag_name="v"+appVersion
  assert.equal((await owner(path+"/check",{})).newer,false)
  source.info.tag_name="v"+target.version
  source.ref.object={type:"tag",sha:"a".repeat(40)}
  assert.deepEqual(await owner(path+"/check",{}),{...target,newer:true,publishedAt:Date.parse(source.info.published_at)})
  assert.equal(source.requests.at(-1).path,"/repos/"+applicationRepository+"/git/tags/"+"a".repeat(40))
  assert.ok(source.requests.every(o=>o.servername==="api.github.com"&&o.path.startsWith("/repos/"+applicationRepository+"/")&&!o.headers.Authorization&&!o.headers.Cookie))
})

test("本地预览明确返回不支持 Ubuntu 在线更新的状态",async t=>{
  const {app}=await instance(t,"live","update_local_preview",{RS_DEV_PREVIEW:"1"})
  const owner=await admin(app)
  assert.deepEqual(await owner(path),{state:"local-preview"})
})

test("草稿、预发行、非正式版本号和无效标签不触发安装",async t=>{
  const {app}=await instance(t,"live","update_tags")
  const owner=await admin(app)
  const source=releases(t)
  const info=source.info
  for(const invalid of [{draft:true},{prerelease:true},{tag_name:"v1.2.3-beta"},{tag_name:"v01.02.3"}]){
    source.info={...info,...invalid}
    await owner(path+"/check",{},502)
  }
  source.info=info
  source.ref.object.type="tree"
  await owner(path+"/check",{},502)
})
test("安装时重新核对版本和提交，拒绝降级、过期选择和额外参数，明确显示服务离线",async t=>{
  const {app}=await instance(t,"live","update_stale",{RS_UPDATE_SOCKET:fixtureSocket()})
  const owner=await admin(app)
  const source=releases(t)
  assert.deepEqual(await owner(path),{state:"offline"})
  await owner(path+"/apply",{...target,command:"extra"},400)
  assert.equal(source.requests.length,0)
  await owner(path+"/apply",{...target,commit:"0".repeat(40)},409)
  source.info.tag_name="v"+appVersion
  await owner(path+"/apply",{...target,version:appVersion},409)
  source.info.tag_name="v"+target.version
  await owner(path+"/apply",target,503)
})
test("宿主服务仅接收已核对的版本和提交，操作有审计，同步拒绝并发和未获批准的版本",async t=>{
  const socket=fixtureSocket(),received=[]
  let replyApplication,notify
  const accepted=new Promise(resolve=>{notify=resolve})
  let code=202
  const host=createServer(async(req,res)=>{
    if(req.url==="/status"&&req.method==="GET"){res.end(JSON.stringify({state:"idle"}));return}
    let data=""
    for await(const chunk of req)data+=chunk
    received.push([req.method,req.url,JSON.parse(data)])
    res.statusCode=code
    if(code===202){
      replyApplication=()=>res.end(JSON.stringify({...target,state:"running"}))
      notify()
    }else res.end("{}")
  })
  host.listen(socket)
  await once(host,"listening")
  t.after(()=>host.close())
  const {app,db}=await instance(t,"live","update_apply",{RS_UPDATE_SOCKET:socket})
  const owner=await admin(app)
  releases(t)
  assert.deepEqual(await owner(path),{state:"idle"})
  const started=owner(path+"/apply",target)
  await Promise.race([accepted,started.then(()=>assert.fail("Missing host acknowledgement"))])
  try{await owner(path+"/apply",target,409)}finally{replyApplication()}
  assert.deepEqual(await started,{state:"running",...target})
  assert.deepEqual(received,[["POST","/apply",target]])
  assert.equal((await db.rows("SELECT resource FROM audit_events WHERE operation='申请应用更新'"))[0].resource,"v"+target.version)
  code=409
  await owner(path+"/apply",target,409)
  code=403
  await owner(path+"/apply",target,409)
})
