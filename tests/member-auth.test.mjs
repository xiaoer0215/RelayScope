import test from "node:test"
import assert from "node:assert/strict"
import {createHash,generateKeyPairSync,sign} from "node:crypto"
import {admin,browser,instance,random} from "./support.mjs"
import {authSettings} from "../server/auth-settings.ts"
import {challengeActions,identityProviders} from "../src/sign-in-policy.ts"

const origin="https://directory.qa.example"
const address="member@qa.example"

test("登录设置默认关闭，只有系统主能修改，保存后不返回凭据且防止过期页面覆盖",async t=>{
  const {app,db,env}=await instance(t,"demo","auth_settings",{PUBLIC_ORIGIN:origin})
  await db.run("DELETE FROM auth_settings")
  const {request}=await browser(app)
  assert.deepEqual(await request("account/auth-options"),{mail:false,emailRegistration:false,providers:[]})
  await request("account/email/request",{email:address,purpose:"register"},503)
  await request("account/register",{handle:"ReaderOne",password:random(),email:address},400)
  await request("account/oauth/start",{provider:"github"},403)
  await request("ops/auth",undefined,401)
  await request("ops/auth",{},401)
  const ops=await admin(app)
  const settings=await authSettings(db,env)
  settings.mail={enabled:true,host:"mail.qa.example",port:465,secure:true,user:"test",from:address,password:random()}
  settings.providers.google={enabled:true,clientId:"qa-client",secret:random()}
  settings.turnstile={enabled:true,siteKey:"test-key",secret:random(),actions:["login"]}
  const panel=await ops("ops/auth",settings)
  assert.equal(panel.mail.hasPassword,true)
  assert.equal(panel.providers.google.hasSecret,true)
  assert.equal(panel.turnstile.hasSecret,true)
  const publicData=await request("account/auth-options")
  assert.deepEqual(publicData,{mail:true,emailRegistration:false,providers:["google"],turnstile:{siteKey:"test-key",actions:["login"]}})
  const snapshot=JSON.stringify([panel,await ops("ops/auth"),publicData,await db.rows("SELECT sealed FROM auth_settings")])
  for(const secret of [settings.mail.password,settings.providers.google.secret,settings.turnstile.secret])assert.ok(!snapshot.includes(secret))
  await ops("ops/auth",settings,409)
  settings.revision=panel.revision
  const blank={...settings,mail:{...settings.mail,password:""},providers:{...settings.providers,google:{...settings.providers.google,secret:""}},turnstile:{...settings.turnstile,secret:""}}
  await ops("ops/auth",{...blank,mail:{...blank.mail,host:"new.qa.example"}},400)
  await ops("ops/auth",blank)
  assert.deepEqual(await authSettings(db,env),{...settings,revision:panel.revision+1})
})

test("邮箱注册、密码和验证码登录、找回密码及旧会话失效",async t=>{
  const {app,inbox,db}=await instance(t,"demo","auth_account")
  const {request}=await browser(app)
  const {request:other}=await browser(app)
  const credentials={handle:"RiverReader",password:random()}
  const email=address
  await request("account/email/request",{email:email.toUpperCase(),purpose:"register"})
  await request("account/email/request",{email,purpose:"register"},429)
  const proof={email,code:inbox.get(email)}
  assert.match(proof.code,/^\d{6}$/)
  await other("account/register",{...credentials,...proof},400)
  await request("account/email/login",proof,400)
  await request("account/register",{...credentials,...proof})
  assert.deepEqual(await request("account/email"),{email,passwordSet:true})
  assert.equal((await db.rows("SELECT * FROM email_challenges")).length,0)
  await other("account/login",{handle:email,password:credentials.password})
  assert.equal((await other("account/email")).email,email)
  const {request:codeLogin}=await browser(app)
  await codeLogin("account/email/request",{email,purpose:"login"})
  const login={email,code:inbox.get(email)}
  await codeLogin("account/email/login",login)
  await codeLogin("session")
  await codeLogin("account/email/login",login,400)
  const {request:reset}=await browser(app)
  await reset("account/email/request",{email,purpose:"reset"})
  const newPassword=random()
  await reset("account/password/reset",{email,code:inbox.get(email),newPassword})
  for(const stale of [request,other,codeLogin])await stale("account/email",undefined,401)
  await reset("session")
  await reset("account/login",credentials,401)
  await reset("account/login",{handle:credentials.handle,password:newPassword})
  assert.equal((await reset("account/email")).email,email)
})

test("只用已验证的邮箱和密码注册，邮箱登录忽略大小写且不会将地址作为展示名",async t=>{
  const {app,db,inbox}=await instance(t,"live","mail_only")
  const {request}=await browser(app)
  const email="long.private+address@qa.example",password=random()
  const address="  "+email.toUpperCase()+"  "
  await request("account/email/request",{email:address,purpose:"register"})
  const code=inbox.get(email)
  assert.match(code,/^\d{6}$/)
  const signup={email:address,code,password}
  await request("account/register",{...signup,policiesAccepted:false},400)
  await request("account/register",{...signup,handle:"another@qa.example"},400)
  await request("account/register",{...signup,code:code==="000000"?"000001":"000000"},400)
  assert.equal((await db.rows("SELECT member_id FROM members")).length,0)
  await request("account/register",signup)
  const {member,profile}=await request("account")
  assert.match(member.handle,/^[A-Za-z0-9]{7,15}$/)
  assert.ok(!JSON.stringify({member,profile}).toLowerCase().includes("long.private"))
  assert.deepEqual(await request("account/email"),{email,passwordSet:true})
  const {request:login}=await browser(app)
  await login("account/login",{handle:address,password})
  assert.equal((await login("account")).member.id,member.id)
  const {request:other}=await browser(app)
  inbox.clear()
  await other("account/email/request",{email,purpose:"register"})
  assert.equal(inbox.size,0)
  await other("account/register",signup,400)
  assert.equal((await db.rows("SELECT member_id FROM member_emails")).length,1)
})

test("使用邮箱作为登录账号时必须验证同一地址，关闭邮箱注册后已有邮箱仍可登录",async t=>{
  const {app,db,inbox,env}=await instance(t,"live","mail_account")
  const owner=await admin(app)
  const {request}=await browser(app)
  const email="mailbox@qa.example",password=random()
  await request("account/email/request",{email,purpose:"register"})
  const signup={handle:email.toUpperCase(),email,code:inbox.get(email),password}
  await request("account/register",signup)
  const member=(await request("account")).member
  assert.match(member.handle,/^[A-Za-z0-9]{7,15}$/)
  const settings=await authSettings(db,env)
  await owner("ops/auth",{...settings,emailRegistration:false})
  const {request:login}=await browser(app)
  await login("account/register",{email,password,code:signup.code},400)
  await login("account/register",signup,400)
  await login("account/login",{handle:email,password})
  assert.equal((await login("account")).member.id,member.id)
})

test("验证码只绑定当次操作，过期和连续五次输入错误后失效，未注册邮箱不投递登录邮件",async t=>{
  const {app,inbox,db}=await instance(t,"demo","auth_expiry")
  const {request}=await browser(app)
  await request("account/email/request",{email:address,purpose:"login"})
  assert.equal(inbox.size,0)
  const fields={email:address,handle:"GardenReader",password:random()}
  await request("account/email/request",{email:address,purpose:"register"})
  await db.run("UPDATE email_challenges SET expires_at=0 WHERE purpose='register'")
  await request("account/register",{...fields,code:inbox.get(address)},400)
  const {request:second}=await browser(app)
  fields.email="more@qa.example"
  await second("account/email/request",{email:fields.email,purpose:"register"})
  await second("account/register",{...fields,code:inbox.get(fields.email)})
  const {request:attempt}=await browser(app)
  await attempt("account/email/request",{email:fields.email,purpose:"login"})
  const code=inbox.get(fields.email)
  const wrong=code==="000000"?"000001":"000000"
  for(let i=0;i<5;i++)await attempt("account/email/login",{email:fields.email,code:wrong},400)
  await attempt("account/email/login",{email:fields.email,code},400)
  assert.equal((await attempt("account")).member,null)
})

test("旧账号可继续用密码登录，绑定邮箱还需要当前密码，已绑定后不能覆盖",async t=>{
  const {app,db,inbox}=await instance(t,"demo","auth_existing")
  const credentials={handle:"OldReader",password:random()}
  const {request}=await browser(app)
  await request("account/register",credentials)
  await db.run("DELETE FROM member_emails")
  const {request:old}=await browser(app)
  await old("account/login",credentials)
  await old("session")
  assert.deepEqual(await old("account/email"),{email:null,passwordSet:true})
  await old("account/email/request",{email:address,purpose:"bind"})
  const proof={email:address,code:inbox.get(address)}
  await old("account/email/verify",{...proof,password:random()},403)
  await old("account/email/verify",{...proof,password:credentials.password})
  await old("account/email/request",{email:"next@qa.example",purpose:"bind"},409)
  assert.equal((await old("account/email")).email,address)
})

test("Turnstile 分场景开启，验证动作及域名，服务不可用时停止受保护操作",async t=>{
  const {app,db,env,inbox}=await instance(t,"demo","auth_challenge",{PUBLIC_ORIGIN:origin})
  const ops=await admin(app)
  const {request}=await browser(app)
  const config=await authSettings(db,env)
  config.turnstile={enabled:true,siteKey:"qa-public",secret:random(),actions:["pelican"]}
  config.revision=(await ops("ops/auth",config)).revision
  await request("verification/pelican",{},403)
  await request("verification/jobs",{pelican:true},403)
  await request("verification/jobs",{},400)
  await request("account/email/request",{email:address,purpose:"register"})
  assert.ok(inbox.has(address))
  config.turnstile.actions=[...challengeActions]
  config.revision=(await ops("ops/auth",config)).revision
  for(const path of ["account/register","account/login","account/email/login","account/oauth/start","account/password/reset","verification","verification/jobs","verification/custom","verification/pelican","account/pelican"]){
    const result=await request(path,{email:address},403)
    assert.match(result.error,/人机验证/)
  }
  for(const purpose of ["register","reset","login"])await request("account/email/request",{email:address,purpose},403)
  let result={success:true,hostname:"other.example",action:"register"}
  const calls=[]
  t.mock.method(globalThis,"fetch",async(url,init)=>{
    calls.push([String(url),init.body.get("secret")===config.turnstile.secret,init.body.get("response")])
    return result?Response.json(result):new Response(null,{status:503})
  })
  const requestCode=status=>request("account/email/request",{email:address,purpose:"register"},status,{"x-turnstile-token":"local-proof"})
  await requestCode(403)
  result.hostname=new URL(origin).hostname
  result.action="login"
  await requestCode(403)
  result.action="register"
  await requestCode(200)
  result=null
  await requestCode(503)
  assert.deepEqual(calls,Array(4).fill(["https://challenges.cloudflare.com/turnstile/v0/siteverify",true,"local-proof"]))
})

test("四种快捷登录校验一次性授权流程，按平台及稳定用户标识关联，回调仅跳本站",async t=>{
  const {app,db,env,inbox}=await instance(t,"demo","auth_oauth",{PUBLIC_ORIGIN:origin})
  const ops=await admin(app)
  const settings=await authSettings(db,env)
  for(const provider of identityProviders)settings.providers[provider]={clientId:"client-"+provider,enabled:true,secret:random()}
  await ops("ops/auth",settings)
  const {privateKey,publicKey}=generateKeyPairSync("rsa",{modulusLength:2048})
  const jwk={...publicKey.export({format:"jwk"}),alg:"RS256",use:"sig",kid:"qa"}
  const encode=data=>Buffer.from(JSON.stringify(data)).toString("base64url")
  let provider,authorization,invalidNonce=false,subject="1234"
  const seen=[]
  t.mock.method(globalThis,"fetch",async(input,options)=>{
    const url=new URL(input)
    seen.push(url.hostname)
    if(url.pathname.endsWith("/certs")||url.pathname.endsWith("/jwks.json"))return Response.json({keys:[jwk]})
    if(url.pathname.endsWith("/user"))return Response.json({id:subject,active:true,silenced:false,email:address})
    const params=new URLSearchParams(options.body)
    const challenge=createHash("sha256").update(params.get("code_verifier")).digest("base64url")
    assert.equal(challenge,authorization.get("code_challenge"))
    assert.equal(params.get("redirect_uri"),authorization.get("redirect_uri"))
    const tokens={access_token:random(),token_type:"Bearer",expires_in:3600}
    if(authorization.has("nonce")){
      const now=Math.floor(Date.now()/1000)
      const claims={sub:subject,aud:"client-"+provider,iat:now,exp:now+120,nonce:invalidNonce?"stale":authorization.get("nonce"),email:address,
        iss:provider==="google"?"https://accounts.google.com":"https://oauth.telegram.org"}
      const data=encode({alg:"RS256",kid:"qa"})+"."+encode(claims)
      tokens.id_token=data+"."+sign("RSA-SHA256",Buffer.from(data),privateKey).toString("base64url")
    }
    return Response.json(tokens)
  })
  const signedIn=new Map()
  for(provider of [...identityProviders,"github","google"]){
    const {request}=await browser(app)
    const next=signedIn.has(provider)?"https://external.example":"account/profile"
    const {url}=await request("account/oauth/start",{provider,language:"en",next})
    authorization=new URL(url).searchParams
    assert.equal(authorization.get("redirect_uri"),origin+"/api/v1/account/oauth/callback/"+provider)
    assert.equal(authorization.get("code_challenge_method"),"S256")
    const state=authorization.get("state")
    const finish={provider,query:"?code=fixture&state="+state}
    if(!signedIn.size){
      await request("account/oauth/finish",{...finish,query:"?code=fixture&state=wrong"},400)
      assert.equal(seen.length,0)
    }
    invalidNonce=provider==="google"&&signedIn.has(provider)
    const result=await request("account/oauth/finish",finish,invalidNonce?400:200)
    if(invalidNonce){assert.equal((await request("session")).memberId,null);continue}
    assert.equal(result.next,signedIn.has(provider)?"/en/account":"/en/account/profile")
    const {memberId}=await request("session")
    assert.ok(memberId)
    assert.equal((await request("account")).messages.filter(row=>row.section==="profile"&&row.href==="account/profile").length,1)
    if(signedIn.has(provider))assert.equal(signedIn.get(provider),memberId)
    signedIn.set(provider,memberId)
    await request("account/oauth/finish",finish,400)
    if(provider==="telegram"){
      assert.deepEqual(await request("account/email"),{email:null,passwordSet:false})
      await request("account/email/request",{email:address,purpose:"bind"})
      await request("account/email/verify",{email:address,code:inbox.get(address)})
    }
  }
  assert.equal(new Set(signedIn.values()).size,4)
  assert.equal((await db.rows("SELECT member_id FROM member_identities")).length,4)
  // A signed-in user may connect each provider, without creating a second member
  // or importing the OAuth profile's email (already held by the Telegram member).
  const {request}=await browser(app)
  const credentials={handle:"LinkedReader",password:random()}
  await request("account/register",credentials)
  const {memberId}=await request("session")
  const memberCount=(await db.rows("SELECT member_id FROM members")).length
  const initial=await request("account/email")
  assert.notEqual(initial.email,address)
  subject="5678"
  invalidNonce=false
  for(provider of identityProviders){
    const headers={"x-forwarded-for":"203.0.113."+(1+identityProviders.indexOf(provider))}
    const input={provider,language:"en",intent:"link",expectedMember:memberId}
    const {url}=await request("account/oauth/start",input,200,headers)
    authorization=new URL(url).searchParams
    const finish={provider,query:"?code=fixture&state="+authorization.get("state")}
    const linked=await request("account/oauth/finish",finish,200,headers)
    assert.equal(linked.next,"/en/account/security?oauth=linked")
    assert.equal((await request("session")).memberId,memberId)
    assert.deepEqual(await request("account/email"),initial)
    await request("account/oauth/finish",finish,400,headers)
    await request("account/oauth/start",input,409,headers)
    const other=(await browser(app)).request
    authorization=new URL((await other("account/oauth/start",{provider},200,headers)).url).searchParams
    await other("account/oauth/finish",{provider,query:"?code=fixture&state="+authorization.get("state")},200,headers)
    assert.equal((await other("session")).memberId,memberId)
  }
  const {providers}=await request("account/oauth/links")
  assert.deepEqual(providers.map(item=>item.provider),identityProviders)
  for(const item of providers){
    assert.deepEqual(item,{provider:item.provider,enabled:true,linkedAt:item.linkedAt,canUnlink:true})
    assert.ok(item.linkedAt>0)
    await request("account/oauth/unlink",{provider:item.provider,expectedMember:memberId,linkedAt:item.linkedAt})
    assert.equal((await request("session")).memberId,memberId)
  }
  assert.equal((await db.rows("SELECT member_id FROM members")).length,memberCount)
  assert.deepEqual(await db.rows("SELECT member_id FROM member_identities WHERE member_id=?",[memberId]),[])
  assert.equal((await request("account")).messages.filter(item=>item.section==="security").length,8)
})
