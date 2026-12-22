import test from "node:test"
import assert from "node:assert/strict"
import {EventEmitter} from "node:events"
import {syncBuiltinESMExports} from "node:module"
import dns from "node:dns/promises"
import https from "node:https"
import sharp from "sharp"
import {browser,instance} from "./support.mjs"
import {iconPng} from "../server/site-icon.ts"

test("公开识别采用站点声明的大图，忽略跨站链接，损坏时回退到网页图标",async t=>{
  const {app,db}=await instance(t,"live","icon_preview")
  const {request}=await browser(app)
  const source=await sharp({create:{width:768,height:768,channels:3,background:"#1167bd"}})
    .png({compressionLevel:0}).toBuffer()
  assert.ok(source.length>1_000_000)
  const paths=[]
  t.mock.method(dns,"lookup",async host=>{
    assert.ok(["large.example","fallback.example"].includes(host))
    return {address:"93.184.216.34",family:4}
  })
  syncBuiltinESMExports()
  t.after(()=>{t.mock.restoreAll();syncBuiltinESMExports()})
  t.mock.method(https,"request",(options,receive)=>{
    const req=new EventEmitter()
    req.end=()=>{
      const res=new EventEmitter()
      res.destroy=()=>{}
      const host=options.servername
      assert.equal(options.method,"GET")
      assert.equal(options.headers.Host,host)
      assert.ok(!options.headers.Cookie&&!options.headers.Authorization)
      const answers={
        "/":'<title>Logo Test</title><link rel="icon" href="https://elsewhere.example/mark.png"><link href="/app.ico?v=2" rel="shortcut icon">',
        "/api/status":JSON.stringify({data:{system_name:"Logo Test",favicon:"/uploads/brand.png",logo:"//192.168.0.1/icon.png"}}),
        "/uploads/brand.png":host==="large.example"?source:"<!doctype html><title>not a picture</title>",
        "/app.ico?v=2":source
      }
      const data=answers[options.path]
      paths.push(host+options.path)
      res.statusCode=data?200:404
      queueMicrotask(()=>{
        receive(res)
        if(data)res.emit("data",Buffer.from(data))
        res.emit("end")
      })
    }
    return req
  })
  const large=await request("detect",{domain:"large.example"})
  const fallback=await request("detect",{domain:"fallback.example"})
  assert.match(large.logoId,/^[a-f0-9]{64}$/)
  assert.equal(fallback.logoId,large.logoId)
  assert.deepEqual(paths.filter(p=>/\.png|\.ico/.test(p)),[
    "large.example/uploads/brand.png","fallback.example/uploads/brand.png","fallback.example/app.ico?v=2"
  ])
  const image=await app.inject({url:"/api/v1/logo/"+large.logoId})
  assert.equal(image.statusCode,200)
  assert.equal(image.headers["content-type"],"image/png")
  const {data,info}=await sharp(image.rawPayload).raw().toBuffer({resolveWithObject:true})
  assert.deepEqual([info.width,info.height],[96,96])
  assert.deepEqual([...data.subarray(0,3)],[0x11,0x67,0xbd])
  const rows=await db.rows("SELECT encoded FROM brand_files WHERE logo_id=?",[large.logoId])
  assert.equal(rows.length,1)
  assert.ok(rows[0].encoded.length<65536)
})

test("站标仅返回重新编码的静态图片，SVG 外链、超限输入和伪图标不入库",async()=>{
  const vector=Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><path d="M0 0h32v32H0z" fill="#9c0"/></svg>')
  const png=await iconPng(vector)
  assert.equal((await sharp(png).metadata()).format,"png")
  assert.equal(await iconPng(Buffer.from('<svg><image href="https://cdn.example/icon.png"/></svg>')),undefined)
  assert.equal(await iconPng(Buffer.concat([Buffer.from("89504e470d0a1a0a","hex"),Buffer.alloc(64)])),undefined)
  assert.equal(await iconPng(Buffer.alloc(2*1024*1024+1)),undefined)
})
