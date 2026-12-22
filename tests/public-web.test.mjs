import test from "node:test"
import {historyFor,overviewFor,installMonitoring,rememberWeb} from "../src/health.ts"
import {installConfig,initialConfig} from "../src/config.ts"
import {inBeijing,slotMs,outcome,decodeOutcome} from "../src/sample-series.ts"
import {websiteStatus} from "../server/probe/website.ts"
import assert from "node:assert/strict"
import {EventEmitter} from "node:events"
import dns from "node:dns/promises"
import https from "node:https"
import {syncBuiltinESMExports} from "node:module"
import {readFileSync} from "node:fs"
import {admin,browser,instance,random} from "./support.mjs"
import {createApp} from "../server/app.ts"
import {saveService,slotOf} from "../server/repository.ts"
import {languages} from "../src/public-paths.ts"

const entry={name:"Test & Cloud",id:"directory-12",summary:"Public summary & directory",domain:"www.uocode.example",revision:0,active:true,area:"未提供",registration:"邮箱注册",access:"https://api.uocode.example",color:"#2788aa",topics:["综合接入"],notice:"测试",intro:"测试组",groups:[
  {id:"g1",name:"通用接入",use:"测试",ratio:1,protocol:"openai",modelIds:["gpt"],rpm:null,concurrency:null}]}
const siteOrigin="http://127.0.0.1:19215"
async function renderApp(t){
 const {app,db}=await createApp({env:{DATA_MODE:"live",DB_CLIENT:"sqlite",SQLITE_PATH:":memory:",PUBLIC_ORIGIN:siteOrigin,SESSION_SECRET:random(),VISIT_SECRET:random(),OFFER_KEY:random()},worker:false})
 t.after(()=>app.close())
 await db.transaction(tx=>saveService(tx,entry,"QA"))
 await db.run("INSERT INTO legacy_records(kind,source_id,service_id,sealed,created_at) VALUES('sites','34',?,'offline',1)",[entry.id])
 return {app,db}
}

test("语言包包含同一组文案及插值字段，客户端与服务器使用相同资源",()=>{
 const read=code=>JSON.parse(readFileSync(new URL("../src/locales/"+code+".json",import.meta.url)))
 const cn=read("zh-CN")
 const fields=v=>(v.match(/\{\{[^}]+\}\}/g)??[]).sort()
 for(const code of Object.keys(languages)){
   const raw=readFileSync(new URL("../src/locales/"+code+".json",import.meta.url),"utf8")
   const sourceKeys=[...raw.matchAll(/^\s*("(?:\\.|[^"\\])*")\s*:/gm)].map(([,key])=>JSON.parse(key))
   assert.equal(new Set(sourceKeys).size,sourceKeys.length,code+" has duplicate locale keys")
   const data=read(code)
   assert.deepEqual(Object.keys(data).sort(),Object.keys(cn).sort())
   for(const [key,str] of Object.entries(data)){
     assert.ok(typeof str==="string"&&str.trim(),code+" "+key)
     assert.deepEqual(fields(str),fields(cn[key]),code+" "+key)
   }
 }
})

test("规则中心的所有主题可直接访问，旧热度链接和多语言网址指向对应章节",async t=>{
 const {app}=await renderApp(t)
 const sitemap=(await app.inject("/sitemap.xml")).body
 for(const path of ["rules","about","heat","positions","feedback","certification","terms","privacy"]){
   const res=await app.inject("/"+path)
   assert.equal(res.statusCode,200,path)
   assert.ok(res.body.includes('rel="canonical" href="'+siteOrigin+'/'+path+'"'),path)
   assert.ok(res.body.includes('hreflang="zh-TW" href="'+siteOrigin+'/zh-TW/'+path+'"'),path)
   assert.ok(sitemap.includes("<loc>"+siteOrigin+"/"+path+"</loc>"),path)
 }
 const old=await app.inject("/about?section=heat")
 assert.match(old.body,/<title>热度规则 · /)
 assert.ok(old.body.includes('rel="canonical" href="'+siteOrigin+'/heat"'))
 assert.ok(old.body.includes('hreflang="en" href="'+siteOrigin+'/en/heat"'))
 const identity=await app.inject("/about?section=identity")
 assert.match(identity.body,/<title>评测方法 · /)
 assert.ok(identity.body.includes('rel="canonical" href="'+siteOrigin+'/about"'))
})

test("旧站按导入映射永久跳转，canonical、结构化数据和多语言网址无需运行脚本",async t=>{
 const {app,db}=await renderApp(t)
 const detail="/site/directory-12/uocode.example"
 for(const [from,to] of [
   ["/site.php?id=34&target=web&tab=feedback&token=drop",detail+"?target=web&section=reviews"],
   ["/site/34.html?tab=pricing",detail+"?section=groups"],
   ["/en/site/34.html?tab=history&group=g1","/en"+detail+"?group=g1&section=groups"],
   ["/site/directory-12?target=web",detail+"?target=web"],["/site/directory-12/old.example",detail],
   ["/claim.php?id=34","/account/merchant?group=directory-12"],["/go.php?id=34",detail],
   ["/sites.php?sort=latest","/providers?order=newest"],["/sites.html","/providers"],["/submit.php","/submit"],
   ["/progress.php","/account/listings"],["/index.html?v=prev","/"]
 ]){
   const res=await app.inject(from)
   assert.equal(res.statusCode,301,from)
   assert.equal(res.headers.location,to)
 }
 for(const url of ["/site/5000.html","/site/foo","/model/unknown","/invalid","/ops/foo","/api/v1/unavailable"]){
   assert.equal((await app.inject(url)).statusCode,404,url)
 }
 const missing=await app.inject("/fr/invalid-page")
 assert.equal(missing.statusCode,404)
 assert.match(missing.headers["content-type"],/text\/html/)
 assert.equal(missing.headers["x-robots-tag"],"noindex,nofollow")
 assert.match(missing.body,/lang="fr" dir="ltr"/)
 assert.match(missing.body,/<title>[^<]+ · RelayScope<\/title>/)
 assert.match(missing.body,/class="not-found-server"/)
 assert.match(missing.body,/href="\/fr\/providers"/)
 assert.doesNotMatch(missing.body,/rel="canonical"/)
 const missingApi=await app.inject("/api/v1/unavailable")
 assert.match(missingApi.headers["content-type"],/text\/plain/)
 const html=await app.inject({url:"/en"+detail+"?target=web",headers:{host:"other.example"}})
 assert.equal(html.statusCode,200)
 assert.match(html.body,/lang="en" dir="ltr"/)
 assert.match(html.body,/<title>Test &amp; Cloud · www.uocode.example · RelayScope<\/title>/)
 assert.ok(html.body.includes('rel="canonical" href="'+siteOrigin+'/en'+detail+'"'))
 assert.ok(html.body.includes('hreflang="ar" href="'+siteOrigin+'/ar'+detail+'"'))
 assert.equal(JSON.parse(html.body.match(/application\/ld\+json">([^<]*)<\/script>/)[1]).about.name,entry.name)
 assert.doesNotMatch(html.body,/other\.example/)
 assert.match((await app.inject("/providers")).body,/href="\/site\/directory-12\/uocode.example"/)
 const map=await app.inject("/sitemap.xml")
 assert.match(map.body,/\/site\/directory-12\/uocode\.example<\/loc>/)
 assert.match(map.body,/\/fr-CA\/providers<\/loc>/)
 assert.doesNotMatch(map.body,/\/ops|\/account|\/login|\/check\/|\/supplier|site\.php/)
 for(const url of ["/ops","/supplier","/account","/check/test","/login","/verify?tab=mine","/de/account/listings"]){
   const page=await app.inject(url)
   assert.equal(page.statusCode,200,url)
   assert.match(page.headers["x-robots-tag"],/noindex/)
   assert.doesNotMatch(page.body,/rel="canonical"/)
 }
 await db.transaction(tx=>saveService(tx,{...entry,revision:1,active:false},"QA"))
 assert.equal((await app.inject("/site.php?id=34")).statusCode,404)
 assert.doesNotMatch((await app.inject("/sitemap.xml")).body,/uocode/)
})

test("SEO 设置需管理会话并防止并发覆盖，关闭收录后停止发布地图",async t=>{
 const {app}=await renderApp(t)
 const ops=await admin(app)
 const {request}=await browser(app)
 const old=(await ops("ops/dashboard")).settings.branding
 const input={...old,name:"QA & Co",subtitle:"Test portal",description:"Cloud & AI",keywords:"API, test"}
 await request("ops/branding",input,401)
 await ops("ops/branding",{...input,description:"<b>invalid</b>"},400)
 const updated=await ops("ops/branding",input)
 await ops("ops/branding",input,409)
 assert.deepEqual((await request("catalog")).settings.branding,updated)
 const home=(await app.inject("/")).body
 assert.match(home,/<title>Test portal · QA &amp; Co<\/title>/)
 assert.match(home,/name="keywords" content="API, test"/)
 assert.match(home,/name="description" content="Cloud &amp; AI"/)
 assert.match((await app.inject("/robots.txt")).body,/Sitemap: http:\/\/127\.0\.0\.1:19215\/sitemap\.xml/)
 const off=await ops("ops/branding",{...updated,sitemap:false})
 assert.equal((await app.inject("/sitemap.xml")).statusCode,404)
 assert.doesNotMatch((await app.inject("/robots.txt")).body,/Sitemap:/)
 assert.equal((await app.inject("/")).headers["x-robots-tag"],"index,follow")
 await ops("ops/branding",{...off,sitemap:true,indexable:false})
 assert.match((await app.inject("/robots.txt")).body,/Disallow: \/\n$/)
 assert.equal((await app.inject("/sitemap.xml")).statusCode,404)
 assert.equal((await app.inject("/")).headers["x-robots-tag"],"noindex,nofollow")
})

test("后台专用账号仅明确保存后才可查看，既不随资料下发也不跨域保留",async t=>{
 const {app,db}=await instance(t,"live","op_acct",{PROBE_OPERATOR_TARGETS:"1"})
 const ops=await admin(app)
 await ops("ops/service",entry)
 const {request}=await browser(app)
 const path="ops/probe-account"
 const target={service:entry.id,domain:entry.domain}
 const save={...target,action:"save",version:"",authorized:true,username:random(),password:random()}
 await request(path,save,401)
 await ops(path,{...save,authorized:false},400)
 await ops(path,{...save,domain:"changed.example"},409)
 const result=await ops(path,save)
 const read={...target,action:"view",version:result.version}
 assert.deepEqual(await ops(path,{...target,action:"status"}),result)
 await request(path,read,401)
 await ops(path,save,409)
 for(const serialized of [await ops("ops/dashboard"),await request("catalog"),await db.rows("SELECT * FROM operator_accounts")]){
   for(const input of [save.username,save.password])assert.ok(!JSON.stringify(serialized).includes(input))
 }
 const viewed=await ops(path,read)
 assert.ok(viewed.username===save.username&&viewed.password===save.password)
 await ops(path,{...read,action:"remove"})
 await ops(path,read,409)
 await ops(path,save)
 await ops("ops/service",{...entry,revision:1,domain:"changed.example",access:"https://changed.example"})
 assert.equal((await db.rows("SELECT COUNT(*) AS n FROM operator_accounts"))[0].n,0)
})

test("官网检查仅访问已启用站点，复用同一时段，独立记录且不携带身份信息",async t=>{
 const {app,db}=await instance(t,"live","public_web",{DIRECTORY_WEB_CHECKS:"1"})
 await db.transaction(tx=>saveService(tx,entry,"QA"))
 const {request}=await browser(app)
 const lookup=dns.lookup,original=https.request
 const calls=[]
 t.after(()=>{dns.lookup=lookup;https.request=original;syncBuiltinESMExports()})
 dns.lookup=async()=>({address:"93.184.216.34",family:4})
 https.request=(options,callback)=>{
   calls.push(options)
   const req=new EventEmitter()
   req.end=()=>queueMicrotask(()=>{
     const res=new EventEmitter()
     res.statusCode=200
     res.destroy=()=>{}
     callback(res)
     res.emit("data",Buffer.from("Official website"))
     res.emit("end")
   })
   return req
 }
 syncBuiltinESMExports()
 const input={service:entry.id}
 await request("web-status",{...input,url:"https://other.example"},400)
 await request("web-status",{service:"unlisted"},404)
 const first=await request("web-status",input)
 assert.equal(first.status,"normal")
 assert.equal(first.code,"200")
 assert.equal(slotOf(first.time),first.time)
 assert.deepEqual(await request("web-status",input),first)
 assert.equal(calls.length,1)
 assert.equal(calls[0].path,"/")
 assert.equal(calls[0].servername,entry.domain)
 assert.equal(calls[0].headers.Authorization,undefined)
 assert.equal(calls[0].headers.Cookie,undefined)
 const publicData=await request("catalog")
 assert.equal(publicData.currentWeb[entry.id]?.code??publicData.measurements.find(row=>row.service===entry.id)?.sample.code,"200")
 const samples=await db.rows("SELECT group_id,model_id FROM measurements WHERE service_id=?",[entry.id])
 assert.equal(samples.length,1)
 assert.equal(samples[0].group_id,"")
 assert.equal(samples[0].model_id,"")
})

test("官网采样区分连接失败、超时与响应中断，只有连接失败才会在原期限内重试一次",async t=>{
 const lookup=dns.lookup,original=https.request
 t.after(()=>{dns.lookup=lookup;https.request=original;syncBuiltinESMExports()})
 dns.lookup=async()=>({address:"93.184.216.34",family:4})
 const env={WEB_PROBE_ORIGINS:"https://"+entry.domain}
 for(const [events,code,display] of [
   [["error","error"],"network","NETWORK"],
   [["error","data"],200,"200"],
   [["aborted"],"interrupted","INTERRUPTED"],
   [["ETIMEDOUT"],"timeout","超时"],
   [["503"],503,"503"],
 ]){
   const attempts=[]
   https.request=(options,callback)=>{
     const event=events[attempts.length]
     attempts.push(options)
     const req=new EventEmitter()
     req.end=()=>queueMicrotask(()=>{
       if(event==="error"||event==="ETIMEDOUT")return req.emit("error",Object.assign(Error(),{code:event}))
       const res=new EventEmitter()
       res.statusCode=event==="503"?503:200
       res.destroy=()=>{}
       callback(res)
       res.emit(event,Buffer.from("page"))
       res.emit("end")
     })
     return req
   }
   syncBuiltinESMExports()
   const result=await websiteStatus(entry.domain,env,new AbortController().signal)
   assert.equal(result.code,code)
   assert.equal(result.nonempty,code===200)
   assert.equal(attempts.length,events.length)
   assert.equal(attempts.at(-1).signal,attempts[0].signal)
   const historical=decodeOutcome(outcome(result.code,result.nonempty,result.latencyMs),true,1)
   assert.equal(historical.code,display)
   assert.equal(historical.status,code===200?"normal":"down")
   assert.ok(!historical.note.includes("接口"))
 }
})

test("官网接口异常时忽略不完整的时间、状态和延迟，保留之前的有效记录",()=>{
 const slot=Date.UTC(2026,11,18,2,0)
 const sample={time:slot,status:"normal",code:"200",note:"页面可访问",latencyMs:72,checkedAt:slot+42}
 installConfig(initialConfig,"live")
 installMonitoring(inBeijing(slot),[],{[entry.id]:{ok:true}})
 assert.equal(overviewFor(entry,undefined,"web","day").coverage,0)
 rememberWeb(entry,sample)
 const newer={...sample,time:slot+slotMs,checkedAt:slot+slotMs+12}
 for(const bad of [{ok:true},{...newer,time:NaN},{...newer,checkedAt:-1},{...newer,status:"invalid"},{...newer,latencyMs:-8}]){
   rememberWeb(entry,bad)
   const history=historyFor(entry,undefined,"web","day")
   assert.equal(history.coverage,1)
   assert.equal(history.latest.time,inBeijing(slot))
   assert.equal(history.latest.latencyMs,72)
 }
})

test("官网首个有效检查同时出现在列表、时间柱和记录，刷新与跨时段不重复计数",()=>{
 const slot=Date.UTC(2026,11,18,2,0)
 const sample={time:slot,status:"normal",code:"200",note:"页面可访问"}
 installConfig(initialConfig,"live")
 installMonitoring(inBeijing(slot),[])
 const check=()=>{
   for(const fn of [overviewFor,historyFor]){
     const data=fn(entry,undefined,"web","day")
     assert.equal(data.coverage,1)
     assert.equal(data.expected,1)
     assert.equal(data.uptime,100)
     assert.equal(data.latest.code,"200")
     assert.equal(data.buckets.at(-1).coverage,1)
     assert.equal(data.buckets[0].expected,0)
   }
   assert.equal(historyFor(entry,undefined,"api","day").coverage,0)
 }
 rememberWeb(entry,sample)
 rememberWeb(entry,sample)
 check()
 installMonitoring(inBeijing(slot),[],{[entry.id]:sample})
 check()
 installMonitoring(inBeijing(slot+slotMs),[{line:"main",service:entry.id,model:"",group:"",sample:{...sample,time:inBeijing(slot)}}])
 rememberWeb(entry,sample)
 check()
})
