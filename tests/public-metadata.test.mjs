import test from "node:test"
import assert from "node:assert/strict"
import {EventEmitter} from "node:events"
import {syncBuiltinESMExports} from "node:module"
import dns from "node:dns/promises"
import https from "node:https"
import {browser,instance} from "./support.mjs"
import {getServices,publicSnapshot,saveService} from "../server/repository.ts"
import {announcementFeed,announcementSnapshot,publicPaymentMethods} from "../server/public-metadata.ts"
import {readPublishedNotices,recognize} from "../server/detect.ts"
import {applyDiscovery,refreshNotices} from "../server/directory-profile.ts"
import {directoryProgress,runDirectory,scheduleDirectory} from "../server/directory-jobs.ts"
import {marketRates,sitePriceTerms} from "../server/market-rates.ts"
import {createPriceLookup} from "../server/price-terms.ts"
import {emptyCommerce} from "../src/commerce.ts"

const hour=3600000
const domain="news.example"
const group={id:"g1",name:"演示组",use:"问答",ratio:1,protocol:"openai",modelIds:["gpt"],rpm:null,concurrency:null}
const site={name:"公告站",id:"directory-metadata",domain,summary:"站点摘要",revision:0,active:true,area:"未提供",registration:"邮箱注册",
  access:"https://"+domain,color:"#2788aa",topics:["综合接入"],notice:"具体接入要求与可用范围请向服务商确认。",intro:"测试站点",groups:[group]}
const save=(db,row=site)=>db.transaction(tx=>saveService(tx,row,"QA"))
async function discover(db,docs,checkedAt=Date.now()){
  const {data,archive,noticeIssue}=recognize(domain,docs,[])
  await db.transaction(tx=>applyDiscovery(tx,site.id,{...data,checkedAt},archive,undefined,noticeIssue))
}

test("公告仅保留公开正文和真实发布时间，支持 New API 日期、Sub2API 秒时间戳与未标注日期的公告",()=>{
  const start=Date.UTC(2025,0,2,3,4)
  const announcements=[
    {title:"维护",content:"<p>线路一<br>线路二</p><script>隐藏</script>",publishDate:"2025-01-02T11:04:00+08:00"},
    {content:"已恢复",starts_at:start/1000+60,created_at:start/1000-60},
    {content:"已恢复"},
    {content:"过期",ends_at:start/1000+120},
    {content:"未来",starts_at:start/1000+121},
    {content:"草稿",status:"draft"},{content:"会员",require_login:true},{content:"内部",is_public:false},
    {content:"时间无效",publishDate:"2025-02-30"},{content:"password=temporary-secret"}
  ]
  assert.deepEqual(announcementFeed({announcements},{},{message:"登录后查看"},start+120000),[
    {text:"已恢复",publishedAt:start+60000},{text:"维护 · 线路一\n线路二",publishedAt:start},{text:"时间无效"}
  ])
  assert.equal(announcementSnapshot({}, {},{code:401,message:"登录后查看"}),undefined)
  assert.deepEqual(announcementSnapshot({}, {announcements_require_auth:true,announcements},["付费公告"]),[])
  assert.deepEqual(announcementSnapshot({announcements_enabled:false,announcements},{},undefined),[])
})

test("New API 旧版八条摘要升级为带日期的公开公告，单独公告接口缺失或中断不丢失状态页正文",async t=>{
  const {app,db}=await instance(t,"live","news_upgrade")
  const {request}=await browser(app)
  const path="services/"+site.id+"/notices?detail=1"
  const old=Array.from({length:8},(_,i)=>"旧摘要 "+i)
  await save(db,{...site,platform:"New API",announcements:old,notice:old.join("\n\n")})
  const announced=Array.from({length:105},(_,i)=>({content:"线路公告 "+i,publishDate:1710000000000+i}))
  const pinned=Array.from({length:4},(_,i)=>({content:"置顶 "+i}))
  const status={success:true,data:{system_name:"公告站",announcements:announced,top_notice_items:pinned}}
  await discover(db,{status:{success:true,data:{system_name:"公告站"}},notice:null})
  assert.equal((await request(path)).items.length,8)
  await discover(db,{status,notice:null})
  const partial=await request(path)
  assert.equal(partial.issue,"incomplete")
  assert.equal(partial.items.length,109)
  assert.deepEqual(partial.items[0],{text:"线路公告 104",publishedAt:1710000000104})
  assert.equal(partial.items.filter(item=>item.publishedAt!==undefined).length,105)
  assert.deepEqual(partial.items.at(-1),{text:"置顶 3"})
  assert.equal((await publicSnapshot(db)).services[0].publicNoticeCount,109)
  assert.equal((await getServices(db,true,site.id))[0].notice,site.notice)
  await discover(db,{status})
  assert.deepEqual(await request(path),{items:partial.items})
  await discover(db,{status:{...status,data:{...status.data,announcements:[]}},notice:null})
  assert.deepEqual(await request(path),partial)
})

test("Sub2API 公告分页连续读取，遇到长列表、重复页、匿名不可见及读取中断时保持正确的公开范围",async()=>{
  const rows=Array.from({length:26},(_,i)=>({content:"第 "+(i+1)+" 条"}))
  const paths=[]
  function page(path){
    paths.push(path)
    const n=Number(new URL(path,"https://news.example").searchParams.get("page")??1)
    return {code:0,data:{items:rows.slice((n-1)*10,n*10),total:rows.length,page_size:10}}
  }
  const read=fn=>readPublishedNotices(true,{},undefined,async path=>fn(path))
  assert.deepEqual(await read(page),rows)
  assert.deepEqual(paths,["/api/v1/announcements","/api/v1/announcements?page=2&page_size=10","/api/v1/announcements?page=3&page_size=10"])
  assert.equal(await read(()=>page("/")),null)
  assert.equal(await read(path=>path.includes("?")?undefined:page(path)),null)
  assert.equal(await readPublishedNotices(true,{announcement_require_auth:true},undefined,()=>assert.fail("不应读取私有公告")),undefined)
  assert.deepEqual(await read(path=>({code:0,data:path.includes("?")?rows.slice(20):rows.slice(0,20),total:rows.length})),rows)
  for(const protocol of ["pages","more"]){
    assert.deepEqual(await read(path=>{
      const page=Number(new URL(path,"https://news.example").searchParams.get("page")??1)
      const pagination=protocol==="pages"?{total_pages:3,page_size:10}:{has_more:page<3,page_size:10}
      return {code:0,data:{items:rows.slice((page-1)*10,page*10),pagination}}
    }),rows)
  }
  assert.equal(await read(path=>({data:{items:[{content:path}],total:29,page_size:1}})),null)
  assert.equal(await read(()=>({data:{items:[],total:7}})),null)
  assert.deepEqual(await read(path=>path.includes("?")?{code:403}:page(path)),{code:403})
})

test("公开公告同步遇到超时沿用完整归档，转为登录可见时撤下，恢复后重新显示，旧接口仍返回数组",async t=>{
  const {app,db}=await instance(t,"live","news_status")
  const {request}=await browser(app)
  const path="services/"+site.id+"/notices"
  await save(db,{...site,platform:"Sub2API"})
  const rows=Array.from({length:24},(_,i)=>({content:"原公告 "+i}))
  const subSettings={data:{site_name:"公开公告"}}
  await discover(db,{subSettings,notice:{code:0,data:rows}})
  const saved=await request(path)
  assert.equal(saved.length,24)
  const modes=["failed","restricted","failed","restored"]
  let mode
  const original=https.request,lookup=dns.lookup
  t.after(()=>{dns.lookup=lookup;https.request=original;syncBuiltinESMExports()})
  dns.lookup=async()=>({address:"93.184.216.34",family:4})
  https.request=(options,callback)=>{
    assert.equal(options.servername,domain)
    assert.equal(options.headers.Authorization,undefined)
    assert.equal(options.headers.Cookie,undefined)
    const req=new EventEmitter()
    req.end=()=>queueMicrotask(()=>{
      const target=options.path==="/api/v1/announcements"
      if(target&&mode==="failed")return req.emit("error",Object.assign(Error(),{code:"ETIMEDOUT"}))
      const reply=new EventEmitter()
      reply.statusCode=target&&mode==="restricted"?401:200
      reply.destroy=()=>{}
      callback(reply)
      const body=target?{data:[{content:"已恢复",publish_time:1710000000}]}:options.path==="/api/status"?{}:{data:{...subSettings.data,site_notice:"官网公开须知"}}
      if(reply.statusCode===200)reply.emit("data",Buffer.from(JSON.stringify(body)))
      reply.emit("end")
    })
    return req
  }
  syncBuiltinESMExports()
  for(const [index,value] of modes.entries()){
    mode=value
    await refreshNotices(db,site.id)
    const detail=await request(path+"?detail=1")
    assert.deepEqual(detail.items,await request(path))
    if(index===0)assert.deepEqual(detail,{items:saved,issue:"incomplete"})
    else if(index<3)assert.deepEqual(detail,{items:[{text:"官网公开须知"}],issue:"restricted"})
    else assert.deepEqual(detail,{items:[{text:"已恢复",publishedAt:1710000000000},{text:"官网公开须知"}]})
  }
})

test("支付识别只使用显式公开字段，忽略停用渠道、未识别系统和单纯登录配置",()=>{
  assert.deepEqual(publicPaymentMethods({pay_methods:JSON.stringify([{type:"alipay"},{name:"微信支付"},{type:"wxpay"},{type:"card",enabled:false}]),
    payment_methods:{google_pay:true,"Apple Pay":{enabled:true},paypal:false},enable_stripe_topup:true,payment_channels:["USDT-TRC20"]}),
    ["alipay","wechat","google_pay","apple_pay","usdt","stripe"])
  assert.deepEqual(publicPaymentMethods({payment_methods_enabled:["wxpay","支付宝"]}),["wechat","alipay"])
  assert.deepEqual(publicPaymentMethods({payments_enabled:false,pay_methods:["alipay"]}),[])
  assert.deepEqual(publicPaymentMethods({enable_stripe_topup:false}),[])
  assert.equal(publicPaymentMethods({google_oauth:true,notice:"微信支付",stripe_unit_price:1,usd_exchange_rate:6.7}),undefined)
  const custom=recognize(domain,{status:{price:1,pay_methods:["wechat"]}},[]).data
  assert.equal(custom.paymentMethods,undefined)
  assert.equal(custom.rechargeRatio,undefined)
  assert.match(custom.info[0],/自研.*手动填写/)
})

test("完整同步会移除旧版公告副本，保留人工须知，整轮失败只返回公开状态",async t=>{
  const {app,db}=await instance(t,"live","notice_legacy")
  const {request}=await browser(app)
  const path="services/"+site.id+"/notices?detail=1"
  await save(db,{...site,announcements:["旧版公告"],notice:"旧版公告"})
  const settings={data:{site_name:"公开公告"}}
  await discover(db,{subSettings:settings,notice:{code:0,data:{requires_auth:true,items:["会员内容"]}}})
  assert.deepEqual(await request(path),{items:[],issue:"restricted"})
  const [cleared]=await getServices(db,true,site.id)
  assert.equal(cleared.notice,site.notice)
  await save(db,{...cleared,notice:"人工填写的须知",announcements:["已撤回"]})
  await discover(db,{subSettings:settings,notice:{code:0,data:["公开说明"]}})
  assert.equal((await getServices(db,true,site.id))[0].notice,"人工填写的须知")
  await scheduleDirectory(db,"profile","QA",site.id,true)
  await db.run("UPDATE directory_jobs SET completed_at=?,last_result=? WHERE service_id=? AND job_kind='profile'",[Date.now(),JSON.stringify({outcome:"failed",reason:"内部诊断"}),site.id])
  assert.deepEqual(await request(path),{items:[{text:"公开说明"}],issue:"incomplete"})
})

test("目录快照不携带长正文，详情可读完整归档，撤回清空、网站下线及换域名不泄漏原站公告",async t=>{
  const {app,db}=await instance(t,"live","news_detail")
  const {request}=await browser(app)
  const path="services/"+site.id+"/notices"
  await save(db)
  const settings={code:0,data:{site_name:"公开公告",payment_methods:["wechat","usdt"]}}
  const rows=Array.from({length:35},(_,i)=>({content:"公告 "+i+" "+"摘要".repeat(500),created_at:1710000000+i}))
  const docs={subSettings:settings,notice:{code:0,data:rows}}
  const preview=recognize(domain,docs,[]).data
  assert.ok(preview.announcements.length<rows.length)
  await discover(db,docs)
  const [summary]=(await publicSnapshot(db)).services
  assert.equal(summary.publicNoticeCount,rows.length)
  assert.equal(summary.announcements,undefined)
  assert.deepEqual(summary.publicPaymentMethods,["wechat","usdt"])
  const entries=await request(path)
  assert.equal(entries.length,rows.length)
  assert.deepEqual(entries[0],{text:rows.at(-1).content,publishedAt:rows.at(-1).created_at*1000})
  assert.equal(entries.at(-1).text,rows[0].content)
  await discover(db,{subSettings:settings,notice:null})
  assert.deepEqual(await request(path),entries)
  await discover(db,{subSettings:settings,notice:{code:0,data:[]}})
  assert.deepEqual(await request(path),[])
  await discover(db,docs)
  const [current]=await getServices(db,true,site.id)
  const hidden=await save(db,{...current,active:false})
  await request(path,undefined,404)
  await save(db,{...hidden,active:true,domain:"new-site.example",access:"https://new-site.example"})
  assert.deepEqual(await request(path),[])
  assert.equal((await publicSnapshot(db)).services[0].publicPaymentMethods,undefined)
})

test("公开报价 6 小时内复用，超过 24 小时失效，手填比例与支付渠道优先且不写入自动记录",async t=>{
  const {db}=await instance(t,"live","metadata_terms")
  await save(db)
  const initial=Date.UTC(2025,0,1)
  let now=initial
  t.mock.timers.enable({apis:["Date"],now})
  const docs={status:{success:true,data:{system_name:"公告站",price:2.5,pay_methods:["wechat"]}}}
  await discover(db,docs)
  const [record]=await getServices(db,true,site.id)
  const calls=[]
  const read=createPriceLookup(async(host,path)=>{if(host===domain)calls.push(path)},()=>now)
  const price=async row=>(await sitePriceTerms(db,row,false,read,()=>now)).rechargeRatio
  assert.equal(await price(record),2.5)
  assert.deepEqual(calls,[])
  now+=7*hour
  assert.equal(await price(record),2.5)
  assert.deepEqual(calls,["/api/status"])
  now+=18*hour
  t.mock.timers.tick(25*hour)
  assert.equal(await price(record),undefined)
  assert.equal((await publicSnapshot(db)).services[0].publicPaymentMethods,undefined)
  const manual=await save(db,{...record,commerce:{...emptyCommerce,rechargeRatio:5,methods:["card"]}})
  calls.length=0
  await discover(db,docs)
  assert.equal(await price(manual),5)
  assert.deepEqual(calls,[])
  assert.equal((await marketRates(db,now))[site.id],5)
  assert.equal((await publicSnapshot(db)).services[0].publicPaymentMethods,undefined)
  const [updated]=await getServices(db,true,site.id)
  await save(db,{...updated,commerce:emptyCommerce})
  assert.equal((await marketRates(db,now))[site.id],undefined)
  assert.equal((await publicSnapshot(db)).services[0].publicPaymentMethods,undefined)
})

test("定时资料刷新复用同一次公开响应，重复任务不会重入，手动刷新可提前执行",async t=>{
  const {db}=await instance(t,"live","metadata_jobs")
  await save(db)
  const look=dns.lookup,original=https.request
  const requests=[]
  t.after(()=>{dns.lookup=look;https.request=original;syncBuiltinESMExports()})
  dns.lookup=async name=>{
    assert.equal(name,domain)
    return {address:"93.184.216.34",family:4}
  }
  https.request=(options,callback)=>{
    requests.push(options)
    const req=new EventEmitter()
    req.end=()=>queueMicrotask(()=>{
      const reply=new EventEmitter()
      const responses={
        "/":"<title>公告站</title>",
        "/api/status":JSON.stringify({success:true,data:{system_name:"公告站",price:2.25,pay_methods:["alipay"],announcements:["开通服务"]}}),
        "/api/notice":JSON.stringify({success:true,data:"线路调整"})
      }
      reply.statusCode=Object.hasOwn(responses,options.path)?200:404
      reply.headers={}
      reply.destroy=()=>{}
      callback(reply)
      if(reply.statusCode===200)reply.emit("data",Buffer.from(responses[options.path]))
      reply.emit("end")
    })
    return req
  }
  syncBuiltinESMExports()
  const now=Date.UTC(2025,0,1)
  t.mock.timers.enable({apis:["Date"],now})
  const run=()=>runDirectory(db,"profile",new AbortController().signal)
  const enqueue=()=>scheduleDirectory(db,"profile","系统",undefined,false,true)
  assert.equal(await enqueue(),1)
  assert.equal(await enqueue(),0)
  assert.deepEqual((await Promise.all([run(),run()])).sort(),[0,1])
  assert.equal((await directoryProgress(db))[0].result.announcements,2)
  assert.equal(requests.filter(item=>item.path==="/api/status").length,1)
  assert.ok(requests.every(item=>item.servername===domain&&!item.headers.Authorization&&!item.headers.Cookie))
  assert.equal((await marketRates(db,now))[site.id],2.25)
  assert.deepEqual((await publicSnapshot(db)).services[0].publicPaymentMethods,["alipay"])
  t.mock.timers.tick(6*hour-1)
  assert.equal(await enqueue(),0)
  t.mock.timers.tick(1)
  assert.equal(await enqueue(),1)
  assert.equal(await run(),1)
  assert.equal(await scheduleDirectory(db,"profile","QA",site.id,true),1)
  assert.equal(await enqueue(),0)
})
