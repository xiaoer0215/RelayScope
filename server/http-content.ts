import {createHash} from "node:crypto"
import {promisify} from "node:util"
import {brotliCompress,constants,gzip} from "node:zlib"
import type {FastifyReply,FastifyRequest} from "fastify"

const compress=promisify(gzip)
const compressBrotli=promisify(brotliCompress)

function accepts(req:FastifyRequest,coding:string){
  return (req.headers["accept-encoding"]??"").split(",").some(part=>{
    const [name,weight]=part.trim().toLowerCase().split(/\s*;\s*/)
    return name===coding&&(!weight||Number(weight.replace(/^q\s*=\s*/,""))>0)
  })
}
const acceptsGzip=(req:FastifyRequest)=>accepts(req,"gzip")

// Only public, reusable bytes belong in this closure. The catalog itself
// still validates its revision on every request.
export function content(data:Buffer,type:string){
  // Cache only requested encodings. Concurrent misses share one compression
  // job off the main thread, including when a catalog revision changes.
  let compressed:Promise<Buffer>|undefined, brotli:Promise<Buffer>|undefined
  return async(req:FastifyRequest,reply:FastifyReply)=>{
    reply.type(type).header("Vary","Accept-Encoding")
    if(accepts(req,"br")){
      brotli??=compressBrotli(data,{params:{[constants.BROTLI_PARAM_QUALITY]:5}}).catch(error=>{brotli=undefined;throw error})
      const body=await brotli
      return reply.header("Content-Encoding","br").send(body)
    }
    if(acceptsGzip(req)){
      compressed??=compress(data,{level:5}).catch(error=>{compressed=undefined;throw error})
      const body=await compressed
      return reply.header("Content-Encoding","gzip").send(body)
    }
    return reply.send(data)
  }
}

export function versionedAsset(data:Buffer,type:string){
  const version=createHash("sha256").update(data).digest("hex").slice(0,16)
  const respond=content(data,type.startsWith("font/")?type:type+"; charset=utf-8")
  return (req:FastifyRequest,reply:FastifyReply)=>{
    // An older tab can ask a newly deployed server for a superseded version.
    // Never make the replacement bytes immutable under the old URL.
    const exact=(req.query as {v?:string}).v===version
    // Fingerprinted bytes are safe to share at the edge. The unversioned URL
    // remains uncached so an older tab cannot pin a replacement indefinitely.
    reply.header("Cache-Control",exact?"public, max-age=31536000, immutable":"no-store")
    return respond(req,reply)
  }
}

// Compress per-request responses asynchronously, after authorization and
// filtering. Never reuse dashboard or page contents across requests.
export async function sendDocument(req:FastifyRequest,reply:FastifyReply,type:"text/html"|"application/json",text:string){
  const vary=reply.getHeader("Vary")
  reply.type(type+"; charset=utf-8").header("Vary",vary?vary+", Accept-Encoding":"Accept-Encoding")
  if(text.length<1024||(!accepts(req,"br")&&!acceptsGzip(req)))return reply.send(text)
  if(accepts(req,"br")){
    const body=await compressBrotli(text,{params:{[constants.BROTLI_PARAM_QUALITY]:5}})
    return reply.header("Content-Encoding","br").send(body)
  }
  const body=await compress(text,{level:5})
  return reply.header("Content-Encoding","gzip").send(body)
}
