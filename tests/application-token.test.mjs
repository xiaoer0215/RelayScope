import test from "node:test"
import assert from "node:assert/strict"
import {syncBuiltinESMExports} from "node:module"
import {EventEmitter} from "node:events"
import dns from "node:dns/promises"
import https from "node:https"
import {admin,browser,editable,instance,member,random} from "./support.mjs"

const group={id:"g1",name:"通用组",protocol:"openai",modelIds:["gpt"],ratio:0.065,rpm:null,concurrency:null,use:"问答"}
const submission=(domain,token)=>({domain,name:"测评授权",summary:"测试专用分组",manual:true,dedicatedToken:{group:group.name,token,authorized:true}})
function modelService(t,domain,token,extra=[]){
  t.mock.method(dns,"lookup",async host=>{
    assert.equal(host,domain)
    return {address:"93.184.216.34",family:4}
  })
  syncBuiltinESMExports()
  t.after(()=>{t.mock.restoreAll();syncBuiltinESMExports()})
  return t.mock.method(https,"request",(options,receive)=>{
    assert.equal(options.servername,domain)
    assert.equal(options.path,"/v1/models")
    assert.equal(options.headers.Authorization,"Bearer "+token)
    const req=new EventEmitter()
    req.end=()=>{
      const response=new EventEmitter()
      response.statusCode=200
      response.destroy=()=>{}
      queueMicrotask(()=>{
        receive(response)
        response.emit("data",Buffer.from(JSON.stringify({data:[
          {id:"gpt-5.2",supported_endpoint_types:["anthropic"]},
          {id:"gpt-5-mini",supported_endpoint_types:["openai"]},
          {id:"not-in-catalog"}, {id:token},...extra
        ]})))
        response.emit("end")
      })
    }
    return req
  })
}
test("收录令牌经审核后仅系统主可读取、匹配和移交至指定分组，申请与审计不泄露令牌",async t=>{
  const {app,db}=await instance(t,"live","application_token",{PROBE_OPERATOR_TARGETS:"1",PROBE_ORIGINS:""})
  const owner=await admin(app)
  const {request:user}=await browser(app)
  const reviewer=await member(app,"ReviewAccount")
  await owner("ops/access",{id:(await reviewer("account")).member.id,role:"admin",permissions:["applications","grants"]})
  await reviewer("account/operator",{})
  const token=random(),domain="review-operator.example"
  const transport=modelService(t,domain,token)
  const item=submission(domain,token)
  await user("applications",{...item,dedicatedToken:{group:group.name,token}},400)
  await user("applications",{...item,dedicated:{username:"tester",password:random(),authorized:true}},400)
  const {id}=await user("applications",item)
  const read={id,domain},route="ops/application-token"
  const pending=await owner("ops/dashboard")
  assert.equal(pending.applications.find(a=>a.id===id).tokenGroup,group.name)
  assert.ok(!JSON.stringify([pending,await db.rows("SELECT * FROM application_tokens")]).includes(token))
  await owner(route,read,404)
  await owner(route+"/models",read,404)
  await owner("ops/review",{id,approved:true,note:"",groups:[group]})
  await user(route,read,401)
  await reviewer(route,read,403)
  await reviewer(route+"/models",read,403)
  await owner(route,{id,domain:"other.example"},404)
  assert.equal(transport.mock.callCount(),0)
  assert.deepEqual(await owner(route,read),{group:group.name,token})
  const preview=await owner(route+"/models",read)
  assert.equal(preview.destination,"https://"+domain)
  assert.equal(preview.group,group.id)
  assert.deepEqual(preview.models,["mini"])
  assert.equal(transport.mock.callCount(),1)
  const selection={...read,previewId:preview.previewId,model:"mini",confirmed:true}
  await owner(route+"/connect",{...selection,confirmed:false},400)
  await owner(route+"/connect",{...selection,model:"gpt"},409)
  await reviewer(route+"/connect",selection,403)
  const grant=await owner(route+"/connect",selection)
  assert.equal(transport.mock.callCount(),1)
  const dashboard=await owner("ops/dashboard")
  const consent=dashboard.grants.find(g=>g.id===grant.id)
  assert.equal(consent.model,"mini")
  assert.equal(consent.group,group.id)
  assert.equal(consent.source,"operator")
  assert.ok(consent.nextRun)
  assert.equal(consent.suiteEnabled,false)
  assert.equal(consent.repeatSuite,false)
  assert.equal(consent.nextSuite,null)
  const change={id:grant.id,confirmed:true,preset:"quick",tokenRevision:consent.tokenRevision}
  await owner("ops/grants/preset",change,409)
  await owner("ops/grants/preset",{...change,suiteEnabled:true,repeatSuite:true})
  const active=(await owner("ops/probe-results")).find(g=>g.id===grant.id)
  assert.deepEqual(active,{...consent,tokenRevision:consent.tokenRevision+1,suiteEnabled:true,repeatSuite:true,nextSuite:consent.nextRun,preset:"quick"})
  assert.equal(transport.mock.callCount(),1)
  assert.deepEqual(dashboard.services.find(s=>s.id===consent.service).groups[0].modelIds,["gpt","mini"])
  assert.equal(dashboard.applications.find(a=>a.id===id).hasDedicatedToken,false)
  assert.deepEqual(await db.rows("SELECT * FROM application_tokens"),[])
  await owner(route+"/connect",selection,409)
  await owner(route,read,404)
  for(const table of ["applications","sessions","audit_events","supplier_consent","services","service_groups"]){
    assert.ok(!JSON.stringify(await db.rows("SELECT * FROM "+table)).includes(token),table)
  }
  assert.ok(!JSON.stringify([dashboard,await user("catalog")]).includes(token))
  await owner("ops/revoke",{id:grant.id})
  assert.equal((await db.rows("SELECT ciphertext FROM supplier_consent WHERE grant_id=?",[grant.id]))[0].ciphertext,null)
})

for(const preset of ["model","fast","standard","deep","quick"]){
  test("移交申请令牌时授权 "+preset+" 方案，可预览未加入分组的型号且仅在成功后写入",async t=>{
    const {app,db}=await instance(t,"live","app_token_"+preset,{PROBE_OPERATOR_TARGETS:"1",PROBE_ORIGINS:""})
    const owner=await admin(app),{request:user}=await browser(app)
    const domain="preset-"+preset+".example",token=random(),transport=modelService(t,domain,token)
    const {id}=await user("applications",submission(domain,token))
    const {service}=await owner("ops/review",{id,approved:true,note:"",groups:[group]})
    const route="ops/application-token"
    const preview=await owner(route+"/models",{id,domain})
    assert.deepEqual(preview.models,["mini"])
    assert.deepEqual(preview.plansByModel.mini.map(p=>[p.preset,p.total,p.allowed]),[
      ["model",57,true],["fast",42,true],["standard",51,true],["deep",57,true],["quick",4,true]
    ])
    assert.deepEqual((await owner("ops/dashboard")).services.find(row=>row.id===service.id).groups[0].modelIds,["gpt"])
    const input={id,domain,previewId:preview.previewId,model:"mini",preset,confirmed:true}
    const grant=await owner(route+"/connect",input)
    const result=await owner("ops/dashboard")
    const row=result.grants.find(item=>item.id===grant.id)
    assert.equal(row.preset,preset)
    assert.equal(row.suiteEnabled,true)
    assert.equal(row.repeatSuite,true)
    assert.equal(row.nextSuite,row.nextRun)
    assert.ok(row.nextRun)
    assert.deepEqual(result.services.find(item=>item.id===service.id).groups[0].modelIds,["gpt","mini"])
    const plans=await owner("ops/grants/plans?"+new URLSearchParams({service:service.id,group:group.id,model:"mini",line:"main"}))
    assert.deepEqual(preview.plansByModel.mini,plans.plans)
    assert.deepEqual(await db.rows("SELECT application_id FROM application_tokens"),[])
    assert.ok(!JSON.stringify([preview,result]).includes(token))
    await owner(route+"/connect",input,409)
    assert.equal(transport.mock.callCount(),1)
  })
}

test("移交前复核授权、协议、预算和方案版本，移交失败回滚型号、授权与令牌",async t=>{
  const {app,db}=await instance(t,"live","app_token_rollback",{PROBE_OPERATOR_TARGETS:"1",PROBE_ORIGINS:""})
  const owner=await admin(app),{request:user}=await browser(app)
  const domain="checks.example",token=random()
  const transport=modelService(t,domain,token,[{id:"deepseek-v3.2",supported_endpoint_types:["openai"]}])
  const {id}=await user("applications",submission(domain,token))
  const {service}=await owner("ops/review",{id,approved:true,note:"",groups:[group]})
  const route="ops/application-token",connect=route+"/connect"
  const preview=await owner(route+"/models",{id,domain})
  const blocked=preview.plansByModel.deepseek.find(p=>p.preset==="deep")
  assert.equal(blocked.allowed,false)
  assert.match(blocked.reason,/缓存检测/)
  const input={id,domain,previewId:preview.previewId,model:"mini",preset:"deep",confirmed:true}
  await owner(connect,{...input,confirmed:false},400)
  await owner(connect,{...input,preset:"connectivity"},400)
  await owner(connect,{...input,suiteEnabled:false},400)
  assert.equal((await owner(connect,{...input,model:"deepseek"},409)).error,blocked.reason)
  const {name,brand,family,vendor,type}=(await owner("ops/dashboard")).models.find(m=>m.id==="deepseek")
  await owner("ops/models/edit",{id:"deepseek",name,brand,family,vendor,type,alias:"deepseek-qa-alias"})
  assert.equal((await owner(connect,{...input,model:"deepseek",preset:"quick"},409)).error,"请重新读取可用模型。")
  const [{suite}]=await owner("ops/suites/mini")
  const comparison=Array.from({length:6},(_,i)=>({prompt:"distinct "+i,target:"A",control:"B"}))
  await owner("ops/suites",{...suite,comparison,baseline:"qa-reference-1"})
  assert.equal((await owner(connect,{...input,preset:"quick"},409)).error,"请重新读取可用模型。")
  const revised=await owner(route+"/models",{id,domain})
  assert.deepEqual(revised.models,["mini"])
  input.previewId=revised.previewId
  const over=revised.plansByModel.mini.find(p=>p.preset==="deep")
  assert.equal(over.allowed,false)
  assert.match(over.reason,/超过授权上限 63 次/)
  assert.equal((await owner(connect,input,409)).error,over.reason)
  input.preset="quick"
  if(db.driver==="sqlite"){
    await db.run("CREATE TRIGGER stop_transfer BEFORE DELETE ON application_tokens BEGIN SELECT RAISE(ABORT,'fixture rollback'); END")
    try{await owner(connect,input,500)}finally{await db.run("DROP TRIGGER stop_transfer")}
  }
  const after=await owner("ops/dashboard")
  assert.deepEqual(after.services.find(row=>row.id===service.id).groups[0].modelIds,["gpt"])
  assert.equal(after.applications.find(row=>row.id===id).hasDedicatedToken,true)
  assert.deepEqual(after.grants,[])
  assert.ok(!after.audit.some(row=>row.operation==="移交申请探测令牌"||row.operation==="接入授权探测令牌"))
  const grant=await owner(connect,input)
  assert.equal((await owner("ops/probe-results")).find(g=>g.id===grant.id).preset,"quick")
  assert.equal(transport.mock.callCount(),2)
})

test("驳回和更换接口时清除申请令牌，错组不请求上游，变更分组后须重新读取",async t=>{
  const {app,db}=await instance(t,"live","application_token_removal",{PROBE_OPERATOR_TARGETS:"1"})
  const owner=await admin(app)
  const {request:user}=await browser(app)
  const token=random(),domain="review-edited.example"
  const transport=modelService(t,domain,token)
  const first=await user("applications",submission(domain,token))
  await owner("ops/review",{id:first.id,approved:false,note:"驳回"})
  assert.deepEqual(await db.rows("SELECT * FROM application_tokens"),[])
  const {id}=await user("applications",submission(domain,token))
  const {service}=await owner("ops/review",{id,approved:true,note:"",groups:[{...group,name:"其他分组"}]})
  await owner("ops/application-token/models",{id,domain},409)
  assert.equal(transport.mock.callCount(),0)
  const updated=await owner("ops/service",{...editable(service),groups:[group]})
  const {previewId}=await owner("ops/application-token/models",{id,domain})
  const changed=await owner("ops/service",{...editable(updated),groups:[{...group,ratio:0.5}]})
  await owner("ops/application-token/connect",{id,domain,previewId,model:"mini",confirmed:true},409)
  await owner("ops/service",{...editable(changed),access:"https://api."+domain})
  await owner("ops/application-token/models",{id,domain},404)
  assert.deepEqual(await db.rows("SELECT * FROM application_tokens"),[])
  assert.deepEqual(await db.rows("SELECT * FROM supplier_consent"),[])
  assert.equal(transport.mock.callCount(),1)
})
