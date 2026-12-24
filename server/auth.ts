import {randomBytes,scrypt,timingSafeEqual,createHash} from "node:crypto"
import type {FastifyInstance,FastifyRequest,FastifyReply} from "fastify"
import cookie from "@fastify/cookie"
import session,{type SessionStore} from "@fastify/session"
import csrf from "@fastify/csrf-protection"
import limiter from "@fastify/rate-limit"
import {AppError,loginInput} from "./validation.ts"
import {secret,type Database} from "./database.ts"
import {recordChange} from "./repository.ts"
import {installAccess,memberAccess,resolveAccess} from "./access.ts"
import {z} from "zod"
import {openRateStore} from "./rate-store.ts"
import {installationTransport} from "./install-access.ts"

declare module "fastify" {
  interface Session {operator?:string,viewerId?:string,supplierId?:string,memberId?:string,memberEpoch?:number,memberSignedAt?:number,socialSignedAt?:number}
}
export const digest=(s:string)=>createHash("sha256").update(s).digest("hex")
export const matchText=(a:string,b:string)=>timingSafeEqual(Buffer.from(digest(a)),Buffer.from(digest(b)))
export const freshId=()=>randomBytes(24).toString("hex")
export async function openMemberSession(req:FastifyRequest,member:{member_id:string,epoch:number,viewer_id:string}){
  await req.session.regenerate(["operator"])
  req.session.memberId=member.member_id
  req.session.memberEpoch=Number(member.epoch)
  req.session.memberSignedAt=Date.now()
  req.session.viewerId=member.viewer_id
  return {ok:true}
}
export const derive=(password:string,salt:string)=>new Promise<Buffer>((resolve,reject)=>{
  scrypt(password,salt,64,{N:131072,r:8,p:1,maxmem:192*1024*1024},(err,key)=>err?reject(err):resolve(key))
})

function databaseSessions(db:Database):SessionStore{
  const expires=()=>Date.now()+8*60*60*1000
  let nextPurge=0
  let purge:Promise<void>|undefined
  async function removeExpired(){
    if(nextPurge>Date.now())return
    if(!purge)purge=db.run("DELETE FROM sessions WHERE expires_at<=?",[Date.now()]).then(()=>{nextPurge=Date.now()+60000}).finally(()=>{purge=undefined})
    await purge
  }
  return {
    get(id,cb){
      db.rows<{stored:string}>("SELECT `stored` FROM sessions WHERE token_hash=? AND expires_at>?",[digest(id),Date.now()])
        .then(rows=>rows.length?JSON.parse(rows[0].stored):null).then(result=>cb(null,result),cb)
    },
    set(id,value,cb){
      removeExpired().then(()=>db.run("INSERT INTO sessions (token_hash,`stored`,expires_at) VALUES(?,?,?)",[digest(id),JSON.stringify(value),expires()])).then(()=>cb(),cb)
    },
    compareAndSet(id,expected,value,cb){
      db.transaction(async tx=>{
        const key=digest(id)
        const [old]=await tx.rows<{stored:string}>("SELECT `stored` FROM sessions WHERE token_hash=? AND expires_at>?"+(db.driver==="mysql"?" FOR UPDATE":""),[key,Date.now()])
        if(!old||JSON.parse(old.stored).__fastifySessionMetadata?.generation!==expected)throw new AppError(401,"会话已过期")
        await tx.run("UPDATE sessions SET `stored`=?,expires_at=? WHERE token_hash=?",[JSON.stringify(value),expires(),key])
      }).then(()=>cb(),cb)
    },
    destroy(id,cb){db.run("DELETE FROM sessions WHERE token_hash=?",[digest(id)]).then(()=>cb(),cb)}
  }
}
export function operator(req:FastifyRequest){
  if(req.opsActor)return req.opsActor
  if(!req.session?.operator)throw new AppError(401,"请先登录管理工作台")
  return req.session.operator
}
export const rate=(n:number,window=60000)=>({rateLimit:{max:n,timeWindow:window}})
export const checkOrigin=(req:FastifyRequest,env:NodeJS.ProcessEnv)=>{
  const origin=req.headers.origin
  if(!origin)return
  const allowed=env.PUBLIC_ORIGIN||"http://"+req.headers.host
  if(origin!==allowed)throw new AppError(403,"请从本站提交表单")
}
export function requireCollector(req:FastifyRequest,env:NodeJS.ProcessEnv){
  const key=secret(env,"COLLECTOR_SECRET")
  if(key.length<32||!matchText(req.headers.authorization??"","Bearer "+key))throw new AppError(401,"采样源未授权")
}

export function installationPolicy(env:NodeJS.ProcessEnv){
  const {remote,sessionSecret,secure}=installationTransport(env)
  const setupCode=secret(env,"OPS_SETUP_CODE")
  const localContainer=env.RS_LOOPBACK_PUBLISH==="1"&&env.TRUST_PROXY!=="1"&&
    /^http:\/\/127\.0\.0\.1:\d+$/.test(env.PUBLIC_ORIGIN??"")
  const needsCode=remote&&!localContainer||!!setupCode
  function authorize(req:FastifyRequest,code?:string){
    const local=["127.0.0.1","::1","::ffff:127.0.0.1"].includes(req.ip)
    if((needsCode||!local)&&(setupCode.length<20||!matchText(code??"",setupCode)))throw new AppError(403,"初始化授权码无效")
  }
  return {needsCode,validCode:setupCode.length>=20&&setupCode.length<=250,sessionSecret,secure,authorize}
}

export async function createOwner(db:Database,login:string,password:string){
  const salt=freshId()
  const hash=(await derive(password,salt)).toString("hex")
  await db.transaction(async tx=>{
    await tx.run("INSERT INTO operators(slot,login_name,password_hash,created_at) VALUES(1,?,?,?)",[login,salt+"."+hash,Date.now()])
    await recordChange(tx,login,"创建管理账号","工作台","完成首次初始化")
  })
}

export async function installAuth(app:FastifyInstance,db:Database,env:NodeJS.ProcessEnv){
  const {sessionSecret,secure,authorize,needsCode}=installationPolicy(env)
  const redis=await openRateStore(env)
  if(redis)app.addHook("onClose",async()=>redis.disconnect())
  await app.register(limiter,{max:200,timeWindow:"1 minute",redis,nameSpace:"relayscope:rate:"})
  await app.register(cookie)
  await app.register(session,{secret:sessionSecret||freshId(),cookieName:"rs_session",cookie:{httpOnly:true,secure,sameSite:"strict",path:"/",maxAge:8*3600000},
    saveUninitialized:false,rolling:false,store:databaseSessions(db)})
  await app.register(csrf,{sessionPlugin:"@fastify/session"})
  const initialized=async()=>!!(await db.rows("SELECT slot FROM operators WHERE slot=1")).length
  installAccess(app,db)
  const state=async(req:FastifyRequest,reply:FastifyReply)=>{
    const active=await resolveAccess(db,req)
    return {loggedIn:!!active,login:active?.actor??"",access:active?.access,memberId:req.session.memberId??null,
      initialized:await initialized(),needsCode,csrf:reply.generateCsrf()}
  }
  app.get("/api/v1/session",{config:rate(60)},state)
  app.post("/api/v1/session/setup",{config:rate(6,300000),onRequest:app.csrfProtection},async(req,reply)=>{
    if(await initialized())throw new AppError(409,"工作台已初始化，请登录")
    const data=loginInput.parse(req.body)
    authorize(req,data.code)
    await createOwner(db,data.login,data.password)
    await req.session.regenerate(["viewerId","memberId","memberEpoch","memberSignedAt","socialSignedAt"])
    req.session.operator=data.login
    return state(req,reply)
  })
  app.post("/api/v1/session/login",{config:rate(8,300000),onRequest:app.csrfProtection},async(req,reply)=>{
    const input=z.object({login:z.string().trim().normalize("NFKC").min(3).max(40),password:z.string().min(10).max(160),code:z.string().max(250).optional()}).strict().parse(req.body)
    const [row]=await db.rows<{login_name:string,password_hash:string}>("SELECT login_name,password_hash FROM operators WHERE slot=1")
    const owner=!!row&&matchText(row.login_name,input.login)
    const [member]=owner?[]:await db.rows<{member_id:string,password_hash:string}>("SELECT member_id,password_hash FROM members WHERE handle_key=? AND enabled=1",[input.login.toLowerCase()])
    const [salt,hash]=((owner?row.password_hash:member?.password_hash)??"none.none").split(".")
    const actual=(await derive(input.password,salt)).toString("hex")
    const granted=member&&await memberAccess(db,member.member_id)
    if(!matchText(hash,actual)||!row||!owner&&!granted)throw new AppError(401,"账号或密码不匹配")
    await req.session.regenerate(["viewerId","memberId","memberEpoch","memberSignedAt","socialSignedAt"])
    if(owner)req.session.operator=row.login_name
    else if(granted){req.session.operatorMember=member.member_id;req.session.operatorEpoch=granted.epoch;req.session.operatorGrant=granted.grant}
    return state(req,reply)
  })
  app.post("/api/v1/account/operator",{config:rate(10),onRequest:app.csrfProtection},async(req,reply)=>{
    const {memberId,memberEpoch}=req.session
    const granted=memberId&&memberEpoch!==undefined&&await memberAccess(db,memberId,memberEpoch)
    if(!granted||!await initialized())throw new AppError(403,"此账号尚未开通管理权限。")
    if(!req.session.operator){
      await req.session.regenerate(["viewerId","memberId","memberEpoch","memberSignedAt","socialSignedAt"])
      req.session.operatorMember=memberId
      req.session.operatorEpoch=granted.epoch
      req.session.operatorGrant=granted.grant
    }
    return state(req,reply)
  })
  app.post("/api/v1/session/logout",{onRequest:app.csrfProtection},async(req,reply)=>{
    // Remove only operator privileges. The member and their private reports have an independent lifecycle.
    await req.session.regenerate(["viewerId","memberId","memberEpoch","memberSignedAt","socialSignedAt"])
    return {...await state(req,reply),ok:true}
  })
}
