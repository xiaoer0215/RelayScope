import test from "node:test"
import assert from "node:assert/strict"
import {browser,instance,member} from "./support.mjs"
import {redirectParams,reviewLocation,writeReviewLocation} from "../src/public-paths.ts"

const id=n=>"a0000000-0000-4000-8000-"+String(n).padStart(12,"0")

test("站内信定位第 3 页的评价与二级回复，隐藏、跨站、停用账号不能进入结果或改变页码",async t=>{
  const {app,db}=await instance(t,"demo","review_location")
  const {request}=await browser(app)
  const writer=await member(app,"ReviewWriter")
  const responder=await member(app,"ReviewResponder")
  const author=(await writer("account")).member.id
  const other=(await responder("account")).member.id
  const time=Date.UTC(2026,11,19)
  const base="reviews/nexora"
  const before=await request(base+"?detail=1&size=8")
  const insert=(n,service="nexora",owner=author,stage="approved")=>db.run(
    "INSERT INTO service_reviews(review_id,member_id,service_id,stars,body,stage,updated_at) VALUES(?,?,?,?,?,?,?)",
    [id(n),owner,service,4,"第 "+n+" 条使用体验",stage,time])
  for(let n=1;n<=19;n++)await insert(n)
  await insert(20,"nexora",author,"rejected")
  await insert(21,"cloudpier")
  await insert(22,"nexora",other)
  const reply=(n,review,writer)=>db.run(
    "INSERT INTO review_replies(reply_id,review_id,member_id,is_official,body,created_at) VALUES(?,?,?,?,?,?)",
    [id(n),id(review),writer,0,"第 "+n+" 条回复",time+n])
  await reply(31,3,author)
  await reply(32,3,author)
  await reply(33,4,author)
  await reply(34,3,other)
  await db.run("INSERT INTO reply_targets(reply_id,parent_id) VALUES(?,?)",[id(32),id(31)])
  await db.run("UPDATE members SET enabled=0 WHERE member_id=?",[other])
  const page=n=>request(base+"?detail=1&size=8&page="+n)
  const locate=(review,reply)=>request(base+"?detail=1&size=8&review="+id(review)+(reply?"&reply="+id(reply):""))
  const first=await page(1)
  assert.equal(first.total,before.total+19)
  assert.deepEqual(first.items.map(row=>row.id),[19,18,17,16,15,14,13,12].map(id))
  assert.deepEqual(await request(base+"?size=8&page=1"),first.items)
  assert.equal((await locate(12)).page,1)
  assert.equal((await locate(11)).page,2)
  const selected=await locate(3,32)
  assert.equal(selected.page,3)
  assert.equal(selected.unavailable,undefined)
  assert.deepEqual(selected,await page(3))
  assert.equal(selected.items[0].id,id(3))
  assert.deepEqual(selected.items[0].replies.map(row=>[row.id,row.parent]),[[id(31),undefined],[id(32),id(31)]])
  assert.equal((await locate(3,33)).unavailable,"reply")
  assert.equal((await locate(3,34)).unavailable,"reply")
  for(const n of [20,21,22,99])assert.deepEqual(await locate(n),{...first,unavailable:"review"})
  assert.equal((await page(999999)).page,Math.ceil(first.total/8))
  await db.run("UPDATE service_reviews SET stage='rejected' WHERE review_id=?",[id(19)])
  assert.equal((await locate(3,32)).page,2)
  await db.run("UPDATE service_reviews SET stage='rejected' WHERE review_id=?",[id(3)])
  const hidden=await locate(3,32)
  assert.equal(hidden.unavailable,"review")
  assert.equal(JSON.stringify(hidden).includes(id(32)),false)
  await request(base+"?reply="+id(31),undefined,400)
  await request(base+"?review=not-a-uuid",undefined,400)
  await request(base+"?review="+id(3)+"&service=cloudpier",undefined,400)
})

test("服务商短网址和旧地址跳转保留评价定位、翻页与分组，忽略其他页面和无效参数",()=>{
  const target="section=reviews&review="+id(3)+"&reply="+id(32)
  const params=new URLSearchParams(target+"&group=g1&reviewsPage=8&next=evil")
  assert.equal(redirectParams(params,true),"?group=g1&"+target)
  assert.equal(redirectParams(params,false),"")
  assert.equal(redirectParams(new URLSearchParams("tab=feedback&reviewsPage=2"),true),"?section=reviews&reviewsPage=2")
  assert.equal(redirectParams(new URLSearchParams("section=reviews&review=none&reply="+id(31)+"&reviewsPage=0"),true),"?section=reviews")
  assert.equal(redirectParams(new URLSearchParams("section=groups&review="+id(3)+"&reviewsPage=4"),true),"?section=groups")
  const page=new URLSearchParams()
  writeReviewLocation(page,reviewLocation(new URLSearchParams("reviewsPage=1"),true))
  assert.equal(page.toString(),"reviewsPage=1")
  assert.deepEqual(reviewLocation(params,false),{review:"",reply:"",reviewsPage:0})
})
