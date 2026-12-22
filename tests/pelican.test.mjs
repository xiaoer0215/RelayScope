import test from "node:test"
import assert from "node:assert/strict"
import {EventEmitter} from "node:events"
import {syncBuiltinESMExports} from "node:module"
import {randomUUID} from "node:crypto"
import dns from "node:dns/promises"
import https from "node:https"
import sharp from "sharp"
import {admin,browser,instance,member,random} from "./support.mjs"
import {rasterizePelican} from "../server/probe/pelican.ts"
import {renderPelican,readPelican} from "../server/probe/drawing.ts"

const scene='<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 600 400"><circle cx="180" cy="150" r="90" fill="orange"/></svg>'
const site={name:"图例站",id:"bird-test",domain:"lab.example",access:"https://api.lab.example",revision:0,active:true,summary:"测试",topics:["综合接入"],intro:"示例",color:"#445566",notice:"测试",area:"未提供",registration:"邮件",groups:[
  {id:"g1",name:"通用接入",use:"测试",ratio:1,protocol:"openai",modelIds:["gpt","mini"],rpm:null,concurrency:null}]}
const grant={service:site.id,group:"g1",model:"gpt",line:"main",destination:site.access,confirmed:true,suiteEnabled:false}

test("鹈鹕静态预览只保留有可见内容的 PNG，拒绝外链、脚本和空白输出",async()=>{
  const png=await rasterizePelican("```svg\n"+scene+"\n```")
  assert.equal((await sharp(png).metadata()).format,"png")
  for(const raw of ["",scene.replace("orange","white"),scene.replace("orange","url(#a)"),scene.replace("<circle",'<image href="https://img.example/bird.png"/><circle'),scene.replace("<circle",'<circle onload="x()"'),scene+scene,scene.slice(0,-6)]){
    await assert.rejects(rasterizePelican(raw),/SVG/)
  }
})

const rolling='<g id="wheel"><animateTransform attributeName="transform" type="rotate" from="0 180 150" to="360 180 150" dur="1.2s" repeatCount="indefinite"/><path d="M90 150 H270" stroke="black"/></g>'
test("只保留几何动画，兼容旧预览，拒绝引用和不安全动画目标",async()=>{
  const animated=scene.replace("</svg>",rolling+"</svg>")
  const frame=await renderPelican(animated)
  assert.equal(frame.animated,true)
  assert.equal((await sharp(Buffer.from(frame.png,"base64")).metadata()).format,"png")
  const safe=Buffer.from(frame.svg,"base64").toString()
  assert.ok(safe.includes('values="0 180 150;360 180 150"'))
  assert.ok(!safe.includes('id="wheel"'))
  assert.deepEqual(await renderPelican(safe),frame)
  assert.deepEqual(readPelican(frame.png),{png:frame.png})
  assert.deepEqual(readPelican(JSON.stringify(frame)),frame)
  assert.equal((await renderPelican(scene)).animated,false)
  for(const raw of [animated.replace('attributeName="transform"','attributeName="href"'),animated.replace('1.2s','0s'),animated.replace("<path","<script/><path"),animated.replace("<path",'<a href="https://example.org"/> <path'),animated.replace("360 180 150","360;;style()"),animated.replace("rotate","matrix"),animated.replace("<g ",'<g onload="x()" '),animated.replace("</g>","</svg>")]){
    await assert.rejects(renderPelican(raw),/SVG/)
  }
})

test("四项自评限纯文本，保留静帧和缩放、透明度关键帧，图片不得携带原始额外元数据",async()=>{
  const review=Object.fromEntries(["wheels","pedals","profile","bill"].map(key=>[key,{pass:key!=="bill",basis:"侧面依据 "+key}]))
  const data={...review,extra:"private note"}
  const raw=scene.replace("</svg>",'<metadata id="quality-review">'+JSON.stringify(data)+'</metadata><g><animateTransform attributeName="transform" type="scale" values="1;1.1;1" dur="6.486s" repeatCount="indefinite"/><animate attributeName="opacity" values="0;1;0" dur="0.6s"/></g></svg>')
  const image=await renderPelican(raw)
  assert.deepEqual(image.review,review)
  const clean=Buffer.from(image.svg,"base64").toString()
  assert.ok(clean.includes("quality-review")&&!clean.includes("private note"))
  assert.deepEqual(await renderPelican(clean),image)
  assert.equal((await renderPelican(raw.replace("侧面依据 wheels","https://private.example"))).review.wheels,undefined)
  assert.equal((await renderPelican(raw.replace(JSON.stringify(data),"not JSON"))).review,undefined)
  await assert.rejects(renderPelican(raw.replace("侧面依据 wheels","<script/>")),/SVG/)
})

test("运营和已认领商家各用自己的授权，单次生成、替换、撤销及站点下架",async t=>{
  const {app,db}=await instance(t,"live","pelican",{PROBE_OPERATOR_TARGETS:"1",PROBE_MERCHANT_TARGETS:"1",PROBE_ORIGINS:""})
  const ops=await admin(app)
  const owner=await member(app,"BirdOwner")
  const other=await member(app,"BirdElse")
  const {request:guest}=await browser(app)
  const call=(who,path,id,status=200)=>who(path+"/pelican",{id,confirmed:true},status)
  await ops("ops/service",site)
  await owner("account/merchant/open",{mainDomain:site.domain})
  const claim=await owner("account/claims",{service:site.id})
  const proof=(await owner("account")).claims[0].proof
  const opToken=random(),merchantToken=random(),personalToken=random()
  const calls=[]
  let drawing=scene
  t.mock.method(dns,"lookup",async()=>({address:"93.184.216.34",family:4}))
  t.mock.method(dns,"resolveTxt",async name=>name==="_relayscope.lab.example"?[[proof]]:[])
  syncBuiltinESMExports()
  t.after(()=>{t.mock.restoreAll();syncBuiltinESMExports()})
  t.mock.method(https,"request",(opts,receive)=>{
    const req=new EventEmitter()
    req.end=body=>{
      const payload=JSON.parse(body)
      assert.equal(opts.servername,"api.lab.example")
      assert.equal(opts.path,"/v1/chat/completions")
      assert.equal(payload.max_completion_tokens??payload.max_tokens,undefined)
      assert.match(payload.messages[0].content,/pelican riding a bicycle/)
      assert.ok(!body.includes(opToken)&&!body.includes(merchantToken)&&!body.includes(personalToken))
      const key=opts.headers.Authorization
      calls.push(key==="Bearer "+opToken?"ops":key==="Bearer "+merchantToken?"account":key==="Bearer "+personalToken?"personal":"other")
      const stream=new EventEmitter()
      stream.statusCode=200
      receive(stream)
      const event={model:payload.model,choices:[{delta:{content:drawing},finish_reason:"stop"}],usage:{prompt_tokens:18,completion_tokens:27,total_tokens:45}}
      stream.emit("data",Buffer.from("data: "+JSON.stringify(event)+"\n\ndata: [DONE]\n\n"))
      stream.emit("end")
    }
    return req
  })
  await owner("account/check-domain",{id:claim.id,method:"dns"})
  const op=await ops("ops/grants",{...grant,token:opToken})
  const merchant=await owner("account/grants",{...grant,model:"mini",token:merchantToken})
  assert.deepEqual((await owner("account/grants")).map(row=>row.id),[merchant.id])
  await owner("account/revoke-grant",op,403)
  await call(other,"account",merchant.id,403)
  await call(owner,"account",op.id,403)
  await call(ops,"ops",merchant.id,403)
  assert.deepEqual(calls,[])
  const first=await call(ops,"ops",op.id)
  const image=await app.inject({url:"/api/v1/pelicans/"+first.version})
  assert.equal(image.statusCode,200)
  assert.equal(image.headers["content-type"],"image/png")
  const {width,height}=await sharp(image.rawPayload).metadata()
  assert.deepEqual([width,height],[540,360])
  drawing=scene.replace("</svg>",rolling+"</svg>")
  const second=await call(owner,"account",merchant.id)
  const motion=await app.inject({url:"/api/v1/pelicans/"+second.version})
  assert.match(motion.headers["content-type"],/^image\/svg\+xml/)
  assert.match(motion.body,/animateTransform/)
  assert.match(motion.headers["content-security-policy"],/sandbox/)
  const still=await app.inject({url:"/api/v1/pelicans/"+second.version+"?still=1"})
  assert.equal(still.headers["content-type"],"image/png")
  const listing=await guest("pelicans?service="+site.id)
  assert.deepEqual(listing.map(r=>r.version).sort(),[first.version,second.version].sort())
  assert.equal(listing.find(row=>row.version===first.version).animated,false)
  assert.equal(listing.find(row=>row.version===first.version).verdict,"suspect")
  assert.equal(listing.find(row=>row.version===second.version).animated,true)
  assert.equal(listing.find(row=>row.version===second.version).verdict,"unknown")
  assert.ok(!JSON.stringify(listing).includes(opToken)&&!JSON.stringify(listing).includes(merchantToken))
  drawing="<svg></svg>"
  await call(ops,"ops",op.id,422)
  assert.ok((await guest("pelicans")).some(r=>r.version===first.version))
  drawing=scene
  const replacement=await call(ops,"ops",op.id)
  assert.notEqual(replacement.version,first.version)
  await guest("pelicans/"+first.version,undefined,404)
  await owner("account/revoke-grant",merchant)
  await call(owner,"account",merchant.id,404)
  assert.deepEqual(calls,["ops","account","ops","ops"])
  const publishedId=randomUUID(),privateId=randomUUID(),expiredId=randomUUID(),testedAt=Date.now()
  const expiredDrawingId=randomUUID()
  await db.run("INSERT INTO pelican_runs(run_id,model_alias,model_name,tested_at,expires_at,verdict,duration_ms,`usage`,animated,image_data) VALUES(?,?,?,?,?,?,?,?,?,?)",
    [expiredDrawingId,"gpt-5.2","GPT-5.2",testedAt-86400000,testedAt-1,"clear",1000,null,0,JSON.stringify(await renderPelican(scene))])
  const publicImage=await renderPelican(scene)
  for(const [id,shared,expiry] of [[publishedId,1,testedAt+60000],[privateId,0,testedAt+60000],[expiredId,1,testedAt-1]]){
    const brief={id,model:"gpt",testedAt}
    const report={...brief,evidence:{pelican:{state:"ready"}}}
    await db.run("INSERT INTO private_runs(run_id,viewer_hash,model_id,tested_at,brief,report) VALUES(?,?,?,?,?,?)",
      [id,"private-owner","gpt",testedAt,JSON.stringify(brief),JSON.stringify(report)])
    await db.run("INSERT INTO run_illustrations(run_id,image_data) VALUES(?,?)",[id,JSON.stringify(publicImage)])
    await db.run("INSERT INTO run_visibility(run_id,is_shared,service_id,bound_domain,expires_at) VALUES(?,?,?,?,?)",
      [id,shared,site.id,site.domain,expiry])
  }
  const recent=await guest("pelicans?recent=1")
  assert.deepEqual(recent.map(row=>row.version),[publishedId])
  assert.deepEqual(recent[0],{version:publishedId,id:publishedId,model:"gpt",createdAt:testedAt,verdict:"suspect",animated:false,service:site.id})
  const personalImage=await app.inject({url:"/api/v1/pelicans/"+publishedId})
  assert.equal(personalImage.statusCode,200)
  assert.equal(personalImage.headers["content-type"],"image/png")
  const personalReview=await app.inject({url:"/api/v1/pelicans/"+publishedId+"?review=1"})
  assert.equal(personalReview.statusCode,200)
  const privateImage=await app.inject({url:"/api/v1/pelicans/"+privateId})
  assert.equal(privateImage.statusCode,404)
  const expiredImage=await app.inject({url:"/api/v1/pelicans/"+expiredId})
  assert.equal(expiredImage.statusCode,404)
  assert.ok(!JSON.stringify(recent).includes("lab.example")&&!JSON.stringify(recent).includes("private-owner"))
  const directTest=await guest("verification/pelican",{address:site.access+"/v1",alias:"gpt-5.2",protocol:"openai",token:personalToken})
  assert.equal(directTest.state,"ready")
  assert.equal(directTest.modelName,"GPT-5.2")
  assert.equal(typeof directTest.version,"string")
  const directRows=await guest("pelicans?recent=1")
  assert.deepEqual(directRows.slice(0,2).map(row=>row.version),[directTest.version,publishedId])
  assert.ok(!directRows.some(row=>row.version===expiredDrawingId))
  assert.equal(directRows[0].modelName,"GPT-5.2")
  assert.equal(directRows[0].outputTokens,27)
  assert.ok(!JSON.stringify(directRows).includes(site.access)&&!JSON.stringify(directRows).includes(personalToken))
  const directImage=await app.inject({url:"/api/v1/pelicans/"+directTest.version})
  assert.equal(directImage.statusCode,200)
  assert.equal(directImage.headers["content-type"],"image/png")
  const expiredDrawingImage=await app.inject({url:"/api/v1/pelicans/"+expiredDrawingId})
  assert.equal(expiredDrawingImage.statusCode,404)
  const [storedDirect]=await db.rows("SELECT image_data,`usage`,expires_at FROM pelican_runs WHERE run_id=?",[directTest.version])
  assert.equal(Number(storedDirect.expires_at),0)
  assert.equal(directTest.expiresAt,undefined)
  assert.ok(!storedDirect.image_data.includes(site.access)&&!storedDirect.image_data.includes(personalToken))
  assert.deepEqual(calls,["ops","account","ops","ops","personal"])
  await ops("ops/service",{...site,revision:1,active:false})
  assert.deepEqual(await guest("pelicans"),[])
  await guest("pelicans/"+replacement.version,undefined,404)
})

test("近期鹈鹕按时间合并最新十条，单来源可填满，屏蔽私有路由、地址和自定义名称",async t=>{
  const {app,db}=await instance(t,"live","pelicanfeed")
  const {request}=await browser(app)
  const now=Date.now(),image=JSON.stringify(await renderPelican(scene))
  const listing=async()=>{
    const rows=await request("pelicans?recent=1")
    assert.equal(rows.length,10)
    assert.doesNotMatch(JSON.stringify(rows),/private|secret|\.example|viewer_hash|image_data|model_name|bound_domain/)
    return rows
  }
  const direct=Array.from({length:11},()=>randomUUID())
  for(const [i,id] of direct.entries()){
    const alias=i===0?"private.example/custom-secret":"[private]private.example/gpt-5.2"
    await db.run("INSERT INTO pelican_runs(run_id,model_alias,model_name,tested_at,expires_at,verdict,duration_ms,`usage`,animated,image_data) VALUES(?,?,?,?,?,?,?,?,?,?)",
      [id,alias,alias,now-i,now+60000,"suspect",1000,JSON.stringify({outputTokens:10,other:"secret"}),0,image])
  }
  const first=await listing()
  assert.deepEqual(first.map(r=>r.version),direct.slice(0,10))
  assert.equal(first[0].model,"")
  assert.equal(first[0].modelName,undefined)
  assert.equal(first[1].modelName,"GPT-5.2")
  const shared=Array.from({length:11},()=>randomUUID())
  for(const [i,id] of shared.entries()){
    await db.run("INSERT INTO private_runs(run_id,viewer_hash,model_id,tested_at,brief,report) VALUES(?,?,?,?,?,?)",
      [id,"private",i===0?"":"gpt",now+100-i,JSON.stringify({id,model:"private",testedAt:now}),"{}"])
    await db.run("INSERT INTO run_illustrations(run_id,image_data) VALUES(?,?)",[id,image])
    await db.run("INSERT INTO run_visibility(run_id,is_shared,expires_at) VALUES(?,?,?)",[id,1,now+60000])
  }
  const second=await listing()
  assert.deepEqual(second.map(r=>r.version),shared.slice(0,10))
  assert.equal(second[0].model,"")
  await db.run("UPDATE run_visibility SET is_shared=0 WHERE run_id<>?",[shared[0]])
  const mixed=await listing()
  assert.deepEqual(mixed.map(r=>r.version),[shared[0],...direct.slice(0,9)])
})
