import assert from "node:assert/strict"
import test from "node:test"
import {reportOutcome} from "../src/report-rating.ts"
import {instance,browser,admin} from "./support.mjs"
import {saveService} from "../server/repository.ts"

const path="verification/public-reports"
const visible={id:"live",name:"标准分组",protocol:"openai",ratio:1,use:"API",modelIds:["gpt"],rpm:null,concurrency:null}
const site={id:"p-listing",revision:0,active:true,name:"公开服务商",domain:"listing.example",access:"https://listing.example",area:"未提供",registration:"邮件",color:"#112233",notice:"测试",summary:"公开报告",intro:"供测试使用",topics:["综合接入"],
  groups:[visible,{...visible,id:"secret",name:"内部测试",hidden:true}]}

test("用户实测按页返回公开摘要，未收录名称可查，撤回、过期、隐藏分组和私密字段不可见",async t=>{
  const {app,db}=await instance(t,"live","public_reports")
  const {request}=await browser(app)
  const now=Date.now()-1000
  await db.transaction(async tx=>{
    await saveService(tx,site,"QA")
    async function insert(id,patch={},options={}){
      const brief={id,model:"gpt",kind:"full",service:"自定义接口",group:"",verdict:"consistent",score:87,ability:91,suite:"v4",custom:true,origin:"user",modelAlias:"gpt-5.2",testedAt:now,internal:"sensitive-data",...patch}
      await tx.run("INSERT INTO private_runs(run_id,viewer_hash,model_id,tested_at,brief,report) VALUES(?,?,?,?,?,?)",[id,"private-viewer",brief.model,now,JSON.stringify(brief),'{"token":"private-api-token"}'])
      await tx.run("INSERT INTO run_visibility(run_id,is_shared,service_id,bound_domain,expires_at) VALUES(?,?,?,?,?)",[id,options.share??1,options.link?site.id:null,options.link?(options.domain??site.domain):null,options.expires??0])
    }
    for(let i=0;i<105;i++)await insert("report-"+String(i).padStart(3,"0"),{providerName:"站点 "+i})
    await insert("custom",{providerName:"Aurora 10%_!",domain:"aurora.example",model:"",modelAlias:"Claude-Custom-6",verdict:"review",group:"secret"})
    await insert("visible",{group:"live"},{link:true})
    await insert("hidden",{group:"secret"},{link:true})
    await insert("changed",{group:"live",providerName:"Old domain"},{link:true,domain:"retired.example"})
    await insert("sample",{origin:"demo"})
    await insert("unshared",{providerName:"private-api-token"},{share:0})
    await insert("expired",{providerName:"expired"},{expires:now})
    await insert("unsafe",{providerName:"https://private.example/opaque?token=private-api-token",domain:"https://private.example/v1",modelAlias:"sk-abcdefghijk"})
  })
  const first=await request(path+"?size=100")
  const last=await request(path+"?size=100&page=2")
  assert.deepEqual([first.total,first.pages,first.rows.length,last.rows.length],[109,2,100,9])
  assert.deepEqual((await request(path+"?size=100&page=999")).rows,last.rows)
  const rows=[...first.rows,...last.rows]
  assert.equal(new Set(rows.map(r=>r.id)).size,109)
  assert.deepEqual(rows.map(r=>r.id),rows.map(r=>r.id).sort().reverse())
  const byId=id=>rows.find(row=>row.id===id)
  assert.equal(byId("custom").modelAlias,"Claude-Custom-6")
  assert.equal(byId("custom").providerName,"Aurora 10%_!")
  assert.equal(byId("custom").group,"")
  assert.equal(byId("hidden").group,"")
  assert.equal(byId("visible").group,"live")
  assert.equal(byId("visible").service,site.id)
  assert.equal(byId("changed"),undefined)
  assert.equal(byId("sample"),undefined)
  assert.equal(byId("unsafe").providerName,undefined)
  assert.equal(byId("unsafe").domain,undefined)
  assert.equal(byId("unsafe").modelAlias,undefined)
  assert.doesNotMatch(JSON.stringify(rows),/sensitive-data|private-viewer|private-api-token|retired.example|Old domain|内部测试|expired|unshared/)
  for(const term of ["aurora","10%_!","claude-custom","aurora.example"]){
    const match=await request(path+"?q="+encodeURIComponent(term)+"&verdict=review")
    assert.deepEqual(match.rows.map(row=>row.id),["custom"])
  }
  assert.equal((await request(path+"?q="+encodeURIComponent("公开服务商"))).total,2)
  assert.equal((await request(path+"?q=GPT-5.2")).total,108)
  for(const term of ["private.example","opaque","abcdefghijk","private-api-token","Old domain","sensitive-data"]){
    assert.equal((await request(path+"?q="+encodeURIComponent(term))).total,0)
  }
  const final=await request(path+"?size=10&page=20&q="+encodeURIComponent("站点"))
  assert.deepEqual([final.page,final.total,final.rows.length],[11,105,5])
  assert.deepEqual(final.rows.map(row=>row.id),["report-004","report-003","report-002","report-001","report-000"])
  for(const bad of ["source=ops","size=101","page=0","verdict=bad","token=secret"])await request(path+"?"+bad,undefined,400)
})
test("同一时刻的跨批搜索在过滤旧的不公开名称后仍能准确翻页",async t=>{
  const {app,db}=await instance(t,"live","public_report_search")
  const {request}=await browser(app)
  const now=Date.now()-1000
  await db.transaction(async tx=>{
    for(let i=0;i<505;i++){
      const id="entry-"+String(i).padStart(3,"0")
      const providerName=i===4?"https://aurora.example/key":"Aurora"
      const brief=JSON.stringify({kind:"full",origin:"user",verdict:"consistent",providerName})
      await tx.run("INSERT INTO private_runs(run_id,viewer_hash,model_id,tested_at,brief,report) VALUES(?,?,?,?,?,?)",[id,"viewer","gpt",now,brief,"{}"])
      await tx.run("INSERT INTO run_visibility(run_id,is_shared,expires_at) VALUES(?,1,0)",[id])
    }
  })
  const last=await request(path+"?size=100&page=6&q=aurora")
  assert.deepEqual([last.page,last.pages,last.total],[6,6,504])
  assert.deepEqual(last.rows.map(row=>row.id),["entry-003","entry-002","entry-001","entry-000"])
})
test("平台结果包含旧的公开历史，排除未发布、已停用线路、个人记录、隐藏组和无效目标",async t=>{
  const {app,db}=await instance(t,"live","public_platform")
  const {request}=await browser(app)
  const now=Date.now()-1000,old=now-60*86400000
  await db.transaction(async tx=>{
    await saveService(tx,site,"QA")
    async function insert(id,{group="live",model="gpt",line="main",time=old,published=1,origin="collector",verdict="consistent"}={}){
      await tx.run("INSERT INTO model_checks(run_id,service_id,group_id,model_id,line_id,tested_at,is_published,origin,evidence) VALUES(?,?,?,?,?,?,?,?,?)",[id,site.id,group,model,line,time,published,origin,'{"secret":"private-evidence"}'])
      await tx.run("INSERT INTO report_scores(run_id,suite_num,version_label,verdict,score,ability,assessment) VALUES(?,?,?,?,?,?,?)",[id,1,"Public suite",verdict,88,91,'{"secret":"private-assessment"}'])
    }
    for(let i=0;i<101;i++)await insert("platform-"+String(i).padStart(3,"0"))
    await insert("latest",{time:now,origin:"supplier",verdict:"conflict"})
    await insert("demo",{origin:"demo"})
    await insert("hidden",{group:"secret"})
    await insert("private",{origin:"user"})
    await insert("unpublished",{published:0})
    await insert("revoked",{time:old-2000})
    await insert("disabled",{line:"archived"})
    await insert("removed",{model:"sonnet"})
    await insert("personal")
    await tx.run("INSERT INTO user_checks(run_id,viewer_hash) VALUES('personal','private-viewer')")
    await tx.run("INSERT INTO target_history(service_id,group_id,model_id,valid_from) VALUES(?,?,?,?)",[site.id,"live","gpt",old-1000])
  })
  const source=path+"?source=platform"
  const first=await request(source+"&size=100")
  const last=await request(source+"&size=100&page=2")
  assert.deepEqual([first.total,first.rows.length,last.rows.length],[102,100,2])
  assert.deepEqual(last.rows.map(row=>row.id),["platform-001","platform-000"])
  assert.equal(first.rows[0].id,"latest")
  assert.equal((await request(source+"&verdict=conflict")).total,1)
  assert.equal((await request(source+"&q=public%20suite")).total,102)
  assert.equal((await request(source+"&q="+encodeURIComponent("内部测试"))).total,0)
  assert.equal((await request(source+"&q="+encodeURIComponent("标准分组"))).total,102)
  assert.equal((await request(source+"&q=GPT-5.2")).total,102)
  assert.equal((await request(path)).total,0)
  assert.doesNotMatch(JSON.stringify(first),/private-viewer|private-evidence|private-assessment|secret/)
  await db.run("UPDATE services SET active=0 WHERE service_id=?",[site.id])
  assert.equal((await request(source)).total,0)
})

test("型号存疑和快测在列表、公开筛选与运营筛选中一致，保留原始判定和证据",async t=>{
  const {app,db}=await instance(t,"live","report_outcomes")
  const {request}=await browser(app)
  const ops=await admin(app)
  const now=Date.now()-2000
  const cases=[
    ["low",{},"questionable"],
    ["zero",{targetWeight:0},"questionable"],
    ["boundary",{targetWeight:.5},"questionable"],
    ["normal",{targetWeight:.501},"insufficient"],
    ["few",{usedSamples:2},"insufficient"],
    ["higher-minimum",{usedSamples:3,minimumSamples:4},"insufficient"],
    ["missing",{claimedReferences:[]},"insufficient"],
    ["null",{targetWeight:null},"insufficient"],
    ["replay",{replay:["fp_cyclic_wrap"]},"review"],
    ["partial",{},"insufficient"],
    ["ability",{},"insufficient"],
    ["quick",{},"quick"],
    ["quick-evidence",{},"quick"],
    ["conflict",{},"conflict"]
  ]
  await db.transaction(async tx=>{
    await saveService(tx,site,"QA")
    for(const [index,[key,patch,expected]] of cases.entries()){
      const kind=key==="quick"?"quick":"full"
      const verdict=key==="conflict"?"conflict":key==="replay"?"review":"insufficient"
      const id="user-"+key,testedAt=now-index
      const numeric={usedSamples:9,minimumSamples:3,targetWeight:.00004516,claimedReferences:["test-model"],...patch}
      const evidence={kind:key==="quick-evidence"?"quick":kind,numeric,partial:key==="partial"?"deadline":undefined,reference:["do-not-leak"]}
      const details={abilityOnly:key==="ability"||kind==="quick"}
      const brief={id,service:"自定义接口",group:"",model:"gpt",origin:"user",testedAt,verdict,kind,score:33,ability:60,suite:"v4"}
      assert.equal(reportOutcome({...brief,evidence,details}),expected,key)
      await tx.run("INSERT INTO private_runs(run_id,viewer_hash,model_id,tested_at,brief,report) VALUES(?,?,?,?,?,?)",[id,"test-viewer","gpt",testedAt,JSON.stringify(brief),JSON.stringify({...brief,evidence,details})])
      await tx.run("INSERT INTO run_visibility(run_id,is_shared,expires_at) VALUES(?,1,0)",[id])
      const platform="platform-"+key
      await tx.run("INSERT INTO model_checks(run_id,service_id,group_id,model_id,line_id,tested_at,is_published,origin,evidence) VALUES(?,?,?,?,?,?,?,?,?)",[platform,site.id,"live","gpt","main",testedAt,1,"supplier",JSON.stringify(evidence)])
      await tx.run("INSERT INTO report_scores(run_id,suite_num,version_label,verdict,score,ability,assessment) VALUES(?,?,?,?,?,?,?)",[platform,1,"v4",verdict,33,60,JSON.stringify(details)])
    }
  })
  for(const source of ["personal","platform"]){
    const base=path+"?source="+source+"&size=10"
    const data=await request(base)
    const next=await request(base+"&page=2")
    const rows=[...data.rows,...next.rows]
    assert.deepEqual(rows.map(row=>row.outcome??row.verdict),cases.map(x=>x[2]))
    assert.equal(rows[0].verdict,"insufficient")
    assert.equal(rows[0].score,33)
    assert.doesNotMatch(JSON.stringify(rows),/do-not-leak|targetWeight|claimedReferences|test-viewer/)
    for(const verdict of ["quick","questionable","insufficient","review","conflict"]){
      const filtered=await request(base+"&verdict="+verdict)
      assert.equal(filtered.total,cases.filter(x=>x[2]===verdict).length)
      assert.ok(filtered.rows.every(row=>reportOutcome(row)===verdict))
      if(verdict==="quick")assert.equal(filtered.rows[0].scoreKind,"ability")
    }
  }
  const result=await ops("ops/checks?verdict=questionable")
  assert.equal(result.total,2*cases.filter(x=>x[2]==="questionable").length)
  assert.ok(result.rows.every(r=>r.outcome==="questionable"&&r.verdict==="insufficient"))
  const shared=await request("verification/shared")
  assert.equal(shared.find(r=>r.id==="user-low").outcome,"questionable")
  const [saved]=await db.rows("SELECT brief FROM private_runs WHERE run_id='user-low'")
  assert.equal(JSON.parse(saved.brief).outcome,undefined)
})
