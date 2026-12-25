import test from "node:test"
import assert from "node:assert/strict"
import {gunzipSync} from "node:zlib"
import {inspectDatabaseEncoding} from "../server/database-encoding.ts"
import {instance,admin} from "./support.mjs"

const profile={id:"unicode-profile",name:"云舟 𠮷 🌍",domain:"unicode.example",revision:0,active:true,
  area:"中国",registration:"邮箱注册",access:"https://unicode.example",color:"#2788aa",topics:["综合接入"],
  summary:"简体中文與繁體中文 · العربية · 日本語 · 𠮷 · 🌍",
  intro:"普通用户、创作者与 AI 使用者。保留中文标点‘引号’和组合字符 e\u0301。",
  notice:"接入条件请参考官网公告。",groups:[{id:"g1",name:"通用接入",use:"问答",ratio:1,
    protocol:"openai",modelIds:["gpt"],rpm:null,concurrency:null}]}

test("站点资料通过管理接口写入数据库后，普通与压缩目录响应都保留中文和四字节字符",async t=>{
  const {app,db}=await instance(t,"live","encoding")
  const ops=await admin(app)
  const saved=await ops("ops/service",profile)
  assert.equal(saved.name,profile.name)
  const [stored]=await db.rows("SELECT profile FROM services WHERE service_id=?",[profile.id])
  const document=JSON.parse(stored.profile)
  for(const field of ["name","summary","intro","notice"])assert.equal(document[field],profile[field],field)
  for(const encoding of [undefined,"gzip"]){
    const response=await app.inject({url:"/api/v1/catalog",headers:encoding?{"accept-encoding":encoding}:{}})
    assert.equal(response.statusCode,200)
    assert.match(response.headers["content-type"],/^application\/json; charset=utf-8$/)
    assert.equal(response.headers["cache-control"],"public, max-age=15, stale-while-revalidate=30")
    assert.equal(response.headers["content-encoding"],encoding)
    const bytes=encoding?gunzipSync(response.rawPayload):response.rawPayload
    const text=new TextDecoder("utf-8",{fatal:true}).decode(bytes)
    const site=JSON.parse(text).services.find(value=>value.id===profile.id)
    for(const field of ["name","summary","intro","notice"])assert.equal(site[field],profile[field],field)
  }
  const summary=await app.inject("/api/v1/catalog/summary?format=compact")
  assert.equal(summary.headers["cache-control"],"public, max-age=30, stale-while-revalidate=300")
  assert.equal(summary.headers["set-cookie"],undefined)
  const first=await app.inject("/api/v1/catalog")
  const unchanged=await app.inject({url:"/api/v1/catalog",headers:{"if-none-match":first.headers.etag}})
  assert.equal(unchanged.statusCode,304)
  assert.doesNotMatch((await app.inject("/")).body,/rel="preload"[^>]+catalog/)
  const report=await inspectDatabaseEncoding(db,profile.id)
  assert.equal(report.roundtrip,true)
  assert.equal(report.sessionUtf8,true)
  assert.deepEqual(report.incompatibleColumns,[])
  assert.deepEqual(report.profile,{found:true,validJson:true,suspectedFields:[]})
})

test("编码诊断标记已有替换字符和连续问号，保持原始站点资料不变且不输出正文",async t=>{
  const {app,db}=await instance(t,"live","encoding_damaged")
  const ops=await admin(app)
  await ops("ops/service",{...profile,intro:"Private text ??? followed by \uFFFD"})
  await db.run("INSERT INTO directory_imports(service_id,domain,previous_profile,auto_groups) VALUES(?,?,?,?)",
    [profile.id,profile.domain,JSON.stringify(profile),"{}"])
  const before=await db.rows("SELECT profile FROM services WHERE service_id=?",[profile.id])
  const report=await inspectDatabaseEncoding(db,profile.id)
  assert.deepEqual(report.profile.suspectedFields,[{field:"intro",replacementCharacters:1,questionMarkRuns:1}])
  assert.deepEqual(report.profile.snapshotCandidates,["intro"])
  assert.equal(JSON.stringify(report).includes("Private text"),false)
  assert.equal(JSON.stringify(report).includes(profile.intro),false)
  assert.deepEqual(await db.rows("SELECT profile FROM services WHERE service_id=?",[profile.id]),before)
  await db.run("UPDATE directory_imports SET domain=? WHERE service_id=?",["other.example",profile.id])
  assert.equal((await inspectDatabaseEncoding(db,profile.id)).profile.snapshotCandidates,undefined)
  assert.deepEqual((await inspectDatabaseEncoding(db,"missing")).profile,{found:false})
})
