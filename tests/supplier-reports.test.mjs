import test from "node:test"
import assert from "node:assert/strict"
import {browser,instance,member} from "./support.mjs"
import {saveService} from "../server/repository.ts"

const group={id:"standard",name:"标准分组",protocol:"openai",ratio:1,use:"API",modelIds:["gpt"],rpm:null,concurrency:null}
const site={id:"example-site",revision:0,active:true,name:"示例服务商",domain:"provider.example",access:"https://api.provider.example",
  area:"未提供",registration:"邮件",color:"#112233",notice:"测试",summary:"公开报告",intro:"供测试使用",topics:["综合接入"],
  groups:[group,{...group,id:"pro",name:"高阶分组",modelIds:["sonnet"]},{...group,id:"hidden",name:"内部测试",hidden:true}]}
const other={...site,id:"another-site",domain:"other.example",access:"https://api.other.example"}
const reports="verification/public-reports?source=supplier&service="+site.id+"&size=10"

async function check(tx,id,time,{target=site,groupId="standard",model="gpt",line="main",published=1,origin="supplier"}={}){
  await tx.run("INSERT INTO model_checks(run_id,service_id,group_id,model_id,line_id,tested_at,is_published,origin,evidence) VALUES(?,?,?,?,?,?,?,?,?)",
    [id,target.id,groupId,model,line,time,published,origin,'{"secret":"private-evidence"}'])
  await tx.run("INSERT INTO report_scores(run_id,suite_num,version_label,verdict,score,ability,assessment) VALUES(?,?,?,?,?,?,?)",
    [id,1,"Suite","consistent",88,91,'{"secret":"private-assessment"}'])
}

async function grant(tx,id,time,{target=site,source="supplier",groupId="standard",model="gpt",alias="gpt-5.2",line="main",protocol="openai",
  url=target.access,suite=1,created=time-100,agreed=created,revoked=null}={}){
  const key="grant-"+id
  await tx.run("INSERT INTO supplier_consent(grant_id,expires_at,service_id,group_id,model_id,line_id,base_url,protocol_name,model_alias,created_at,agreed_at,revoked_at,summary) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)",
    [key,created,target.id,groupId,model,line,url,protocol,alias,created,agreed,revoked,"private-grant"])
  await tx.run("INSERT INTO grant_access(grant_id,revoke_hash,suite_enabled) VALUES(?,?,?)",[key,"private-revoke-"+id,suite])
  await tx.run("INSERT INTO probe_schedule(grant_id,source_name,repeat_suite,has_website,report_id) VALUES(?,?,0,0,?)",[key,source,id])
}

test("站点验真按有效授权汇总各分组公开结果，不混入代测、个人实测或目标不匹配的报告",async t=>{
  const {app,db}=await instance(t,"live","supplier_reports")
  const {request}=await browser(app)
  const owner=await member(app,"ProbeOwner1")
  const ownerId=(await owner("account")).member.id
  const now=Date.now()-1000,old=now-60*86400000
  await db.transaction(async tx=>{
    await saveService(tx,site,"QA")
    await saveService(tx,other,"QA")
    await tx.run("INSERT INTO service_claims(claim_id,member_id,service_id,domain,proof,stage,created_at,verified_at,updated_at,note) VALUES('owner',?,?,?,'verified','approved',1,1,1,'')",[ownerId,site.id,site.domain])
    await tx.run("INSERT INTO service_owners(service_id,member_id,claim_id,domain,verified_at) VALUES(?,?,'owner',?,?)",[site.id,ownerId,site.domain,now-500])
    await check(tx,"merchant",now,{groupId:"pro",model:"sonnet"})
    await grant(tx,"merchant",now,{source:"merchant",groupId:"pro",model:"sonnet",alias:"claude-sonnet-4-5"})
    await check(tx,"supplier",old)
    await grant(tx,"supplier",old)
    await check(tx,"no-link",now)
    for(const [id,binding,report] of [
      ["another",{target:other},{target:other}],["mismatch",{target:other}],["unowned",{source:"merchant",created:now-800}],
      ["operator",{source:"operator"}],["legacy",{source:"legacy"}],["revoked",{revoked:now}],
      ["no-consent",{agreed:null}],["before-consent",{agreed:now+1}],["replaced",{created:now+1}],
      ["wrong-group",{groupId:"pro"}],["wrong-model",{model:"sonnet"}],["wrong-line",{line:"retired"}],
      ["wrong-host",{url:other.access}],["wrong-protocol",{protocol:"responses"}],["wrong-alias",{alias:"old-model"}],
      ["no-verify",{suite:0}],["hidden",{groupId:"hidden"},{groupId:"hidden"}],
      ["collected",{},{origin:"collector"}],["unpublished",{},{published:0}],["user",{},{}],["private",{},{}],
      ["wrong-website",{}],["no-access",{}]
    ]){
      await check(tx,id,now,report)
      await grant(tx,id,now,binding)
    }
    await tx.run("DELETE FROM grant_access WHERE grant_id='grant-no-access'")
    await tx.run("INSERT INTO website_probes(service_id,grant_id,domain) VALUES(?,'grant-wrong-website',?)",[site.id,other.domain])
    await tx.run("INSERT INTO user_checks(run_id,viewer_hash) VALUES('user','private-viewer')")
    await tx.run("INSERT INTO private_runs(run_id,viewer_hash,model_id,tested_at,brief,report) VALUES('private','private-viewer','gpt',?,'{}','{}')",[now])
  })
  const page=await request(reports)
  assert.equal(page.total,2)
  assert.deepEqual(page.rows.map(row=>[row.id,row.service,row.group,row.model,row.testedAt,row.score,row.ability]),[
    ["merchant",site.id,"pro","sonnet",now,88,91],["supplier",site.id,"standard","gpt",old,88,91]])
  assert.doesNotMatch(JSON.stringify(page),/private-|grant-|api\.provider\.example|内部测试/)
  assert.equal((await request(reports+"&q="+encodeURIComponent("高阶分组"))).total,1)
  assert.equal((await request("verification/public-reports?source=platform&q=operator")).total,1)
  for(const bad of ["source=supplier","source=supplier&service=***","service="+site.id,"source=platform&service="+site.id]){
    await request("verification/public-reports?"+bad,undefined,400)
  }

  await db.run("UPDATE members SET enabled=0 WHERE member_id=?",[ownerId])
  assert.deepEqual((await request(reports)).rows.map(row=>row.id),["supplier"])
  await db.run("UPDATE members SET enabled=1 WHERE member_id=?",[ownerId])
  await db.run("UPDATE service_owners SET verified_at=? WHERE service_id=?",[now,site.id])
  assert.deepEqual((await request(reports)).rows.map(row=>row.id),["supplier"])
  await db.run("UPDATE supplier_consent SET revoked_at=? WHERE grant_id='grant-supplier'",[now])
  assert.equal((await request(reports)).total,0)
})

test("授权报告分页稳定，定期探测只展示最新一份，失效、停用和换域后立即消失",async t=>{
  const {app,db}=await instance(t,"live","supplier_pages")
  const {request}=await browser(app)
  const now=Date.now()-1000
  const ids=Array.from({length:11},(_,i)=>"slot-"+String(i).padStart(2,"0"))
  const provider={...site,groups:ids.map(id=>({...group,id,name:id}))}
  await db.transaction(async tx=>{
    await saveService(tx,provider,"QA")
    for(const groupId of ids){
      await check(tx,groupId,now,{groupId})
      await grant(tx,groupId,now,{groupId})
    }
    await check(tx,"renewed",now+10,{groupId:ids[0]})
  })
  const first=await request(reports),last=await request(reports+"&page=2")
  assert.deepEqual([first.total,first.pages,first.rows.length,last.rows.length],[11,2,10,1])
  assert.deepEqual([...first.rows,...last.rows].map(row=>row.id),ids.toReversed())
  await db.run("UPDATE probe_schedule SET report_id='renewed' WHERE grant_id='grant-slot-00'")
  const changed=await request(reports)
  assert.equal(changed.total,11)
  assert.equal(changed.rows[0].id,"renewed")
  await db.run("INSERT INTO target_history(service_id,group_id,model_id,valid_from) VALUES(?,?,'gpt',?)",[site.id,ids[0],now+20])
  assert.equal((await request(reports+"&page=2")).page,1)
  assert.equal((await request(reports)).total,10)
  await db.run("UPDATE services SET active=0 WHERE service_id=?",[site.id])
  assert.equal((await request(reports)).total,0)
  await db.run("UPDATE services SET active=1 WHERE service_id=?",[site.id])
  await db.transaction(tx=>saveService(tx,{...provider,revision:1,domain:"new.example"},"QA"))
  assert.equal((await request(reports)).total,0)
})
