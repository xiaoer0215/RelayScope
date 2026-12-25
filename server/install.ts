import {existsSync,readFileSync,unlinkSync} from "node:fs"
import {createServer} from "node:http"
import Fastify,{type FastifyInstance} from "fastify"
import cookie from "@fastify/cookie"
import csrf from "@fastify/csrf-protection"
import limiter from "@fastify/rate-limit"
import {z} from "zod"
import {languages,pathParts,publicPath} from "../src/public-paths.ts"
import {createApp,security} from "./app.ts"
import {frontendAssets,withPageStyle} from "./frontend-assets.ts"
import {sendDocument,versionedAsset} from "./http-content.ts"
import {createOwner,digest,freshId,matchText,rate} from "./auth.ts"
import {wizardPolicy} from "./install-access.ts"
import {openRateStore} from "./rate-store.ts"
import {openDatabase} from "./database.ts"
import {installationMode,installationFile,installedEnvironment,saveInstallation,selectedEnvironment,sqlitePath} from "./install-config.ts"
import {AppError,loginInput} from "./validation.ts"

async function inspectDatabase(env:NodeJS.ProcessEnv,probe=false){
  if(!probe&&env.DB_CLIENT!=="mysql"&&!existsSync(sqlitePath(env)))return {owner:false}
  const db=await openDatabase(env)
  try{
    const tables=await db.rows<{name:string}>(db.driver==="sqlite"
      ?"SELECT name FROM sqlite_master WHERE type='table' AND name IN ('operators','app_config')"
      :"SELECT TABLE_NAME AS name FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME IN ('operators','app_config')")
    const owner=tables.some(t=>t.name==="operators")&&(await db.rows("SELECT slot FROM operators WHERE slot=1")).length>0
    if(!probe||owner)return {owner}
    // One connection, disposable table, no application schema or administrator yet.
    await db.transaction(async tx=>{
      await tx.run("CREATE TEMPORARY TABLE rs_install_check (n INTEGER NOT NULL)")
      await tx.run("INSERT INTO rs_install_check(n) VALUES (?)",[1])
      const [row]=await tx.rows("SELECT n FROM rs_install_check")
      if(row?.n!==1)throw Error("数据库读写检查失败")
      await tx.run(tx.driver==="mysql"?"DROP TEMPORARY TABLE rs_install_check":"DROP TABLE temp.rs_install_check")
    })
    const [config]=tables.some(t=>t.name==="app_config")?await db.rows("SELECT mode_name FROM app_config WHERE config_id=1"):[]
    return {owner,mode:config?installationMode.parse(config.mode_name):undefined}
  }finally{await db.close()}
}

function wizardAssets(app:FastifyInstance){
  const template=withPageStyle(readFileSync(new URL("../dist/index.html",import.meta.url),"utf8"),"setup")
    .replace("<!--metadata-->",'<meta name="robots" content="noindex,nofollow"><title>RelayScope</title>')
    .replace('id="root"','id="root" data-install')
  frontendAssets(app,{installer:true})
  for(const lang of Object.keys(languages)){
    let asset:ReturnType<typeof versionedAsset>|undefined
    app.get("/locales/"+lang+".json",{config:rate(180)},(req,reply)=>{
      asset??=versionedAsset(readFileSync(new URL("../dist/locales/"+lang+".json",import.meta.url)),"application/json")
      return asset(req,reply)
    })
  }
  app.get("/*",async(req,reply)=>{
    const {lang,path}=pathParts(req.url.split("?")[0])
    if(path==="api"||path.startsWith("api/"))throw new AppError(503,"请先完成安装")
    if(path.startsWith("assets/")||path.startsWith("locales/"))return reply.code(404).type("text/plain").send("Not found")
    if(path!=="setup")return reply.redirect(publicPath("setup",lang))
    return sendDocument(req,reply,"text/html",template.replace('lang="zh-CN"','lang="'+lang+'" dir="'+(lang==="ar"?"rtl":"ltr")+'"'))
  })
}

const selection=z.object({driver:z.enum(["sqlite","mysql"])}).strict()
const owner=loginInput.omit({code:true}).extend({ticket:z.string().length(48),mode:installationMode}).strict()

export async function createRuntime(options:{env?:NodeJS.ProcessEnv,worker?:boolean|"web",staticFiles?:boolean}={}){
  const env:NodeJS.ProcessEnv={HOST:"127.0.0.1",...(options.env??process.env)}
  const installed=installedEnvironment(env)
  const initialized=(await inspectDatabase(installed)).owner
  if(initialized)return (await createApp({...options,env:installed})).app
  if(installed!==env)throw Error("安装配置对应的数据库缺少系统主，请检查并恢复原数据库。")
  if(env.DB_CLIENT&&!["sqlite","mysql"].includes(env.DB_CLIENT))throw Error("DB_CLIENT 需要为 sqlite 或 mysql")
  const policy=wizardPolicy(env)
  const driver=env.DB_CLIENT==="mysql"?"mysql":"sqlite"
  const defaultMode=installationMode.parse(env.DATA_MODE??"live")

  // Only the installer owns a listening socket. Switch dispatch after the owner transaction commits.
  let live:FastifyInstance|undefined
  let busy=false
  const verified=new Map<string,{ticket:string,driver:"sqlite"|"mysql",mode?:"demo"|"live",expires:number}>()
  const app=Fastify({logger:false,bodyLimit:8192,requestTimeout:20000,
    trustProxy:env.TRUST_PROXY==="1"?(_address:string,hop:number)=>hop===0:false,
    serverFactory:(handler,opts)=>createServer(opts,(req,res)=>live?live.routing(req,res):handler(req,res))})
  security(app,env,"installer")
  await app.register(limiter,{max:100,timeWindow:"1 minute"})
  // Browser cookies share a host across ports. Scope setup to this deployment so
  // checking a second local instance cannot replace the first one's session.
  const cookieKey="rs_install_"+digest(JSON.stringify([env.PUBLIC_ORIGIN??env.PORT,installationFile(env)])).slice(0,16)
  const cookieOpts={httpOnly:true,secure:policy.secure,sameSite:"strict",path:"/api/v1/install"} as const
  await app.register(cookie,{secret:policy.sessionSecret||freshId()})
  await app.register(csrf,{cookieKey,cookieOpts:{...cookieOpts,signed:true}})
  app.addHook("onClose",async()=>{verified.clear();await live?.close()})
  app.addHook("onRequest",async(req,reply)=>{
    reply.header("X-Robots-Tag","noindex, nofollow")
    if(req.routeOptions.url?.startsWith("/api/v1/install"))policy.authorize(req)
  })
  app.get("/healthz",async()=>({ok:true,setupRequired:true}))
  app.get("/api/v1/install",async(_,reply)=>({driver,available:env.DB_CLIENT==="mysql"?["sqlite","mysql"]:["sqlite"],redis:driver==="mysql"&&!!(env.REDIS_SOCKET||env.REDIS_URL),defaultMode,requiresHttps:policy.secure,csrf:reply.generateCsrf()}))
  app.post("/api/v1/install/database",{config:rate(8,300000),onRequest:app.csrfProtection},async req=>{
    const {driver:choiceDriver}=selection.parse(req.body)
    if(live||busy)throw new AppError(409,"安装已开始，请刷新页面")
    busy=true
    try{
      const session=digest(req.cookies[cookieKey]!)
      verified.delete(session)
      for(const [key,value] of verified)if(value.expires<=Date.now())verified.delete(key)
      if(choiceDriver==="mysql"&&env.DB_CLIENT!=="mysql")throw new AppError(400,"当前部署未配置 MySQL，请先完成数据库服务部署。")
      const selected=selectedEnvironment(env,{driver:choiceDriver})
      let result
      try{result=await inspectDatabase(selected,true)}
      catch{throw new AppError(400,"数据库连接失败，请检查连接信息和读写权限。")}
      if(result.owner)throw new AppError(409,"该数据库已经安装，请检查数据库配置。")
      try{(await openRateStore(selected))?.disconnect()}
      catch{throw new AppError(503,"无法连接 Redis，请检查缓存服务。")}
      const ticket=freshId()
      verified.set(session,{ticket,driver:choiceDriver,mode:result.mode,expires:Date.now()+15*60000})
      return {ticket,driver:choiceDriver,redis:choiceDriver==="mysql"&&!!(env.REDIS_SOCKET||env.REDIS_URL),mode:result.mode}
    }finally{busy=false}
  })
  app.post("/api/v1/install/finish",{config:rate(6,300000),onRequest:app.csrfProtection},async(req,reply)=>{
    const {login,password,ticket,mode}=owner.parse(req.body)
    if(live||busy)throw new AppError(409,"安装已开始，请刷新页面")
    const proof=verified.get(digest(req.cookies[cookieKey]!))
    if(!proof||proof.expires<=Date.now()||!matchText(ticket,proof.ticket)||proof.mode&&proof.mode!==mode)
      return reply.code(403).send({code:"INSTALL_CHECK_EXPIRED",error:"请重新测试数据库连接。"})
    busy=true
    try{
      const choice={driver:proof.driver,mode} as const
      const candidate=await createApp({...options,env:selectedEnvironment(env,choice),
        async initializeOwner(db){
          saveInstallation(env,choice)
          try{await createOwner(db,login,password)}
          catch(error){unlinkSync(installationFile(env));throw error}
        }
      })
      live=candidate.app
      verified.clear()
      reply.clearCookie(cookieKey,cookieOpts)
      return {ok:true}
    }finally{busy=false}
  })
  if(options.staticFiles!==false)wizardAssets(app)
  app.all("/api/*",async()=>{throw new AppError(503,"请先完成安装")})
  await app.ready()
  return app
}
