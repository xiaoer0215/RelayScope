import {randomUUID} from "node:crypto"
import type {FastifyInstance,FastifyRequest} from "fastify"
import * as oidc from "openid-client"
import {z} from "zod"
import {callbackPath,identityProviders,type IdentityProvider} from "../src/sign-in-policy.ts"
import {defaultLanguage,isLanguage,publicPath} from "../src/public-paths.ts"
import {digest,freshId,openMemberSession,rate} from "./auth.ts"
import {authSettings,openAuthData,sealAuthData,type AuthSettings} from "./auth-settings.ts"
import {createCard} from "./community-v2.ts"
import {welcomeMember} from "./notifications.ts"
import {requirePolicyAcceptance} from "./member-policies.ts"
import {beginLink,completeLink,confirmLinkedIdentity,registerLoginConnections} from "./oauth-links.ts"
import {requireVisiblePage} from "./page-visibility.ts"
import type {Database} from "./database.ts"
import {recordChange} from "./repository.ts"
import {AppError} from "./validation.ts"

const social=z.enum(identityProviders)
const common={provider:social,language:z.string().max(10).default(defaultLanguage)}
const start=z.union([
  z.object({...common,entry:z.literal("register").optional(),next:z.string().max(400).default("account"),policiesAccepted:z.boolean().optional()}).strict(),
  z.object({...common,intent:z.enum(["link","confirm"]),expectedMember:z.uuid()}).strict()
])
const finish=z.object({provider:social,query:z.string().min(1).max(4096)}).strict()
const savedFlow=z.object({revision:z.number(),verifier:z.string(),state:z.string(),nonce:z.string().optional(),next:z.string(),
  confirm:z.literal(true).optional(),link:z.object({memberId:z.uuid(),epoch:z.number().int()}).optional(),policiesAccepted:z.literal(true).optional()}).strict()
const metadata={
  github:{issuer:"https://github.com",authorization_endpoint:"https://github.com/login/oauth/authorize",
    token_endpoint:"https://github.com/login/oauth/access_token"},
  linuxdo:{issuer:"https://connect.linux.do",authorization_endpoint:"https://connect.linux.do/oauth2/authorize",
    token_endpoint:"https://connect.linux.do/oauth2/token"},
  google:{issuer:"https://accounts.google.com",authorization_endpoint:"https://accounts.google.com/o/oauth2/v2/auth",
    token_endpoint:"https://oauth2.googleapis.com/token",jwks_uri:"https://www.googleapis.com/oauth2/v3/certs"},
  telegram:{issuer:"https://oauth.telegram.org",authorization_endpoint:"https://oauth.telegram.org/auth",
    token_endpoint:"https://oauth.telegram.org/token",jwks_uri:"https://oauth.telegram.org/.well-known/jwks.json"}
}
const invalid=()=>new AppError(400,"快捷登录失败，请重新授权。")
function providerClient(id:IdentityProvider,settings:AuthSettings){
  const {clientId,secret,enabled}=settings.providers[id]
  if(!enabled)throw new AppError(403,"该快捷登录方式尚未开启。")
  const client=new oidc.Configuration(metadata[id],clientId,secret,
    id==="telegram"||id==="linuxdo"?oidc.ClientSecretBasic(secret):oidc.ClientSecretPost(secret))
  client.timeout=12
  if(id==="google"||id==="telegram")oidc.enableNonRepudiationChecks(client)
  return client
}
async function verifiedSubject(id:IdentityProvider,client:oidc.Configuration,url:URL,flow:z.infer<typeof savedFlow>){
  const tokens=await oidc.authorizationCodeGrant(client,url,{expectedState:flow.state,expectedNonce:flow.nonce,
    idTokenExpected:!!flow.nonce,pkceCodeVerifier:flow.verifier})
  if(id==="google"||id==="telegram"){
    const subject=tokens.claims()?.sub
    if(!subject||subject.length>255)throw invalid()
    return subject
  }
  const urlInfo=new URL(id==="github"?"https://api.github.com/user":"https://connect.linux.do/api/user")
  const response=await oidc.fetchProtectedResource(client,tokens.access_token,urlInfo,"GET",null,new Headers({accept:"application/json","user-agent":"RelayScope"}))
  if(!response.ok||Number(response.headers.get("content-length"))>65536)throw invalid()
  const profile=z.object({id:z.union([z.number().int().positive(),z.string().regex(/^[1-9]\d{0,30}$/)]),active:z.boolean().optional(),silenced:z.boolean().optional()}).parse(await response.json())
  if(id==="linuxdo"&&(profile.active===false||profile.silenced===true))throw invalid()
  return String(profile.id)
}
async function socialAccount(db:Database,req:FastifyRequest,provider:IdentityProvider,subject:string,revision:number){
  const key=digest(provider+"/"+subject)
  return db.transaction(async tx=>{
    const lock=tx.driver==="mysql"?" FOR UPDATE":""
    const [settings]=await tx.rows("SELECT revision FROM auth_settings WHERE slot=1"+lock)
    if(Number(settings?.revision)!==revision)throw invalid()
    const [member]=await tx.rows<{member_id:string,epoch:number,viewer_id:string,enabled:number}>(
      "SELECT m.member_id,m.viewer_id,m.epoch,m.enabled FROM member_identities i JOIN members m ON m.member_id=i.member_id WHERE i.provider=? AND i.subject_hash=?"+lock,[provider,key])
    if(member){
      if(!member.enabled)throw invalid()
      return member
    }
    // Only the provider's stable subject identifies a user. Do not merge accounts by an email or display name.
    const now=Date.now(),id=randomUUID(),handle="user_"+freshId().slice(0,15)
    const viewerId=!req.session.memberId&&req.session.viewerId?req.session.viewerId:freshId()
    await tx.run("INSERT INTO members(member_id,handle,handle_key,password_hash,viewer_id,joined_at,enabled,epoch,points,credit) VALUES(?,?,?,'social.disabled',?,?,1,1,0,0)",[id,handle,handle,viewerId,now])
    await createCard(tx,id,handle)
    await tx.run("INSERT INTO member_identities(provider,subject_hash,member_id,created_at) VALUES(?,?,?,?)",[provider,key,id,now])
    await welcomeMember(tx,id)
    await recordChange(tx,"前台用户","快捷登录注册",id,provider)
    return {member_id:id,viewer_id:viewerId,epoch:1}
  })
}

// An OAuth redirect does not carry our SameSite=Strict cookie. Finish in the new first-party
// document, clear the code from history, and post once with the original CSRF-protected session.
const callbackScript=`
(async()=>{
  const query=location.search,provider=location.pathname.split("/").at(-1)
  let failure="/login?oauth=failed"
  history.replaceState(null,"","/login")
  try{
    const status=await fetch("/api/v1/session",{cache:"no-store",redirect:"error"})
    if(!status.ok)throw Error()
    const {csrf,memberId}=await status.json()
    if(memberId)failure="/account/security?oauth=failed"
    const reply=await fetch("/api/v1/account/oauth/finish",{method:"POST",redirect:"error",cache:"no-store",
      headers:{"content-type":"application/json","csrf-token":csrf},body:JSON.stringify({provider,query})})
    const {next}=await reply.json()
    if(typeof next!=="string"||!next.startsWith("/")||next.startsWith("//"))throw Error()
    if(!reply.ok){failure=next;throw Error()}
    if("BroadcastChannel" in window)new BroadcastChannel("relayscope.session").postMessage("changed")
    location.replace(next)
  }catch{location.replace(failure)}
})()`
export function registerSocialLogin(app:FastifyInstance,db:Database,env:NodeJS.ProcessEnv){
  registerLoginConnections(app,db,env)
  const guard={onRequest:app.csrfProtection,config:rate(12,300000),bodyLimit:8192}
  app.post("/api/v1/account/oauth/start",guard,async req=>{
    const input=start.parse(req.body)
    if("next" in input)requirePolicyAcceptance(input.policiesAccepted)
    const {provider,language}=input
    const next="next" in input?input.next:"account/security"
    if("next" in input&&req.session.memberId&&(await db.rows("SELECT 1 FROM members WHERE member_id=? AND enabled=1 AND epoch=?",[req.session.memberId,req.session.memberEpoch??-1])).length)
      throw new AppError(409,"登录账号已切换，请刷新后重试。")
    const settings=await authSettings(db,env)
    const client=providerClient(provider,settings)
    if(!env.PUBLIC_ORIGIN)throw invalid()
    const verifier=oidc.randomPKCECodeVerifier(),state=oidc.randomState()
    const nonce=provider==="google"||provider==="telegram"?oidc.randomNonce():undefined
    const url=oidc.buildAuthorizationUrl(client,{
      redirect_uri:env.PUBLIC_ORIGIN+callbackPath(provider),response_type:"code",state,
      code_challenge:await oidc.calculatePKCECodeChallenge(verifier),code_challenge_method:"S256",
      ...(nonce?{nonce,scope:"openid profile"}:provider==="github"?{scope:"read:user"}:{})
    })
    const local=/^(?:account|site|submit|offers|verify)(?:[/?][A-Za-z0-9_.=&?/-]*)?$/.test(next)?next:"account"
    const key=digest(req.session.sessionId)
    await db.transaction(async tx=>{
      const confirm="intent" in input&&input.intent==="confirm"
      const link=!("intent" in input)?undefined:confirm?await confirmLinkedIdentity(tx,req,provider,input.expectedMember):await beginLink(tx,req,provider,input.expectedMember)
      const sealed=sealAuthData(env,"oauth/"+key,{revision:settings.revision,verifier,state,nonce,link,...(confirm?{confirm:true}:{}),
        ...("next" in input?{policiesAccepted:true}:{}),next:publicPath(local,isLanguage(language)?language:defaultLanguage)})
      await tx.run("DELETE FROM oauth_flows WHERE session_hash=?",[key])
      await tx.run("INSERT INTO oauth_flows(session_hash,state_hash,provider,sealed,expires_at) VALUES(?,?,?,?,?)",[key,digest(state),provider,sealed,Date.now()+600000])
    })
    return {url:url.href}
  })
  app.get("/api/v1/account/oauth/callback/:provider",{config:rate(30)},async(req,reply)=>{
    z.object({provider:social}).parse(req.params)
    return reply.header("Content-Security-Policy","default-src 'none'; script-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'")
      .header("X-Robots-Tag","noindex,nofollow").type("text/html; charset=utf-8")
      .send('<!doctype html><meta charset="utf-8"><title>RelayScope</title><script defer src="/api/v1/account/oauth/complete.js"></script>')
  })
  app.get("/api/v1/account/oauth/complete.js",{config:rate(30)},async(_,reply)=>reply.type("application/javascript; charset=utf-8").send(callbackScript))
  app.post("/api/v1/account/oauth/finish",guard,async(req,reply)=>{
    const {provider,query}=finish.parse(req.body)
    const key=digest(req.session.sessionId),params=new URLSearchParams(query)
    const state=params.get("state")
    if(!state||params.getAll("state").length!==1||!env.PUBLIC_ORIGIN)throw invalid()
    const row=await db.transaction(async tx=>{
      const [entry]=await tx.rows<{sealed:string}>("SELECT sealed FROM oauth_flows WHERE session_hash=? AND state_hash=? AND provider=? AND expires_at>?"+(tx.driver==="mysql"?" FOR UPDATE":""),
        [key,digest(state),provider,Date.now()])
      if(!entry)throw invalid()
      await tx.run("DELETE FROM oauth_flows WHERE session_hash=?",[key])
      return entry
    })
    const flow=savedFlow.parse(openAuthData(env,"oauth/"+key,row.sealed))
    if(flow.link)await requireVisiblePage(db,"account/security")
    else requirePolicyAcceptance(flow.policiesAccepted)
    try{
      if(params.has("error")||params.getAll("code").length!==1||!params.get("code"))throw invalid()
      if(flow.link&&(flow.link.memberId!==req.session.memberId||flow.link.epoch!==req.session.memberEpoch))throw invalid()
      const settings=await authSettings(db,env)
      if(settings.revision!==flow.revision)throw invalid()
      const client=providerClient(provider,settings)
      const url=new URL(env.PUBLIC_ORIGIN+callbackPath(provider))
      url.search=params.toString()
      let subject:string
      try{subject=await verifiedSubject(provider,client,url,flow)}
      catch{throw invalid()}
      if(flow.link&&flow.confirm){
        const {memberId,epoch}=flow.link
        await db.transaction(async tx=>{
          const {revision}=await authSettings(tx,env,true)
          if(revision!==flow.revision)throw invalid()
          await confirmLinkedIdentity(tx,req,provider,memberId,{epoch,subject})
        })
        req.session.memberSignedAt=Date.now()
        req.session.socialSignedAt=req.session.memberSignedAt
        return {next:flow.next+"?oauth=confirmed"}
      }
      if(flow.link){
        await completeLink(db,req,provider,subject,flow.revision,flow.link)
        return {next:flow.next+"?oauth=linked"}
      }
      const member=await socialAccount(db,req,provider,subject,flow.revision)
      await openMemberSession(req,member)
      req.session.socialSignedAt=Date.now()
      return {next:flow.next}
    }catch(error){
      if(!flow.link||!(error instanceof AppError))throw error
      const reason=error.statusCode===409?"conflict":"failed"
      return reply.code(error.statusCode).send({error:error.message,next:flow.next+"?oauth="+reason})
    }
  })
}
