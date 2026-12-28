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
import {admin,browser,instance,random,testEnv} from "./support.mjs"
import {createApp} from "../server/app.ts"
import {batchInsert} from "../server/database.ts"
import {getModels,saveService,slotOf} from "../server/repository.ts"
import {languages,ruleAliases} from "../src/public-paths.ts"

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

test("公告有稳定的公开详情链接，支持多语言字符，私信和已撤回内容均返回 404",async t=>{
 const {app,db}=await createApp({env:{...testEnv("live","notice_utf8"),PUBLIC_ORIGIN:siteOrigin,VISIT_SECRET:random()},worker:false})
 t.after(()=>app.close())
 const ops=await admin(app)
 const title="简体与繁體 · 東京 · Montréal · 𠮷"
 const body="更新说明 & 服務調整\nПривет مرحبا 𠀀"
 const {id}=await ops("ops/messages",{kind:"announcement",title,body})
 const api="/api/v1/announcements/"+id,path="/announcements/"+id
 assert.equal((await app.inject(api)).json().body,body)
 assert.match((await app.inject("/announcements")).body,new RegExp('href="'+path+'"'))
 const html=await app.inject(path)
 assert.equal(html.statusCode,200)
 assert.ok(html.body.includes("<title>"+title+" · 公告 · RelayScope</title>"))
 assert.ok(html.body.includes('rel="canonical" href="'+siteOrigin+path+'"'))
 assert.equal(JSON.parse(html.body.match(/application\/ld\+json">([^<]*)<\/script>/)[1]).headline,title)
 assert.ok((await app.inject("/fr"+path)).body.includes(title))
 const {request}=await browser(app)
 await request("account/register",{handle:"NoticeUser",password:random()})
 const direct=await ops("ops/messages",{kind:"direct",title:"个人消息",body:"个人收件箱里的文字",memberHandle:"NoticeUser"})
 for(const target of ["/api/v1/announcements/"+direct.id,"/announcements/"+direct.id,path+"/other","/announcements/unknown"]){
   const response=await app.inject(target)
   assert.equal(response.statusCode,404)
   assert.doesNotMatch(response.body,/个人收件箱里的文字/)
 }
 await db.run("UPDATE platform_messages SET created_at=1 WHERE message_id=?",[id])
 for(let i=0;i<50;i++)await db.run("INSERT INTO platform_messages(message_id,kind,title,body,created_at,published_at) VALUES(?,'announcement','通知','通知正文',2,2)",["recent-"+i])
 assert.equal((await app.inject("/api/v1/announcements")).json().length,50)
 assert.equal((await app.inject(api)).json().title,title)
 await ops("ops/messages/withdraw",{id})
 for(const target of [api,path]){
   const response=await app.inject(target)
   assert.equal(response.statusCode,404)
   assert.ok(!response.body.includes(title))
 }
})

const testedAt=Date.parse("2026-01-02T17:20:00.000Z")
test("受损简介回退到可读摘要，公开标签与搜索描述不展示成片问号，原始资料保持不变",async t=>{
 const {app,db}=await renderApp(t)
 const [{profile}]=await db.rows("SELECT profile FROM services WHERE service_id=?",[entry.id])
 const damaged={...JSON.parse(profile),summary:"API 还能正常使用吗???",intro:"Relay ???????????? AI ?????????????",topics:["????","???","编程开发"]}
 await db.run("UPDATE services SET profile=? WHERE service_id=?",[JSON.stringify(damaged),entry.id])
 const read=async()=> (await app.inject("/api/v1/catalog")).json().services.find(s=>s.id===entry.id)
 const first=await read()
 assert.equal(first.intro,damaged.summary)
 assert.deepEqual(first.topics,["编程开发"])
 damaged.summary="Test ??????????????"
 damaged.topics=["\uFFFD\uFFFD\uFFFD\uFFFD"]
 await db.run("UPDATE services SET profile=? WHERE service_id=?",[JSON.stringify(damaged),entry.id])
 await db.run("UPDATE app_config SET revision=revision+1")
 const second=await read()
 assert.equal(second.summary,"")
 assert.equal(second.intro,"")
 assert.deepEqual(second.topics,[])
 const page=await app.inject("/site/directory-12/uocode.example")
 assert.equal(page.statusCode,200)
 assert.doesNotMatch(page.body,/Test \?{5}/)
 assert.equal((await db.rows("SELECT profile FROM services WHERE service_id=?",[entry.id]))[0].profile,JSON.stringify(damaged))
})

async function personalFixture(db,id,{shared=1,expires=0,service=null,domain=null,brief={},model="gpt"}={}){
 await db.run("INSERT INTO private_runs(run_id,viewer_hash,model_id,tested_at,brief,report) VALUES(?,?,?,?,?,?)",
  [id,"private-viewer",model,testedAt,JSON.stringify({origin:"user",verdict:"review",...brief}),JSON.stringify({address:"https://internal.example/team/restricted",token:"sk-never-expose"})])
 await db.run("INSERT INTO run_visibility(run_id,is_shared,service_id,bound_domain,expires_at) VALUES(?,?,?,?,?)",[id,shared,service,domain,expires])
}

test("已移除的风险自查及状态接口返回 404，所有语言的导航和网站地图不再收录",async t=>{
 const {app}=await renderApp(t)
 assert.equal((await app.inject("/api/v1/claude-status")).statusCode,404)
 assert.doesNotMatch((await app.inject("/sitemap.xml")).body,/\/claude-risk/)
 for(const lang of Object.keys(languages)){
   const prefix=lang==="zh-CN"?"":"/"+lang
   const path=prefix+"/claude-risk"
   const page=await app.inject(path)
   assert.equal(page.statusCode,404,path)
   assert.match(page.headers["x-robots-tag"],/noindex/)
   assert.ok(!(await app.inject(prefix+"/tools")).body.includes('href="'+path+'"'))
 }
})

test("工具导航的公开链接、检索参数和本地化元数据在直接访问时保持一致",async t=>{
 const {app}=await renderApp(t)
 const sitemap=await app.inject("/sitemap.xml")
 for(const lang of Object.keys(languages)){
   const path=(lang==="zh-CN"?"":"/"+lang)+"/tools"
   assert.ok(sitemap.body.includes("<loc>"+siteOrigin+path+"</loc>"),path)
   const res=await app.inject(path+"?category=cli&q=private-search")
   assert.equal(res.statusCode,200)
   assert.equal(res.headers["x-robots-tag"],"index,follow")
   assert.ok(res.body.includes('rel="canonical" href="'+siteOrigin+path+'"'))
   assert.ok(res.body.includes('href="https://code.claude.com/docs/en/setup"'))
   assert.ok(res.body.includes('href="https://developers.openai.com/codex/cli/"'))
   assert.doesNotMatch(res.body,/private-search/)
   const ld=JSON.parse(res.body.match(/application\/ld\+json">([^<]*)<\/script>/)[1])
   assert.equal(ld["@type"],"CollectionPage")
   assert.equal(ld.inLanguage,lang)
   if(lang==="en")assert.equal(ld.name,"Tool directory")
   if(lang==="zh-CN")assert.equal(ld.name,"工具导航")
 }
 assert.equal((await app.inject("/tools/not-a-page")).statusCode,404)
})

test("公开访客验真按授权关联站点，撤销后立即退出站点地图和搜索元数据",async t=>{
 const {app,db}=await renderApp(t)
 const model=(await getModels(db)).find(item=>item.id==="gpt")
 await personalFixture(db,"shared",{service:entry.id,domain:entry.domain,brief:{providerName:"Override",modelAlias:"team/restricted"}})
 await personalFixture(db,"unlisted",{expires:Date.now()+3600000,brief:{providerName:"Lab Relay",domain:"lab.example"}})
 await personalFixture(db,"domain-only",{brief:{domain:"public.example"}})
 await personalFixture(db,"sensitive",{model:"",brief:{providerName:"admin@secret.example",domain:"https://api.example/team?token=hidden",modelAlias:"custom-secret-model",verdict:"DO-NOT-PRINT"}})
 await personalFixture(db,"private-host",{brief:{domain:"private.internal",providerName:"sk-never-expose"}})
 await personalFixture(db,"private",{shared:0,expires:Date.now()+3600000})
 await personalFixture(db,"previous",{expires:Date.now()-10})
 await personalFixture(db,"simulation",{brief:{origin:"demo"}})
 await personalFixture(db,"stale",{service:entry.id,domain:"old.example"})
 await personalFixture(db,"deleted")
 await db.run("DELETE FROM private_runs WHERE run_id='deleted'")
 const sitemap=await app.inject("/sitemap.xml")
 assert.match(sitemap.headers["cache-control"],/no-store/)
 for(const id of ["shared","unlisted","domain-only"]){
   assert.ok(sitemap.body.includes("<loc>"+siteOrigin+"/check/"+id+"</loc>"))
   assert.ok(sitemap.body.includes("<loc>"+siteOrigin+"/en/check/"+id+"</loc>"))
 }
 for(const id of ["private","previous","simulation","stale","deleted"]){
   assert.ok(!sitemap.body.includes("/check/"+id+"</loc>"),id)
   const res=await app.inject("/check/"+id)
   assert.equal(res.headers["x-robots-tag"],"noindex,nofollow",id)
   assert.doesNotMatch(res.body,/rel="canonical"|application\/ld\+json|Test &amp; Cloud|private-viewer/)
 }
 const page=await app.inject("/en/check/shared?verify=private-signature")
 assert.equal(page.headers["x-robots-tag"],"index,follow")
 assert.match(page.headers["cache-control"],/no-store/)
 const reportName="Test & Cloud · "+model.name+" · API Relay Authenticity Report"
 const title=reportName.replace("&","&amp;")+" · RelayScope"
 assert.ok(page.body.includes("<title>"+title+"</title>"))
 assert.ok(page.body.includes('<meta property="og:title" content="'+title+'">'))
 assert.ok(page.body.includes('rel="canonical" href="'+siteOrigin+'/en/check/shared"'))
 assert.ok(page.body.includes('hreflang="ar" href="'+siteOrigin+'/ar/check/shared"'))
 assert.ok(page.body.includes('href="/en/site/directory-12/uocode.example"'))
 assert.ok(page.body.includes('href="/en/model/gpt"'))
 assert.doesNotMatch(page.body,/private-viewer|Override|restricted|sk-never-expose|private-signature|internal\.example/)
 const ld=JSON.parse(page.body.match(/application\/ld\+json">([^<]*)<\/script>/)[1])
 assert.equal(ld["@type"],"Report")
 assert.equal(ld.name,reportName)
 assert.equal(ld.headline,reportName)
 assert.equal(ld.datePublished,new Date(testedAt).toISOString())
 assert.equal(ld.about[0].name,entry.name)
 assert.equal(ld.about[0].url,"https://"+entry.domain)
 assert.equal(ld.about[1].name,model.name)
 assert.equal(ld.inLanguage,"en")
 assert.match(page.body,/<noscript>[\s\S]*does not endorse[\s\S]*<\/noscript>/i)
 assert.doesNotMatch(page.body,/本报告基于|中转站API真伪检测报告/)
 const metadata=await app.inject({url:"/en/check/shared",headers:{accept:"application/json"}})
 assert.deepEqual(metadata.json(),ld)
 assert.match(metadata.headers.vary,/Accept/)
 assert.ok(ld.description.includes("Test & Cloud")&&ld.description.includes(model.name)&&ld.description.includes("Jan 3, 2026"))
 assert.match((await app.inject("/check/unlisted")).body,/<title>Lab Relay · [^<]+中转站API真伪检测报告/)
 assert.match((await app.inject("/check/domain-only")).body,/<title>public\.example · /)
 for(const id of ["private-host","sensitive"]){
   const res=await app.inject("/en/check/"+id)
   assert.doesNotMatch(res.body,/private\.internal|sk-never-expose|secret\.example|team\/restricted|api\.example|custom-secret-model|DO-NOT-PRINT|private-viewer|自定义/)
 }
 // Unsharing does not bump the catalog revision. Test the next request against the warm directory.
 await db.run("UPDATE run_visibility SET is_shared=0,service_id=NULL,bound_domain=NULL WHERE run_id='shared'")
 assert.doesNotMatch((await app.inject("/sitemap.xml")).body,/\/check\/shared</)
 const withdrawn=await app.inject("/en/check/shared")
 assert.equal(withdrawn.headers["x-robots-tag"],"noindex,nofollow")
 const noLongerShared=await app.inject({url:"/en/check/shared",headers:{accept:"application/json"}})
 assert.equal(noLongerShared.json(),null)
 assert.doesNotMatch(withdrawn.body,/Test &amp; Cloud|application\/ld\+json|rel="canonical"/)
})

test("仅公开有效线路、可见分组和在用服务商的正式平台报告可被收录",async t=>{
 const {app,db}=await renderApp(t)
 const model=(await getModels(db)).find(item=>item.id==="gpt")
 const rows=[
   ["collector","collector"],["supplier","supplier"],["demo","demo"],["personal","user"],["legacy","collector"],
   ["removed","supplier",0],["disabled-line","collector",1,"retired"],["removed-group","collector",1,"main","gone"],
   ["other-model","collector",1,"main","g1","sonnet"]
 ]
 for(const [id,origin,published=1,line="main",group="g1",modelId="gpt"] of rows){
   await db.run("INSERT INTO model_checks(run_id,service_id,group_id,model_id,line_id,tested_at,is_published,origin,evidence) VALUES(?,?,?,?,?,?,?,?,?)",
    [id,entry.id,group,modelId,line,testedAt,published,origin,JSON.stringify({address:"sensitive-path"})])
   await db.run("INSERT INTO report_scores(run_id,suite_num,version_label,verdict,score,ability,assessment) VALUES(?,1,'example','consistent',90,90,'{}')",[id])
 }
 await db.run("INSERT INTO user_checks(run_id,viewer_hash) VALUES('legacy','hidden-user')")
 const sitemap=(await app.inject("/sitemap.xml")).body
 for(const [id] of rows){
   const visible=id==="collector"||id==="supplier"
   assert.equal(sitemap.includes("/check/"+id+"</loc>"),visible,id)
   const page=await app.inject("/check/"+id)
   assert.equal(page.headers["x-robots-tag"],visible?"index,follow":"noindex,nofollow",id)
   assert.doesNotMatch(page.body,/sensitive-path|hidden-user/)
   if(visible){
     const title="Test &amp; Cloud · "+model.name+" · 中转站API真伪检测报告 · RelayScope"
     assert.ok(page.body.includes("<title>"+title+"</title>"))
     assert.ok(page.body.includes('<meta property="og:title" content="'+title+'">'))
     assert.match(page.body,/<meta name="description" content="[^"]*2026年1月3日/)
     assert.match(page.body,/与目标型号吻合/)
     const crawl=page.body.match(/<noscript>([\s\S]+?)<\/noscript>/)?.[1]??""
     assert.equal(crawl.split("中转站 API 的自动化真伪与质量检测").length,2)
     assert.match(crawl,/不构成对服务商的推荐、背书或担保/)
   }else assert.doesNotMatch(page.body,/Test &amp; Cloud|rel="canonical"/)
 }
 const hidden=async()=>{
   assert.doesNotMatch((await app.inject("/sitemap.xml")).body,/\/check\//)
   assert.equal((await app.inject("/check/supplier")).headers["x-robots-tag"],"noindex,nofollow")
 }
 await db.run("UPDATE service_groups SET profile=? WHERE service_id=?",[JSON.stringify({...entry.groups[0],hidden:true}),entry.id])
 await hidden()
 await db.run("UPDATE service_groups SET profile=? WHERE service_id=?",[JSON.stringify({...entry.groups[0],hidden:false}),entry.id])
 assert.match((await app.inject("/sitemap.xml")).body,/\/check\/supplier</)
 await db.run("INSERT INTO target_history(service_id,group_id,model_id,valid_from) VALUES(?,'g1','gpt',?)",[entry.id,testedAt+1])
 await hidden()
 await db.run("DELETE FROM target_history WHERE service_id=?",[entry.id])
 await db.run("UPDATE services SET active=0 WHERE service_id=?",[entry.id])
 await hidden()
 await db.run("UPDATE services SET active=1,profile=? WHERE service_id=?",[JSON.stringify({...entry,simulated:true}),entry.id])
 await hidden()
})

test("报告地图跨页保持原有网站和型号，每个公开报告的各语言网址仅出现一次",async t=>{
 const {app,db}=await renderApp(t)
 const urls=xml=>Array.from(xml.matchAll(/<loc>([^<]+)<\/loc>/g),m=>m[1])
 const base=urls((await app.inject("/sitemap.xml")).body)
 const length=2501
 const fixtures=Array.from({length},(_,i)=>["public-"+i,"viewer","gpt",testedAt,"{}","{}"])
 await db.transaction(async tx=>{
   await batchInsert(tx,"INSERT INTO private_runs(run_id,viewer_hash,model_id,tested_at,brief,report)",fixtures)
   await batchInsert(tx,"INSERT INTO run_visibility(run_id,is_shared,expires_at)",fixtures.map(([id])=>[id,1,0]))
 })
 const index=await app.inject("/sitemap.xml")
 assert.deepEqual(urls(index.body),[siteOrigin+"/sitemap-1.xml",siteOrigin+"/sitemap-2.xml"])
 const first=urls((await app.inject("/sitemap-1.xml")).body)
 const last=urls((await app.inject("/sitemap-2.xml")).body)
 assert.equal(first.length,30000)
 assert.ok(last.length>0&&last.length<=30000)
 const total=new Set([...first,...last])
 assert.equal(total.size,first.length+last.length)
 assert.equal(total.size,base.length+length*Object.keys(languages).length)
 assert.ok(base.every(path=>total.has(path)))
 assert.ok(total.has(siteOrigin+"/ar/check/public-0")&&total.has(siteOrigin+"/check/public-2500"))
 assert.equal((await app.inject("/sitemap-3.xml")).statusCode,404)
})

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

test("规则中心的合并主题可访问，旧主题跳转到规范网址并进入站点地图",async t=>{
 const {app}=await renderApp(t)
 const sitemap=(await app.inject("/sitemap.xml")).body
 for(const path of ["rules","about","positions","account-rules","owner-terms","verification-rules","offer-rules","terms","privacy"]){
   const res=await app.inject("/"+path)
   assert.equal(res.statusCode,200,path)
   assert.ok(res.body.includes('rel="canonical" href="'+siteOrigin+'/'+path+'"'),path)
   assert.ok(res.body.includes('hreflang="zh-TW" href="'+siteOrigin+'/zh-TW/'+path+'"'),path)
   assert.ok(sitemap.includes("<loc>"+siteOrigin+"/"+path+"</loc>"),path)
 }
 for(const [alias,target] of Object.entries(ruleAliases)){
   const res=await app.inject("/"+alias)
   assert.equal(res.statusCode,301,alias)
   assert.equal(res.headers.location,"/"+target,alias)
   assert.ok(!sitemap.includes("<loc>"+siteOrigin+"/"+alias+"</loc>"),alias)
   const page=await app.inject("/"+target)
   assert.equal(page.statusCode,200,target)
   assert.ok(page.body.includes('rel="canonical" href="'+siteOrigin+"/"+target.split("?")[0]+'"'),target)
 }
 for(const [lang,alias,target] of [
   ["fr","feedback","account-rules?section=reviews"],
   ["ar","certification","owner-terms?section=certification"],
   ["ja","probe-rules","verification-rules?section=probe"]
 ]){
   const old=await app.inject("/"+lang+"/"+alias)
   const destination="/"+lang+"/"+target
   assert.equal(old.statusCode,301,lang+"/"+alias)
   assert.equal(old.headers.location,destination,lang+"/"+alias)
   const page=await app.inject(destination)
   assert.equal(page.statusCode,200,destination)
   assert.ok(page.body.includes('rel="canonical" href="'+siteOrigin+"/"+lang+"/"+target.split("?")[0]+'"'),destination)
 }
 const old=await app.inject("/about?section=heat")
 assert.match(old.body,/<title>展示口径 · /)
 assert.ok(old.body.includes('rel="canonical" href="'+siteOrigin+'/positions"'))
 assert.ok(old.body.includes('hreflang="en" href="'+siteOrigin+'/en/positions"'))
 const identity=await app.inject("/about?section=identity")
 assert.match(identity.body,/<title>评测方法 · /)
 assert.ok(identity.body.includes('rel="canonical" href="'+siteOrigin+'/about"'))
})

test("正式模式的样例站点直链和旧域名均返回 404，不在页面或重定向中泄露样例资料",async t=>{
 const {app,db}=await renderApp(t)
 const path="/site/directory-12/uocode.example"
 assert.equal((await app.inject(path)).statusCode,200)
 await db.run("UPDATE services SET profile=? WHERE service_id=?",[JSON.stringify({...entry,simulated:true}),entry.id])
 await db.run("UPDATE app_config SET revision=revision+1")
 for(const url of [path+"?group=g1","/en/site/directory-12","/site/directory-12/old.example","/site/34.html","/api/v1/catalog/services/directory-12"]){
   const page=await app.inject(url)
   assert.equal(page.statusCode,404,url)
   assert.equal(page.headers.location,undefined)
   assert.doesNotMatch(page.body,/uocode\.example|Public summary|Test &amp; Cloud/)
 }
})

test("旧站按导入映射永久跳转，canonical、结构化数据和多语言网址无需运行脚本",async t=>{
 const {app,db}=await renderApp(t)
 const detail="/site/directory-12/uocode.example"
 for(const [from,to] of [
   ["/site.php?id=34&target=web&tab=feedback&token=drop",detail+"?target=web&section=reviews"],
   ["/site/34.html?tab=pricing",detail+"?section=groups"],
   ["/en/site/34.html?tab=history&group=g1","/en"+detail+"?group=g1&section=groups"],
   ["/site/directory-12?target=web",detail+"?target=web"],["/site/directory-12/old.example",detail],
   ["/site/directory-12/old.example?section=identity&reportsPage=2",detail+"?section=identity&reportsPage=2"],
   ["/site/directory-12?section=identity&reportsPage=-1",detail+"?section=identity"],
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
 assert.match(html.body,/<title>Is Test &amp; Cloud reliable\? API relay authenticity and stability review · RelayScope<\/title>/)
 assert.ok(html.body.includes('rel="canonical" href="'+siteOrigin+'/en'+detail+'"'))
 assert.ok(html.body.includes('hreflang="ar" href="'+siteOrigin+'/ar'+detail+'"'))
 assert.equal(JSON.parse(html.body.match(/application\/ld\+json">([^<]*)<\/script>/)[1]).about.name,entry.name)
 assert.doesNotMatch(html.body,/other\.example/)
 assert.match((await app.inject("/providers")).body,/href="\/site\/directory-12\/uocode.example"/)
 const map=await app.inject("/sitemap.xml")
 assert.match(map.body,/\/site\/directory-12\/uocode\.example<\/loc>/)
 assert.match(map.body,/\/fr-CA\/providers<\/loc>/)
 assert.doesNotMatch(map.body,/\/(?:ops|account|login|check|supplier)(?:\/|[?#<])|site\.php/)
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

test("官网超时允许 15 分钟后手动补测，复用并发结果并保留原始失败样本",async t=>{
 const {app,db}=await instance(t,"live","public_web_retry",{DIRECTORY_WEB_CHECKS:"1"})
 await db.transaction(tx=>saveService(tx,entry,"QA"))
 const {request}=await browser(app)
 const other=(await browser(app)).request
 const lookup=dns.lookup,original=https.request
 t.after(()=>{dns.lookup=lookup;https.request=original;syncBuiltinESMExports()})
 t.mock.timers.enable({apis:["Date"],now:Date.UTC(2026,11,22,10,2,32)})
 dns.lookup=async()=>({address:"93.184.216.34",family:4})
 let calls=0
 https.request=(_,callback)=>{
   const req=new EventEmitter()
   req.end=()=>queueMicrotask(()=>{
     if(++calls===1)return req.emit("error",Object.assign(Error("Timeout"),{code:"ETIMEDOUT"}))
     const res=new EventEmitter()
     res.statusCode=200
     res.destroy=()=>{}
     callback(res)
     res.emit("data",Buffer.from("Back online"))
     res.emit("end")
   })
   return req
 }
 syncBuiltinESMExports()
 const input={service:entry.id},manual={...input,recheck:true}
 const failed=await request("web-status",input)
 assert.equal(failed.code,"超时")
 t.mock.timers.tick(15*60000-1)
 assert.deepEqual(await other("web-status",manual),failed)
 t.mock.timers.tick(1)
 assert.deepEqual(await request("web-status",input),failed)
 assert.equal(calls,1)
 const [latest,second]=await Promise.all([request("web-status",manual),other("web-status",manual)])
 assert.deepEqual(second,latest)
 assert.equal(latest.status,"normal")
 assert.equal(latest.checkedAt-failed.checkedAt,15*60000)
 t.mock.timers.tick(15*60000)
 assert.deepEqual(await request("web-status",manual),latest)
 assert.equal(calls,2)
 const history=await db.rows("SELECT payload FROM measurements WHERE service_id=? ORDER BY measured_at",[entry.id])
 assert.deepEqual(history.map(row=>JSON.parse(row.payload).status),["down","normal"])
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
