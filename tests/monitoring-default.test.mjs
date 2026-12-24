import test from "node:test"
import assert from "node:assert/strict"
import {admin,browser,instance,member} from "./support.mjs"
import {initialConfig} from "../src/config.ts"

test("默认监测来源仅网站管理员可改，保存后刷新目录缓存并保留独立排名设置",async t=>{
  const {app,db}=await instance(t,"live","monitor_default")
  const {defaultTarget:_,...legacy}=initialConfig.branding
  await db.run("UPDATE app_config SET settings=? WHERE config_id=1",[JSON.stringify({...initialConfig,branding:{...legacy,showClaudeRisk:true}})])
  const owner=await admin(app)
  const staff=await member(app,"MonitorViewer")
  const visitor=(await browser(app)).request
  const id=(await staff("account")).member.id
  const before=await owner("ops/dashboard")
  assert.equal(before.settings.branding.defaultTarget,"api")
  const oldCatalog=await app.inject("/api/v1/catalog")
  assert.equal(oldCatalog.json().settings.branding.defaultTarget,"api")
  assert.ok(!Object.hasOwn(oldCatalog.json().settings.branding,"showClaudeRisk"))
  assert.ok(!Object.hasOwn(before.settings.branding,"showClaudeRisk"))
  const change={...before.settings.branding,defaultTarget:"web"}
  await visitor("ops/branding",change,401)
  await owner("ops/access",{id,role:"admin",permissions:["grants"]})
  await staff("account/operator",{})
  await staff("ops/branding",change,403)
  await owner("ops/access",{id,role:"admin",permissions:["branding"]})
  await staff("account/operator",{})
  for(const value of [null,"","custom",0])await staff("ops/branding",{...change,defaultTarget:value},400)
  await staff("ops/branding",{...change,showClaudeRisk:true},400)
  const updated=await staff("ops/branding",change)
  assert.equal(updated.defaultTarget,"web")
  await owner("ops/branding",change,409)
  const refreshed=await app.inject({url:"/api/v1/catalog",headers:{"if-none-match":oldCatalog.headers.etag}})
  assert.equal(refreshed.statusCode,200)
  assert.notEqual(refreshed.headers.etag,oldCatalog.headers.etag)
  assert.equal(refreshed.json().settings.branding.defaultTarget,"web")
  assert.ok(!Object.hasOwn(refreshed.json().settings.branding,"showClaudeRisk"))
  assert.equal((await owner("ops/dashboard")).settings.branding.defaultTarget,"web")
  const saved=await owner("ops/config",{revision:before.revision,weights:before.settings.weights})
  assert.equal(saved.branding.defaultTarget,"web")
  const legacyEdit=await owner("ops/branding",{...legacy,revision:updated.revision,subtitle:"Legacy edit"})
  assert.equal(legacyEdit.defaultTarget,"web")
  await owner("ops/branding",{...legacyEdit,defaultTarget:"api"})
  assert.equal((await visitor("catalog")).settings.branding.defaultTarget,"api")
})

test("页脚说明可跨语言原样保存，旧客户端更新不清空，清空后恢复默认",async t=>{
  const {app,db}=await instance(t,"live","footer_note")
  const {footerNote:_,...legacy}=initialConfig.branding
  await db.run("UPDATE app_config SET settings=? WHERE config_id=1",[JSON.stringify({...initialConfig,branding:legacy})])
  const ops=await admin(app)
  const before=await app.inject("/api/v1/catalog")
  assert.equal(before.json().settings.branding.footerNote,"")
  for(const footerNote of [null,42,"<b>footer</b>","x".repeat(161),"上\u0000下"]){
    await ops("ops/branding",{...legacy,footerNote},400)
  }
  const note="状态 · 狀態 · 𠮷野家 & API\nSecond line"
  const saved=await ops("ops/branding",{...legacy,footerNote:" "+note.replace("\n","\r\n")+" "})
  assert.equal(saved.footerNote,note)
  const updated=await app.inject({url:"/api/v1/catalog",headers:{"if-none-match":before.headers.etag}})
  assert.equal(updated.statusCode,200)
  assert.equal(updated.json().settings.branding.footerNote,note)
  const other=await ops("ops/branding",{...legacy,revision:saved.revision,defaultTarget:"web"})
  assert.equal(other.footerNote,note)
  await ops("ops/branding",{...saved,footerNote:""},409)
  assert.equal((await ops("ops/dashboard")).settings.branding.footerNote,note)
  const reset=await ops("ops/branding",{...other,footerNote:"  \n "})
  assert.equal(reset.footerNote,"")
  assert.equal((await app.inject("/api/v1/catalog")).json().settings.branding.footerNote,"")
  assert.equal(reset.defaultTarget,"web")
})
