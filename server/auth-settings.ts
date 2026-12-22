import {createCipheriv,createDecipheriv,hkdfSync,randomBytes} from "node:crypto"
import type {FastifyInstance} from "fastify"
import {z} from "zod"
import {challengeActions,identityProviders,type AuthOptions,type AuthPanel} from "../src/sign-in-policy.ts"
import {operator,rate} from "./auth.ts"
import {secret,type Database,type Executor} from "./database.ts"
import {recordChange} from "./repository.ts"
import {AppError,hostname} from "./validation.ts"

const credential=z.string().max(1024).regex(/^[^\x00-\x1f\x7f]*$/)
const provider=z.object({enabled:z.boolean(),clientId:z.string().trim().max(256).regex(/^[A-Za-z0-9._:-]*$/),secret:credential}).strict()
const schema=z.object({
  emailRegistration:z.boolean().optional(),
  mail:z.object({enabled:z.boolean(),host:z.string().trim().toLowerCase().max(180),port:z.union([z.literal(465),z.literal(587),z.literal(25),z.literal(2525)]),
    secure:z.boolean(),user:credential,from:z.string().trim().max(254),password:credential}).strict(),
  providers:z.record(z.enum(identityProviders),provider),
  turnstile:z.object({enabled:z.boolean(),siteKey:z.string().trim().max(128).regex(/^[a-zA-Z0-9_-]*$/),secret:credential,
    actions:z.array(z.enum(challengeActions)).max(challengeActions.length)}).strict()
}).strict()
const update=schema.extend({revision:z.number().int().nonnegative()}).strict()
export type AuthSettings=z.infer<typeof schema>&{revision:number,emailRegistration:boolean}
const emptyProvider={enabled:false,clientId:"",secret:""}
function defaults():AuthSettings{
  return {revision:0,emailRegistration:false,mail:{enabled:false,host:"",port:465,secure:true,user:"",password:"",from:""},
    providers:{github:{...emptyProvider},google:{...emptyProvider},linuxdo:{...emptyProvider},telegram:{...emptyProvider}},
    turnstile:{enabled:false,siteKey:"",secret:"",actions:[]}}
}
function rootKey(env:NodeJS.ProcessEnv){
  const key=secret(env,"AUTH_KEY")
  if(!/^[a-f0-9]{64}$/i.test(key)||["SESSION_SECRET","COMPANY_KEY","SUPPLIER_KEY","OFFER_KEY","PAYMENT_SECRET","VISIT_SECRET","COLLECTOR_SECRET"]
    .some(name=>secret(env,name).toLowerCase()===key.toLowerCase()))return
  return Buffer.from(key,"hex")
}
export function authKey(env:NodeJS.ProcessEnv,purpose:"email"|"oauth"|"settings"){
  const root=rootKey(env)
  if(!root)throw new AppError(503,"请先配置独立的 AUTH_KEY。")
  try{return Buffer.from(hkdfSync("sha256",root,"relayscope/auth/v1",purpose,32))}
  finally{root.fill(0)}
}
export function sealAuthData(env:NodeJS.ProcessEnv,context:string,payload:unknown){
  const key=authKey(env,context.startsWith("oauth/")?"oauth":"settings")
  const iv=randomBytes(12),bytes=Buffer.from(JSON.stringify(payload))
  try{
    const cipher=createCipheriv("aes-256-gcm",key,iv)
    cipher.setAAD(Buffer.from("relayscope/auth/v1/"+context))
    const encrypted=Buffer.concat([cipher.update(bytes),cipher.final()])
    return Buffer.concat([iv,cipher.getAuthTag(),encrypted]).toString("base64")
  }finally{bytes.fill(0);key.fill(0)}
}
export function openAuthData(env:NodeJS.ProcessEnv,context:string,sealed:string):unknown{
  const key=authKey(env,context.startsWith("oauth/")?"oauth":"settings")
  let plain:Buffer|undefined
  try{
    const bytes=Buffer.from(sealed,"base64")
    const cipher=createDecipheriv("aes-256-gcm",key,bytes.subarray(0,12))
    cipher.setAAD(Buffer.from("relayscope/auth/v1/"+context))
    cipher.setAuthTag(bytes.subarray(12,28))
    plain=Buffer.concat([cipher.update(bytes.subarray(28)),cipher.final()])
    return JSON.parse(plain.toString("utf8"))
  }catch{throw new AppError(503,"无法读取登录设置，请检查 AUTH_KEY。")}
  finally{key.fill(0);plain?.fill(0)}
}
export async function authSettings(tx:Executor,env:NodeJS.ProcessEnv,lock=false):Promise<AuthSettings>{
  const [row]=await tx.rows<{revision:number,sealed:string}>("SELECT revision,sealed FROM auth_settings WHERE slot=1"+(lock&&tx.driver==="mysql"?" FOR UPDATE":""))
  if(!row)return defaults()
  const saved=schema.parse(openAuthData(env,"settings/"+row.revision,row.sealed))
  // Before the independent switch, an enabled mail service required verification for every registration.
  return {revision:Number(row.revision),...saved,emailRegistration:saved.emailRegistration??saved.mail.enabled}
}
export function publicOptions(config:AuthSettings):AuthOptions{
  const {mail,providers,turnstile}=config
  return {mail:mail.enabled,emailRegistration:config.emailRegistration,providers:identityProviders.filter(p=>providers[p].enabled),
    turnstile:turnstile.enabled?{siteKey:turnstile.siteKey,actions:turnstile.actions}:undefined}
}
function publicPanel(config:AuthSettings,env:NodeJS.ProcessEnv):AuthPanel{
  const {password,...mail}=config.mail
  const {secret:challengeSecret,...turnstile}=config.turnstile
  const providers={} as AuthPanel["providers"]
  for(const provider of identityProviders){
    const {secret,...info}=config.providers[provider]
    providers[provider]={...info,hasSecret:!!secret}
  }
  const key=rootKey(env)
  key?.fill(0)
  return {revision:config.revision,emailRegistration:config.emailRegistration,keyReady:!!key,origin:env.PUBLIC_ORIGIN??"",mail:{...mail,hasPassword:!!password},providers,
    turnstile:{...turnstile,hasSecret:!!challengeSecret}}
}
function mergeSettings(input:z.infer<typeof update>,current:AuthSettings,origin?:string):AuthSettings{
  const {mail,providers,turnstile}=input
  const emailRegistration=input.emailRegistration??(current.revision?current.emailRegistration:mail.enabled)
  if(emailRegistration&&!mail.enabled)throw new AppError(400,"启用邮箱注册前，请先启用邮箱验证码。")
  const old=current.mail
  if(!mail.password&&old.host===mail.host&&old.user===mail.user)mail.password=old.password
  if(mail.enabled&&(!hostname.safeParse(mail.host).success||!z.email().safeParse(mail.from).success||!mail.user.trim()||!mail.password))
    throw new AppError(400,"请填写 SMTP 主机、邮箱、用户名和密码。")
  if(mail.enabled&&(mail.port===465&&!mail.secure||mail.port===587&&mail.secure))
    throw new AppError(400,"465 端口使用 TLS，587 端口使用 STARTTLS。")
  for(const id of identityProviders){
    const item=providers[id],prior=current.providers[id]
    if(!item.secret&&prior.clientId===item.clientId)item.secret=prior.secret
    if(item.enabled&&(!item.clientId||!item.secret.trim()))throw new AppError(400,"请填写快捷登录的客户端 ID 和密钥。")
  }
  if(!turnstile.secret&&current.turnstile.siteKey===turnstile.siteKey)turnstile.secret=current.turnstile.secret
  if(turnstile.enabled&&(!turnstile.siteKey||!turnstile.secret.trim()||!turnstile.actions.length))
    throw new AppError(400,"请填写 Turnstile 站点密钥、私钥并勾选保护范围。")
  if((turnstile.enabled||identityProviders.some(id=>providers[id].enabled))&&!origin)throw new AppError(400,"请先配置 PUBLIC_ORIGIN。")
  turnstile.actions=[...new Set(turnstile.actions)]
  return {...input,emailRegistration,revision:current.revision+1}
}
export function registerAuthSettings(app:FastifyInstance,db:Database,env:NodeJS.ProcessEnv){
  const cleanup=async()=>{
    const now=Date.now()
    await db.run("DELETE FROM email_challenges WHERE expires_at<=?",[now])
    await db.run("DELETE FROM oauth_flows WHERE expires_at<=?",[now])
  }
  const timer=setInterval(()=>void cleanup().catch(()=>app.log.error("过期登录凭据清理失败")),600000)
  timer.unref()
  app.addHook("onReady",cleanup)
  app.addHook("onClose",async()=>clearInterval(timer))
  app.get("/api/v1/account/auth-options",{config:rate(90)},async()=>publicOptions(await authSettings(db,env)))
  app.get("/api/v1/ops/auth",{config:rate(30)},async req=>{
    operator(req)
    return publicPanel(await authSettings(db,env),env)
  })
  app.post("/api/v1/ops/auth",{onRequest:app.csrfProtection,config:rate(8,300000),bodyLimit:16000},async req=>{
    const actor=operator(req)
    const input=update.parse(req.body)
    return db.transaction(async tx=>{
      const current=await authSettings(tx,env,true)
      if(current.revision!==input.revision)throw new AppError(409,"设置已更新，请刷新后重试。")
      const config=mergeSettings(input,current,env.PUBLIC_ORIGIN)
      const {revision,...privateData}=config
      const sealed=sealAuthData(env,"settings/"+revision,privateData)
      if(current.revision){
        const changed=await tx.run("UPDATE auth_settings SET revision=?,sealed=? WHERE slot=1 AND revision=?",[revision,sealed,current.revision])
        if(!changed)throw new AppError(409,"设置已更新，请刷新后重试。")
      }else await tx.run("INSERT INTO auth_settings(slot,revision,sealed) VALUES(1,?,?)",[revision,sealed])
      await tx.run("DELETE FROM oauth_flows")
      await tx.run("DELETE FROM email_challenges")
      const info=publicOptions(config)
      await recordChange(tx,actor,"更新登录与安全设置","auth","SMTP "+(info.mail?"on":"off")+" · Email registration "+(info.emailRegistration?"on":"off")+" · OAuth "+info.providers.join(",")+" · Turnstile "+(info.turnstile?.actions.join(",")??"off"))
      return publicPanel(config,env)
    })
  })
}
