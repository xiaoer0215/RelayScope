import test from "node:test"
import assert from "node:assert/strict"
import dns from "node:dns/promises"
import {EventEmitter} from "node:events"
import https from "node:https"
import {syncBuiltinESMExports} from "node:module"
import {recognize} from "../server/detect.ts"
import {iconCandidates} from "../server/site-icon.ts"
import {models} from "../src/data.ts"
import {browser,instance} from "./support.mjs"

test("官网未声明平台时，提交页从官网读取名称、描述和同源站标并可回读图片",async t=>{
  const {app,db}=await instance(t,"live","submit_metadata")
  const {request}=await browser(app)
  const domain="gateway.example"
  const html=`<!doctype html><html><head>
    <title>首页 | 示例网关</title>
    <script>const hidden='<meta property="og:site_name" content="代码示例"><link rel="icon" href="/fake.png">'</script>
    <!-- <meta name="description" content="已经撤下"><link rel="icon" href="/old.png"> -->
    <meta property="og:site_name" content="星河 &amp; 云">
    <meta property="og:description" content="分享卡片简介">
    <meta name="description" content="">
    <meta content="模型 &amp; 工具，&#x2000B; &#62; 100" NAME="Description">
    <link rel="preload" as="image" href="/banner.png">
    <link rel="icon" href="https://cdn.example/logo.svg">
    <link rel="apple-touch-icon" href="/brand.svg?v=2&amp;size=32">
  </head></html>`
  const logo='<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><circle cx="16" cy="16" r="12" fill="#7261cd"/></svg>'
  const images=[]
  t.mock.method(dns,"lookup",async host=>{
    assert.equal(host,domain)
    return {address:"93.184.216.34",family:4}
  })
  syncBuiltinESMExports()
  t.after(()=>{t.mock.restoreAll();syncBuiltinESMExports()})
  t.mock.method(https,"request",(options,receive)=>{
    assert.equal(options.servername,domain)
    assert.equal(options.method,"GET")
    assert.equal(options.headers.Authorization,undefined)
    assert.equal(options.headers.Cookie,undefined)
    if(/\.(svg|png|ico)/.test(options.path))images.push(options.path)
    const body=options.path==="/"?html:options.path==="/brand.svg?v=2&size=32"?logo:
      options.path==="/v1/models"?JSON.stringify({data:["gpt-5.2","GPT-5.2","claude-sonnet-4-5","unknown-vendor-model"]}):""
    const req=new EventEmitter()
    req.end=()=>queueMicrotask(()=>{
      const res=new EventEmitter()
      res.statusCode=body?200:404
      res.destroy=()=>{}
      receive(res)
      if(body)res.emit("data",Buffer.from(body))
      res.emit("end")
    })
    return req
  })
  const profile=await request("detect",{domain})
  assert.equal(profile.platform,"未识别")
  assert.equal(profile.name,"星河 & 云")
  assert.equal(profile.summary,"模型 & 工具，𠀋 > 100")
  assert.deepEqual(profile.publicModelIds,["gpt","sonnet"])
  assert.deepEqual(profile.groups,[])
  assert.deepEqual(profile.unmatched,[])
  assert.deepEqual(images,["/brand.svg?v=2&size=32"])
  assert.match(profile.logoId,/^[a-f0-9]{64}$/)
  const image=await app.inject({url:"/api/v1/logo/"+profile.logoId})
  assert.equal(image.statusCode,200)
  assert.equal(image.headers["content-type"],"image/png")
  assert.equal(image.rawPayload.subarray(0,8).toString("hex"),"89504e470d0a1a0a")
  const group={name:"测试",protocol:"openai",modelIds:["gpt"],ratio:null,autoAddModels:false}
  const applied=await request("applications",{domain,suggestedGroups:[group]})
  const [row]=await db.rows("SELECT profile FROM applications WHERE application_id=?",[applied.id])
  const saved=JSON.parse(row.profile)
  assert.equal(saved.name,profile.name)
  assert.equal(saved.summary,profile.summary)
  assert.equal(saved.detected.logoId,profile.logoId)
  assert.equal(saved.detected.publicModelIds,undefined)
  assert.deepEqual(saved.suggestedGroups,[group])
})

test("官网标题、社交摘要和预加载图可作为回退，找不到介绍时留空",()=>{
  const domain="catalog.example"
  const html=`<title>Grid-AI &amp; Data — Model pricing</title>
    <meta name="twitter:description" content="备用介绍">
    <meta property="og:description" content="开发者 API">
    <link rel="preload" as="image" href="/star.svg">`
  const {data,icons}=recognize(domain,{html},models)
  assert.equal(data.name,"Grid-AI & Data")
  assert.equal(data.summary,"开发者 API")
  assert.ok(icons.includes("/star.svg"))
  const twitter=recognize(domain,{html:'<meta name="twitter:title" content="Cloud"><meta name="twitter:description" content="Tool API">'},models).data
  assert.equal(twitter.name,"Cloud")
  assert.equal(twitter.summary,"Tool API")
  const empty=recognize(domain,{html:'<template><title>模拟页</title><meta name="description" content="示例"></template>'},models).data
  assert.equal(empty.name,"catalog")
  assert.equal(empty.summary,"")
})

test("首页、定价和登录等栏目标题不覆盖实际站名，品牌中的短横线保持不变",()=>{
  for(const [html,expected] of [
    ["<title>首页｜晴川 AI</title>","晴川 AI"],
    ["<title>Home - Grid-AI - Model pricing</title>","Grid-AI"],
    ['<title>登入</title><meta property="og:title" content="Pricing | 雲端 API">',"雲端 API"],
    ["<title>Dashboard</title>","gateway"]
  ])assert.equal(recognize("www.gateway.example",{html},models).data.name,expected)
  const paths=iconCandidates("gateway.example",'<img src="/assets/logo_dark.svg" alt="品牌">',[])
  assert.equal(paths[0],"/assets/logo_dark.svg")
})

test("网站信息按收录规则排除敏感资料，官网简介优先于公告",()=>{
  const html='<title>松云网关</title><meta property="og:site_name" content="support@example.com"><meta name="description" content="password: test-only"><meta property="og:description" content="文档与模型服务">'
  const {data}=recognize("site.example",{html,status:{data:{system_notice:"今天维护"}}},models)
  assert.equal(data.name,"松云网关")
  assert.equal(data.summary,"文档与模型服务")
  assert.deepEqual(data.announcements,["今天维护"])
})

test("平台配置优先，网页标题和服务介绍截断不会拆开四字节字符",()=>{
  const html=`<title>${"A".repeat(35)}𠀋</title><meta name="description" content="${"B".repeat(239)}𠀋"><link rel="icon" href="/page.ico">`
  const site=recognize("site.example",{html},models).data
  assert.equal(site.name,"A".repeat(35))
  assert.equal(site.summary,"B".repeat(239))
  const {data,icons}=recognize("site.example",{html,subSettings:{data:{site_name:"平台名称",site_subtitle:"平台简介",site_logo:"/custom.png"}}},models)
  assert.equal(data.name,"平台名称")
  assert.equal(data.summary,"平台简介")
  assert.equal(icons[0],"/custom.png")
})

test("Logo 候选仍限制在目标站点，拒绝外部图片地址",()=>{
  const html=`<meta property="og:image" content="https://cdn.example/image.png">
    <link rel="preload" as="image" href="https://other.example/logo.svg">
    <link rel="icon" href="//other.example/icon.png">
    <link rel="icon" href="https://user@api.example/brand.png">
    <img class="logo" src="/assets/wordmark.svg">
    <meta name="twitter:image" content="/card.png">`
  const candidates=iconCandidates("api.example",html,[])
  assert.deepEqual(candidates,["/assets/wordmark.svg","/favicon.ico","/card.png"])
})
