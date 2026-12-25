import assert from "node:assert/strict"
import {createHash} from "node:crypto"
import {resolve} from "node:path"
import {brotliDecompressSync,gunzipSync} from "node:zlib"
import test from "node:test"
import {createApp} from "../server/app.ts"
import {createRuntime} from "../server/install.ts"
import {ensurePageStyles} from "../src/page-styles.ts"
import {testEnv,random} from "./support.mjs"

const fingerprint=data=>createHash("sha256").update(data).digest("hex").slice(0,16)
function linkedStyles(html,name){
  const links=Array.from(html.matchAll(/<link rel="stylesheet"[^>]* href="([^"]+)"/g),match=>match[1])
  assert.deepEqual(links.map(url=>url.split("?")[0]),["/assets/styles/base.css","/assets/styles/"+name+".css"])
  return links
}

test("直访和刷新只加载公共样式与当前页面，按内容版本缓存并兼容旧版样式",async t=>{
  const {app}=await createApp({env:testEnv("live","page_styles"),worker:false})
  t.after(()=>app.close())
  const sheets=new Map()
  for(const [route,name] of [["/","home"],["/en/providers","home"],["/zh-TW/account/probe","account"],
    ["/ops","ops"],["/report/example","site"],["/ar/check/example","verify"],["/terms","docs"]]){
    const page=await app.inject(route)
    assert.equal(page.statusCode,200)
    for(const url of linkedStyles(page.body,name)){
      if(sheets.has(url))continue
      const res=await app.inject(url)
      assert.equal(res.statusCode,200)
      assert.match(res.headers["content-type"],/^text\/css/)
      assert.equal(url.split("?v=")[1],fingerprint(res.rawPayload))
      assert.match(res.headers["cache-control"],/public, max-age=31536000, immutable/)
      assert.equal(res.headers["set-cookie"],undefined)
      assert.ok(res.rawPayload.length>0)
      const [br,gz,stale]=await Promise.all(["br","br;q=0, gzip","identity"].map((coding,i)=>
        app.inject({url:i===2?url+"bad":url,headers:{"accept-encoding":coding}})))
      assert.deepEqual(brotliDecompressSync(br.rawPayload),res.rawPayload)
      assert.deepEqual(gunzipSync(gz.rawPayload),res.rawPayload)
      assert.match(stale.headers["cache-control"],/no-store/)
      sheets.set(url,res.body)
    }
  }
  const legacy=await app.inject("/assets/site.css")
  assert.equal(legacy.statusCode,200)
  assert.match(legacy.headers["cache-control"],/no-store/)
  const home=linkedStyles((await app.inject("/")).body,"home").map(key=>sheets.get(key)).join("")
  assert.ok(Buffer.byteLength(home)<legacy.rawPayload.length)
  assert.doesNotMatch(home,/\.ops-mast|\.install-page|\.verification-summary/)
  assert.match(legacy.body,/\.ops-mast/)
  assert.equal((await app.inject("/assets/styles/missing.css")).statusCode,404)
})

test("首次安装可装载拆分后的安装向导、依赖、字体和语言包，未知资源不跳转",async t=>{
  const env={SQLITE_PATH:resolve(".runtime","test-setup-"+random()+".db")}
  const app=await createRuntime({env,worker:false})
  t.after(()=>app.close())
  const page=await app.inject("/ar/setup")
  assert.equal(page.statusCode,200)
  assert.match(page.body,/lang="ar" dir="rtl"/)
  assert.match(page.body,/data-install/)
  const [base,install]=linkedStyles(page.body,"install")
  const font=(await app.inject(base)).body.match(/\/assets\/public-sans\.woff2\?v=[0-9a-f]+/)[0]
  assert.match((await app.inject(install)).body,/\.install-page/)
  for(const url of [font,"/locales/ar.json"]){
    const res=await app.inject(url)
    assert.equal(res.statusCode,200)
    const path=url.split("?")[0]+"?v="+fingerprint(res.rawPayload)
    assert.match((await app.inject(path)).headers["cache-control"],/immutable/)
  }
  const modules=new Set([page.body.match(/<script type="module" src="([^"]+)"/)[1]])
  for(const url of modules){
    const res=await app.inject(url)
    assert.equal(res.statusCode,200,url)
    assert.match(res.headers["content-type"],/^application\/javascript/)
    assert.match(res.headers["cache-control"],/immutable/)
    for(const [,file] of res.body.matchAll(/"(\.\/(?:chunks\/)?[\w-]+\.js)"/g)){
      if(!file.startsWith("./chunks/main-"))modules.add(new URL(file,"http://localhost"+url).pathname)
    }
  }
  assert.ok([...modules].some(path=>path.startsWith("/assets/chunks/install-")))
  for(const url of ["/assets/styles/ops.css","/assets/chunks/not-found.js","/locales/missing.json"]){
    const res=await app.inject(url)
    assert.equal(res.statusCode,404,url)
    assert.match(res.headers["cache-control"],/no-store/)
  }
})

test("切换样式时保留当前页，快速返回不会被旧请求覆盖，失败后可重试",async t=>{
  const styles=[]
  const current={dataset:{pageStyle:"home"},sheet:{},media:"all"}
  styles.push(current)
  const dataset=Object.fromEntries(["home","account","verify"].map(key=>[key,"0123456789abcdef"]))
  globalThis.document={
    head:{append:item=>styles.push(item)},
    createElement:()=>({dataset:{},remove(){styles.splice(styles.indexOf(this),1)}}),
    querySelector:selector=>selector.startsWith("meta")?{dataset}:styles.find(item=>selector.includes('"'+item.dataset.pageStyle+'"')),
    querySelectorAll:()=>styles
  }
  t.after(()=>{delete globalThis.document})
  const account=ensurePageStyles("account/merchant?group=a")
  const next=styles.at(-1)
  assert.equal(current.media,"all")
  assert.equal(next.media,"not all")
  await ensurePageStyles("/")
  next.sheet={}
  next.onload()
  await account
  assert.equal(current.media,"all")
  assert.equal(next.media,"not all")
  const first=ensurePageStyles("verify")
  styles.at(-1).onerror()
  await assert.rejects(first)
  assert.equal(current.media,"all")
  const retry=ensurePageStyles("check/a")
  const last=styles.at(-1)
  last.sheet={}
  last.onload()
  await retry
  assert.equal(last.media,"all")
  assert.equal(current.media,"not all")
})
