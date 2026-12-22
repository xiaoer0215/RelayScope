import {existsSync,readFileSync,unlinkSync} from "node:fs"
import {createServer} from "node:http"
import Fastify,{type FastifyInstance} from "fastify"
import cookie from "@fastify/cookie"
import csrf from "@fastify/csrf-protection"
import limiter from "@fastify/rate-limit"
import {z} from "zod"
import {languages,pathParts,publicPath} from "../src/public-paths.ts"
import {createApp,security} from "./app.ts"
import {createOwner,digest,freshId,installationPolicy,matchText,rate} from "./auth.ts"
import {authKey} from "./auth-settings.ts"
import {openDatabase} from "./database.ts"
import {databaseChoice,installationFile,installedEnvironment,saveInstallation,selectedEnvironment,sqlitePath,type DatabaseChoice} from "./install-config.ts"
import {AppError,loginInput} from "./validation.ts"

async function hasOwner(env:NodeJS.ProcessEnv,probe=false){
  if(!probe&&env.DB_CLIENT!=="mysql"&&!existsSync(sqlitePath(env)))return false
  const db=await openDatabase(env)
  try{
    const tables=await db.rows(db.driver==="sqlite"
      ?"SELECT name FROM sqlite_master WHERE type='table' AND name='operators'"
      :"SELECT TABLE_NAME FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='operators'")
    return tables.length>0&&(await db.rows("SELECT slot FROM operators WHERE slot=1")).length>0
  }finally{await db.close()}
}

function wizardAssets(app:FastifyInstance){
  const template=readFileSync(new URL("../dist/index.html",import.meta.url),"utf8")
    .replace("<!--metadata-->",'<meta name="robots" content="noindex,nofollow"><title>RelayScope</title>')
    .replace('id="root"','id="root" data-install')
  for(const [name,type] of [["site.css","text/css"],["client.js","application/javascript"]]){
    const file=readFileSync(new URL("../dist/assets/"+name,import.meta.url))
    app.get("/assets/"+name,async(_,reply)=>reply.type(type+"; charset=utf-8").send(file))
  }
  for(const lang of Object.keys(languages)){
    app.get("/locales/"+lang+".json",async(_,reply)=>reply.type("application/json; charset=utf-8")
      .send(readFileSync(new URL("../dist/locales/"+lang+".json",import.meta.url))))
  }
  app.get("/*",async(req,reply)=>{
    const {lang,path}=pathParts(req.url.split("?")[0])
    if(path==="api"||path.startsWith("api/"))throw new AppError(503,"请先完成安装")
    if(path!=="setup")return reply.redirect(publicPath("setup",lang))
    return reply.type("text/html; charset=utf-8").send(template.replace('lang="zh-CN"','lang="'+lang+'"'))
  })
}

const selection=z.object({choice:databaseChoice,code:z.string().max(250).optional()}).strict()
const owner=loginInput.omit({code:true}).extend({ticket:z.string().length(48)}).strict()

export async function createRuntime(options:{env?:NodeJS.ProcessEnv,worker?:boolean,staticFiles?:boolean}={}){
  const env:NodeJS.ProcessEnv={HOST:"127.0.0.1",...(options.env??process.env)}
  const installed=installedEnvironment(env)
  const policy=installationPolicy(env)
  if(await hasOwner(installed))return (await createApp({...options,env:installed})).app
  if(installed!==env)throw Error("安装配置对应的数据库缺少系统主，请检查并恢复原数据库。")
  if(policy.needsCode&&!policy.validCode)
    throw Error("首次部署必须配置至少 20 位 OPS_SETUP_CODE")
  if(env.DB_CLIENT&&!["sqlite","mysql"].includes(env.DB_CLIENT))throw Error("DB_CLIENT 需要为 sqlite 或 mysql")

  // Only the installer owns a listening socket. Switch dispatch after the owner transaction commits.
  let live:FastifyInstance|undefined
  let busy=false
  let verified:{ticket:string,choice:DatabaseChoice,session:string,expires:number}|undefined
  let expiry:NodeJS.Timeout|undefined
  function clearVerification(){
    clearTimeout(expiry)
    verified=undefined
  }
  const app=Fastify({logger:false,bodyLimit:8192,requestTimeout:20000,
    trustProxy:env.TRUST_PROXY==="1"?(_address:string,hop:number)=>hop===0:false,
    serverFactory:(handler,opts)=>createServer(opts,(req,res)=>live?live.routing(req,res):handler(req,res))})
  security(app,env)
  await app.register(limiter,{max:100,timeWindow:"1 minute"})
  await app.register(cookie,{secret:policy.sessionSecret||freshId()})
  await app.register(csrf,{cookieKey:"rs_install",cookieOpts:{signed:true,httpOnly:true,secure:policy.secure,sameSite:"strict",path:"/api/v1/install"}})
  app.addHook("onClose",async()=>{clearVerification();await live?.close()})
  app.addHook("onRequest",async(req,reply)=>{
    reply.header("X-Robots-Tag","noindex, nofollow")
    if(req.url==="/healthz")return
    if(!policy.needsCode&&!["localhost","127.0.0.1","[::1]","::1"].includes(req.hostname))
      throw new AppError(403,"请从本站提交表单")
  })
  const configured=env.DB_CLIENT==="mysql"
  app.get("/healthz",async()=>({ok:true,setupRequired:true}))
  app.get("/api/v1/install",async(_,reply)=>({configured,needsCode:policy.needsCode,csrf:reply.generateCsrf()}))
  app.post("/api/v1/install/database",{config:rate(8,300000),onRequest:app.csrfProtection},async req=>{
    const {choice,code}=selection.parse(req.body)
    policy.authorize(req,code)
    if(choice.driver==="mysql"&&!choice.connection&&!configured)throw new AppError(400,"请填写 MySQL 连接信息")
    if(live||busy)throw new AppError(409,"安装已开始，请刷新页面")
    busy=true
    try{
      clearVerification()
      // A custom connection needs an encryption key before any credentials can be saved.
      if(choice.driver==="mysql"&&choice.connection)authKey(env,"settings").fill(0)
      const selected=selectedEnvironment(env,choice)
      let existing:boolean
      try{existing=await hasOwner(selected,true)}
      catch{throw new AppError(400,"数据库连接失败，请检查连接信息和读写权限。")}
      if(existing)throw new AppError(409,"该数据库已经安装，请检查数据库配置。")
      const ticket=freshId()
      const duration=15*60000
      verified={ticket,choice,session:digest(req.cookies.rs_install!),expires:Date.now()+duration}
      expiry=setTimeout(clearVerification,duration).unref()
      return {ticket}
    }finally{busy=false}
  })
  app.post("/api/v1/install/finish",{config:rate(6,300000),onRequest:app.csrfProtection},async(req,reply)=>{
    const {login,password,ticket}=owner.parse(req.body)
    if(live||busy)throw new AppError(409,"安装已开始，请刷新页面")
    if(!verified||verified.expires<=Date.now()||!matchText(ticket,verified.ticket)||digest(req.cookies.rs_install!)!==verified.session)
      throw new AppError(403,"请重新测试数据库连接。")
    busy=true
    try{
      const {choice}=verified
      const candidate=await createApp({...options,env:selectedEnvironment(env,choice),
        async initializeOwner(db){
          saveInstallation(env,choice)
          try{await createOwner(db,login,password)}
          catch(error){unlinkSync(installationFile(env));throw error}
        }
      })
      live=candidate.app
      clearVerification()
      reply.clearCookie("rs_install",{path:"/api/v1/install"})
      return {ok:true}
    }finally{busy=false}
  })
  if(options.staticFiles!==false)wizardAssets(app)
  app.all("/api/*",async()=>{throw new AppError(503,"请先完成安装")})
  await app.ready()
  return app
}
