import test from "node:test"
import assert from "node:assert/strict"
import {createHash} from "node:crypto"
import {brotliDecompressSync} from "node:zlib"
import Fastify from "fastify"
import {sendDocument,versionedAsset} from "../server/http-content.ts"

test("版本化静态资源允许 CDN 长缓存，未带版本号的地址不缓存",async t=>{
  const app=Fastify({logger:false})
  t.after(()=>app.close())
  const data=Buffer.from("console.log('RelayScope')")
  const version=createHash("sha256").update(data).digest("hex").slice(0,16)
  const asset=versionedAsset(data,"application/javascript")
  app.get("/assets/client.js",(req,reply)=>asset(req,reply))
  app.get("/document",(req,reply)=>sendDocument(req,reply,"text/html","x".repeat(2000)))
  await app.ready()

  const exact=await app.inject("/assets/client.js?v="+version)
  assert.equal(exact.statusCode,200)
  assert.equal(exact.headers["cache-control"],"public, max-age=31536000, immutable")

  const brotli=await app.inject({url:"/assets/client.js?v="+version,headers:{"accept-encoding":"br, gzip;q=0.8"}})
  assert.equal(brotli.headers["content-encoding"],"br")
  assert.equal(brotliDecompressSync(brotli.rawPayload).toString(),data.toString())

  const document=await app.inject({url:"/document",headers:{"accept-encoding":"br"}})
  assert.equal(document.headers["content-encoding"],"br")
  assert.equal(brotliDecompressSync(document.rawPayload).toString(),"x".repeat(2000))

  const unversioned=await app.inject("/assets/client.js")
  assert.equal(unversioned.statusCode,200)
  assert.equal(unversioned.headers["cache-control"],"no-store")
})
