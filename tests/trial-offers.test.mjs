import test from "node:test"
import assert from "node:assert/strict"
import {randomUUID} from "node:crypto"
import {EventEmitter} from "node:events"
import {syncBuiltinESMExports} from "node:module"
import dns from "node:dns/promises"
import https from "node:https"
import {admin,browser,instance,member,random} from "./support.mjs"
import {migrate} from "../server/schema.ts"

const service={name:"试用站",id:"lab",domain:"lab.example",access:"https://api.lab.example",revision:0,active:true,summary:"测试",topics:["综合接入"],intro:"示例",color:"#445566",notice:"测试",area:"未提供",registration:"邮件",groups:[
  {id:"g1",name:"通用接入",use:"测试",ratio:1,protocol:"openai",modelIds:["gpt"],rpm:null,concurrency:null}]}
const common={service:service.id,total:2,title:"体验活动",details:"限量发放",consent:true}
const say={prompt:"给出一条建议"}
const headers=token=>({authorization:"Bearer "+token})

async function fixture(t,schema){
  const {app,db}=await instance(t,"live",schema)
  const ops=await admin(app),{request:guest}=await browser(app)
  const seller=await member(app,"TrialSeller"),first=await member(app,"TrialFirst"),second=await member(app,"TrialSecond")
  await ops("ops/service",service)
  const owner=(await seller("account")).member.id,claim=randomUUID()
  await db.run("INSERT INTO service_claims(claim_id,member_id,service_id,domain,proof,stage,created_at,verified_at,updated_at,note) VALUES(?,?,?,?,?,'approved',1,1,1,'')",
    [claim,owner,service.id,service.domain,"verified"])
  await db.run("INSERT INTO service_owners(service_id,member_id,claim_id,domain,verified_at) VALUES(?,?,?,?,1)",[service.id,owner,claim,service.domain])
  const trial={...common,kind:"trial",group:"g1",model:"gpt",token:random(),calls:2}
  const alias=(await seller("catalog")).models.find(m=>m.id===trial.model).alias
  const approve=item=>ops("ops/offer-review",{...item,approved:true,note:""})
  const publish=async(input=trial)=>{
    const item=await seller("account/offers",input)
    await approve(item)
    return item
  }
  const requests=[],responses=[]
  t.mock.method(dns,"lookup",async()=>({address:"93.184.216.34",family:4}))
  syncBuiltinESMExports()
  t.after(()=>{t.mock.restoreAll();syncBuiltinESMExports()})
  t.mock.method(https,"request",(options,receive)=>{
    const req=new EventEmitter()
    req.end=body=>{
      const input=JSON.parse(body)
      requests.push({host:options.servername,path:options.path,model:input.model,messages:input.messages,
        authorized:options.headers.Authorization==="Bearer "+trial.token,secretInBody:body.includes(trial.token)})
      const reply=(text="模拟回复",statusCode=200)=>{
        const res=Object.assign(new EventEmitter(),{statusCode,headers:{"content-type":"application/json"},destroy(){}})
        receive(res)
        res.emit("data",Buffer.from(JSON.stringify(typeof text==="object"?text:{model:alias,choices:[{message:{content:text},finish_reason:"stop"}]})))
        res.emit("end")
      }
      const next=responses.shift()
      if(next)next(reply,options.signal,req)
      else reply()
    }
    return req
  })
  return {db,ops,guest,seller,first,second,trial,approve,publish,requests,responses,alias}
}

test("新额度必须逐份填卡密，领取只发对应卡密，撤回后已领取的卡密仍可见",async t=>{
  const {db,seller,first,second,publish}=await fixture(t,"trial_credit")
  const offer={...common,kind:"credit",amount:250}
  for(const cards of [undefined,[],["EXAMPLE-A"],["EXAMPLE-A","EXAMPLE-A"],["sk-rejected","EXAMPLE-B"]]){
    await seller("account/offers",{...offer,cards},400)
  }
  assert.equal((await db.rows("SELECT offer_id FROM offers")).length,0)
  const cards=["EXAMPLE-A","EXAMPLE-B"]
  const item=await publish({...offer,cards})
  const [listed]=await first("offers")
  assert.deepEqual([listed.delivery,listed.amount],["voucher",250])
  assert.deepEqual(await first("account/redeem",item),{received:true})
  await first("account/redeem",item,409)
  await second("account/voucher",item,404)
  const {code}=await first("account/voucher",item)
  assert.ok(cards.includes(code))
  assert.equal((await first("account")).member.credit,0)
  assert.equal((await first("account")).usage[0].delivery,"voucher")
  await seller("account/withdraw",item)
  assert.equal((await seller("account")).member.credit,0)
  assert.equal((await first("account/voucher",item)).code,code)
  await second("account/redeem",item,409)
  const inventory=await db.rows("SELECT recipient,ciphertext FROM voucher_inventory")
  assert.equal(inventory.find(row=>!row.recipient).ciphertext,null)
  for(const value of cards)assert.equal(JSON.stringify(inventory).includes(value),false)
})

test("限额试用审核后按人发放，重复并发领取不多占名额，令牌只向本人显示",async t=>{
  const {db,ops,guest,seller,first,second,trial,approve,requests}=await fixture(t,"trial_claim")
  for(const calls of [undefined,0,1.5,1001])await seller("account/offers",{...trial,calls},400)
  await seller("account/offers",{...trial,expiresAt:Date.now()-1},400)
  await second("account/offers",trial,403)
  const item=await seller("account/offers",trial)
  await first("account/redeem",item,409)
  await first("ops/offer-review",{...item,approved:true,note:""},401)
  await approve(item)
  await guest("account/redeem",item,401)
  await seller("account/redeem",item,403)
  await second("account/trial",{...item,...say,confirmed:true},409)
  const attempts=await Promise.all([first("account/redeem",item,[200,409]),first("account/redeem",item,[200,409])])
  assert.deepEqual(attempts.filter(result=>result.received),[{received:true,callsLeft:2}])
  assert.equal((await guest("offers"))[0].remaining,1)
  await guest("account/trial-token",item,401)
  await second("account/trial-token",item,404)
  const pass=await first("account/trial-token",item)
  assert.match(pass.token,/^rs_trial_[A-Za-z0-9_-]{43}$/)
  assert.deepEqual(await first("account/trial-token",item),pass)
  await second("account/redeem",item)
  const other=await second("account/trial-token",item)
  assert.notEqual(other.token,pass.token)
  assert.deepEqual(await guest("offers"),[])
  assert.equal((await first("offers"))[0].callsLeft,2)
  const publicData=[await first("account"),await ops("ops/dashboard"),await seller("account"),await first("offers"),
    await db.rows("SELECT * FROM trial_passes"),await db.rows("SELECT * FROM offers")]
  for(const secret of [trial.token,pass.token,other.token])assert.equal(JSON.stringify(publicData).includes(secret),false)
  assert.equal(requests.length,0)
})

test("试用凭据须由原登录账号使用，并校验请求来源",async t=>{
  const {first,second,guest,publish,requests}=await fixture(t,"trial_login")
  const item=await publish()
  await first("account/redeem",item)
  const {token}=await first("account/trial-token",item)
  await guest("trial",say,401)
  await guest("trial",say,401,headers(token))
  await second("trial",say,401,headers(token))
  await first("trial",say,403,{...headers(token),"csrf-token":""})
  assert.equal(requests.length,0)
  assert.equal((await first("account")).usage[0].callsLeft,2)
})

test("站内调用和 API 共用额度，末次并发仅放行一次，不允许覆盖商家的地址和型号",async t=>{
  const {first,second,trial,publish,requests,responses,alias}=await fixture(t,"trial_calls")
  const item=await publish({...trial,calls:1})
  for(const user of [first,second])await user("account/redeem",item)
  const {token}=await first("account/trial-token",item)
  await first("trial",{...say,model:"mini",base:"https://other.example"},400,headers(token))
  await first("account/trial",{...item,...say,confirmed:false},400)
  const pending=Promise.withResolvers()
  responses.push(reply=>pending.resolve(reply))
  const call=first("trial",say,200,headers(token))
  const finish=await pending.promise
  await first("account/trial",{...item,...say,confirmed:true},409)
  assert.deepEqual(requests,[{host:"api.lab.example",path:"/v1/chat/completions",model:alias,
    messages:[{role:"user",content:say.prompt}],authorized:true,secretInBody:false}])
  finish()
  assert.deepEqual(await call,{text:"模拟回复",callsLeft:0})
  assert.equal((await first("account")).usage[0].callsLeft,0)
  await first("account/trial-token",item,409)
  await first("trial",say,409,headers(token))
  assert.equal((await second("offers"))[0].callsLeft,1)
  assert.deepEqual(await second("account/trial",{...item,...say,confirmed:true}),{text:"模拟回复",callsLeft:0})
  assert.equal(requests.length,2)
})

test("上游失败、空回复和回显密钥都不扣减试用次数，重试成功只扣一次",async t=>{
  const {first,trial,publish,requests,responses}=await fixture(t,"trial_refund")
  const item=await publish()
  await first("account/redeem",item)
  const pass=await first("account/trial-token",item)
  responses.push(reply=>reply("上游内部报错",502),reply=>reply("  "),reply=>reply(trial.token))
  for(let i=0;i<3;i++){
    const response=await first("trial",say,502,headers(pass.token))
    assert.deepEqual(response,{error:"本次试用未完成，请稍后再试"})
    assert.deepEqual(await first("account/trial-token",item),pass)
  }
  assert.deepEqual(await first("trial",say,200,headers(pass.token)),{text:"模拟回复",callsLeft:1})
  assert.equal(requests.length,4)
})

test("到达截止时刻后不再展示、领取、取回令牌或继续调用",async t=>{
  const {first,second,trial,publish,requests}=await fixture(t,"trial_deadline")
  const expiresAt=Date.now()+60000
  const item=await publish({...trial,expiresAt})
  await first("account/redeem",item)
  const {token}=await first("account/trial-token",item)
  t.mock.method(Date,"now",()=>expiresAt)
  assert.deepEqual(await first("offers"),[])
  await second("account/redeem",item,409)
  await first("account/trial-token",item,409)
  await first("account/trial",{...item,...say,confirmed:true},409)
  await first("trial",say,409,headers(token))
  assert.equal((await first("account")).usage[0].expiresAt,expiresAt)
  assert.equal(requests.length,0)
})

test("隐藏分组或停用领取人后停止试用，恢复原授权前不会访问上游",async t=>{
  const {db,first,second,ops,publish,requests}=await fixture(t,"trial_scope")
  const item=await publish()
  const {id:memberId}=(await first("account")).member
  await first("account/redeem",item)
  const {token}=await first("account/trial-token",item)
  const [target]=await db.rows("SELECT profile FROM service_groups WHERE service_id=? AND group_id=?",["lab","g1"])
  const setGroup=visible=>db.run("UPDATE service_groups SET profile=? WHERE service_id=? AND group_id=?",[JSON.stringify({...JSON.parse(target.profile),hidden:!visible}),"lab","g1"])
  await setGroup(false)
  assert.deepEqual(await first("offers"),[])
  await second("account/redeem",item,409)
  await first("account/trial-token",item,409)
  await first("trial",say,409,headers(token))
  await setGroup(true)
  assert.equal((await second("offers"))[0].remaining,1)
  await ops("ops/members",{id:memberId,enabled:false})
  await first("trial",say,401,headers(token))
  assert.equal(requests.length,0)
  await ops("ops/members",{id:memberId,enabled:true})
  await first("trial",say,401,headers(token))
  await second("account/redeem",item)
  assert.deepEqual(await second("account/trial",{...item,...say,confirmed:true}),{text:"模拟回复",callsLeft:1})
  assert.equal(requests.length,1)
})

test("仅发布者可撤回，撤回中止正在执行的请求并使所有试用令牌失效",async t=>{
  const {db,first,second,seller,publish,requests,responses}=await fixture(t,"trial_stop")
  const item=await publish()
  await first("account/redeem",item)
  const {token}=await first("account/trial-token",item)
  await second("account/withdraw",item,403)
  const pending=Promise.withResolvers()
  responses.push((reply,signal,req)=>{
    signal.addEventListener("abort",()=>req.emit("error",Error("cancelled")),{once:true})
    pending.resolve(signal)
  })
  const call=first("trial",say,502,headers(token))
  const signal=await pending.promise
  await seller("account/withdraw",item)
  assert.equal(signal.aborted,true)
  await call
  await first("account/trial-token",item,409)
  await second("account/redeem",item,409)
  await first("trial",say,409,headers(token))
  assert.equal(requests.length,1)
  assert.equal((await db.rows("SELECT ciphertext FROM offers"))[0].ciphertext,null)
  assert.equal((await db.rows("SELECT ciphertext FROM trial_passes"))[0].ciphertext,null)
  assert.equal((await first("account")).usage[0].stage,"revoked")
})

test("新额度福利作为额度卡密发布，登录用户可每月领取且保留每次记录",async t=>{
  const {db,first,publish}=await fixture(t,"trial_monthly_claims")
  const cardOffer={...common,kind:"credit",amount:125,cards:["MONTH-A","MONTH-B"],claimPolicy:"monthly"}
  const item=await publish(cardOffer)
  const [listed]=await first("offers")
  assert.equal(listed.kind,"voucher")
  assert.equal(listed.amount,125)
  await first("account/redeem",item)
  const originalClaim=(await first("offers"))[0]
  assert.equal(originalClaim.claimable,false)
  await first("account/redeem",item,409)
  await first("account/voucher",{id:item.id,claimId:originalClaim.claimId})
  const earlier=Date.now()-40*86400000
  await db.run("UPDATE offer_usage SET used_at=? WHERE offer_id=?",[earlier,item.id])
  await db.run("UPDATE offer_claims SET used_at=? WHERE offer_id=?",[earlier,item.id])
  assert.equal((await first("offers"))[0].claimable,true)
  await first("account/redeem",item)
  const newer=await first("account")
  assert.equal(newer.usage.length,2)
  assert.equal(newer.usage[0].title,cardOffer.title)
  assert.ok(newer.usage[0].claimId&&newer.usage[1].claimId)
  assert.notEqual(newer.usage[0].claimId,newer.usage[1].claimId)
  const original=(await first("account/voucher",{id:item.id,claimId:originalClaim.claimId})).code
  const second=(await first("account/voucher",{id:item.id})).code
  assert.notEqual(original,second)
  assert.deepEqual([original,second].sort(),cardOffer.cards.sort())
  assert.equal((await first("account")).member.credit,0)
  assert.equal((await db.rows("SELECT COUNT(*) AS n FROM offer_claims WHERE offer_id=?",[item.id]))[0].n,2)
})

test("上游提示额度耗尽时自动停用在线试用并撤销所有令牌",async t=>{
  const {db,first,trial,publish,responses}=await fixture(t,"trial_quota_exhausted")
  const item=await publish({...trial,calls:2})
  await first("account/redeem",item)
  const pass=await first("account/trial-token",item)
  responses.push(reply=>reply("上游余额不足",402))
  const result=await first("trial",say,409,headers(pass.token))
  assert.match(result.error,/额度已用尽/)
  assert.equal((await db.rows("SELECT stage,ciphertext FROM offers WHERE offer_id=?",[item.id]))[0].stage,"revoked")
  assert.equal((await db.rows("SELECT ciphertext FROM trial_passes WHERE offer_id=?",[item.id]))[0].ciphertext,null)
  assert.equal((await db.rows("SELECT ciphertext FROM offer_claims WHERE offer_id=?",[item.id]))[0].ciphertext,null)
  await first("trial",say,409,headers(pass.token))
})

test("临时限流保留活动，只有结构化的额度耗尽错误才会停止试用",async t=>{
  const {first,second,trial,publish,responses,requests}=await fixture(t,"trial_quota_response")
  const item=await publish({...trial,calls:2})
  await first("account/redeem",item)
  const ask={...item,...say,confirmed:true}
  responses.push(reply=>reply({error:{code:"rate_limit_exceeded",message:"too many requests"}},429),
    reply=>reply("余额不足，insufficient_quota 是错误码"),
    reply=>reply({error:{code:"insufficient_quota",message:"quota exceeded"}},429))
  await first("account/trial",ask,502)
  assert.equal((await first("offers"))[0].callsLeft,2)
  assert.equal((await first("account/trial",ask)).callsLeft,1)
  assert.equal((await second("offers"))[0].remaining,1)
  assert.match((await first("account/trial",ask,409)).error,/额度已用尽/)
  assert.deepEqual(await first("offers"),[])
  await second("account/redeem",item,409)
  assert.equal(requests.length,3)
})

test("每月领取的试用分开计数，历史名额只允许原账号使用",async t=>{
  const {db,first,second,trial,publish,requests}=await fixture(t,"trial_monthly_calls")
  const item=await publish({...trial,claimPolicy:"monthly"})
  await first("account/redeem",item)
  const original=(await first("account")).usage[0]
  await first("account/redeem",item,409)
  const earlier=Date.now()-40*86400000
  await db.run("UPDATE offer_usage SET used_at=? WHERE offer_id=?",[earlier,item.id])
  await db.run("UPDATE offer_claims SET used_at=? WHERE offer_id=?",[earlier,item.id])
  await first("account/redeem",item)
  const ask={...item,...say,confirmed:true,claimId:original.claimId}
  await second("account/trial",ask,409)
  await second("account/trial-token",{...item,claimId:original.claimId},404)
  assert.equal((await first("account/trial",ask)).callsLeft,1)
  assert.deepEqual((await first("account")).usage.map(row=>row.callsLeft),[2,1])
  assert.equal((await first("offers"))[0].callsLeft,2)
  assert.equal((await first("account/trial",{...item,...say,confirmed:true})).callsLeft,1)
  assert.deepEqual((await first("account")).usage.map(row=>row.callsLeft),[1,1])
  assert.equal(requests.length,2)
})

test("升级旧版领取记录后卡密和剩余次数不变，再次迁移不会重复回填",async t=>{
  const {db,first,publish}=await fixture(t,"trial_migrate_claims")
  const trial=await publish()
  const card=await publish({...common,kind:"voucher",cards:["LEGACY-A","LEGACY-B"]})
  for(const item of [trial,card])await first("account/redeem",item)
  await first("account/trial",{...trial,...say,confirmed:true})
  const voucher=await first("account/voucher",card),pass=await first("account/trial-token",trial)
  await db.run("DELETE FROM offer_claims")
  await db.run("DELETE FROM schema_log WHERE version_num>=41")
  await migrate(db)
  await migrate(db)
  const {usage}=await first("account")
  assert.equal(usage.length,2)
  const claim=item=>({...item,claimId:usage.find(row=>row.id===item.id).claimId})
  assert.ok(claim(card).claimId&&claim(trial).claimId)
  assert.deepEqual(await first("account/voucher",claim(card)),voucher)
  assert.deepEqual(await first("account/trial-token",claim(trial)),pass)
  assert.equal((await first("account/trial",{...claim(trial),...say,confirmed:true})).callsLeft,0)
})
