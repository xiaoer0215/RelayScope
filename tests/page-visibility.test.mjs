import test from "node:test"
import assert from "node:assert/strict"
import {admin,browser,instance,member,random} from "./support.mjs"
import {createApp} from "../server/app.ts"
import {authSettings} from "../server/auth-settings.ts"
import {initialConfig} from "../src/config.ts"
import {isPageHidden,normalizeHiddenPages} from "../src/page-visibility.ts"

test("页面可见性保留必要页面，识别语言前缀、查询参数和收藏入口",()=>{
  const hidden=["providers","guide","account/favorites","account/company"]
  assert.deepEqual(normalizeHiddenPages([...hidden,"providers","ops","account","login","register","",null]),hidden)
  assert.deepEqual(normalizeHiddenPages(undefined),[])
  for(const path of ["providers","/en/providers?q=foo","#/account/company","/ja/account/company?x=1","/saved","guide/ratio"])
    assert.equal(isPageHidden(path,hidden),true,path)
  for(const path of ["","/account","/account/profile","/login","/register","/ops","/site/known","models"])
    assert.equal(isPageHidden(path,hidden),false,path)
})

test("管理端隐藏页面后菜单、直达访问和网站地图同步，旧版保存不会重置开关",async t=>{
  const {app,db}=await createApp({env:{DATA_MODE:"live",DB_CLIENT:"sqlite",SQLITE_PATH:":memory:",PUBLIC_ORIGIN:"http://127.0.0.1:19352",SESSION_SECRET:random(),VISIT_SECRET:random(),OFFER_KEY:random()},worker:false})
  t.after(()=>app.close())
  const {hiddenPages:_,...original}=initialConfig.branding
  await db.run("UPDATE app_config SET settings=? WHERE config_id=1",[JSON.stringify({...initialConfig,branding:original})])
  const ops=await admin(app),{request:visitor}=await browser(app)
  const before=(await ops("ops/dashboard")).settings.branding
  assert.deepEqual(before.hiddenPages,[])
  const oldCatalog=await app.inject("/api/v1/catalog")
  const hiddenPages=["providers","guide","account/company","account/replies","account/favorites","announcements"]
  const change={...before,hiddenPages}
  await visitor("ops/branding",change,401)
  for(const bad of [["ops"],["account"],["login"],["register"],["home"],["providers","providers"],["site/abc"],null])
    await ops("ops/branding",{...change,hiddenPages:bad},400)
  const updated=await ops("ops/branding",change)
  assert.deepEqual(updated.hiddenPages,hiddenPages)
  const catalog=await app.inject({url:"/api/v1/catalog",headers:{"If-None-Match":oldCatalog.headers.etag}})
  assert.equal(catalog.statusCode,200)
  assert.deepEqual(catalog.json().settings.branding.hiddenPages,hiddenPages)
  for(const path of ["/providers","/en/providers?q=foo","/account/company","/de/account/replies","/saved","/guide/ratio","/announcements"]){
    const res=await app.inject(path)
    assert.equal(res.statusCode,404,path)
    assert.equal(res.headers["x-robots-tag"],"noindex,nofollow")
    assert.match(res.body,/not-found-server/)
    assert.doesNotMatch(res.body,/href="(?:\/[a-z-]+)?\/providers"/)
  }
  for(const path of ["/","/login","/register","/ops","/account","/account/profile","/tools"])
    assert.equal((await app.inject(path)).statusCode,200,path)
  const home=await app.inject("/")
  assert.doesNotMatch(home.body,/href="\/(providers|guide|announcements)"/)
  assert.match(home.body,/href="\/models"/)
  const sitemap=await app.inject("/sitemap.xml")
  assert.doesNotMatch(sitemap.body,/\/(providers|guide|announcements)<\/loc>/)
  assert.match(sitemap.body,/\/models<\/loc>/)
  await ops("ops/branding",change,409)
  const legacyEdit=await ops("ops/branding",{...original,revision:updated.revision,subtitle:"Legacy edit"})
  assert.deepEqual(legacyEdit.hiddenPages,hiddenPages)
  await ops("ops/branding",{...legacyEdit,hiddenPages:[]})
  assert.equal((await app.inject("/account/company")).statusCode,200)
  assert.equal((await app.inject("/providers")).statusCode,200)
  assert.match((await app.inject("/sitemap.xml")).body,/\/providers<\/loc>/)
})

test("隐藏页的专属读写接口返回 404，保留其他页面、后台审核及已有记录",async t=>{
  const {app}=await instance(t,"live","hidden_api")
  const ops=await admin(app),request=await member(app,"Visible123")
  const account=await request("account")
  const {request:visitor}=await browser(app)
  const branding=(await ops("ops/dashboard")).settings.branding
  const hiddenPages=["submit","verify","offers","announcements","account/profile","account/favorites","account/wallet",
    "account/merchant","account/company","account/replies","account/messages","account/support","account/publish"]
  const hidden=await ops("ops/branding",{...branding,hiddenPages})
  for(const path of ["announcements","announcements/example","account/support/example","offers?service=abc","account/site-reviews","account/messages?page=1",
    "account/support","verification/jobs/example","verification/plans?withDefaults=1","verification/public-reports"])
    assert.equal((await request(path,undefined,404)).error,"找不到该页面或接口",path)
  for(const path of ["account/site-reply","applications","detect","detect/account-groups","detect/account-models","account/company/preview",
    "account/company","account/company/withdraw","account/favorites","account/convert","account/orders","account/redeem",
    "account/merchant/open","account/claims","account/site-profile","account/appeals","account/messages/read","account/offers",
    "account/withdraw","account/support/read","account/support/reply","verification/models","verification/jobs","verification/jobs/abc/finish"])
    assert.equal((await request(path,{},404)).error,"找不到该页面或接口",path)
  assert.equal((await app.inject({method:"POST",url:"/api/v1/account/site-reply",payload:{}})).statusCode,404)
  await request("account/review-reply",{},400)
  await request("account/profile",{nickname:"不能写入"},404)
  assert.equal((await request("account")).profile.nickname,account.profile.nickname)
  assert.equal((await request("account/summary")).member,account.member.id)
  await request("account/checkin",{})
  await request("my-checks?page=1")
  await request("account/appeals")
  await request("account/site-groups",undefined,400)
  await request("account/voucher",{},400)
  await visitor("ops/service/account-groups",{},401)
  await ops("ops/service/account-groups",{},400)
  await ops("ops/review/preview",{},400)
  const more=await ops("ops/branding",{...hidden,hiddenPages:[...hiddenPages,"account/verifications",
    "account/probe","account/reviews","account/benefits"]})
  for(const path of ["account/site-groups","account/appeals","account/grants","my-checks?page=1"])await request(path,undefined,404)
  for(const path of ["account/site-groups","account/voucher","account/trial","account/rotate-grant","account/grants/run","account/grants/run-now","account/grants/test","verification/unshare"])await request(path,{},404)
  await ops("ops/branding",{...more,hiddenPages:[]})
  await request("announcements")
  await request("account/messages")
  await request("my-checks?page=1")
  await visitor("account/site-reviews",undefined,401)
  await request("account/site-reply",{},400)
  await request("account/company",{},400)
})

test("关闭账号安全只阻止账号绑定和变更操作，保留注册、登录及找回密码",async t=>{
  const {app,db,env,inbox}=await instance(t,"live","hidden_security",{PUBLIC_ORIGIN:"https://portal.example"})
  const ops=await admin(app),request=await member(app,"Binding123")
  const config=await authSettings(db,env)
  config.providers.github={enabled:true,clientId:"test-github",secret:random()}
  await ops("ops/auth",config)
  const {memberId}=await request("session")
  const link={intent:"link",provider:"github",expectedMember:memberId}
  const {url}=await request("account/oauth/start",link)
  const branding=(await ops("ops/dashboard")).settings.branding
  await ops("ops/branding",{...branding,hiddenPages:["account/security"]})
  await request("account/oauth/finish",{provider:"github",query:"?error=access_denied&state="+new URL(url).searchParams.get("state")},404)
  await request("account/oauth/start",link,404)
  await request("account/oauth/links",undefined,404)
  await request("account/oauth/unlink",{},404)
  await request("account/oauth/confirm",{},404)
  await request("account/oauth/start",{...link,intent:"confirm"},404)
  await request("account/email",undefined,404)
  await request("account/email/request",{purpose:"bind",email:"binding@qa.example"},404)
  await request("account/email/verify",{},404)
  await request("account/password",{},404)
  assert.equal(inbox.has("binding@qa.example"),false)
  const {request:guest}=await browser(app)
  assert.ok((await guest("account/oauth/start",{provider:"github"})).url)
  await guest("account/email/request",{purpose:"reset",email:"reset@qa.example"})
  const credentials={handle:"Visible234",password:random()}
  await guest("account/register",credentials)
  await (await browser(app)).request("account/login",credentials)
})
