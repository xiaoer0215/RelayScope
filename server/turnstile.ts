import type {FastifyInstance} from "fastify"
import {protectedActions} from "../src/sign-in-policy.ts"
import {authSettings} from "./auth-settings.ts"
import type {Database} from "./database.ts"
import {AppError} from "./validation.ts"

export function installChallenges(app:FastifyInstance,db:Database,env:NodeJS.ProcessEnv){
  app.addHook("preHandler",async req=>{
    if(req.method!=="POST"||!req.routeOptions.url?.startsWith("/api/v1/"))return
    const actions=protectedActions(req.routeOptions.url.slice("/api/v1/".length),req.body)
    if(!actions.length)return
    const {turnstile}=await authSettings(db,env)
    if(!turnstile.enabled)return
    const action=actions.find(value=>turnstile.actions.includes(value))
    if(!action)return
    const response=req.headers["x-turnstile-token"]
    delete req.headers["x-turnstile-token"]
    if(typeof response!=="string"||response.length<1||response.length>2048)
      throw new AppError(403,"请先完成人机验证。")
    let result:unknown
    try{
      const reply=await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify",{
        method:"POST",body:new URLSearchParams({secret:turnstile.secret,response,remoteip:req.ip}),
        credentials:"omit",redirect:"error",signal:AbortSignal.timeout(10000)
      })
      if(!reply.ok)throw Error("Siteverify unavailable")
      result=await reply.json()
    }catch{throw new AppError(503,"人机验证服务暂时不可用，请重试。")}
    const proof=result as {success?:boolean,action?:string,hostname?:string}|null
    if(!env.PUBLIC_ORIGIN||proof?.success!==true||proof.action!==action||proof.hostname!==new URL(env.PUBLIC_ORIGIN).hostname)
      throw new AppError(403,"人机验证失败，请重试。")
  })
}
