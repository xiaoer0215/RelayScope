import {readFileSync,readdirSync} from "node:fs"
import type {FastifyInstance,FastifyRequest} from "fastify"
import {pageStyle,pageStyles} from "../src/page-styles.ts"
import {builtResource} from "./preview.ts"
import {content,versionedAsset} from "./http-content.ts"
import {rate} from "./auth.ts"

export function withPageStyle(template:string,path:string){
  const name=pageStyle(path)
  const version=template.match(new RegExp('data-'+name+'="([0-9a-f]{16})"'))?.[1]
  if(!version)return template
  return template.replace("<!--page-style-->",'<link rel="stylesheet" data-page-style="'+name+'" href="/assets/styles/'+name+'.css?v='+version+'">')
}

// Both the installer and the application use the ESM entry, its split imports
// and the same font. Only known build outputs can be served from this directory.
export function frontendAssets(app:FastifyInstance,options:{installer?:boolean,preview?:()=>string}={}){
  const root=new URL("../dist/assets/",import.meta.url)
  const files=builtResource(()=>{
    const chunks=new Set(readdirSync(new URL("chunks/",root)).filter(name=>/^[A-Za-z0-9_-]+\.js$/.test(name)))
    const cache=new Map<string,ReturnType<typeof content>>()
    return {chunks,cache}
  },options.preview)
  // A single cold navigation can import dozens of modules. Count requests
  // per known file, grouping unknown names into a single bounded bucket.
  const chunkLimit={...rate(300).rateLimit,keyGenerator:(req:FastifyRequest)=>{
    const {filename}=req.params as {filename:string}
    return req.ip+":"+(files().chunks.has(filename)?filename:"missing")
  }}
  app.get("/assets/chunks/:filename",{config:{rateLimit:chunkLimit}},(req,reply)=>{
    const {chunks,cache}=files()
    const {filename}=req.params as {filename:string}
    if(!chunks.has(filename))return reply.code(404).type("text/plain; charset=utf-8").send("Not found")
    const path="chunks/"+filename
    if(!cache.has(path))cache.set(path,content(readFileSync(new URL(path,root)),"application/javascript; charset=utf-8"))
    return cache.get(path)!(req,reply.header("Cache-Control","public, max-age=31536000, immutable"))
  })
  const versions=new Map([["client.js","application/javascript"],["site.css","text/css"],["public-sans.woff2","font/woff2"]])
  const styles=options.installer?["install"]:pageStyles
  for(const name of ["base",...styles])versions.set("styles/"+name+".css","text/css")
  for(const [filename,type] of versions){
    app.get("/assets/"+filename,{config:rate(300)},(req,reply)=>{
      const {cache}=files()
      if(!cache.has(filename))cache.set(filename,versionedAsset(readFileSync(new URL(filename,root)),type))
      return cache.get(filename)!(req,reply)
    })
  }
}
