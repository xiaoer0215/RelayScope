import test from "node:test"
import assert from "node:assert/strict"
import {createCipheriv,createHmac,randomBytes,randomUUID} from "node:crypto"
import {EventEmitter} from "node:events"
import {syncBuiltinESMExports} from "node:module"
import dns from "node:dns/promises"
import https from "node:https"
import {admin,browser,member,instance,random,editable,login} from "./support.mjs"
import {countScopes,directoryStats,recordVisitor,traffic} from "../server/analytics.ts"
import {dateOf} from "../server/repository.ts"
import {ledger} from "../server/wallet.ts"
import {hasReviewContent} from "../src/review-policy.ts"
import {defaultProfile} from "../src/access.ts"

test("评价拒绝刷数字、重复短句和占位符，允许模型版本、错误码及多语言体验",()=>{
  for(const text of ["1","111111","１２３４５","١٢٣٤","123 😃 456","一二三四五六","好好好好","好评 好评 好评","aB1-aB2-AB3","test","测\u200b试评价","🤔🤔🤔"]){
    assert.equal(hasReviewContent(text),false,text)
  }
  for(const text of ["持续断流","一直报 429。","GPT-5.4 流式输出正常","连续 3 次遇到 HTTP 502，重试后恢复。","Slow responses","接続が安定しています","إجابة واضحة","जवाब बहुत अच्छे थे"]){
    assert.equal(hasReviewContent(text),true,text)
  }
  for(const body of ["收到","已修复","OK","429 已处理","谢谢，已经恢复。"])assert.equal(hasReviewContent(body,"reply"),true)
  for(const body of ["111","１２３４","😊","刷刷刷","test","好评好评"])assert.equal(hasReviewContent(body,"reply"),false)
})

test("无效评价不占用关联身份、不覆盖已发布版本，站长遵循相同内容规范",async t=>{
  const {app,db}=await instance(t,"live","review_quality",{SAMPLE_CATALOG:"1"})
  const user=await member(app,"ReaderQuality")
  const review={service:"nexora",stars:3,body:"1"}
  for(const body of ["1","１２１２","好用！好用！","😀😀"]){
    const rejected=await user("reviews",{...review,body},400)
    assert.match(rejected.error,/请描述具体使用体验/)
  }
  assert.equal((await db.rows("SELECT COUNT(*) AS n FROM review_identity_keys"))[0].n,0)
  const published={...review,body:"请求经常返回 429，晚上比较稳定。"}
  await user("reviews",published)
  await user("reviews",{...review,stars:5,body:"11111111"},400)
  const rows=await user("reviews/nexora")
  assert.deepEqual(rows.map(r=>[r.body,r.stars]),[[published.body,published.stars]])
  await user("account/merchant/open",{mainDomain:"quality.example",businessName:"Quality Shop"})
  assert.match((await user("reviews",review,400)).error,/不能只填数字/)
  assert.equal((await user("reviews/nexora"))[0].card.webmaster,"active")
})

test("开通商家兼容完整网址、保留独立子域名，绑定不等于验证站点",async t=>{
  const {app,db}=await instance(t,"demo","merchant_url")
  const owner=await member(app,"MapleHouse")
  const second=await member(app,"OtherHouse")
  const path="account/merchant/open"
  const url="https://WWW.Yusr.AI/"
  await owner(path,{mainDomain:url,businessName:url})
  const first=await owner("account")
  assert.equal(first.business.mainDomain,"yusr.ai")
  assert.equal(first.business.businessName,"Yusr.ai")
  assert.deepEqual(first.owned,[])
  await second(path,{mainDomain:"yusr.ai"},409)
  await db.run("UPDATE member_business_profiles SET main_domain=? WHERE member_id=?",["www.yusr.ai",first.member.id])
  await second(path,{mainDomain:"HTTP://YUSR.AI/"},409)
  await second(path,{mainDomain:"api.yusr.ai",businessName:"枫叶智能"})
  const {business}=await second("account")
  assert.equal(business.businessName,"枫叶智能")
  assert.equal(business.mainDomain,"api.yusr.ai")
})

test("商家资料拒绝嵌入账号、端口和错误地址，提示不含内部字段",async t=>{
  const {app}=await instance(t,"demo","merchant_bad_url")
  const seller=await member(app,"BirchTree")
  for(const mainDomain of ["https://user@site.example/","https://site.example:443/","ftp://site.example","-site.example"]){
    const result=await seller("account/merchant/open",{mainDomain},400)
    assert.equal(result.error,"请填写有效的主域名或官网地址，例如 example.com。")
  }
  assert.equal((await seller("account")).business.enabled,false)
})

test("后台登录、退出后前台仍可评价，切换前台账号不能代发草稿",async t=>{
  const {app}=await instance(t,"live","separate_login",{SAMPLE_CATALOG:"1"})
  const {request}=await browser(app)
  await request("account/register",{handle:"ReaderFirst",password:random()})
  const first=(await request("session")).memberId
  assert.equal(first,(await request("account")).member.id)
  const setup=await request("session/setup",login)
  assert.equal(setup.memberId,first)
  const state=await request("session/logout",{})
  assert.equal(state.loggedIn,false)
  assert.equal(state.memberId,first)
  await request("ops/dashboard",undefined,401)
  const review={service:"nexora",stars:4,body:"分组信息清楚。",expectedMember:first}
  await request("reviews",review)
  assert.equal((await request("account")).reviews[0].stars,4)
  await request("account/logout",{})
  assert.equal((await request("session")).memberId,null)
  await request("account/register",{handle:"ReaderSecond",password:random()})
  assert.notEqual((await request("session")).memberId,first)
  await request("reviews",review,409)
  assert.deepEqual((await request("account")).reviews,[])
})

function mockTrialProvider(t,token,alias){
  const calls=[]
  t.mock.method(dns,"lookup",async()=>({address:"93.184.216.34",family:4}))
  syncBuiltinESMExports()
  t.after(()=>{t.mock.restoreAll();syncBuiltinESMExports()})
  t.mock.method(https,"request",(options,receive)=>{
    assert.equal(options.servername,"api.lab.example")
    assert.equal(options.headers.Authorization,"Bearer "+token)
    const request=new EventEmitter()
    request.end=body=>{
      assert.equal(body.includes(token),false)
      assert.ok(options.path.startsWith("/v1"))
      calls.push(options.path)
      const stream=new EventEmitter()
      stream.statusCode=200
      stream.destroy=()=>{}
      queueMicrotask(()=>{
        receive(stream)
        stream.emit("data",Buffer.from("data: "+JSON.stringify({model:alias,choices:[{index:0,delta:{content:"live trial result"},finish_reason:null}]})+"\n\n"))
        stream.emit("data",Buffer.from("data: "+JSON.stringify({model:alias,choices:[{index:0,delta:{},finish_reason:"stop"}]})+"\n\n"))
        stream.emit("data",Buffer.from("data: [DONE]\n\n"))
        stream.emit("end")
      })
    }
    return request
  })
  return calls
}

test("收录与站长认证独立，站长可评价，共享设备和网络可独立评价，申诉调整计分仍保留原文",async t=>{
  const {app,db}=await instance(t,"demo","community")
  let dnsProof=""
  t.mock.method(dns,"resolveTxt",async()=>[[dnsProof]])
  syncBuiltinESMExports()
  t.after(()=>{t.mock.restoreAll();syncBuiltinESMExports()})
  const ops=await admin(app)
  const seller=await member(app,"Northwind")
  const reader=await member(app,"CloudWalker")
  const {request:guest}=await browser(app)
  const domain="subcloud.example"
  const detected=await seller("detect",{domain})
  assert.equal(detected.platform,"Sub2API")
  assert.deepEqual(detected.groups.map(g=>g.ratio),[.85,1.15])
  assert.ok(detected.groups[0].modelIds.includes("gpt"))
  assert.match(detected.logoId,/^[a-f0-9]{64}$/)
  const logo=await app.inject({url:"/api/v1/logo/"+detected.logoId})
  assert.equal(logo.headers["content-type"],"image/png")
  const {id}=await seller("applications",{domain,applicantRole:"owner",contactEmail:"owner@example.com",message:"请核实官网公开的倍率信息。"})
  await seller("applications",{domain:"bad-contact.example",contactEmail:"not-an-email"},400)
  const application=(await ops("ops/dashboard")).applications.find(row=>row.id===id)
  assert.equal(application.applicantRole,"owner")
  assert.equal(application.contactEmail,"owner@example.com")
  assert.equal(application.message,"请核实官网公开的倍率信息。")
  const guestApplication=await guest("applications",{domain:"guest-recommend.example",applicantRole:"user",message:"游客推荐测试站。"})
  const guestRecord=(await ops("ops/dashboard")).applications.find(row=>row.id===guestApplication.id)
  assert.equal(guestRecord.submittedBy,undefined)
  assert.equal(guestRecord.applicantRole,"user")
  assert.equal((await guest("account")).member,null)
  assert.equal((await seller("account")).listings[0].id,id)
  assert.equal((await reader("account")).listings.length,0)
  const {service:site}=await ops("ops/review",{id,approved:true,note:"核对通过"})
  const service=site.id
  assert.equal(site.contactEmail,undefined)
  assert.equal(site.message,undefined)
  assert.deepEqual((await seller("account")).owned,[])
  assert.equal((await seller("account")).listings[0].service,service)
  assert.equal((await seller("account")).messages.filter(m=>m.href==="account/listings?listing="+id).length,1)
  const impostorUser=await member(app,"ImpostorClaim")
  await seller("account/claims",{service},403)
  await seller("account/merchant/open",{mainDomain:domain,businessName:"Northwind"})
  await impostorUser("account/merchant/open",{mainDomain:"unrelated.example",businessName:"Example"})
  const impostorRequest=await impostorUser("account/claims",{service})
  const impostor=(await impostorUser("account")).claims.find(row=>row.id===impostorRequest.id)
  await impostorUser("account/check-domain",{id:impostor.id,method:"dns"},409)
  await ops("ops/claims",{id:impostor.id,approved:true,note:""},409)
  const claimRequest=await seller("account/claims",{service})
  const claim=(await seller("account")).claims.find(row=>row.id===claimRequest.id)
  await impostorUser("account/check-domain",{id:claim.id,method:"dns"},403)
  dnsProof=claim.proof
  await seller("account/check-domain",{id:claim.id,method:"dns"})
  await ops("ops/claims",{id:claim.id,approved:true,note:"已确认"},409)
  assert.equal((await seller("account")).messages.filter(m=>m.href==="account/merchant?site="+service).length,1)
  assert.deepEqual((await seller("account")).owned,[service])
  await impostorUser("account/claims",{service},409)
  const signature="提供模型接入与开发支持"
  await seller("account/profile",{...defaultProfile,nickname:"Harbor Operator",signature})
  const review={service,stars:2,body:"遇到中断，请核对记录。"}
  await guest("reviews",review,401)
  const merchantEnvironment="c".repeat(64)
  const catalog=(await guest("catalog")).services
  const otherService=catalog.find(item=>item.id!==service).id
  const unrelatedService=catalog.find(item=>item.id!==service&&item.id!==otherService).id
  const setTopics=async(id,topics)=>{
    const [row]=await db.rows("SELECT profile FROM services WHERE service_id=?",[id])
    const profile=JSON.parse(row.profile)
    profile.topics=topics
    await db.run("UPDATE services SET profile=? WHERE service_id=?",[JSON.stringify(profile),id])
  }
  await setTopics(service,["编程开发"])
  await setTopics(otherService,["编程开发"])
  await setTopics(unrelatedService,["国产模型"])
  const merchantReview=await seller("reviews",{...review,service:otherService,environment:merchantEnvironment},200,{"x-forwarded-for":"203.0.113.11"})
  const published=(await guest("reviews/"+otherService)).find(r=>r.id===merchantReview.id)
  assert.equal(published.card.peer,true)
  assert.equal(published.card.webmaster,undefined)
  assert.equal(published.card.sites,undefined)
  assert.equal(published.card.signature,undefined)
  assert.equal(JSON.stringify(published).includes(domain),false)
  const reply=await seller("account/review-reply",{review:merchantReview.id,version:merchantReview.updatedAt,body:"补充其他渠道的使用情况。"})
  assert.equal(reply.reply.card.peer,true)
  assert.equal(reply.reply.card.sites,undefined)
  assert.deepEqual((await guest("reviews/"+otherService)).find(r=>r.id===merchantReview.id).replies[0],reply.reply)
  assert.equal(published.card.nickname,"Harbor Operator")
  const unrelatedReview=await seller("reviews",{...review,service:unrelatedService,body:"独立站点的兼容接入情况。"},200,{"x-forwarded-for":"203.0.113.14"})
  const unrelated=(await guest("reviews/"+unrelatedService)).find(r=>r.id===unrelatedReview.id)
  assert.equal(unrelated.card.peer,undefined)
  assert.equal(unrelated.card.signature,signature)
  for(const payload of [{service,stars:5},{service,body:"正文"},{...review,stars:6},{...review,body:" \u200b "}]){
    await reader("reviews",payload,400)
  }
  const environment="a".repeat(64)
  const version=await reader("reviews",{...review,stars:4,environment},200,{"x-forwarded-for":"203.0.113.12"})
  const notice="site/"+service+"?section=reviews&review="+version.id
  assert.equal((await seller("account")).messages.filter(m=>m.href===notice).length,1)
  assert.ok(!(await reader("account")).messages.some(m=>m.href===notice))
  const base="reviews/"+service
  assert.deepEqual((await guest(base)).map(r=>[r.stars,r.body,r.stage]),[[4,review.body,"approved"]])
  assert.match((await guest(base))[0].author,/^Max_(?=[A-Z0-9]*[A-Z])(?=[A-Z0-9]*\d)[A-Z0-9]{5}$/)
  assert.deepEqual(await guest(base+"?size=1&page=2"),[])
  assert.equal((await guest("directory-stats"))[service].rating,4)
  const heat=async()=>(await guest("directory-stats"))[service]?.heat??0
  assert.equal(await heat(),10)
  const linked=await member(app,"LinkedDevice")
  const independent=await linked("reviews",{service:otherService,stars:4,body:"另一账号尝试评价",environment:merchantEnvironment},200,{"x-forwarded-for":"203.0.113.13"})
  const duplicate=await member(app,"ReviewDuplicate")
  const shared=await duplicate("reviews",{service:otherService,stars:4,body:"重复网络环境评价",environment:"b".repeat(64)},200,{"x-forwarded-for":"203.0.113.12"})
  const publishedReviews=await guest("reviews/"+otherService)
  for(const [id,account] of [[independent.id,linked],[shared.id,duplicate]]){
    const entry=publishedReviews.find(item=>item.id===id)
    assert.equal(entry.card.id,(await account("account")).profile.id)
    assert.equal(entry.card.webmaster,undefined)
  }
  assert.equal(publishedReviews.find(row=>row.id===merchantReview.id).body,review.body)
  await reader("reviews",{...review,review:version.id,version:version.updatedAt,body:"试图覆盖原评价。",stars:5,environment},409,{"x-forwarded-for":"203.0.113.12"})
  assert.equal((await guest(base))[0].body,review.body)
  assert.equal((await guest("directory-stats"))[service].rating,4)
  assert.equal(await heat(),10)
  assert.equal((await reader("account")).business.enabled,false)
  await reader("account/merchant/open",{mainDomain:"reader.example",businessName:"Reader Lab"})
  assert.equal((await reader("account")).business.enabled,true)
  assert.equal((await reader("account")).reviews[0].stage,"approved")
  assert.equal(await heat(),10)
  await reader("reviews",{service:otherService,stars:5,body:"站点服务稳定可靠"},200,{"x-forwarded-for":"203.0.113.30"})
  const complaint={review:version.id,version:version.updatedAt,issue:"申诉",handling:"处理过程",usageLog:"脱敏日志"}
  await seller("account/appeals",{...complaint,version:version.updatedAt-1},409)
  await seller("account/appeals",{...complaint,version:version.updatedAt,expectedMember:(await reader("account")).member.id},409)
  const {id:appeal}=await seller("account/appeals",{...complaint,version:version.updatedAt,expectedMember:(await seller("account")).member.id})
  await impostorUser("account/appeals/"+appeal,undefined,404)
  assert.equal((await seller("account/appeals")).submitted[0].id,appeal)
  assert.equal((await reader("account/appeals")).received[0].id,appeal)
  const detail=await seller("account/appeals/"+appeal)
  assert.doesNotMatch(JSON.stringify(detail),/Northwind|CloudWalker/)
  await seller("account/review-reply",{review:version.id,version:version.updatedAt,body:"我们已完成核对。"})
  await ops("ops/appeals",{id:appeal,upheld:true,action:"reduced",decision:"根据双方记录降低计分权重。"})
  const decisions=(await seller("account")).messages.filter(m=>m.href==="account/merchant?appeal="+appeal)
  assert.equal(decisions.length,1)
  assert.equal((await reader("account")).messages.filter(m=>m.href==="account/reviews?appeal="+appeal).length,2)
  assert.ok(!JSON.stringify(decisions).includes(complaint.usageLog))
  const siteCard=(await guest(base))[0].replies[0].card
  assert.equal(siteCard.webmaster,"verified")
  assert.deepEqual(siteCard.sites.map(site=>site.domain),[domain])
  assert.equal(siteCard.peer,undefined)
  assert.equal(siteCard.signature,signature)
  assert.equal((await guest(base))[0].action,"reduced")
  assert.equal(await heat(),5)
  await ops("ops/review-weight",{review:version.id,version:version.updatedAt,action:"excluded",note:"复核完成，排除星级。"})
  const [kept]=await guest(base)
  assert.deepEqual([kept.action,kept.stars,kept.body],["excluded",4,review.body])
  assert.equal((await guest("directory-stats"))[service].rating,null)
  assert.equal((await guest("directory-stats"))[service].reviews,1)
  assert.equal(await heat(),0)
  const deviceA=await browser(app),deviceB=await browser(app)
  await deviceA.request("account/register",{handle:"DeviceReviewA",password:random()},200,{"x-forwarded-for":"198.51.100.230"})
  await deviceA.request("session")
  await deviceB.request("account/register",{handle:"DeviceReviewB",password:random()},200,{"x-forwarded-for":"198.51.100.231"})
  await deviceB.request("session")
  const device=deviceA.cookieValue("rs_device")
  assert.ok(device)
  deviceB.setCookie("rs_device",device)
  await deviceA.request("reviews",{service:otherService,stars:5,body:"同设备第一账号评价",environment:"d".repeat(64)},200,{"x-forwarded-for":"203.0.113.40"})
  const second=await deviceB.request("reviews",{service:"cloudpier",stars:4,body:"同设备另一账号评价",environment:"e".repeat(64)},200,{"x-forwarded-for":"203.0.113.41"})
  assert.equal((await deviceB.request("account")).reviews[0].id,second.id)
  assert.ok(!(await deviceA.request("account")).reviews.some(row=>row.id===second.id))
  await ops("ops/messages",{kind:"announcement",title:"系统维护安排",body:"周日凌晨维护，检测任务可能延迟。"})
  await ops("ops/messages",{kind:"direct",memberHandle:"CloudWalker",title:"申请已更新",body:"请查看你的收录申请记录。"})
  assert.equal((await guest("announcements"))[0].title,"系统维护安排")
  assert.ok((await reader("account")).messages.some(item=>item.title==="申请已更新"&&item.kind==="direct"))
  const inbox=(await reader("account")).messages.find(item=>item.title==="系统维护安排")
  assert.equal(inbox.read,false)
  await reader("account/messages/read",{id:inbox.id})
  assert.equal((await reader("account")).messages.find(item=>item.id===inbox.id).read,true)
  await ops("ops/service",{...editable(site),domain:"updated.example"})
  assert.deepEqual((await seller("account")).owned,[])
  await seller("account/offers",{service,total:1,title:"新活动",details:"用户福利",kind:"voucher",consent:true},403)
})

test("用户收款未配置时拒绝伪到账，商家预算、加密卡密和真实试用均按限额核算",async t=>{
  const {app,db,env}=await instance(t,"demo","benefits")
  let dnsProof=""
  t.mock.method(dns,"resolveTxt",async()=>[[dnsProof]])
  syncBuiltinESMExports()
  t.after(()=>{t.mock.restoreAll();syncBuiltinESMExports()})
  const ops=await admin(app)
  const seller=await member(app,"SellerAccount")
  const user=await member(app,"VisitorAccount")
  const stranger=await member(app,"SecondUser")
  const {id}=await seller("applications",{domain:"offer.example"})
  const {service:reviewed}=await ops("ops/review",{id,approved:true,note:""})
  const service=reviewed.id
  const site=await ops("ops/service",{...editable(reviewed),access:"https://api.lab.example/v1"})
  await seller("account/merchant/open",{mainDomain:site.domain,businessName:"SellerAccount"})
  const claimRequest=await seller("account/claims",{service})
  const claim=(await seller("account")).claims.find(row=>row.id===claimRequest.id)
  dnsProof=claim.proof
  await seller("account/check-domain",{id:claim.id,method:"dns"})
  assert.deepEqual((await seller("account")).owned,[service])
  const wallet=async request=>(await request("account")).member
  const signed=await seller("account/checkin",{})
  assert.equal(signed.earned,10)
  await seller("account/checkin",{},409)
  await seller("account/orders",{cents:1.2},400)
  await seller("account/orders",{cents:1000},503)
  await seller("account/settle-demo",{order:random(),cents:1000},404)
  assert.equal((await seller("account")).orders.length,0)
  await ledger(db,(await seller("account")).member.id,"QA test balance",0,1000)
  assert.equal((await wallet(seller)).credit,1000)
  await seller("account/convert",{units:1})
  assert.equal((await wallet(seller)).points,110)
  const common={service,total:2,title:"限量测试",details:"每位账号限用一次",consent:true}
  const approve=async offer=>ops("ops/offer-review",{id:offer.id,approved:true,note:"通过"})
  // v39 reserved a wallet balance. Existing offers still redeem and refund after the upgrade.
  const sellerId=(await wallet(seller)).id
  const legacyCredit=async amount=>{
    const id=randomUUID(),now=Date.now()
    await db.transaction(async tx=>{
      await ledger(tx,sellerId,"预留赠送额度",0,-amount*common.total,"fund-"+id)
      await tx.run("INSERT INTO offers(offer_id,member_id,service_id,kind,title,details,total,remaining,stage,created_at,updated_at,scope,ciphertext,note) VALUES(?,?,?,'credit',?,?,?,?,'pending',?,?,?,NULL,'')",
        [id,sellerId,service,common.title,common.details,common.total,common.total,now,now,JSON.stringify({amount})])
    })
    return {id}
  }
  await seller("account/offers",{...common,kind:"credit",amount:350},400)
  const credit=await legacyCredit(350)
  const voucher=await seller("account/offers",{...common,kind:"voucher",cards:["VOUCHER-A","VOUCHER-B"]})
  const targetGroup=site.groups[0]
  const targetModel=(await seller("catalog")).models.find(m=>m.id===targetGroup.modelIds[0])
  const token=random()
  const calls=mockTrialProvider(t,token,targetModel.alias)
  await seller("account/offers",{...common,kind:"trial",model:targetModel.id,group:targetGroup.id,calls:1},400)
  // Existing single-use trials have no pass or call limit in the encrypted v39 scope.
  const trial={id:randomUUID()}
  const scope=JSON.stringify({base:site.access,group:targetGroup.id,model:targetModel.id,alias:targetModel.alias,protocol:targetGroup.protocol})
  const iv=randomBytes(12)
  const cipher=createCipheriv("aes-256-gcm",Buffer.from(env.OFFER_KEY,"hex"),iv)
  cipher.setAAD(Buffer.from("trial/"+trial.id+"/"+sellerId+"/"+scope))
  const ciphertext=Buffer.concat([cipher.update(token),cipher.final()])
  await db.run("INSERT INTO offers(offer_id,member_id,service_id,kind,title,details,total,remaining,stage,created_at,updated_at,scope,ciphertext,note) VALUES(?,?,?,'trial',?,?,?,?,'pending',?,?,?,?,'')",
    [trial.id,sellerId,service,common.title,common.details,common.total,common.total,Date.now(),Date.now(),scope,Buffer.concat([iv,cipher.getAuthTag(),ciphertext]).toString("base64url")])
  assert.equal((await wallet(seller)).credit,200)
  assert.deepEqual(await user("offers?service="+service),[])
  await user("account/redeem",credit,409)
  for(const item of [credit,voucher,trial])await approve(item)
  assert.equal((await seller("account")).messageSummary.unread.publish,3)
  assert.equal((await user("offers?service="+service)).length,3)
  await seller("account/redeem",credit,403)
  await user("account/redeem",credit)
  await user("account/redeem",credit,409)
  assert.equal((await wallet(user)).credit,350)
  await seller("account/withdraw",credit)
  assert.equal((await wallet(seller)).credit,550)
  await stranger("account/redeem",credit,409)
  await user("account/redeem",voucher)
  const {code}=await user("account/voucher",voucher)
  assert.ok(["VOUCHER-A","VOUCHER-B"].includes(code))
  await stranger("account/voucher",voucher,404)
  assert.ok(!JSON.stringify(await ops("ops/dashboard")).includes(code))
  const ask={...trial,prompt:"给出一条建议",confirmed:true}
  await user("account/redeem",trial,400)
  assert.equal((await user("account/trial",ask)).text,"live trial result")
  assert.equal(calls.length,1)
  await user("account/trial",ask,409)
  const pending=await legacyCredit(125)
  assert.equal((await wallet(seller)).credit,300)
  await ops("ops/offer-review",{...pending,approved:false,note:"退回修改"})
  const activityMessages=(await seller("account")).messages.filter(m=>m.section==="publish")
  assert.equal(activityMessages.length,4)
  assert.ok(activityMessages.some(m=>m.href==="account/publish?offer="+pending.id))
  assert.ok(!JSON.stringify(activityMessages).includes(token))
  assert.equal((await wallet(seller)).credit,550)
  await ops("ops/claims",{id:claim.id,approved:false,note:"已撤销归属"})
  assert.equal((await stranger("offers?service="+service)).length,0)
  assert.equal((await user("account/voucher",voucher)).code,code)
  assert.deepEqual((await user("account")).usage.map(o=>o.kind).sort(),["credit","trial","voucher"])
  for(const row of await db.rows("SELECT * FROM offers"))assert.equal(JSON.stringify(row).includes(token),false)
})

test("北京时间每天按同 IP、同环境或同设备去重，详情和官网分项独立，每站每天只累加一次热度",async t=>{
  const {app,db}=await instance(t,"demo","visits")
  const ops=await admin(app)
  const a=(await browser(app)).request,b=(await browser(app)).request
  const service="cloudpier"
  const initial=(await a("directory-stats"))[service]?.heat??0
  const day=dateOf(Date.now())
  const visit={service,environment:"a".repeat(64)}
  const added=await Promise.all([a("visits",visit),b("visits",{service,environment:"b".repeat(64)})])
  assert.equal(added.reduce((n,d)=>n+d.addedHeat,0),50)
  assert.equal((await a("visits",{...visit,action:"outbound"})).addedHeat,0)
  assert.equal((await a("directory-stats"))[service].heat,initial+50)
  await a("ops/traffic?from="+day+"&to="+day,undefined,401)
  const result=await ops("ops/traffic?from="+day+"&to="+day)
  assert.equal(result.visitors,1)
  assert.deepEqual(result.services.find(s=>s.service===service),{service,details:1,outbound:1,heat:50})
  await ops("ops/traffic?from=2026-02-30&to=2026-03-02",undefined,400)
  const scope=countScopes("view","a")
  const add=(day,keys)=>db.transaction(tx=>recordVisitor(tx,db.driver,day,scope,keys.map(v=>v.repeat(64))))
  await add("2024-01-01",["a","b","c"])
  await add("2024-01-01",["d","b","e"])
  await add("2024-01-01",["f","1","e"])
  await add("2024-01-01",["2","3","4"])
  await add("2024-01-02",["2","3","4"])
  const span=await traffic(db,"2024-01-01","2024-01-03")
  assert.deepEqual(span.days.map(s=>s.visitors),[2,1,0])
  assert.equal(span.visitors,3)
  assert.equal(span.heat,150)
})

test("收录后从零开始，仅计算实际访问，跨月按上月余额扣减且不重复结算",async t=>{
  const {app,db}=await instance(t,"live","monthly_heat")
  const ops=await admin(app)
  const service=await ops("ops/service",{
    id:"heat-check",revision:0,active:true,name:"热度验证站",domain:"heat-check.example",color:"#4771c6",area:"未提供",registration:"官网注册",
    summary:"热度基线测试",intro:"热度基线测试站点",notice:"暂无公告。",topics:["综合接入"],access:"https://api.heat-check.example/v1",
    groups:[{id:"g1",name:"通用",ratio:1,protocol:"openai",modelIds:["gpt"],use:"测试",concurrency:null,rpm:null}]
  })
  const initial=Date.UTC(2026,10,1)
  assert.equal((await directoryStats(db,initial+14*86400000))[service.id]?.heat??0,0)
  const key="heat:"+service.id
  const heat=async now=>(await directoryStats(db,now))[service.id]?.heat??0
  await db.run("INSERT INTO visit_counts(day_label,scope_id,visitors) VALUES(?,?,?)",["2026-11-30",key,200])
  assert.equal(await heat(Date.UTC(2026,10,30,15,59,59)),10000)
  assert.equal(await heat(Date.UTC(2026,10,30,16)),9000)
  assert.equal(await heat(Date.UTC(2026,11,25)),9000)
  await db.run("INSERT INTO visit_counts(day_label,scope_id,visitors) VALUES(?,?,?)",["2026-12-30",key,1820])
  assert.equal(await heat(Date.UTC(2026,11,31,15)),100000)
  assert.equal(await heat(Date.UTC(2026,11,31,16)),90000)
  assert.equal(await heat(Date.UTC(2027,1,1)),89000)
  assert.equal(await heat(Date.UTC(2027,1,1)),89000)
})

test("正式支付仅接受签名、金额和订单一致的到账通知，重复回调幂等",async t=>{
  const key=random()
  const {app}=await instance(t,"live","payment",{PAYMENT_SECRET:key,PAYMENT_URL:"https://checkout.example/pay",PUBLIC_ORIGIN:"https://app.example",TRUST_PROXY:"1"})
  const {request}=await browser(app)
  await request("account/register",{handle:"PayUser",password:random()})
  await request("session")
  const order=await request("account/orders",{cents:1234})
  assert.equal(new URL(order.checkout).origin,"https://checkout.example")
  const body={order:order.id,cents:1234,reference:"payment1",status:"paid",timestamp:Date.now()}
  const signed=payload=>({"x-payment-signature":createHmac("sha256",key).update(["notify",payload.order,payload.cents,payload.reference,payload.status,payload.timestamp].join("\n")).digest("hex")})
  await request("payments/notify",body,401)
  const wrong={...body,cents:100}
  await request("payments/notify",wrong,400,signed(wrong))
  const notify=()=>request("payments/notify",body,200,signed(body))
  assert.deepEqual(await Promise.all([notify(),notify()]),[{paid:true},{paid:true}])
  assert.deepEqual(await notify(),{paid:true})
  const other={...body,reference:"different-payment"}
  await request("payments/notify",other,409,signed(other))
  const result=await request("account")
  assert.equal(result.member.credit,1234)
  assert.deepEqual(result.ledger.map(item=>item.credit),[1234])
})
