import assert from "node:assert/strict"
import test from "node:test"
import {createApp} from "../server/app.ts"
import {admin,browser,instance,random,testEnv} from "./support.mjs"
import {authSettings,sealAuthData} from "../server/auth-settings.ts"

const origin="https://portal.example"
const address="tester@qa.example"

test("未配置邮件可用账号密码注册，开启邮箱注册时必须验证，关闭后保留邮箱登录、找回密码和人机验证",async t=>{
  const env={...testEnv("live","registration_modes"),AUTH_KEY:random(),PUBLIC_ORIGIN:origin}
  const inbox=new Map()
  const {app,db}=await createApp({env,staticFiles:false,worker:false,mailDelivery:async(_,msg)=>{
    inbox.set(msg.to,msg.text.match(/\b\d{6}\b/)[0])
  }})
  t.after(()=>app.close())
  const owner=await admin(app)
  const {request}=await browser(app)
  assert.deepEqual(await request("account/auth-options"),{mail:false,emailRegistration:false,providers:[]})
  const credentials={handle:"NoMailRequired",password:random()}
  await request("account/register",{...credentials,nickname:"风筝"})
  assert.deepEqual(await request("account/email"),{email:null,passwordSet:true})
  const account=await request("account")
  assert.equal(account.profile.nickname,"风筝")
  assert.equal(account.messages.filter(message=>message.title==="欢迎加入").length,1)
  assert.equal(inbox.size,0)
  const config=await authSettings(db,env)
  config.emailRegistration=true
  await owner("ops/auth",config,400)
  config.mail={enabled:true,host:"smtp.qa.example",port:465,secure:true,user:"mail-user",from:"no-reply@qa.example",password:random()}
  config.providers.github={enabled:true,clientId:"qa-client",secret:random()}
  config.revision=(await owner("ops/auth",config)).revision
  const {request:verified}=await browser(app)
  assert.equal((await verified("account/auth-options")).emailRegistration,true)
  const previous=(await browser(app)).request
  await previous("account/login",credentials)
  assert.deepEqual(await previous("account/email"),{email:null,passwordSet:true})
  const login={handle:"MailRequired",password:random()}
  await verified("account/register",login,400)
  await verified("account/email/request",{purpose:"register",email:address})
  await verified("account/register",{...login,email:address,code:inbox.get(address)})
  assert.equal((await verified("account/email")).email,address)
  config.emailRegistration=false
  config.revision=(await owner("ops/auth",config)).revision
  const {request:plain}=await browser(app)
  assert.deepEqual(await plain("account/auth-options"),{mail:true,emailRegistration:false,providers:["github"]})
  await plain("account/email/request",{purpose:"register",email:"other@qa.example"},409)
  assert.equal(inbox.size,1)
  const plainLogin={handle:"SimpleAccount",password:random()}
  await plain("account/register",{...plainLogin,email:address,code:"000000"},400)
  await plain("account/register",plainLogin)
  assert.deepEqual(await plain("account/email"),{email:null,passwordSet:true})
  const existing=(await browser(app)).request
  await existing("account/login",login)
  assert.deepEqual(await existing("account/email"),{email:address,passwordSet:true})
  const {request:mailLogin}=await browser(app)
  await mailLogin("account/email/request",{purpose:"login",email:address})
  await mailLogin("account/email/login",{email:address,code:inbox.get(address)})
  assert.equal((await mailLogin("account/email")).email,address)
  const {request:reset}=await browser(app)
  await reset("account/email/request",{purpose:"reset",email:address})
  await reset("account/password/reset",{email:address,code:inbox.get(address),newPassword:random()})
  await mailLogin("account/email",undefined,401)
  config.turnstile={enabled:true,actions:["register"],secret:random(),siteKey:"qa-site"}
  await owner("ops/auth",config)
  const {request:protectedUser}=await browser(app)
  const blocked=await protectedUser("account/register",{handle:"ProtectedAccount",password:random()},403)
  assert.match(blocked.error,/人机验证/)
  assert.equal((await db.rows("SELECT member_id FROM members")).length,3)
})

test("快捷授权同时遵循注册和登录保护，保存后按入口校验，关闭后不再要求令牌",async t=>{
  const {app,db,env}=await instance(t,"live","auth_social_scope",{PUBLIC_ORIGIN:origin})
  const owner=await admin(app)
  const {request}=await browser(app)
  const config=await authSettings(db,env)
  config.providers.github={enabled:true,clientId:"client-id",secret:random()}
  config.turnstile={enabled:true,siteKey:"qa-site",secret:random(),actions:["register"]}
  const saved=await owner("ops/auth",config)
  const start={provider:"github",next:"account"}
  const register={...start,entry:"register"}
  for(const input of [start,register])
    assert.match((await request("account/oauth/start",input,403)).error,/人机验证/)
  const checked=[]
  t.mock.method(globalThis,"fetch",async(url,init)=>{
    assert.equal(String(url),"https://challenges.cloudflare.com/turnstile/v0/siteverify")
    assert.equal(init.body.get("secret"),config.turnstile.secret)
    const action=init.body.get("response")
    checked.push(action)
    return Response.json({success:true,hostname:new URL(origin).hostname,action})
  })
  const send=(input,action,expected=200)=>request("account/oauth/start",input,expected,{"x-turnstile-token":action})
  await send(start,"register")
  const update={...config,revision:saved.revision,turnstile:{...config.turnstile,secret:"",actions:["login","register"]}}
  const both=await owner("ops/auth",update)
  assert.deepEqual((await owner("ops/auth")).turnstile,both.turnstile)
  await send(start,"login")
  await send(register,"login",403)
  await send(register,"register")
  await owner("ops/auth",{...update,revision:both.revision,turnstile:{...update.turnstile,enabled:false}})
  assert.equal((await request("account/auth-options")).turnstile,undefined)
  assert.ok((await request("account/oauth/start",register)).url)
  assert.deepEqual(checked,["register","login","login","register"])
})

test("未配置邮箱时并发注册同一账号只创建一个用户、一条欢迎消息和一个登录会话",async t=>{
  const env={...testEnv("live","registration_concurrent"),PUBLIC_ORIGIN:origin}
  const {app,db}=await createApp({env,staticFiles:false,worker:false})
  t.after(()=>app.close())
  await admin(app)
  const clients=await Promise.all([browser(app),browser(app)])
  const results=await Promise.all(clients.map(({request},i)=>request("account/register",{
    handle:i?"SimpleAccount":"simpleaccount",password:random()
  },[200,409])))
  assert.equal(results.filter(result=>result.ok).length,1)
  const accounts=await Promise.all(clients.map(({request})=>request("account")))
  assert.equal(accounts.filter(account=>account.member).length,1)
  assert.deepEqual(accounts.flatMap(account=>account.messages.map(message=>message.title)),["欢迎加入"])
  assert.equal((await db.rows("SELECT member_id FROM members")).length,1)
  assert.equal((await db.rows("SELECT member_id FROM member_emails")).length,0)
})

test("旧版认证配置按邮件状态迁移，旧后台保存其他设置不会覆盖已明确关闭的邮箱注册",async t=>{
  const {app,db,env}=await instance(t,"live","auth_upgrade")
  const owner=await admin(app)
  const {revision,emailRegistration,...legacy}=await authSettings(db,env)
  const {request}=await browser(app)
  for(const enabled of [false,true]){
    legacy.mail.enabled=enabled
    await db.run("UPDATE auth_settings SET sealed=? WHERE slot=1",[sealAuthData(env,"settings/"+revision,legacy)])
    assert.equal((await request("account/auth-options")).emailRegistration,enabled)
    assert.equal((await owner("ops/auth")).emailRegistration,enabled)
  }
  const saved=await owner("ops/auth",{revision,...legacy,emailRegistration:false})
  await owner("ops/auth",{revision:saved.revision,...legacy})
  assert.equal((await request("account/auth-options")).emailRegistration,false)
  assert.equal((await owner("ops/auth")).mail.enabled,true)
})

test("超级管理员不能管理认证密钥，修改配置撤销未使用的验证码",async t=>{
  const {app,db,env,inbox}=await instance(t,"demo","auth_restricted",{PUBLIC_ORIGIN:origin})
  const owner=await admin(app)
  const {request}=await browser(app)
  await request("account/register",{handle:"TestReader",password:random()})
  const {memberId}=await request("session")
  await owner("ops/access",{id:memberId,role:"superadmin"})
  await request("account/operator",{})
  await request("ops/auth",undefined,403)
  await request("ops/auth",{},403)
  const other=(await browser(app)).request
  await other("account/email/request",{purpose:"register",email:address})
  const code=inbox.get(address)
  assert.ok(code)
  const config=await authSettings(db,env)
  await owner("ops/auth",{...config,mail:{...config.mail,port:587}},400)
  await owner("ops/auth",{...config,turnstile:{...config.turnstile,enabled:true,actions:[]}},400)
  await owner("ops/auth",config)
  await other("account/register",{handle:"ReaderOther",password:random(),email:address,code},400)
  assert.equal((await db.rows("SELECT * FROM email_challenges")).length,0)
  assert.ok(!JSON.stringify((await owner("ops/dashboard")).audit).includes(config.mail.password))
})

test("邮件投递失败时验证码不可用，服务端诊断信息不对外显示",async t=>{
  const env={DATA_MODE:"live",DB_CLIENT:"sqlite",SQLITE_PATH:":memory:",SESSION_SECRET:random(),AUTH_KEY:random(),PUBLIC_ORIGIN:origin,TRUST_PROXY:"1"}
  let code,subject
  const {app,db}=await createApp({env,staticFiles:false,worker:false,mailDelivery:async(_,message)=>{
    code=message.text.match(/\b\d{6}\b/)[0]
    subject=message.subject
    throw Error("SMTP TEST diagnostic")
  }})
  t.after(()=>app.close())
  const owner=await admin(app)
  const {request}=await browser(app)
  const config=await authSettings(db,env)
  config.emailRegistration=true
  config.mail={enabled:true,host:"smtp.qa.example",port:465,secure:true,user:"mail-user",from:"no-reply@qa.example",password:random()}
  await owner("ops/auth",config)
  const error=await request("account/email/request",{purpose:"register",email:address,language:"en-CA"},503)
  assert.match(subject,/Account registration code/)
  assert.ok(!JSON.stringify(error).includes("SMTP TEST"))
  assert.match(code,/^\d{6}$/)
  await request("account/register",{handle:"TestReader",password:random(),email:address,code},400)
  assert.equal((await db.rows("SELECT * FROM members")).length,0)
})

test("邮件发送期间关闭 SMTP 会撤销验证码，旧的发码请求不会再次激活它",async t=>{
  const env={DATA_MODE:"live",DB_CLIENT:"sqlite",SQLITE_PATH:":memory:",SESSION_SECRET:random(),AUTH_KEY:random(),PUBLIC_ORIGIN:origin,TRUST_PROXY:"1"}
  const sent=Promise.withResolvers(),done=Promise.withResolvers()
  const {app,db}=await createApp({env,staticFiles:false,worker:false,mailDelivery:async(_,message)=>{
    sent.resolve(message)
    await done.promise
  }})
  t.after(()=>app.close())
  const owner=await admin(app)
  const {request}=await browser(app)
  const config=await authSettings(db,env)
  config.emailRegistration=true
  config.mail={enabled:true,host:"smtp.qa.example",port:465,secure:true,user:"mail-user",from:"no-reply@qa.example",password:random()}
  config.revision=(await owner("ops/auth",config)).revision
  const pending=request("account/email/request",{purpose:"register",email:address},409)
  const message=await Promise.race([sent.promise,pending])
  try{
    config.mail.enabled=false
    config.emailRegistration=false
    await owner("ops/auth",config)
  }finally{done.resolve()}
  await pending
  await request("account/register",{handle:"TestReader",password:random(),email:address,code:message.text.match(/\b\d{6}\b/)[0]},400)
  assert.equal((await db.rows("SELECT * FROM members")).length,0)
})

test("快捷登录拒绝跨会话回调、禁止登录的用户和被禁言的 LINUX DO 身份",async t=>{
  const {app,db,env}=await instance(t,"demo","auth_access",{PUBLIC_ORIGIN:origin})
  const owner=await admin(app)
  const {request}=await browser(app)
  const other=(await browser(app)).request
  const config=await authSettings(db,env)
  for(const id of ["github","linuxdo"])config.providers[id]={enabled:true,clientId:"test-"+id,secret:random()}
  await owner("ops/auth",config)
  const calls=[]
  t.mock.method(globalThis,"fetch",async(url,options)=>{
    calls.push({url:String(url),headers:new Headers(options.headers)})
    if(String(url).endsWith("token"))return Response.json({access_token:"qa-token",token_type:"bearer"})
    return Response.json({id:12345,active:true,silenced:true,email:address})
  })
  const start=async provider=>{
    const {url}=await request("account/oauth/start",{provider})
    return {provider,query:"?code=fixture&state="+new URL(url).searchParams.get("state")}
  }
  const first=await start("github")
  await other("account/oauth/finish",first,400)
  assert.equal(calls.length,0)
  await request("account/oauth/finish",first)
  assert.equal(calls[0].url,"https://github.com/login/oauth/access_token")
  assert.equal(calls[1].headers.get("authorization"),"Bearer qa-token")
  const id=(await request("session")).memberId
  assert.ok(id)
  assert.deepEqual(await request("account/email"),{email:null,passwordSet:false})
  await request("account/logout",{})
  await request("session")
  await request("account/oauth/finish",await start("linuxdo"),400)
  await db.run("UPDATE members SET enabled=0 WHERE member_id=?",[id])
  await request("account/oauth/finish",await start("github"),400)
  assert.equal((await request("session")).memberId,null)
  assert.equal((await db.rows("SELECT * FROM member_identities")).length,1)
})

test("浏览账号安全无需重新登录，修改前可在当前会话确认密码且保留原账号",async t=>{
  const {app}=await instance(t,"live","oauth_confirm",{PUBLIC_ORIGIN:origin})
  const {request}=await browser(app)
  const password=random()
  await request("account/register",{handle:"FreshUser1",password})
  const {memberId}=await request("session")
  const input={expectedMember:memberId,password}
  t.mock.timers.enable({apis:["Date"],now:Date.now()+601000})
  const original=await request("account/oauth/links")
  assert.equal(original.passwordSet,true)
  assert.equal(original.reauthenticate,true)
  await request("account/oauth/confirm",input,403,{"csrf-token":""})
  await request("account/oauth/confirm",{...input,expectedMember:"00000000-0000-4000-8000-000000000001"},409)
  await request("account/oauth/confirm",{...input,password:random()},403)
  assert.equal((await request("account/oauth/links")).reauthenticate,true)
  await request("account/oauth/confirm",input)
  assert.equal((await request("account/oauth/links")).reauthenticate,false)
  assert.equal((await request("session")).memberId,memberId)
  t.mock.timers.tick(600000)
  assert.equal((await request("account/oauth/links")).reauthenticate,true)
})

test("通过已绑定平台确认当前账号，不创建绑定或切换账号",async t=>{
  const {app,db,env}=await instance(t,"live","oauth_social_confirm",{PUBLIC_ORIGIN:origin})
  const owner=await admin(app)
  const config=await authSettings(db,env)
  for(const provider of ["github","linuxdo"])config.providers[provider]={enabled:true,clientId:"test-"+provider,secret:random()}
  await owner("ops/auth",config)
  let subject=101
  t.mock.method(globalThis,"fetch",async input=>String(input).endsWith("token")?
    Response.json({access_token:random(),token_type:"bearer"}):Response.json({id:subject,active:true}))
  const {request}=await browser(app)
  const {url}=await request("account/oauth/start",{provider:"github"})
  await request("account/oauth/finish",{provider:"github",query:"?code=fixture&state="+new URL(url).searchParams.get("state")})
  const {memberId}=await request("session")
  t.mock.timers.enable({apis:["Date"],now:Date.now()+601000})
  assert.equal((await request("account/oauth/links")).reauthenticate,true)
  const proof={provider:"github",expectedMember:memberId,intent:"confirm"}
  await request("account/oauth/start",{...proof,provider:"linuxdo"},403)
  const confirm=async(status)=>{
    const {url}=await request("account/oauth/start",proof)
    return request("account/oauth/finish",{provider:"github",query:"?code=fixture&state="+new URL(url).searchParams.get("state")},status)
  }
  subject=999
  await confirm(403)
  assert.equal((await request("session")).memberId,memberId)
  subject=101
  assert.equal((await confirm(200)).next,"/account/security?oauth=confirmed")
  assert.equal((await request("account/oauth/links")).providers.filter(row=>row.linkedAt).length,1)
  assert.equal((await request("account/oauth/links")).reauthenticate,false)
})

test("绑定需要当前登录和官方身份，撤回授权与跨账号冲突不改变归属，解绑保留可用入口",async t=>{
  const {app,db,env,inbox}=await instance(t,"demo","auth_links",{PUBLIC_ORIGIN:origin})
  const owner=await admin(app)
  const config=await authSettings(db,env)
  for(const provider of ["github","linuxdo"])config.providers[provider]={enabled:true,clientId:"test-"+provider,secret:random()}
  config.revision=(await owner("ops/auth",config)).revision
  let subject=101,pause
  t.mock.method(globalThis,"fetch",async input=>{
    if(String(input).endsWith("token"))return Response.json({access_token:random(),token_type:"bearer"})
    if(pause)await pause()
    return Response.json({id:subject,active:true,email:address})
  })
  const start=async(request,provider,expectedMember)=>{
    const {url}=await request("account/oauth/start",{provider,...(expectedMember?{intent:"link",expectedMember}:{})})
    return {provider,query:"?code=fixture&state="+new URL(url).searchParams.get("state")}
  }
  const {request}=await browser(app)
  const other=(await browser(app)).request
  await request("account/oauth/links",undefined,401)
  await request("account/oauth/finish",await start(request,"github"))
  const {memberId}=await request("session")
  const input={provider:"linuxdo",expectedMember:memberId,intent:"link"}
  await other("account/oauth/start",input,401)
  await request("account/oauth/start",input,403,{"csrf-token":""})
  await request("account/oauth/start",{...input,next:"account"},400)
  await request("account/oauth/start",{...input,subject:"101"},400)
  await request("account/oauth/start",{provider:"github"},409)
  const github=(await request("account/oauth/links")).providers.find(row=>row.provider==="github")
  assert.equal(github.canUnlink,false)
  const remove={provider:"github",expectedMember:memberId,linkedAt:github.linkedAt}
  await request("account/oauth/unlink",remove,409)
  await request("account/oauth/unlink",remove,403,{"csrf-token":""})
  const canceled=await start(request,"linuxdo",memberId)
  await request("account/oauth/finish",{...canceled,query:canceled.query.replace("code=fixture","error=access_denied")},400)
  await request("account/oauth/finish",canceled,400)
  await other("account/oauth/finish",await start(other,"linuxdo"))
  const second=(await other("session")).memberId
  assert.notEqual(second,memberId)
  await other("account/oauth/start",input,409)
  await other("account/oauth/unlink",remove,409)
  const conflict=await start(request,"linuxdo",memberId)
  await other("account/oauth/finish",conflict,400)
  const failed=await request("account/oauth/finish",conflict,409)
  assert.equal(failed.next,"/account/security?oauth=conflict")
  assert.equal((await request("session")).memberId,memberId)
  assert.equal((await other("session")).memberId,second)
  const previous=(await browser(app)).request
  await previous("account/oauth/finish",await start(previous,"github"))
  assert.equal((await previous("session")).memberId,memberId)
  subject=202
  await request("account/oauth/finish",await start(request,"linuxdo",memberId))
  assert.ok((await request("account/oauth/links")).providers.find(row=>row.provider==="github").canUnlink)
  await request("account/oauth/unlink",{...remove,linkedAt:remove.linkedAt+1},409)
  await request("account/email/request",{email:address,purpose:"bind"})
  await request("account/email/verify",{email:address,code:inbox.get(address)})
  config.emailRegistration=false
  config.mail.enabled=false
  config.providers.linuxdo.enabled=false
  config.revision=(await owner("ops/auth",config)).revision
  await request("account/oauth/unlink",remove,409)
  config.mail.enabled=true
  config.revision=(await owner("ops/auth",config)).revision
  await request("account/oauth/unlink",remove)
  await request("account/oauth/unlink",remove,409)
  await previous("account/oauth/links",undefined,401)
  assert.equal((await request("session")).memberId,memberId)
  assert.equal((await other("session")).memberId,second)
  const ready=Promise.withResolvers(),resume=Promise.withResolvers()
  pause=async()=>{ready.resolve();await resume.promise}
  const waiting=await start(request,"github",memberId)
  const pending=request("account/oauth/finish",waiting,401)
  try{await Promise.race([ready.promise,pending]);await request("account/logout",{})}
  finally{resume.resolve()}
  await pending
  assert.equal((await db.rows("SELECT member_id FROM member_identities WHERE provider='github'")).length,0)
  assert.equal((await db.rows("SELECT member_id FROM member_identities WHERE provider='linuxdo'")).length,2)
})
