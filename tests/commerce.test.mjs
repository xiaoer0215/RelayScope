import assert from "node:assert/strict"
import test from "node:test"
import {randomUUID} from "node:crypto"
import {admin,browser,instance,member} from "./support.mjs"
import {newestModels,newestPrices} from "../src/market-prices.ts"
import {afterSalesSupport,groupPrice,savingsPercent,exchangeSnapshot,priceComparison,priceAmounts,emptyCommerce} from "../src/commerce.ts"
import {createPriceLookup} from "../server/price-terms.ts"
import {recognize} from "../server/detect.ts"
import {getModels,saveService} from "../server/repository.ts"
import {directoryStats} from "../server/analytics.ts"
import {recordProbeHeat,recordRating,recordPersonalHeat} from "../server/heat.ts"
import {addSchedule} from "../server/probe/schedule.ts"
import {recordVisibility,removeExpiredReports} from "../server/probe/sharing.ts"

const site={id:"commerce-fixture",revision:0,active:true,name:"计分样例",domain:"commerce.example",access:"https://commerce.example",area:"未提供",registration:"邮件",color:"#112233",notice:"暂无公告",summary:"计分测试",intro:"计分测试",topics:["综合接入"],
  groups:[{id:"g1",name:"通用",use:"问答",protocol:"openai",ratio:0.2,modelIds:["gpt"],rpm:null,concurrency:null}]}
const setup=db=>db.transaction(tx=>saveService(tx,site,"QA"))
const heat=async(db,now)=>(await directoryStats(db,now))[site.id]?.heat??0

test("1:1 与 1:6.7 均计算实际充值成本，币种切换不改变相对官方价的折扣",()=>{
  const model={price:{input:5,output:25},officialPrice:{input:5,output:25}}
  const view={currency:"USD",exchange:{cnyPerUsd:6.7},rechargeRatio:1}
  const dollars=priceComparison(model,.2,view)
  assert.deepEqual(dollars.official,{input:5,output:25})
  assert.equal(dollars.actual.input,1/6.7)
  assert.equal(dollars.actual.output,5*(1/6.7))
  assert.equal(dollars.input,97.01)
  const yuan=priceComparison(model,.2,{...view,currency:"CNY"})
  assert.deepEqual(yuan.actual,{input:1,output:5})
  assert.deepEqual(yuan.official,{input:33.5,output:167.5})
  assert.equal(yuan.input,dollars.input)
  assert.equal(yuan.output,dollars.output)
  const regular=priceComparison(model,.2,{...view,rechargeRatio:6.7})
  assert.deepEqual(regular.actual,{input:1,output:5})
  assert.equal(regular.input,80)
  assert.deepEqual(priceComparison(model,.2,{...view,rechargeRatio:6.7,currency:"CNY"}).actual,{input:6.7,output:33.5})
  const premium=priceComparison(model,1,{...view,rechargeRatio:7.1})
  assert.equal(premium.input,-5.97)
  assert.equal(priceComparison(model,.2,{...view,exchange:exchangeSnapshot}).input,97.02)
})

test("标准价、未知倍率与免费分组独立，缺少充值比例不能按 1:1 处理",()=>{
  const price={input:5,output:25},model={price,officialPrice:price}
  const view={currency:"CNY",exchange:{cnyPerUsd:7}}
  for(const rechargeRatio of [undefined,null,0,-1,1e-8,100001,NaN,Infinity,"1"]){
    const result=priceComparison(model,.2,{...view,rechargeRatio})
    assert.deepEqual(result.actual,{input:7,output:35})
    assert.equal(result.output,80)
  }
  assert.deepEqual(priceComparison(model,0,view).actual,{input:0,output:0})
  assert.equal(priceComparison(model,0,view).input,100)
  assert.equal(priceComparison(model,null,view).actual,undefined)
  assert.equal(priceComparison(model,null,view).input,undefined)
  assert.equal(priceComparison({price},1,view).input,undefined)
  assert.equal(priceComparison({price:null},1,view).actual,undefined)
  assert.equal(priceAmounts(price,{...view,exchange:{cnyPerUsd:0}},"standard"),undefined)
})

test("识别 New API 仅采用公开 price，忽略展示汇率、支付渠道、无效或其他平台的值",()=>{
  const status={system_name:"Site",usd_exchange_rate:7.3,stripe_unit_price:9,quota_display_type:"USD"}
  const ratio=(price,extra={})=>recognize(site.domain,{status:{success:true,data:{...status,price}},...extra},[]).data.rechargeRatio
  for(const value of [undefined,false,null,-1,0,"0","1e4",1e-7,"+6.8"," 1",100001,{}])assert.equal(ratio(value),undefined)
  assert.equal(ratio("6.800"),6.8)
  assert.equal(ratio(1),1)
  assert.equal(ratio(1,{subSettings:{data:{site_name:"Sub2API"}}}),undefined)
  assert.equal(ratio(1,{status:{success:false,data:{...status,price:1}}}),undefined)
})

test("公开报价按域名合并请求，手填优先，汇率更新失败时保留最后一期及日期",async()=>{
  let time=Date.UTC(2026,11,22)
  let fx={base:"USD",amount:1,rates:{CNY:6.9},date:"2026-12-21"}
  const calls=[]
  const read=async(domain,path)=>{
    calls.push([domain,path])
    return domain==="api.frankfurter.dev"?fx:{data:{system_name:"Test",price:domain===site.domain?1:6.8,private:"discard"}}
  }
  const lookup=createPriceLookup(read,()=>time)
  const listed={...site,platform:"New API"}
  const [a,b]=await Promise.all([lookup(listed),lookup(listed)])
  assert.deepEqual(a,{source:"public",rechargeRatio:1,rechargeCheckedAt:time,exchange:{date:fx.date,cnyPerUsd:6.9},exchangeFallback:false})
  assert.deepEqual(a,b)
  assert.deepEqual(calls,[["api.frankfurter.dev","/v1/latest?base=USD&symbols=CNY"],[site.domain,"/api/status"]])
  const merchant=await lookup({...listed,commerce:{...emptyCommerce,rechargeRatio:6.7}})
  assert.equal(merchant.rechargeRatio,6.7)
  assert.equal(merchant.source,"profile")
  assert.equal((await lookup({...listed,platform:"Sub2API"})).source,"unknown")
  assert.equal((await lookup({...listed,simulated:true})).source,"unknown")
  assert.equal(calls.length,2)
  assert.equal((await lookup({...listed,domain:"another.example"})).rechargeRatio,6.8)
  time+=7*3600000
  for(const invalid of [undefined,{...fx,date:"2026-12-20"},{...fx,date:"2026-12-30"},{...fx,rates:{CNY:0}},{...fx,base:"EUR"}]){
    fx=invalid
    const fallback=await lookup(listed)
    assert.equal(fallback.exchangeFallback,true)
    assert.deepEqual(fallback.exchange,a.exchange)
    time+=6*60000
  }
  const offline=createPriceLookup(async()=>undefined,()=>time)
  assert.deepEqual(await offline(listed),{source:"unknown",rechargeRatio:undefined,exchange:exchangeSnapshot,exchangeFallback:true})
})

test("市场价只比较同型号，按同行去重取最低分组和中位数，剔除本站与缺失比例",async()=>{
  const {marketSummary,peerPrices}=await import("../src/market-prices.ts")
  const m={id:"a",price:{input:1,output:3}},other={...m,id:"b"}
  const make=(id,ratios,model=m)=>({id,domain:id+".example",groups:ratios.map(ratio=>({ratio,models:[model]}))})
  const self=make("self",[.25,.5])
  const all=[self,make("a",[1,.5]),make("b",[1]),make("c",[.1]),make("d",[.4],other),{...make("demo",[100]),simulated:true}]
  const compare=peerPrices(self,all,[m,other],{a:1,b:1,d:1},1)
  const rows=[.25,.5,1,null].map(ratio=>compare({model:m,ratio}))
  assert.deepEqual(rows[0],{peers:2,cheaper:["a","b"],saving:66.67})
  assert.deepEqual(marketSummary(rows),{compared:3,lower:2,peers:2,saving:33.33})
  assert.deepEqual(peerPrices(self,all,[m],{} )({model:m,ratio:.25}),{peers:3,cheaper:["a","b"],saving:50})
  assert.equal(compare({model:m,ratio:null}),undefined)
  assert.equal(compare({model:{id:"missing"},ratio:.5}),undefined)
})

test("Claude 同型号按原始分组倍率分档，边界包含，档间、超范围和低于起点不混入",async()=>{
  const {peerPrices}=await import("../src/market-prices.ts")
  const model={id:"claude-test",brand:"claude",price:{input:2,output:5}}
  const site=(id,ratios)=>({id,domain:id+".example",groups:ratios.map((ratio,i)=>({id:"g"+i,ratio,models:[model]}))})
  const self=site("self",[])
  const peers=[site("a",[.01,.5,.7,1,1.1,1.5,1.6,3]),site("b",[.5,1,1.5,3]),site("gap",[0,.005,.501,.699,1.001,1.099,1.501,1.599,3.01])]
  const compare=peerPrices(self,peers,[model],{a:2,b:2,gap:2},2)
  for(const [a,b] of [[.01,.5],[.7,1],[1.1,1.5],[1.6,3]]){
    assert.deepEqual(compare({model,ratio:a})?.cheaper,["b"])
    assert.deepEqual(compare({model,ratio:b})?.cheaper,[])
    assert.equal(compare({model,ratio:(a+b)/2})?.saving,0)
    assert.equal(compare({model,ratio:a})?.peers,2)
  }
  for(const ratio of [0,.005,.501,.699,1.001,1.099,1.501,1.599,3.01])assert.equal(compare({model,ratio}),undefined)
})

test("GPT 同型号跨倍率比较并按同行取最低报价，不沿用 Claude 分档",async()=>{
  const {peerPrices}=await import("../src/market-prices.ts")
  const model={id:"gpt-test",brand:"openai",price:{input:1,output:3}}
  const site=(id,ratios)=>({id,domain:id+".example",groups:ratios.map((ratio,i)=>({id:"g"+i,ratio,models:[model]}))})
  const compare=peerPrices(site("self",[]),[site("a",[.1,2]),site("b",[.7]),site("c",[3.5])],[model],{})
  assert.deepEqual(compare({model,ratio:.35}),{peers:3,cheaper:["b","c"],saving:50})
  assert.deepEqual(compare({model,ratio:1.4}),{peers:3,cheaper:["c"],saving:-100})
})

test("充值比例快照隔离旧域名和过期报价，人工设置优先，下架立即失效",async t=>{
  const {recordPublicRate,marketRates,sitePriceTerms}=await import("../server/market-rates.ts")
  const {app,db}=await instance(t,"demo","market_fresh")
  const {request}=await browser(app)
  let row=await db.transaction(tx=>saveService(tx,{...site,simulated:false,platform:"New API",commerce:emptyCommerce},"QA"))
  let now=Date.now()-3600000
  const unavailable=createPriceLookup(async()=>undefined,()=>now)
  const read=(p=row,offline=false)=>sitePriceTerms(db,p,offline,unavailable,()=>now)
  await recordPublicRate(db,site.id,"previous.example",1,now)
  assert.equal((await marketRates(db))[site.id],undefined)
  assert.equal((await read()).source,"unknown")
  const working=createPriceLookup(async domain=>domain===site.domain?{data:{system_name:"Live",price:1.25}}:undefined,()=>now)
  const original=await sitePriceTerms(db,row,false,working,()=>now)
  assert.equal(original.rechargeCheckedAt,now)
  assert.equal(original.rechargeRatio,1.25)
  assert.equal((await request("market-rates"))[site.id],1.25)
  now+=20*60000
  assert.deepEqual(await sitePriceTerms(db,row,false,working,()=>now),original)
  assert.deepEqual(await read(),original)
  assert.equal((await read({...row,domain:"other.example"})).source,"unknown")
  assert.equal((await read({...row,simulated:true})).source,"unknown")
  assert.equal((await read({...row,platform:"Sub2API"})).source,"unknown")
  assert.equal((await read(row,true)).source,"unknown")
  await recordPublicRate(db,site.id,site.domain,1.5,now)
  await recordPublicRate(db,site.id,site.domain,1.1,now-1)
  assert.equal((await sitePriceTerms(db,row,false,working,()=>now)).rechargeRatio,1.5)
  assert.equal((await request("market-rates"))[site.id],1.5)
  const manual={...row,commerce:{...emptyCommerce,rechargeRatio:6.7}}
  assert.equal((await read(manual)).rechargeRatio,6.7)
  now+=86400001
  assert.equal((await read()).source,"unknown")
  assert.equal((await marketRates(db,Date.now()+86400001))[site.id],undefined)
  row=await db.transaction(tx=>saveService(tx,{...row,commerce:{...emptyCommerce,rechargeRatio:6.7}},"QA"))
  assert.equal((await request("market-rates"))[site.id],6.7)
  await db.transaction(tx=>saveService(tx,{...row,active:false},"QA"))
  assert.equal((await request("market-rates"))[site.id],undefined)
})

test("未登录只能按已上架服务商 ID 取报价，下架即停用，不能传入其他域名代查",async t=>{
  const {app,db}=await instance(t,"demo","listed_price")
  const {request}=await browser(app)
  const profile={...site,commerce:{...emptyCommerce,rechargeRatio:1},platform:"New API"}
  const saved=await db.transaction(tx=>saveService(tx,profile,"QA"))
  const path="services/"+site.id+"/pricing"
  const quote=await request(path)
  assert.deepEqual(quote,{source:"profile",rechargeRatio:1,exchange:exchangeSnapshot,exchangeFallback:true})
  await request("services/other.example/pricing",undefined,400)
  await request("services/unlisted/pricing",undefined,404)
  await db.transaction(tx=>saveService(tx,{...saved,active:false},"QA"))
  await request(path,undefined,404)
})

test("全新安装的基础价覆盖旧目录，后台价格隔离、版本冲突、暂停与恢复",async t=>{
  const {app,db}=await instance(t,"live","model_pricing")
  const ops=await admin(app),user=await member(app,"TariffReader")
  const {request:guest}=await browser(app)
  const models=await getModels(db)
  assert.ok(models.length>=92)
  const builtIn=models.find(m=>m.alias==="claude-opus-4-6")
  for(const entry of models)assert.ok(entry.price&&entry.price.input>=0&&entry.price.output>=0,entry.alias)
  assert.deepEqual(groupPrice(builtIn.price,.2),{input:1,output:5})
  assert.deepEqual(groupPrice(builtIn.price,0),{input:0,output:0})
  for(const value of [null,undefined,-1,NaN,Infinity])assert.equal(groupPrice(builtIn.price,value),undefined)
  const official=models.find(m=>m.alias==="gpt-6.3-astra").officialPrice
  assert.equal(official.source,"OpenAI")
  assert.equal(builtIn.officialPrice.source,"Anthropic")
  assert.equal(builtIn.officialPrice.sourceUrl,"https://www.anthropic.com/pricing")
  assert.equal(savingsPercent(builtIn.officialPrice.input,groupPrice(builtIn.price,.2).input),80)
  const directoryOnly=models.find(m=>m.alias==="claude-mythos-5-2")
  assert.equal(directoryOnly.price.source,"LiteLLM")
  assert.equal(directoryOnly.officialPrice,undefined)
  assert.equal(savingsPercent(official.input,groupPrice(official,.7).input),30)
  assert.equal(savingsPercent(official.output,groupPrice(official,1.1).output),-10)
  assert.equal(savingsPercent(official.input,0),100)
  assert.equal(savingsPercent(0,0),undefined)
  assert.equal(savingsPercent(official.input,undefined),undefined)
  const price={input:0,output:3.1256}
  const request={model:builtIn.id,price,revision:0}
  const route="ops/model-price"
  await guest(route,request,401)
  await user(route,request,401)
  await ops(route,{...request,price:{...price,input:-0.5}},400)
  await ops(route,{...request,price:{...price,output:0.0000009}},400)
  await ops(route,{...request,reset:true},400)
  const changed=await ops(route,request)
  assert.equal(changed.priceRevision,1)
  assert.equal(changed.price.source,"operator")
  assert.deepEqual(groupPrice(changed.price,.5),{input:0,output:1.5628})
  const lookup=async()=>(await guest("catalog")).models.find(m=>m.id===builtIn.id)
  assert.deepEqual(await lookup(),changed)
  await ops(route,request,409)
  await ops(route,{model:builtIn.id,price:null,revision:1})
  assert.equal(groupPrice((await lookup()).price,2),undefined)
  await ops(route,{model:builtIn.id,reset:true,revision:2})
  assert.deepEqual((await lookup()).price,builtIn.price)
  const officialPrice={input:6,output:24,sourceUrl:"https://vendor.example/pricing"}
  const quote={model:builtIn.id,revision:3,officialPrice}
  await user(route,quote,401)
  await ops(route,{...quote,price},400)
  await ops(route,{...quote,officialPrice:{...officialPrice,sourceUrl:"https://vendor.example/?credentials=private"}},400)
  await ops(route,{...quote,officialPrice:{...officialPrice,sourceUrl:"javascript:void(0)"}},400)
  const quoted=await ops(route,quote)
  assert.deepEqual(quoted.price,builtIn.price)
  assert.equal(quoted.officialPrice.sourceUrl,officialPrice.sourceUrl)
  assert.equal((await lookup()).officialPrice.output,24)
  assert.equal(savingsPercent(quoted.officialPrice.input,groupPrice(quoted.price,.6).input),50)
  await ops(route,{model:builtIn.id,revision:4,officialPrice:null})
  assert.deepEqual((await lookup()).officialPrice,builtIn.officialPrice)
  const {price:unused,officialPrice:quoteToOmit,...template}=builtIn
  await ops("ops/models",{...template,id:"freshmodel",alias:"freshmodel",name:"Fresh model"})
  assert.equal((await getModels(db)).find(m=>m.id==="freshmodel").price,undefined)
  assert.equal((await ops(route,{...request,model:"freshmodel"})).price.output,price.output)
})

test("主动探测按 UTC+8 天合并授权，90 与 95 分的最高档不叠加，撤回后不再累计",async t=>{
  const {db}=await instance(t,"live","merchant_heat")
  await setup(db)
  const start=Date.UTC(2026,10,30,15,30),midnight=start+1800000,day=86400000
  async function grant(source,from,end){
    const id=randomUUID()
    await db.run("INSERT INTO supplier_consent(grant_id,expires_at,service_id,group_id,model_id,line_id,base_url,protocol_name,model_alias,created_at,agreed_at,revoked_at,summary) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)",
      [id,from+day,site.id,"g1","gpt","main",site.access,"openai","gpt-5.2",from,from,end,"授权测试"])
    await addSchedule(db,id,source,true)
  }
  await grant("merchant",start,midnight+day)
  await grant("supplier",start+100,midnight+day*2)
  await grant("operator",start-3*day,null)
  assert.equal(await heat(db,start-1),0)
  assert.equal(await heat(db,start+100),5)
  const write=async(score,verdict="consistent",at=start)=>{
    const id=randomUUID()
    await db.run("INSERT INTO model_checks(run_id,service_id,group_id,model_id,line_id,tested_at,is_published,origin,evidence) VALUES(?,?,?,?,?,?,1,'supplier','{}')",[id,site.id,"g1","gpt","main",at])
    await db.run("INSERT INTO report_scores(run_id,suite_num,version_label,verdict,score,assessment) VALUES(?,1,'v1',?,?,'{}')",[id,verdict,score])
    await recordProbeHeat(db,site.id,id,at)
  }
  for(const [score,expected] of [[79,5],[89,5],[90,10],[94,10],[95,15],[90,15],[100,15]]){
    await write(score)
    assert.equal(await heat(db,start+200),expected)
  }
  assert.equal(await heat(db,midnight),20)
  await write(98,"review",midnight)
  assert.equal(await heat(db,midnight),20)
  await write(91,"consistent",midnight+1)
  assert.equal(await heat(db,midnight+100),25)
  assert.equal(await heat(db,midnight+day*16),30)
})

test("达标的公开完整验真每次计一，重复撤回不多扣，永久报告由后台清理",async t=>{
  const {db}=await instance(t,"live","personal_heat")
  await setup(db)
  const test=async(changes={},shared=true,address=site.access)=>{
    const brief={id:randomUUID(),model:"gpt",testedAt:Date.now(),origin:"user",kind:"full",score:85,verdict:"consistent",...changes}
    await db.run("INSERT INTO private_runs(run_id,viewer_hash,model_id,tested_at,brief,report) VALUES(?,?,?,?,?,'{}')",[brief.id,"test","gpt",brief.testedAt,JSON.stringify(brief)])
    await recordVisibility(db,brief,shared,address)
    return brief
  }
  await test({score:84})
  await test({kind:"quick"})
  await test({verdict:"insufficient"})
  await test({},false)
  await test({},true,"https://not-commerce.example")
  assert.equal(await heat(db),0)
  const first=await test()
  await test({score:95})
  assert.equal(await heat(db),2)
  await recordPersonalHeat(db,site.id,first,-1)
  await recordPersonalHeat(db,site.id,first,-1)
  assert.equal(await heat(db),1)
  await db.run("UPDATE run_visibility SET expires_at=0")
  await removeExpiredReports(db)
  assert.ok((await db.rows("SELECT run_id FROM run_heat")).length>0)
  assert.equal(await heat(db),1)
  let previous=0
  for(const stars of [5,4,3,2,1,5,0]){
    await recordRating(db,site.id,previous,stars)
    const [day]=await db.rows("SELECT ratings FROM service_heat WHERE service_id=?",[site.id])
    assert.equal(Number(day.ratings),stars?(stars-3)*10:0)
    previous=stars
  }
  assert.equal(await heat(db),1)
})

test("未填写和历史未知售后值默认不支持，保留明确的有条件支持",()=>{
  for(const value of [undefined,null,"unknown","no",""])assert.equal(afterSalesSupport(value),"no")
  for(const value of ["yes","conditional"])assert.equal(afterSalesSupport(value),value)
  assert.equal(emptyCommerce.refunds,"no")
  assert.equal(emptyCommerce.invoices,"no")
})

test("报价按发布日期、型号数字版本排序，同款分组相邻，排序不会改变原始资料",()=>{
  const list=["Claude Opus 4.8","GPT-5.9","Claude Opus 5","Claude Opus 5.5","GPT-5.10","Claude Opus 5.5","GPT-6.3","Future","Other"]
  const rows=list.map((name,i)=>({name,model:{vendor:name.split(/[- ]/)[0],releasedOn:i>6?"2026-10-0"+(i-6):undefined},group:"g"+i}))
  assert.deepEqual(newestPrices(rows).map(row=>row.name),["Other","Future","Claude Opus 5.5","Claude Opus 5.5","Claude Opus 5","Claude Opus 4.8","GPT-6.3","GPT-5.10","GPT-5.9"])
  assert.deepEqual(rows.map(row=>row.name),list)
})

test("型号展示优先使用人工日期，公开日期只匹配具体厂商和请求标识",()=>{
  const base={vendor:"OpenAI",brand:"openai",alias:"gpt-6.3-astra",name:"GPT-6.3 Astra"}
  const custom={...base,name:"Custom",releasedOn:"2020-01-01"}
  const unknown={...base,name:"Other",brand:"other"}
  const list=[unknown,custom,base]
  assert.deepEqual(newestModels(list,model=>model),[base,custom,unknown])
  assert.deepEqual(newestPrices(list.map(model=>({model,name:model.name,group:"g"}))).map(row=>row.model),[base,custom,unknown])
  assert.equal(base.releasedOn,undefined)
})
