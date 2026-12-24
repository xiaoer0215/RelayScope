import {createHash} from "node:crypto"
import {promisify} from "node:util"
import {gzip,gzipSync} from "node:zlib"
import type {FastifyReply,FastifyRequest} from "fastify"

const compress=promisify(gzip)

function acceptsGzip(req:FastifyRequest){
  return (req.headers["accept-encoding"]??"").split(",").some(part=>{
    const [coding,weight]=part.trim().toLowerCase().split(/\s*;\s*/)
    return coding==="gzip"&&(!weight||Number(weight.replace(/^q\s*=\s*/,""))>0)
  })
}

// Only public, reusable bytes belong in this closure. The catalog itself
// still validates its revision on every request.
export function content(data:Buffer,type:string){
  const compressed=gzipSync(data,{level:5})
  return (req:FastifyRequest,reply:FastifyReply)=>{
    reply.type(type).header("Vary","Accept-Encoding")
    if(acceptsGzip(req))return reply.header("Content-Encoding","gzip").send(compressed)
    return reply.send(data)
  }
}

export function versionedAsset(data:Buffer,type:string){
  const version=createHash("sha256").update(data).digest("hex").slice(0,16)
  const respond=content(data,type+"; charset=utf-8")
  return (req:FastifyRequest,reply:FastifyReply)=>{
    // An older tab can ask a newly deployed server for a superseded version.
    // Never make the replacement bytes immutable under the old URL.
    const exact=(req.query as {v?:string}).v===version
    reply.header("Cache-Control",exact?"private, max-age=31536000, immutable":"no-store")
    return respond(req,reply)
  }
}

// Compress per-request responses asynchronously, after authorization and
// filtering. Never reuse dashboard or page contents across requests.
export async function sendDocument(req:FastifyRequest,reply:FastifyReply,type:"text/html"|"application/json",text:string){
  const vary=reply.getHeader("Vary")
  reply.type(type+"; charset=utf-8").header("Vary",vary?vary+", Accept-Encoding":"Accept-Encoding")
  if(text.length<1024||!acceptsGzip(req))return reply.send(text)
  const body=await compress(text,{level:5})
  return reply.header("Content-Encoding","gzip").send(body)
}
