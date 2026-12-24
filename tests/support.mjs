import assert from "node:assert/strict"
import {randomBytes} from "node:crypto"
import {createApp} from "../server/app.ts"
import {authSettings,sealAuthData} from "../server/auth-settings.ts"
const mailboxes=new WeakMap()
const random=()=>randomBytes(32).toString("hex")
const useMysql=process.env.RS_TEST_MYSQL==="1"
function testEnv(mode,schema){
  const prefix=process.env.RS_TEST_SCHEMA
  if(useMysql&&!/^rsqa_[a-z0-9_]{2,30}$/.test(prefix??""))throw Error("Select a fresh local rsqa_* test database prefix with RS_TEST_SCHEMA")
  const database=useMysql?{
    DB_CLIENT:"mysql",MYSQL_HOST:"127.0.0.1",MYSQL_PORT:process.env.MYSQL_PORT,MYSQL_USER:"rs_qa",
    MYSQL_PASSWORD_FILE:process.env.MYSQL_PASSWORD_FILE,MYSQL_CA_FILE:process.env.MYSQL_CA_FILE,MYSQL_VERIFY_IDENTITY:"0",
    MYSQL_DATABASE:prefix+"_"+schema
  }:{DB_CLIENT:"sqlite",SQLITE_PATH:":memory:"}
  return {...database,DATA_MODE:mode,SESSION_SECRET:random(),TRUST_PROXY:"1",COLLECTOR_SECRET:random(),PROBE_ORIGINS:"https://api.lab.example,https://api.cloudpier.example",PROBE_LINE:"main",SUPPLIER_KEY:random(),COMPANY_KEY:random(),OFFER_KEY:random()}
}
async function instance(t,mode,schema=mode,overrides={}){
  const env={...testEnv(mode,schema),AUTH_KEY:random(),...overrides}
  const inbox=new Map()
  const {app,db}=await createApp({env,staticFiles:false,worker:false,mailDelivery:async(_,message)=>{
    inbox.set(message.to,message.text.match(/\b\d{6}\b/)?.[0])
  }})
  t.after(()=>app.close())
  // Legacy community fixtures still use the real register endpoint. Only mail delivery is local.
  const {revision,...settings}=await authSettings(db,env)
  settings.emailRegistration=true
  settings.mail={enabled:true,host:"smtp.qa.example",port:465,secure:true,user:"fixture",password:random(),from:"auth@qa.example"}
  await db.run("INSERT INTO auth_settings(slot,revision,sealed) VALUES(1,1,?)",[sealAuthData(env,"settings/1",settings)])
  mailboxes.set(app,inbox)
  return {app,db,env,inbox}
}
async function browser(app,{acceptPolicies=true}={}){
  const cookies=new Map()
  let csrf=""
  async function request(path,payload,status=200,headers={}){
    const authentication=["account/register","account/login","account/email/login","account/password/reset"].includes(path)||
      path==="account/email/request"&&payload?.purpose!=="bind"||path==="account/oauth/start"&&payload?.intent!=="link"&&payload?.intent!=="confirm"
    if(acceptPolicies&&authentication&&payload&&typeof payload==="object"&&!Object.hasOwn(payload,"policiesAccepted"))payload={...payload,policiesAccepted:true}
    if(path==="account/register"&&payload?.policiesAccepted===true&&!Object.hasOwn(payload,"email")&&mailboxes.has(app)){
      const email=random().slice(0,24)+"@qa.example"
      await request("account/email/request",{email,purpose:"register"},200,headers)
      payload={...payload,email,code:mailboxes.get(app).get(email)}
    }
    const cookie=[...cookies].map(([name,value])=>name+"="+value).join("; ")
    const res=await app.inject({method:payload===undefined?"GET":"POST",url:"/api/v1/"+path,
      headers:{cookie,"x-forwarded-proto":"https","csrf-token":csrf,...headers},payload})
    for(const next of res.cookies){
      if(!next.value)cookies.delete(next.name)
      else cookies.set(next.name,next.value)
    }
    const body=res.json()
    if(body?.csrf)csrf=body.csrf
    assert.ok((Array.isArray(status)?status:[status]).includes(res.statusCode),path+" expected "+status+" got "+res.statusCode+" "+(body?.error??""))
    assert.equal(res.headers["referrer-policy"],"no-referrer")
    return body
  }
  const state=await request("session")
  return {request,state,cookie:()=>[...cookies].map(([name,value])=>name+"="+value).join("; "),cookieValue:name=>cookies.get(name),setCookie:(name,value)=>cookies.set(name,value)}
}
const login={login:"QaOperator",password:random()}
let memberRegistration=0
async function admin(app){
 const {request,state}=await browser(app)
 assert.equal(state.initialized,false,"Use an empty QA database for each run")
 await request("ops/dashboard",undefined,401)
 await request("session/setup",login,403,{"csrf-token":""})
 await request("session/setup",login,403,{origin:"https://unrelated.example"})
 const setup=await request("session/setup",login)
 assert.equal(setup.loggedIn,true)
 await request("session/setup",login,409)
 return request
}
function editable({index,updated,simulated,...input}){return input}

async function member(app,handle){
  const {request}=await browser(app)
  const octet=1+memberRegistration++%200
  await request("account/register",{handle,password:random()},200,{"x-forwarded-for":"198.51.100."+octet})
  await request("session")
  return request
}
export {random,testEnv,instance,browser,login,admin,editable,member}
