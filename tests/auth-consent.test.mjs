import test from "node:test"
import assert from "node:assert/strict"
import {admin,browser,instance,random} from "./support.mjs"
import {authSettings,openAuthData,sealAuthData} from "../server/auth-settings.ts"

const origin="https://consent.qa.example"
const address="consent@qa.example"

test("登录注册、邮箱验证码和快捷登录必须显式同意协议，拒绝缺失、false和错误类型且不产生认证副作用",async t=>{
  const {app,db,inbox,env}=await instance(t,"live","auth_consent_required",{PUBLIC_ORIGIN:origin})
  const owner=await admin(app)
  const settings=await authSettings(db,env)
  settings.providers.github={enabled:true,clientId:"consent-fixture",secret:random()}
  await owner("ops/auth",settings)
  const {request}=await browser(app,{acceptPolicies:false})
  const credentials={handle:"ConsentReader",password:random()}
  let networkCalls=0
  t.mock.method(globalThis,"fetch",async()=>{networkCalls++;throw Error("Unexpected external authentication request")})
  const endpoints=[
    ["account/register",{...credentials,email:address,code:"000000"}],
    ["account/login",credentials],
    ["account/email/login",{email:address,code:"000000"}],
    ["account/email/request",{email:address,purpose:"register"}],
    ["account/password/reset",{email:address,code:"000000",newPassword:random()}],
    ["account/oauth/start",{provider:"github"}]
  ]
  for(const [path,payload] of endpoints){
    for(const policy of [{},{policiesAccepted:false},{policiesAccepted:"true"},{policiesAccepted:1}]){
      const result=await request(path,{...payload,...policy},400)
      if(!Object.hasOwn(policy,"policiesAccepted")||policy.policiesAccepted===false)
        assert.equal(result.error,"请先阅读并同意用户协议和隐私政策。")
    }
  }
  assert.equal(networkCalls,0)
  assert.equal(inbox.size,0)
  assert.equal((await db.rows("SELECT member_id FROM members")).length,0)
  assert.equal((await db.rows("SELECT address_hash FROM email_challenges")).length,0)
  assert.equal((await db.rows("SELECT session_hash FROM oauth_flows")).length,0)
  assert.equal((await request("session")).memberId,null)
})

test("显式同意后可完成邮箱注册、密码登录、邮箱登录和重置，缺失同意不消耗有效验证码",async t=>{
  const {app,db,inbox}=await instance(t,"live","auth_consent_flow")
  const {request}=await browser(app,{acceptPolicies:false})
  const credentials={handle:"ConsentReader",password:random()}
  await request("account/email/request",{email:address,purpose:"register",policiesAccepted:true})
  const registration={...credentials,email:address,code:inbox.get(address)}
  await request("account/register",registration,400)
  assert.equal((await db.rows("SELECT address_hash FROM email_challenges")).length,1)
  await request("account/register",{...registration,policiesAccepted:true})
  const original=(await request("session")).memberId
  assert.ok(original)
  const passwordLogin=(await browser(app,{acceptPolicies:false})).request
  await passwordLogin("account/login",credentials,400)
  await passwordLogin("account/login",{...credentials,policiesAccepted:true})
  assert.equal((await passwordLogin("session")).memberId,original)
  const emailLogin=(await browser(app,{acceptPolicies:false})).request
  await emailLogin("account/email/request",{email:address,purpose:"login",policiesAccepted:true})
  const proof={email:address,code:inbox.get(address)}
  await emailLogin("account/email/login",proof,400)
  assert.equal((await db.rows("SELECT address_hash FROM email_challenges WHERE purpose='login'")).length,1)
  await emailLogin("account/email/login",{...proof,policiesAccepted:true})
  assert.equal((await emailLogin("session")).memberId,original)
  const reset=(await browser(app,{acceptPolicies:false})).request
  await reset("account/email/request",{email:address,purpose:"reset",policiesAccepted:true})
  const newPassword=random(),resetProof={email:address,code:inbox.get(address),newPassword}
  await reset("account/password/reset",resetProof,400)
  await reset("account/password/reset",{...resetProof,policiesAccepted:true})
  await passwordLogin("account/email",undefined,401)
  await emailLogin("account/email",undefined,401)
  await reset("session")
  await reset("account/login",{handle:credentials.handle,password:newPassword,policiesAccepted:true})
  assert.equal((await reset("session")).memberId,original)
})

test("快捷登录将协议同意绑定到服务端一次性流程，未同意的旧流程不能在回调时建立账号",async t=>{
  const {app,db,env}=await instance(t,"live","auth_consent_oauth",{PUBLIC_ORIGIN:origin})
  const owner=await admin(app)
  const settings=await authSettings(db,env)
  settings.providers.github={enabled:true,clientId:"consent-fixture",secret:random()}
  await owner("ops/auth",settings)
  const {request}=await browser(app,{acceptPolicies:false})
  let networkCalls=0
  t.mock.method(globalThis,"fetch",async input=>{
    networkCalls++
    return String(input).endsWith("token")?Response.json({access_token:random(),token_type:"bearer"}):Response.json({id:7654321})
  })
  const begin=async()=>{
    const {url}=await request("account/oauth/start",{provider:"github",policiesAccepted:true})
    return {provider:"github",query:"?code=fixture&state="+new URL(url).searchParams.get("state")}
  }
  const old=await begin()
  const [row]=await db.rows("SELECT session_hash,sealed FROM oauth_flows")
  const flow=openAuthData(env,"oauth/"+row.session_hash,row.sealed)
  assert.equal(flow.policiesAccepted,true)
  delete flow.policiesAccepted
  await db.run("UPDATE oauth_flows SET sealed=? WHERE session_hash=?",[sealAuthData(env,"oauth/"+row.session_hash,flow),row.session_hash])
  await request("account/oauth/finish",old,400)
  assert.equal(networkCalls,0)
  assert.equal((await db.rows("SELECT session_hash FROM oauth_flows")).length,0)
  assert.equal((await request("session")).memberId,null)
  await request("account/oauth/finish",await begin())
  assert.equal(networkCalls,2)
  assert.ok((await request("session")).memberId)
  assert.equal((await db.rows("SELECT member_id FROM members")).length,1)
})
