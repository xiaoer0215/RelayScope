import test from "node:test"
import assert from "node:assert/strict"
import {createHash,createCipheriv,randomBytes} from "node:crypto"
import {DatabaseSync} from "node:sqlite"
import {mkdtempSync,rmSync} from "node:fs"
import {join} from "node:path"
import {tmpdir} from "node:os"
import {importDirectory} from "../server/legacy/import.ts"
import {historyTables} from "../server/legacy/archive.ts"
import {instance,admin,browser,random} from "./support.mjs"
import {catalogResults,reportResults} from "../src/catalog.ts"
import {defaults,byId,installCatalog,providers,groupsForModel,models} from "../src/data.ts"
import {installConfig} from "../src/config.ts"
import {installMonitoring} from "../src/health.ts"
import {rankings} from "../src/ranking.ts"
import {relatedProviders} from "../src/recommendations.ts"

function source(t){
  const dir=mkdtempSync(join(tmpdir(),"rs-legacy-"))
  const path=join(dir,"old.db")
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  const db=new DatabaseSync(path)
  const key=random(),password=random(),username="user-"+random(),ip="192.0.2.1"
  const iv=randomBytes(16)
  const cipher=createCipheriv("aes-256-cbc",createHash("sha256").update(key).digest(),iv)
  const passwordField=Buffer.concat([iv,cipher.update(password),cipher.final()]).toString("base64")
  db.exec("CREATE TABLE sites(id INTEGER PRIMARY KEY,name,url,status,models,created_at,login_username,login_password_enc,credential_status,description)")
  db.exec("CREATE TABLE settings(key,value)")
  db.exec("CREATE TABLE submissions(id INTEGER PRIMARY KEY,site_id,site_name,site_url,status,login_username,login_password_enc,created_at)")
  db.exec("CREATE TABLE site_price_groups(id INTEGER PRIMARY KEY,site_id,group_name,model_name,multiplier,status)")
  for(const table of historyTables)if(!["site_price_groups","settings"].includes(table))db.exec("CREATE TABLE "+table+"(id INTEGER PRIMARY KEY,site_id,ip)")
  db.prepare("INSERT INTO settings VALUES('pricing_credential_key',?)").run(key)
  db.prepare("INSERT INTO settings VALUES('admin_pass_hash',?)").run(random())
  const date="2026-04-26 13:00:00"
  const site=db.prepare("INSERT INTO sites VALUES(?,?,?,1,?,?,?,?,?,?)")
  site.run(8,"Existing","https://real.example/?aff=CODE&private=avoid","Claude,OpenAI",date,username,passwordField,"expired","请通过 support@example.com 询问")
  site.run(9,"Other","https://other.example","OpenAI",date,null,null,null,"")
  const submit=db.prepare("INSERT INTO submissions VALUES(?,?,?,?,?,?,?,?)")
  submit.run(3,8,"Existing","https://real.example","approved",username,passwordField,date)
  submit.run(7,0,"Pending","https://pending.example","pending",username,passwordField,date)
  db.exec("INSERT INTO site_price_groups VALUES (4,8,'Stable','gpt-5.5','0.145',1),(6,8,'123','123','',1),(7,8,'vendorName','','name',1)")
  db.prepare("INSERT INTO comments VALUES(1,404,?)").run(ip)
  db.close()
  return {path,privateValues:[key,password,username,ip,passwordField,"support@example.com","private=avoid"]}
}

test("旧站迁移保留申请和域名绑定，按站点分离加密凭据，重试不重复写入",async t=>{
  const {app,db}=await instance(t,"live","legacy")
  const ops=await admin(app)
  const {path,privateValues}=source(t)
  const key=randomBytes(32)
  const inserted=await importDirectory(db,path,key)
  assert.equal(inserted.servicesAdded,2)
  assert.equal(inserted.applicationsAdded,2)
  assert.equal(inserted.accountsAdded,2)
  assert.equal(inserted.unattached,1)
  const repeat=await importDirectory(db,path,key)
  assert.equal(repeat.recordsAdded+repeat.servicesAdded+repeat.modelsAdded+repeat.applicationsAdded+repeat.accountsAdded,0)
  assert.equal(repeat.accountsVerified,2)
  await assert.rejects(importDirectory(db,path,randomBytes(32)))
  const {request}=await browser(app)
  const index=await request("catalog")
  const adminData=await ops("ops/dashboard")
  const restored=index.services.find(s=>s.id==="legacy-8")
  assert.equal(adminData.archive.accounts,2)
  assert.equal(adminData.archive.links.filter(l=>l.state==="expired").length,2)
  assert.equal(adminData.applications.find(a=>a.domain==="real.example").stage,"approved")
  assert.equal(adminData.applications.find(a=>a.domain==="pending.example").stage,"pending")
  assert.equal(restored.listing.website,"https://real.example/?aff=CODE")
  assert.deepEqual(restored.listing.plans,[{name:"Stable",ratio:0.145,models:["gpt-5.5"]}])
  assert.equal(index.checks.length,0)
  assert.equal(adminData.grants.length,0)
  const responses=JSON.stringify([index,adminData])
  for(const value of [...privateValues,"login_password_enc","account_id","sealed"])assert.equal(responses.includes(value),false)
  const orphan=await db.rows("SELECT service_id FROM legacy_records WHERE kind='comments'")
  assert.equal(orphan[0].service_id,null)
  assert.equal((await db.rows("SELECT * FROM service_reviews")).length,0)
  assert.equal((await db.rows("SELECT * FROM pending_domains")).length,1)
  const {index:ordinal,updated,simulated,listing,...editable}=restored
  await ops("ops/service",{...editable,listing:{...listing,website:"https://unrelated.example"}},400)
  const saved=await ops("ops/service",{...editable,summary:"更新站点摘要"})
  assert.deepEqual(saved.listing,listing)
  const moved=await ops("ops/service",{...editable,revision:saved.revision,domain:"moved.example",access:"https://moved.example",groups:[{name:"A",id:"a",modelIds:["gpt"],protocol:"openai",ratio:1,use:"对话",rpm:null,concurrency:null}]})
  assert.equal(moved.listing,undefined)
  assert.equal((await ops("ops/dashboard")).archive.links.some(l=>l.service===moved.id),false)
  const after=await importDirectory(db,path,key)
  assert.equal(after.servicesAdded,0)
  assert.equal((await request("catalog")).services.find(s=>s.id===moved.id).domain,"moved.example")
})

test("有历史分组、无接入协议的站点可检索、推荐和收藏，但不会生成检测或排名",async t=>{
  const {app,db}=await instance(t,"live","legacy_catalog",{SAMPLE_CATALOG:"1"})
  const {path}=source(t)
  await importDirectory(db,path,randomBytes(32))
  const {request}=await browser(app)
  const index=await request("catalog")
  installConfig(index.settings,index.mode)
  installMonitoring(index.end,index.measurements)
  installCatalog(index.services,index.models)
  const q={...defaults,metric:"",reverse:false,health:"",target:"api"}
  assert.equal(providers.length,2)
  assert.equal(byId("nexora").id,"nexora")
  assert.deepEqual(catalogResults({...q,q:"stable"}).map(x=>x.p.id),["legacy-8"])
  assert.equal(catalogResults({...q,family:"openai"}).length,2)
  assert.equal(catalogResults({...q,q:"gpt-5.5"})[0].p.id,"legacy-8")
  assert.equal(groupsForModel(models.find(m=>m.id==="gpt-55"))[0].groups.length,0)
  assert.equal(catalogResults({...q,protocol:"openai"}).length,0)
  assert.equal(catalogResults({...q,metric:"verification",health:"unknown"}).length,2)
  assert.equal([...reportResults(q)].length,0)
  assert.equal(rankings().eligible,0)
  const current=byId("legacy-8"),other=byId("legacy-9")
  const related=relatedProviders(current,undefined,[current,other,{...other,id:"copy",domain:"www.other.example"},byId("nexora")])
  assert.equal(related.length,1)
  assert.equal(related[0].provider.domain.replace(/^www\./,""),"other.example")
})

test("旧站凭据损坏时回滚站点、收录申请及型号，保留原管理账号",async t=>{
  const {app,db}=await instance(t,"live","legacy_revert")
  const ops=await admin(app)
  const {path}=source(t)
  const file=new DatabaseSync(path)
  file.exec("UPDATE submissions SET login_password_enc='invalid' WHERE id=7")
  file.close()
  const before=await ops("ops/dashboard")
  await assert.rejects(importDirectory(db,path,randomBytes(32)))
  const after=await ops("ops/dashboard")
  assert.deepEqual(after.services,before.services)
  assert.deepEqual(after.models,before.models)
  assert.deepEqual(after.archive,before.archive)
  assert.deepEqual(after.applications,before.applications)
})
