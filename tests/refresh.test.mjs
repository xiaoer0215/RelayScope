import test from "node:test"
import assert from "node:assert/strict"
import {createHash} from "node:crypto"
import {gunzipSync} from "node:zlib"
import {createApp} from "../server/app.ts"
import {browser,instance,login,testEnv} from "./support.mjs"
import {byId} from "../src/data.ts"
import {initialConfig,installConfig} from "../src/config.ts"
import {end,installMonitoring,totalsFor,overviewFor} from "../src/health.ts"
import {slotMs} from "../src/sample-series.ts"
import {readdirSync} from "node:fs"

test("刷新只复用内容版本匹配的前端资源，公开目录每次复核版本和导航设置",async t=>{
  const {app,db}=await createApp({env:testEnv("live","refresh_public"),worker:false})
  t.after(()=>app.close())
  const read=(url,extra={})=>app.inject({url,headers:{"accept-encoding":"gzip",...extra}})
  const page=await read("/")
  assert.equal(page.headers["content-encoding"],"gzip")
  assert.match(page.headers["cache-control"],/no-store/)
  const html=gunzipSync(page.rawPayload).toString("utf8")
  assert.match(html,/<script type="module" src="\/assets\/client\.js\?v=[0-9a-f]+"><\/script>/)
  assert.doesNotMatch(html,/rel="preload" as="fetch" crossorigin href="\/api\/v1\/catalog"/)
  const ops=(await app.inject("/ops")).body
  assert.doesNotMatch(ops,/rel="preload" as="fetch" crossorigin href="\/api\/v1\/session"/)
  assert.doesNotMatch(ops,/\/api\/v1\/(catalog|ops\/dashboard)/)
  const urls=Array.from(html.matchAll(/["'](\/assets\/(?:client\.js|styles\/base\.css)\?v=[0-9a-f]+)["']/g),m=>m[1])
  assert.equal(urls.length,2)
  const locale=await app.inject("/locales/en.json")
  urls.push("/locales/en.json?v="+createHash("sha256").update(locale.rawPayload).digest("hex").slice(0,16))
  for(const url of urls){
    const compressed=await read(url)
    assert.equal(compressed.statusCode,200)
    assert.equal(compressed.headers["content-encoding"],"gzip")
    assert.match(compressed.headers["cache-control"],/public, max-age=31536000, immutable/)
    assert.match(compressed.headers["cache-control"],/immutable/)
    assert.match(compressed.headers.vary,/Accept-Encoding/)
    const stale=await read(url.split("?")[0]+"?v=obsolete",{"accept-encoding":"gzip;q=0, identity"})
    assert.match(stale.headers["cache-control"],/no-store/)
    assert.equal(stale.headers["content-encoding"],undefined)
    assert.deepEqual(gunzipSync(compressed.rawPayload),stale.rawPayload)
  }
  const chunk=readdirSync("dist/assets/chunks").find(name=>name.endsWith(".js"))
  assert.ok(chunk)
  const chunkResponse=await read("/assets/chunks/"+chunk)
  assert.equal(chunkResponse.statusCode,200)
  assert.match(chunkResponse.headers["cache-control"],/public, max-age=31536000, immutable/)
  const catalog=await read("/api/v1/catalog")
  assert.equal(catalog.headers["cache-control"],"public, max-age=15, stale-while-revalidate=30")
  const validate={"if-none-match":catalog.headers.etag}
  const same=await read("/api/v1/catalog",validate)
  assert.equal(same.statusCode,304)
  assert.equal(same.rawPayload.length,0)
  assert.match(same.headers.vary,/Accept-Encoding/)
  const settings={...initialConfig,branding:{...initialConfig.branding,hiddenPages:["providers"]}}
  await db.run("UPDATE app_config SET settings=?,revision=revision+1 WHERE config_id=1",[JSON.stringify(settings)])
  const updated=await read("/api/v1/catalog",validate)
  assert.equal(updated.statusCode,200)
  assert.notEqual(updated.headers.etag,catalog.headers.etag)
  assert.deepEqual(JSON.parse(gunzipSync(updated.rawPayload)).settings.branding.hiddenPages,["providers"])
  assert.equal((await read("/providers")).statusCode,404)
})

test("工作台压缩响应保留各模块数据及验真总数，旧客户端仍可获取历史，撤权立即生效",async t=>{
  const {app}=await instance(t,"demo","refresh_ops")
  const owner=await browser(app)
  await owner.request("session/setup",login)
  const original=await owner.request("ops/dashboard")
  assert.ok(original.checks.length>0)
  const load=client=>app.inject({url:"/api/v1/ops/dashboard?history=0",headers:{cookie:client.cookie(),"accept-encoding":"gzip","x-forwarded-proto":"https"}})
  const response=await load(owner)
  assert.equal(response.statusCode,200)
  assert.equal(response.headers["content-encoding"],"gzip")
  assert.match(response.headers["cache-control"],/private, no-store/)
  const compact=JSON.parse(gunzipSync(response.rawPayload))
  assert.deepEqual(compact,{...original,checks:[]})
  assert.equal((await owner.request("ops/checks?size=10")).total,original.checkTotals.all)
  const reader=await browser(app)
  assert.equal((await load(reader)).statusCode,401)
  await reader.request("account/register",{handle:"ReloadReader",password:login.password})
  await reader.request("session")
  const {member}=await reader.request("account")
  await owner.request("ops/access",{id:member.id,role:"admin",permissions:["companies"]})
  await reader.request("account/operator",{})
  const section=JSON.parse(gunzipSync((await load(reader)).rawPayload))
  assert.deepEqual(section.checkTotals,{all:0,private:0,public:0})
  for(const field of ["checks","applications","audit","grants","suites"])assert.deepEqual(section[field],[])
  for(const list of Object.values(section.community))assert.deepEqual(list,[])
  await owner.request("ops/access",{id:member.id,role:"member"})
  assert.equal((await load(reader)).statusCode,401)
})

test("目录排序与详情对无采样、已排期和有实测的分组给出相同覆盖率",()=>{
  const site=byId("cloudpier"),group=site.groups[0],model=group.models[0]
  const path={line:"main",service:site.id,group:group.id,model:model.id}
  const time=end-slotMs
  try{
    installConfig(initialConfig,"live")
    for(const [entries,expected,coverage] of [
      [[],0,0],
      [[{...path,schedule:[time,slotMs,1],sample:{time,status:"unknown"}}],1,0],
      [[{...path,schedule:[time,slotMs,1],sample:{time,status:"normal"}}],1,1]
    ]){
      installMonitoring(end,entries)
      const args=[site,group,"api","week",model]
      const summary=totalsFor(...args),detail=overviewFor(...args)
      assert.equal(summary.expected,expected)
      assert.equal(summary.coverage,coverage)
      for(const key of ["coverage","successful","expected","status","uptime"])assert.equal(summary[key],detail[key],key)
    }
  }finally{
    installConfig(initialConfig,"demo")
    installMonitoring(end,[])
  }
})
