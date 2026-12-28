import test from "node:test"
import assert from "node:assert/strict"
import {browser,instance,member,random} from "./support.mjs"
import {migrate} from "../server/schema.ts"
import {saveService} from "../server/repository.ts"

function addRealProvider(db,id,domain){
  const site={id,name:"收藏测试站",domain,summary:"用于测试账号收藏。",revision:0,active:true,access:"https://"+domain,
    registration:"邮箱注册",topics:["综合接入"],groups:[{id:"g1",name:"通用组",use:"问答",ratio:1,protocol:"openai",modelIds:[],rpm:null,concurrency:null}]}
  return db.transaction(tx=>saveService(tx,site,"QA"))
}

test("账号收藏支持跨设备查询和取消，重复请求保持首次收藏时间且不会串号",async t=>{
  const {app,db}=await instance(t,"live","favorites",{SAMPLE_CATALOG:"1"})
  await addRealProvider(db,"favorite-live","favorite-live.example")
  const a=(await browser(app)).request,b=(await browser(app)).request
  const other=await member(app,"OtherReader")
  const profile={handle:"SavedReader",password:random()}
  await a("account/register",profile)
  await a("session")
  await b("account/login",profile)
  await b("session")
  const {id:service,domain}=(await a("catalog")).services[0]
  const expectedMember=(await a("account")).member.id
  const secondId=(await other("account")).member.id
  const save={expectedMember,service,domain,saved:true}
  const remove={...save,saved:false}
  const path="account/favorites"
  assert.deepEqual((await a("account")).favorites,[])
  await Promise.all([a(path,save),b(path,save)])
  const first=(await b("account")).favorites
  assert.equal(first.length,1)
  assert.equal(first[0].service,service)
  assert.equal(first[0].domain,domain)
  assert.ok(first[0].savedAt>0)
  await a(path,save)
  assert.deepEqual((await b("account/summary")).favorites,first)
  assert.deepEqual((await other("account")).favorites,[])
  await other(path,remove,409)
  await other(path,{...save,expectedMember:secondId})
  await Promise.all([a(path,remove),b(path,remove)])
  assert.deepEqual((await a("account")).favorites,[])
  assert.deepEqual((await b("account/summary")).favorites,[])
  assert.equal((await other("account/summary")).favorites[0].service,service)
  await a("account/logout",{})
  await a("session")
  assert.deepEqual((await a("account")).favorites,[])
  await a("account/summary",undefined,401)
  await a(path,save,401)
  await db.run("UPDATE members SET enabled=0 WHERE member_id=?",[secondId])
  await other("account/summary",undefined,401)
  await other(path,{...remove,expectedMember:secondId},401)
})

test("旧库升级保留账号，收藏校验登录与服务商身份，下架或域名变更不会指向其他站点",async t=>{
  const {app,db}=await instance(t,"live","favorites_access",{SAMPLE_CATALOG:"1"})
  await addRealProvider(db,"favorite-live","favorite-live.example")
  const user=await member(app,"ProviderReader")
  const expectedMember=(await user("account")).member.id
  const {id:service,domain}=(await user("catalog")).services[0]
  const save={service,domain,expectedMember,saved:true}
  const path="account/favorites"
  await db.run("DROP TABLE member_favorites")
  await db.run("DELETE FROM schema_log WHERE version_num>=37")
  await migrate(db)
  assert.equal((await user("account")).member.id,expectedMember)
  await user(path,save,403,{"csrf-token":""})
  await user(path,save,403,{origin:"https://unrelated.example"})
  await user(path,{...save,service:"not-registered"},404)
  await user(path,{...save,domain:"different.example"},404)
  await user(path,{...save,member:"another"},400)
  await user(path,{...save,saved:1},400)
  assert.deepEqual((await user("account")).favorites,[])
  await user(path,save)
  await migrate(db)
  assert.equal((await user("account")).favorites[0].domain,domain)
  await db.run("UPDATE services SET active=0 WHERE service_id=?",[service])
  assert.deepEqual((await user("account")).favorites,[])
  await user(path,save,404)
  await db.run("UPDATE services SET active=1,domain=? WHERE service_id=?",["different.example",service])
  assert.deepEqual((await user("account")).favorites,[])
  await user(path,save,404)
  await user(path,{...save,domain:"different.example"})
  await user(path,{...save,saved:false})
  assert.equal((await user("account")).favorites[0].domain,"different.example")
})
