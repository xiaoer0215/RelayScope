import {badgePath} from "../src/ownership-badge.ts"
import {appVersion} from "../src/version.ts"
import {builtResource,localPreview} from "./preview.ts"
import {chanshuiBytes} from "./fingerprint/chanshui.ts"
import {installFingerprints} from "./fingerprint/repository.ts"
import {registerFingerprints} from "./fingerprint/routes.ts"
import {registerPelicans} from "./probe/pelican.ts"
import {publicWeb} from "./public-web.ts"
import {registerDirectoryJobs} from "./directory-jobs.ts"
import {ensureMemberCards} from "./community-v2.ts"
import {installCatalogModels} from "./model-catalog.ts"
import {registerOperatorAccounts} from "./probe/accounts.ts"
import {registerDirectoryWeb} from "./probe/directory-web.ts"
import {registerBranding} from "./branding.ts"
import {registerAnalytics} from "./analytics.ts"
import {registerMembers} from "./members.ts"
import {registerSupport} from "./support.ts"
import {registerMemberAuth} from "./member-auth.ts"
import {registerAuthSettings} from "./auth-settings.ts"
import {registerSocialLogin} from "./oauth-login.ts"
import {installChallenges} from "./turnstile.ts"
import {installPageVisibility} from "./page-visibility.ts"
import type {MailDelivery} from "./email-auth.ts"
import {registerCompanies} from "./company.ts"
import {registerProfiles} from "./profiles.ts"
import {registerAppeals} from "./appeals.ts"
import {registerReviewGovernance} from "./review-governance.ts"
import {registerWallet} from "./wallet.ts"
import {registerOffers} from "./offers.ts"
import Fastify,{type FastifyInstance} from "fastify"
import {readFileSync,readdirSync} from "node:fs"
import {randomBytes} from "node:crypto"
import {content,versionedAsset} from "./http-content.ts"
import {ZodError} from "zod"
import {installAuth,checkOrigin,rate} from "./auth.ts"
import {AppError} from "./validation.ts"
import {openDatabase,type Database} from "./database.ts"
import {migrate} from "./schema.ts"
import {configuration,initialize,publicSnapshot,publicMeasurementsSnapshot,publicServiceDetail,publicSummarySnapshot,slotOf} from "./repository.ts"
import {registerManagement} from "./management.ts"
import {registerUpdates} from "./updates.ts"
import {registerProbeRoutes} from "./probe/service.ts"
import {registerConsent} from "./probe/consent.ts"
import {startWorker} from "./probe/worker.ts"

function frontend(app:FastifyInstance,db:Database,env:NodeJS.ProcessEnv){
  const preview=localPreview(app,env)
  publicWeb(app,db,env,preview)
  const chunks=builtResource(()=>{
    const resources=new Map<string,ReturnType<typeof content>>()
    const directory=new URL("../dist/assets/chunks/",import.meta.url)
    let files:string[]=[]
    try{files=readdirSync(directory)}catch{/* A development build may not have split chunks yet. */}
    for(const filename of files){
      if(!/^[A-Za-z0-9_-]+\.js$/.test(filename))continue
      resources.set(filename,content(readFileSync(new URL(filename,directory)),"application/javascript; charset=utf-8"))
    }
    return resources
  },preview)
  app.get("/assets/chunks/:filename",{config:rate(300)},(req,reply)=>{
    const filename=(req.params as {filename?:string}).filename??""
    const asset=chunks().get(filename)
    if(!asset)return reply.code(404).type("text/plain; charset=utf-8").send("Not found")
    return asset(req,reply.header("Cache-Control","public, max-age=31536000, immutable"))
  })
  const iq=builtResource(()=>versionedAsset(readFileSync(new URL("../dist/assets/iq-worker.js",import.meta.url)),"application/javascript"),preview)
  app.get("/assets/iq-worker.js",{config:rate(90)},(req,reply)=>iq()(req,reply
    .header("Content-Security-Policy","default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; connect-src 'self'")))
  const wasm=content(chanshuiBytes(),"application/wasm")
  app.get("/assets/chanshui.wasm",{config:rate(45)},(req,reply)=>wasm(req,reply.header("Cache-Control","public, max-age=86400")))
  const font=builtResource(()=>versionedAsset(readFileSync(new URL("../dist/assets/public-sans.woff2",import.meta.url)),"font/woff2"),preview)
  app.get("/assets/public-sans.woff2",{config:rate(300)},(req,reply)=>font()(req,reply))
  const worker=builtResource(()=>versionedAsset(readFileSync(new URL("../dist/assets/identity-worker.js",import.meta.url)),"application/javascript"),preview)
  app.get("/assets/identity-worker.js",{config:rate(90)},(req,reply)=>worker()(req,reply
    .header("Content-Security-Policy","default-src 'none'; script-src 'self'; connect-src 'self'")))
  for(const [filename,type] of [["site.css","text/css"],["client.js","application/javascript"]]){
    const asset=builtResource(()=>versionedAsset(readFileSync(new URL("../dist/assets/"+filename,import.meta.url)),type),preview)
    app.get("/assets/"+filename,{config:rate(300)},(req,reply)=>asset()(req,reply))
  }
}

function catalogRoutes(app:FastifyInstance,db:Database){
  const version="catalog-v19-"+appVersion
  let cached:{key:string,respond:ReturnType<typeof content>}|undefined
  const pending=new Map<string,Promise<NonNullable<typeof cached>>>()
  let summaryCached:{key:string,respond:ReturnType<typeof content>}|undefined
  const summaryPending=new Map<string,Promise<NonNullable<typeof summaryCached>>>()
  let measurementsCached:{key:string,respond:ReturnType<typeof content>}|undefined
  const measurementsPending=new Map<string,Promise<NonNullable<typeof measurementsCached>>>()
  app.get("/api/v1/catalog",async(req,reply)=>{
    const {mode,revision}=await configuration(db)
    const key='"'+[version,mode,revision,mode==="demo"?0:slotOf(Date.now())].join("-")+'"'
    reply.header("ETag",key).header("Cache-Control","public, max-age=30, stale-while-revalidate=300").header("Vary","Accept-Encoding")
    if(req.headers["if-none-match"]===key)return reply.code(304).send()
    if(cached?.key!==key){
      let building=pending.get(key)
      if(!building){
        building=db.transaction(publicSnapshot).then(snapshot=>({key:'"'+[version,snapshot.mode,snapshot.revision,snapshot.mode==="demo"?0:snapshot.end-28800000].join("-")+'"',respond:content(Buffer.from(JSON.stringify(snapshot)),"application/json; charset=utf-8")})).finally(()=>pending.delete(key))
        pending.set(key,building)
      }
      cached=await building
    }
    reply.header("ETag",cached.key)
    return cached.respond(req,reply)
  })
  app.get("/api/v1/catalog/summary",async(req,reply)=>{
    const {mode,revision}=await configuration(db)
    const key='"'+[version+"-summary",mode,revision,mode==="demo"?0:slotOf(Date.now())].join("-")+'"'
    reply.header("ETag",key).header("Cache-Control","public, max-age=30, stale-while-revalidate=300").header("Vary","Accept-Encoding")
    if(req.headers["if-none-match"]===key)return reply.code(304).send()
    if(summaryCached?.key!==key){
      let building=summaryPending.get(key)
      if(!building){
        building=db.transaction(publicSummarySnapshot).then(snapshot=>({
          key:'"'+[version+"-summary",snapshot.mode,snapshot.revision,snapshot.mode==="demo"?0:snapshot.end-28800000].join("-")+'"',
          respond:content(Buffer.from(JSON.stringify(snapshot)),"application/json; charset=utf-8")
        })).finally(()=>summaryPending.delete(key))
        summaryPending.set(key,building)
      }
      summaryCached=await building
    }
    reply.header("ETag",summaryCached.key)
    return summaryCached.respond(req,reply)
  })
  app.get("/api/v1/catalog/measurements",async(req,reply)=>{
    const {mode,revision}=await configuration(db)
    const key='"'+[version+"-measurements",mode,revision,mode==="demo"?0:slotOf(Date.now())].join("-")+'"'
    reply.header("ETag",key).header("Cache-Control","public, max-age=30, stale-while-revalidate=300").header("Vary","Accept-Encoding")
    if(req.headers["if-none-match"]===key)return reply.code(304).send()
    if(measurementsCached?.key!==key){
      let building=measurementsPending.get(key)
      if(!building){
        building=db.transaction(publicMeasurementsSnapshot).then(snapshot=>({
          key:'"'+[version+"-measurements",mode,revision,mode==="demo"?0:snapshot.end-28800000].join("-")+'"',
          respond:content(Buffer.from(JSON.stringify(snapshot)),"application/json; charset=utf-8")
        })).finally(()=>measurementsPending.delete(key))
        measurementsPending.set(key,building)
      }
      measurementsCached=await building
    }
    reply.header("ETag",measurementsCached.key)
    return measurementsCached.respond(req,reply)
  })
  const detailCache=new Map<string,{key:string,respond:ReturnType<typeof content>}>()
  app.get("/api/v1/catalog/services/:id",async(req,reply)=>{
    const id=(req.params as {id?:string}).id??""
    if(!/^[a-z0-9_-]{1,50}$/.test(id))return reply.code(404).send({error:"找不到该服务商"})
    const service=await db.transaction(tx=>publicServiceDetail(tx,id))
    if(!service)return reply.code(404).send({error:"找不到该服务商"})
    const key='"'+[version+"-detail",id,service.revision].join("-")+'"'
    reply.header("ETag",key).header("Cache-Control","public, max-age=60, stale-while-revalidate=300").header("Vary","Accept-Encoding")
    if(req.headers["if-none-match"]===key)return reply.code(304).send()
    let cachedDetail=detailCache.get(id)
    if(!cachedDetail||cachedDetail.key!==key){
      cachedDetail={key,respond:content(Buffer.from(JSON.stringify(service)),"application/json; charset=utf-8")}
      detailCache.set(id,cachedDetail)
    }
    reply.header("ETag",cachedDetail.key)
    return cachedDetail.respond(req,reply)
  })
}
export function security(app:FastifyInstance,env:NodeJS.ProcessEnv,scope:"site"|"installer"="site"){
  app.addHook("onRequest",async(req,reply)=>{
    // Setup has no device analytics. Leave its signed session as the only cookie.
    const route=req.routeOptions.url??""
    const reusable=route.startsWith("/assets/")||route.startsWith("/locales/")||route==="/api/v1/catalog"||route==="/api/v1/catalog/summary"||route==="/api/v1/catalog/measurements"||route==="/api/v1/catalog/services/:id"
    if(scope==="site"&&!reusable&&route!==badgePath&&!/^[0-9a-f]{48}$/.test(req.cookies?.rs_device??"")&&typeof reply.setCookie==="function")reply.setCookie("rs_device",randomBytes(24).toString("hex"),{httpOnly:true,sameSite:"strict",secure:env.PUBLIC_ORIGIN?.startsWith("https://")??false,path:"/",maxAge:365*86400})
    reply.header("X-Frame-Options","DENY").header("X-Content-Type-Options","nosniff")
      .header("Referrer-Policy","no-referrer").header("Cache-Control","no-store")
      .header("Permissions-Policy","camera=(), microphone=(), geolocation=()")
      .header("Content-Security-Policy","default-src 'self'; script-src 'self' https://challenges.cloudflare.com; frame-src https://challenges.cloudflare.com; connect-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self' data:; frame-ancestors 'none'; object-src 'none'; base-uri 'none'; form-action 'self'")
    if(req.method!=="GET"&&req.method!=="HEAD")checkOrigin(req,env)
  })
  app.setNotFoundHandler(async(_,reply)=>reply.code(404).send({error:"找不到该页面或接口"}))
  app.setErrorHandler((err:Error&{statusCode?:number,code?:string},_req,reply)=>{
    if(err instanceof AppError)return reply.code(err.statusCode).send({error:err.message})
    if(scope==="installer"&&(err.code==="FST_CSRF_MISSING_SECRET"||err.code==="FST_CSRF_INVALID_TOKEN"))
      return reply.code(403).send({code:"INSTALL_SESSION_INVALID",error:"安装会话校验失败。请允许本站使用 Cookie，并确认代理转发 Cookie 和 CSRF 请求头。"})
    if(err instanceof ZodError){
      const first=err.issues[0]
      const field=first.path.slice(0,4).join(".")
      const reason=first.code==="custom"?first.message:"请核对输入的格式、长度和必填项"
      return reply.code(400).send({error:field?field+" · "+reason:reason})
    }
    if(err.code==="ER_DUP_ENTRY"||err.code==="ERR_SQLITE_ERROR"&&err.message.includes("UNIQUE constraint"))return reply.code(409).send({error:"数据已存在或被其他人修改，请刷新后重试"})
    const code=err.statusCode&&err.statusCode>=400&&err.statusCode<500?err.statusCode:500
    const message=code===429?"操作过于频繁，请稍后再试":code===403?"表单会话无效，请刷新后重试":code===413?"请求体过大":code===500?"服务暂时不可用":"请求格式不正确"
    if(code===500)console.error("应用处理失败",err.name)
    return reply.code(code).send({error:message})
  })
  app.addHook("onResponse",async req=>{
    if(!req.body||typeof req.body!=="object")return
    for(const field of ["token","dedicatedToken","password","username","email","code","cards","prompt","newPassword","usageLog","handling","issue","environment","images","avatar","evidence","registration","materials","mail","providers","turnstile","title","body","choice","ticket"])delete (req.body as Record<string,unknown>)[field]
  })
}

export async function createApp(options:{env?:NodeJS.ProcessEnv,staticFiles?:boolean,worker?:boolean|"web",mailDelivery?:MailDelivery,initializeOwner?:(db:Database)=>Promise<void>}={}){
  const env:NodeJS.ProcessEnv={HOST:"127.0.0.1",DATA_MODE:"live",...(options.env??process.env)}
  if(env.DATA_MODE!=="live"&&env.DATA_MODE!=="demo")throw Error("DATA_MODE 必须为 demo 或 live")
  if(env.PUBLIC_ORIGIN&&new URL(env.PUBLIC_ORIGIN).origin!==env.PUBLIC_ORIGIN)throw Error("PUBLIC_ORIGIN 只接受域名来源，不含路径或尾部斜线")
  const db=await openDatabase(env)
  const app=Fastify({logger:false,bodyLimit:196608,requestTimeout:20000,
    trustProxy:env.TRUST_PROXY==="1"?(_address:string,hop:number)=>hop===0:false})
  app.addHook("onClose",async()=>db.close())
  try{
    await migrate(db)
    await initialize(db,env.DATA_MODE,{promoteDemo:env.ALLOW_DEMO_PROMOTION==="1",sampleCatalog:env.SAMPLE_CATALOG==="1"})
    await ensureMemberCards(db)
    if(env.DATA_MODE==="live")await installCatalogModels(db)
    await installFingerprints(db)
    if(!env.PROBE_LINE)env.PROBE_LINE=(await configuration(db)).settings.lines[0].id
    const worker=options.worker??true
    if(worker!==true)env.PROBE_WORKER="0"
    security(app,env)
    app.get("/healthz",async()=>{await db.rows("SELECT 1");return {ok:true}})
    await installAuth(app,db,env)
    installPageVisibility(app,db)
    installChallenges(app,db,env)
    registerAuthSettings(app,db,env)
    registerSocialLogin(app,db,env)
    registerMemberAuth(app,db,env,options.mailDelivery)
    catalogRoutes(app,db)
    registerProbeRoutes(app,db,env)
    registerConsent(app,db,env)
    registerPelicans(app,db,env)
    registerDirectoryWeb(app,db,env)
    registerOperatorAccounts(app,db,env)
    registerManagement(app,db,env)
    registerUpdates(app,db,env)
    registerFingerprints(app,db)
    registerBranding(app,db)
    registerMembers(app,db,env)
    registerSupport(app,db)
    registerProfiles(app,db)
    await registerCompanies(app,db,env)
    registerAppeals(app,db)
    registerReviewGovernance(app,db)
    registerWallet(app,db,env)
    registerOffers(app,db,env)
    registerAnalytics(app,db,env)
    if(options.staticFiles!==false)frontend(app,db,env)
    // The installer must finish creating the owner before any scheduled requests can start.
    if(options.initializeOwner)await options.initializeOwner(db)
    registerDirectoryJobs(app,db,env,worker)
    const stop=worker===true&&env.PROBE_WORKER==="1"?startWorker(db,env):undefined
    if(stop)app.addHook("onClose",async()=>stop())
    await app.ready()
    return {app,db}
  }catch(error){
    // Release any rate-limit connection registered before a later startup failure.
    await app.close()
    throw error
  }
}
