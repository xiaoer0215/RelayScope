import test from "node:test"
import assert from "node:assert/strict"
import {EventEmitter} from "node:events"
import {syncBuiltinESMExports} from "node:module"
import dns from "node:dns/promises"
import https from "node:https"
import {admin,browser,instance} from "./support.mjs"
import {getModels,dateOf} from "../server/repository.ts"

const path="ops/model-price/repository"
const source={repository:"sample/public-rates",ref:"main",path:"data/prices.json",enabled:true,revision:0}
const price={input:0.615,output:3.5,sourceUrl:"https://vendor.example/pricing"}
const quote=alias=>({...price,alias,asOf:dateOf(Date.now()),releasedOn:"2022-11-30"})
function respond(t,models){
  const state={status:200,payload:{version:1,unit:"USD/1M",models},requests:[]}
  t.mock.method(dns,"lookup",async()=>({address:"93.184.216.34",family:4}))
  syncBuiltinESMExports()
  t.after(()=>{t.mock.restoreAll();syncBuiltinESMExports()})
  t.mock.method(https,"request",(options,receive)=>{
    state.requests.push(options)
    const request=new EventEmitter()
    request.end=()=>{
      const response=new EventEmitter()
      response.statusCode=state.status
      response.destroy=()=>response.emit("close")
      receive(response)
      response.emit("data",Buffer.from(JSON.stringify(state.payload)))
      response.emit("end")
    }
    return request
  })
  return state
}
test("仓库默认关闭，权限、路径、格式、时间、重复标识和重定向都在写入前校验",async t=>{
  const {app,db}=await instance(t,"live","repo_validation")
  const {request}=await browser(app)
  const ops=await admin(app)
  const [m]=await getModels(db)
  const state=respond(t,[quote(m.alias)])
  await request(path,undefined,401)
  await request(path,source,401)
  const config=await ops(path)
  assert.equal(config.enabled,false)
  await ops(path+"/preview",{revision:0},409)
  for(const invalid of [{repository:"https://github.com/user/repo"},{repository:"owner/../repo"},{ref:"main?ref=x"},{path:"../file.json"},{path:"a.json?key=x"}])
    await ops(path,{...source,...invalid},400)
  assert.equal(state.requests.length,0)
  const saved=await ops(path,source)
  assert.deepEqual(saved,{...source,revision:1})
  await ops(path,source,409)
  const header={revision:1}
  for(const entry of [{sourceUrl:"http://source.example"},{sourceUrl:"https://127.0.0.1/price"},{output:-1},{asOf:"2039-02-30"},{input:0.0000001},{asOf:"2199-01-01"}]){
    state.payload.models=[{...quote(m.alias),...entry}]
    await ops(path+"/preview",header,422)
  }
  state.payload.models=[quote(m.alias),quote(m.alias.toUpperCase())]
  await ops(path+"/preview",header,422)
  state.status=302
  await ops(path+"/preview",header,502)
  assert.ok(state.requests.every(r=>r.method==="GET"&&r.servername==="raw.githubusercontent.com"&&r.path==="/sample/public-rates/main/data/prices.json"&&!r.headers.Cookie&&!r.headers.Authorization))
  assert.deepEqual((await getModels(db))[0],m)
})
test("只导入确认项，保护手工价格、停用项、较新价格和基价，文件变化或并发改价会拒绝整批写入",async t=>{
  const {app,db}=await instance(t,"live","repo_confirm")
  const ops=await admin(app)
  const [first,manual,paused,other]=await getModels(db)
  const state=respond(t,[...[first,manual,paused,other].map(model=>quote(model.alias)),quote("unlisted-alias")])
  await ops(path,source)
  await ops("ops/model-price",{revision:0,model:manual.id,officialPrice:{...price,input:88}})
  await ops("ops/model-price",{revision:0,model:paused.id,price:null})
  await ops("ops/model-price",{revision:0,model:first.id,releasedOn:"2020-01-02"})
  const preview=await ops(path+"/preview",{revision:1})
  assert.deepEqual([preview.protected,preview.unmatched,preview.changes.length],[2,1,2])
  assert.equal(preview.changes.find(row=>row.model===first.id).quote.releasedOn,undefined)
  const selected=preview.changes.map(({model,revision})=>({model,revision}))
  const apply={revision:1,digest:preview.digest,selected}
  const lookup=async id=>(await getModels(db)).find(m=>m.id===id)
  assert.deepEqual((await lookup(first.id)).officialPrice,first.officialPrice)
  state.payload.models[0].input=99
  await ops(path+"/apply",apply,409)
  state.payload.models[0].input=price.input
  await ops("ops/model-price",{revision:0,model:other.id,price:{input:2,output:3}})
  await ops(path+"/apply",apply,409)
  assert.deepEqual((await lookup(first.id)).officialPrice,first.officialPrice)
  const next=await ops(path+"/apply",{...apply,selected:selected.filter(row=>row.model===first.id)})
  assert.equal(next.updated,1)
  const updated=await lookup(first.id)
  assert.deepEqual(updated.price,first.price)
  assert.equal(updated.officialPrice.source,"repository")
  assert.equal(updated.officialPrice.input,price.input)
  assert.equal(updated.releasedOn,"2020-01-02")
  assert.equal((await lookup(manual.id)).officialPrice.input,88)
  assert.equal((await lookup(paused.id)).price,null)
  assert.equal((await lookup(other.id)).price.input,2)
  assert.equal((await db.rows("SELECT resource FROM audit_events WHERE operation='导入官方报价'"))[0].resource,first.id)
  state.payload.models[0].asOf="2019-10-22"
  const stale=await ops(path+"/preview",{revision:1})
  assert.equal(stale.protected,3)
  assert.equal(stale.changes.length,1)
  await ops(path,{...source,revision:1,enabled:false})
  await ops(path+"/apply",apply,409)
})
test("公开价表仅按原厂和型号精确匹配，保护人工价及基价，复核后只写入选中差异",async t=>{
  const {app,db}=await instance(t,"live","modelsdev_confirm")
  const {request}=await browser(app),ops=await admin(app)
  await request(path+"/rollback",undefined,401)
  const state=respond(t,[])
  const input={provider:"models.dev",revision:0}
  const directoryModel=(id,input,output,release_date="2025-01-02")=>({
    id,cost:{input,output,cache_read:0.03},release_date,modalities:{input:["text","image"],output:["text"]}
  })
  const models=await getModels(db)
  const gpt=models.find(m=>m.alias==="gpt-5.2"),claude=models.find(m=>m.alias==="claude-sonnet-4-5")
  const mini=models.find(m=>m.alias==="gpt-5-mini"),opus=models.find(m=>m.alias==="claude-opus-4-5")
  const gemini=models.find(m=>m.alias==="gemini-3-pro")
  await ops("ops/model-price",{revision:0,model:mini.id,officialPrice:{...price,input:19}})
  await ops("ops/model-price",{revision:0,model:opus.id,price:null})
  const payload={
    openai:{id:"openai",doc:"https://other.example",models:{
      [gpt.alias]:directoryModel(gpt.alias,1.23,4.56),
      [mini.alias]:directoryModel(mini.alias,5,6),
      [gemini.alias]:directoryModel(gemini.alias,55,66)
    }},
    anthropic:{id:"anthropic",models:{
      [claude.alias]:directoryModel(claude.alias,claude.officialPrice.input,claude.officialPrice.output),
      [opus.alias]:directoryModel(opus.alias,6,8)
    }},
    openrouter:{id:"openrouter",models:{[gpt.alias]:directoryModel(gpt.alias,90,99)}}
  }
  state.payload=payload
  await request(path+"/preview",input,401)
  await ops(path+"/preview",{...input,provider:"https://other.example"},400)
  await ops(path+"/preview",{...input,revision:10},409)
  assert.equal(state.requests.length,0)
  const preview=await ops(path+"/preview",input)
  assert.equal(preview.changes.length,2)
  assert.equal(preview.protected,2)
  assert.equal(preview.unmatched,models.length-4)
  assert.equal(preview.changes.find(v=>v.model===claude.id).dateOnly,true)
  const quote=preview.changes.find(v=>v.model===gpt.id).quote
  assert.deepEqual([quote.input,quote.output,quote.sourceUrl],[1.23,4.56,"https://developers.openai.com/api/docs/pricing"])
  assert.deepEqual((await ops(path+"/preview",input)),preview)
  assert.equal(state.requests.length,1)
  const selected=preview.changes.map(({model,revision})=>({model,revision}))
  const apply={...input,selected,digest:preview.digest}
  await ops(path+"/apply",apply,400)
  await ops(path+"/apply",{...apply,vendorChecked:false},400)
  const confirmed={...apply,vendorChecked:true}
  payload.openai.models[gpt.alias].cost.input=5
  await ops(path+"/apply",confirmed,409)
  assert.deepEqual((await getModels(db)).find(v=>v.id===gpt.id),gpt)
  payload.openai.models[gpt.alias].cost.input=1.23
  assert.deepEqual(await ops(path+"/apply",confirmed),{updated:2})
  await ops(path+"/apply",confirmed,409)
  const updated=await getModels(db)
  const saved=updated.find(m=>m.id===gpt.id)
  assert.equal(saved.officialPrice.source,"models.dev")
  assert.deepEqual([saved.officialPrice.input,saved.officialPrice.output,saved.releasedOn],[1.23,4.56,"2025-01-02"])
  assert.deepEqual(saved.price,gpt.price)
  assert.deepEqual(updated.find(m=>m.id===claude.id).officialPrice,claude.officialPrice)
  assert.equal(updated.find(m=>m.id===claude.id).releasedOn,"2025-01-02")
  assert.equal(updated.find(m=>m.id===mini.id).officialPrice.input,19)
  assert.equal(updated.find(m=>m.id===opus.id).price,null)
  assert.equal(updated.find(m=>m.id===gemini.id).officialPrice,undefined)
  assert.deepEqual((await ops(path+"/preview",input)).changes,[])
  const rollback=await ops(path+"/rollback")
  assert.deepEqual([rollback.available,rollback.count],[true,2])
  assert.deepEqual(await ops(path+"/rollback",{batchId:rollback.batchId}),{updated:2})
  const restored=await getModels(db)
  assert.deepEqual(restored.find(m=>m.id===gpt.id).officialPrice,gpt.officialPrice)
  assert.deepEqual(restored.find(m=>m.id===gpt.id).releasedOn,gpt.releasedOn)
  assert.deepEqual(restored.find(m=>m.id===gpt.id).price,gpt.price)
  assert.equal(restored.find(m=>m.id===gpt.id).priceRevision,(gpt.priceRevision??0)+2)
  assert.deepEqual(restored.find(m=>m.id===claude.id).officialPrice,claude.officialPrice)
  assert.deepEqual(restored.find(m=>m.id===claude.id).releasedOn,claude.releasedOn)
  assert.equal((await ops(path+"/rollback")).available,false)
  await ops(path+"/rollback",{batchId:rollback.batchId},409)
  assert.ok(state.requests.every(r=>r.servername==="models.dev"&&r.path==="/api.json"&&r.method==="GET"&&!r.headers.Authorization&&!r.headers.Cookie))
})
test("批量导入后有型号被改价时整批撤销失败并保留撤销记录",async t=>{
  const {app,db}=await instance(t,"live","price_rollback_conflict")
  const ops=await admin(app),state=respond(t,[])
  const [first,second]=await getModels(db)
  state.payload.models=[quote(first.alias),quote(second.alias)]
  await ops(path,{...source,enabled:true})
  const preview=await ops(path+"/preview",{revision:1})
  const selected=preview.changes.map(({model,revision})=>({model,revision}))
  await ops(path+"/apply",{revision:1,digest:preview.digest,selected})
  const manual={input:88,output:99,sourceUrl:price.sourceUrl}
  await ops("ops/model-price",{revision:1,model:second.id,officialPrice:manual})
  const before=await getModels(db)
  await ops(path+"/rollback",{batchId:(await ops(path+"/rollback")).batchId},409)
  const after=await getModels(db)
  assert.deepEqual(after.find(model=>model.id===first.id),before.find(model=>model.id===first.id))
  assert.deepEqual(after.find(model=>model.id===second.id),before.find(model=>model.id===second.id))
  assert.deepEqual((await ops(path+"/rollback")).count,2)
})
test("公开价表拒绝重定向、错误标识、非文本价格、无效金额和重复型号",async t=>{
  const {app}=await instance(t,"live","modelsdev_invalid")
  const ops=await admin(app),state=respond(t,[])
  const entry={id:"gpt-5.2",cost:{input:1.5,output:9},modalities:{input:["text"],output:["text"]}}
  const input={provider:"models.dev",revision:0}
  state.status=302
  await ops(path+"/preview",input,502)
  state.status=200
  for(const models of [
    {"gpt-5.2":{...entry,id:"other"}},
    {"gpt-5.2":{...entry,modalities:{input:["text"],output:["image"]}}},
    {"gpt-5.2":{...entry,cost:{input:-1,output:1}}},
    {"gpt-5.2":{...entry,cost:{input:"1",output:1}}},
    {"gpt-5.2":entry,"GPT-5.2":{...entry,id:"GPT-5.2"}}
  ]){
    state.payload={openai:{id:"openai",models}}
    await ops(path+"/preview",input,422)
  }
})
test("新增型号按厂商、名称和发布日期检索，确认时核实来源、单价及请求标识，旧报价不落库",async t=>{
  const {app,db}=await instance(t,"live","model_source_search")
  const ops=await admin(app),{request}=await browser(app)
  const state=respond(t,[])
  const model=(id,name,release_date)=>({id,name,release_date,cost:{input:0,output:2.5},modalities:{input:["text"],output:["text"]}})
  const sample=model("qa-model-1","Aurora QA","2025-05-01")
  state.payload={
    openai:{id:"openai",models:{[sample.id]:sample,"qa-model-2":model("qa-model-2","Aurora Lite","2024-12-02")}},
    anthropic:{id:"anthropic",models:{"qa-claude":model("qa-claude","Aurora QA","2025-06-01")}},
    openrouter:{id:"openrouter",models:{"qa-other":model("qa-other","Aurora QA","2025-07-01")}}
  }
  const lookup=path+"/models"
  await request(lookup,undefined,401)
  await ops(lookup+"?brand=unknown",undefined,400)
  await ops(lookup+"?q="+"a".repeat(81),undefined,400)
  assert.equal(state.requests.length,0)
  const all=await ops(lookup+"?q=aurora")
  assert.deepEqual(all.map(row=>row.alias),["qa-claude","qa-model-1","qa-model-2"])
  assert.deepEqual(await ops(lookup+"?q=aurora+lite&brand=openai"),[all[2]])
  assert.deepEqual(await ops(lookup+"?q=Anthropic&brand=claude"),[all[0]])
  assert.deepEqual(await ops(lookup+"?q=unknown"),[])
  assert.equal(state.requests.length,1)
  const {name,brand,alias,input,output,releasedOn}=all[1]
  const values={name,brand,alias,releasedOn,id:"qa-model-1",vendor:"OpenAI",family:"GPT",type:"通用对话"}
  const repositoryQuote={brand,alias,input,output,vendorChecked:true}
  const add=patch=>({ ...values,repositoryQuote:{...repositoryQuote,...patch} })
  await request("ops/models",add(),401)
  await ops("ops/models",add({vendorChecked:false}),400)
  await ops("ops/models",add({sourceUrl:"https://fake.example/price"}),400)
  await ops("ops/models",add({brand:"claude"}),409)
  await ops("ops/models",add({alias:"qa-model-2"}),409)
  assert.equal(state.requests.length,1)
  sample.cost.output=3
  await ops("ops/models",add(),409)
  assert.equal((await ops(lookup+"?q=qa-model-1&brand=openai"))[0].output,3)
  assert.ok(!(await getModels(db)).some(row=>row.id===values.id))
  sample.cost.output=2.5
  const created=await ops("ops/models",add())
  assert.deepEqual(created.officialPrice,{input:0,output:2.5,source:"models.dev",sourceUrl:"https://developers.openai.com/api/docs/pricing",asOf:dateOf(Date.now())})
  assert.equal(created.releasedOn,"2025-05-01")
  assert.equal(created.name,"Aurora QA")
  assert.equal(created.price,undefined)
  assert.equal(created.priceRevision,1)
  assert.equal((await ops("ops/suites/"+values.id)).length,1)
  await ops("ops/model-price",{revision:1,model:values.id,officialPrice:price})
  await ops("ops/models",add(),409)
  await ops("ops/models/edit",add(),400)
  const edited=await ops("ops/models/edit",{...values,name:"Aurora 1"})
  assert.equal(edited.officialPrice.source,"operator")
  assert.equal(edited.officialPrice.input,price.input)
  await ops("ops/models/edit",{...values,releasedOn:null,priceRevision:1},409)
  const cleared=await ops("ops/models/edit",{...values,releasedOn:null,priceRevision:2})
  assert.equal(cleared.releasedOn,undefined)
  assert.equal(cleared.priceRevision,3)
  assert.deepEqual(cleared.officialPrice,edited.officialPrice)
  const before=state.requests.length
  const manual=await ops("ops/models",{...values,id:"qa-manual",alias:"qa-manual"})
  assert.equal(manual.officialPrice,undefined)
  assert.equal(state.requests.length,before)
  assert.ok(state.requests.every(row=>row.servername==="models.dev"&&row.path==="/api.json"&&!row.headers.Authorization&&!row.headers.Cookie))
})
test("只读检查正式版本，拒绝预发布标签或远端链接替换",async t=>{
  const {app}=await instance(t,"live","repo_release")
  const ops=await admin(app)
  const state=respond(t,[])
  await ops(path,source)
  state.payload={tag_name:"v20.1.0",draft:false,prerelease:false,html_url:"https://other.example/release"}
  const release=await ops(path+"/release",{revision:1})
  assert.equal(release.newer,true)
  assert.equal(release.url,"https://github.com/sample/public-rates/releases/tag/v20.1.0")
  assert.equal(state.requests[0].servername,"api.github.com")
  assert.equal(state.requests[0].path,"/repos/sample/public-rates/releases/latest")
  state.payload.prerelease=true
  await ops(path+"/release",{revision:1},422)
})
