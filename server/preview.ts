import {readFileSync,statSync} from "node:fs"
import type {FastifyInstance} from "fastify"
import {rate} from "./auth.ts"

export function localPreview(app:FastifyInstance,env:NodeJS.ProcessEnv){
  if(env.RS_DEV_PREVIEW!=="1"||env.HOST!=="127.0.0.1"||env.TRUST_PROXY==="1")return
  const start=Date.now()
  const version=()=>start+"."+Math.floor(statSync(new URL("../dist/index.html",import.meta.url)).mtimeMs)
  const script=readFileSync(new URL("../scripts/preview-client.js",import.meta.url))
  app.get("/__preview/version",{config:rate(240)},async(_,reply)=>reply.header("Cache-Control","no-store").type("text/plain").send(version()))
  app.get("/__preview/client.js",{config:rate(90)},async(_,reply)=>reply.header("Cache-Control","no-store").type("application/javascript").send(script))
  return version
}

export function builtResource<T>(read:()=>T,version?:(()=>string)){
  let current=version?.()
  let resource=read()
  return ()=>{
    const next=version?.()
    if(current!==next){
      resource=read()
      current=next
    }
    return resource
  }
}
