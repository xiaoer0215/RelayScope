import test from "node:test"
import assert from "node:assert/strict"
import {catalogResults,paginate,pageSteps,reportPath,reportResults} from "../src/catalog.ts"
import {
  byId, defaults, groupModel, groupsForModel, groupMatcher, models,
  providers, ratioText, sitePath,
} from "../src/data.ts"

const cloud = byId("cloudpier")
const base = {...defaults,metric:"",reverse:false,target:"api",health:""}
const matchingGroups=(p,query)=>groupMatcher(query)(p).map(row=>row.group)
const matchedSites=(query,source)=>catalogResults({...base,...query},source).map(row=>row.p)

test("筛选模型和协议必须在同一分组同时满足", () => {
  const valid = { ...defaults, family: "claude", protocol: "anthropic" }
  assert.deepEqual(matchingGroups(cloud, valid).map(g => g.name), ["Claude 编程"])
  assert.deepEqual(matchedSites({ ...valid, protocol: "responses" }), [])
  assert.deepEqual(matchingGroups(cloud, { ...valid, q: "Codex" }), [])
})

test("工具名、域名和用途能一起定位到具体的接入分组", () => {
  const query = { ...defaults, q: "CLOUDPIER.example Codex", topic: "编程开发" }
  assert.deepEqual(matchedSites(query).map(p => p.id), ["cloudpier"])
  assert.equal(matchingGroups(cloud, query)[0].protocol, "responses")
  assert.deepEqual(matchedSites({ ...defaults, q: "codex" },providers.slice(0,12)).map(p=>p.id).sort(),["cloudpier","flycore","nexora","polar"])
  assert.deepEqual(matchingGroups(cloud, { ...defaults, q: "Claude   Code" }).map(g=>g.id), ["g2"])
  assert.deepEqual(matchingGroups(cloud, { ...query, topic: "长文本" }), [])
})

test("搜索、分组和分享链接选中同一模型，不把通用组首个模型当成所有模型", () => {
  for (const [q, id] of [["Claude Sonnet 4.5", "sonnet"], ["GPT-5 mini", "mini"], ["kimi-k2", "kimi"], ["Gemini 3 Flash", "flash"]]) {
    const query = { ...defaults, q }
    const group = matchingGroups(cloud, query)[0]
    const model = catalogResults({...base,...query},[cloud])[0].model
    assert.equal(model.id, id)
    assert.equal(sitePath(cloud, group, model), "site/cloudpier?group=g1&probe="+id)
    assert.equal(groupModel(group, id).id, id)
  }
  assert.equal(groupModel(cloud.groups[2],"sonnet").id, "gpt")
  assert.equal(catalogResults({...base,family:"claude"},[cloud])[0].model.id, "sonnet")
})

test("搜索和筛选须同时命中同一型号，按工具检索仍会保留分组要求",()=>{
  const find=options=>catalogResults({...base,...options},[cloud])
  assert.deepEqual(find({q:"GPT-5 mini",family:"claude"}),[])
  assert.deepEqual(find({q:"Claude GPT"}),[])
  assert.deepEqual(find({q:"Claude Sonnet 4.5",family:"claude",variant:"opus"}),[])
  assert.deepEqual(find({q:"Codex",variant:"mini"}).map(row=>[row.group.id,row.model.id]),[["g3","mini"]])
  assert.deepEqual(find({q:"Claude Code",family:"claude",variant:"opus"}).map(row=>[row.group.id,row.model.id]),[["g2","opus"]])
  assert.deepEqual(find({q:"Gemini CLI"}).map(row=>row.group.id),["g4"])
  assert.deepEqual(find({q:"Cherry Studio"}).map(row=>row.group.id),["g1"])
})

test("每条有检测记录的线路只展示一次，保留异常并排除从未采样的线路",()=>{
  const rows=Array.from(reportResults(base))
  assert.ok(rows.every(row=>row.record.status!=="unknown"))
  const gap=providers.find(p=>p.index===11).groups[1]
  assert.ok(gap.models.length)
  assert.ok(!rows.some(row=>row.group===gap))
  assert.ok(rows.some(row=>row.p.index===11&&row.group!==gap))
  assert.equal(new Set(rows.map(reportPath)).size,rows.length)
  const two=Array.from(reportResults({...base,q:"cloudpier.example Claude Sonnet 4.5"}))
  assert.deepEqual(two.map(row=>[row.group.id,row.model.id,row.record.status]),[["g1","sonnet","down"],["g2","sonnet","normal"]])
  const errors=Array.from(reportResults({...base,q:"cloudpier.example Claude Sonnet 4.5",health:"down"}))
  assert.equal(errors.length,1)
  assert.equal(errors[0].record.code,"200")
  assert.equal(errors[0].record.note,"回复为空")
  assert.equal(reportPath(errors[0]),"report/cloudpier?group=g1&probe=sonnet")
})

test("模型索引只展示支持目标模型的分组", () => {
  const sonnet = models.find(m => m.id === "sonnet")
  const rows = groupsForModel(sonnet)
  assert.deepEqual(rows.find(({p})=>p===cloud).groups.map(g=>g.id), ["g1","g2"])
  assert.ok(!rows.some(({p})=>p.id === "pineflow"))
  assert.equal(rows.filter(({p})=>p.index<12).length, 9)
})

test("未披露的倍率不会变成免费或默认 1.0 倍", () => {
  const incomplete = byId("quartz").groups[1]
  assert.equal(ratioText(incomplete.ratio), "未公布")
  assert.equal(incomplete.rpm, null)
  assert.equal(ratioText(cloud.groups[0].ratio), "1.0×")
  assert.equal(ratioText(cloud.groups[1].ratio), "1.2×")
  assert.equal(ratioText(byId("pineflow").groups[1].ratio), "1.25×")
  assert.equal(ratioText(0.065), "0.065×")
  assert.equal(ratioText(0.060), "0.06×")
  assert.equal(ratioText(0.004), "0.004×")
  assert.equal(ratioText(0.0001), "<0.001×")
})

test("默认排序独立于录入顺序，切换最近更新不重排原始数据", () => {
  const source = providers.map(p=>p.id)
  const order = matchedSites(defaults).map(p=>p.id)
  assert.notDeepEqual(order,source)
  assert.deepEqual(matchedSites(defaults,[...providers].reverse()).map(p=>p.id),order)
  const sorted = matchedSites({...defaults, order:"recent"})
  assert.notDeepEqual(sorted.map(p=>p.id), order)
  assert.deepEqual(sorted.map(p=>p.updated), providers.map(p=>p.updated).sort().reverse())
  assert.deepEqual(matchedSites(defaults).map(p=>p.id), order)
  assert.deepEqual(providers.map(p=>p.id),source)
})
test("千站分页以全库搜索，尾页不重复，输入越界页回到末页",()=>{
  const q={...defaults,metric:"",reverse:false,target:"api",health:""}
  const rows=catalogResults(q)
  assert.equal(rows.length, 1024)
  assert.equal(new Set(rows.map(row=>row.p.domain)).size,1024)
  assert.equal(new Set(rows.map(row=>row.p.name)).size,1024)
  const tail=paginate(rows,99999,50)
  assert.equal(tail.page,21)
  assert.equal(tail.rows.length,24)
  assert.deepEqual(tail.rows,rows.slice(-24))
  const pages=Array.from({length:21},(_,i)=>paginate(rows,i+1,50).rows).flat()
  assert.deepEqual(pages.map(r=>r.p.id),rows.map(r=>r.p.id))
  const direct=catalogResults({...q,q:"relay1024.example"})
  assert.deepEqual(direct.map(row=>row.p.id),["relay1024"])
  assert.deepEqual(pageSteps(3,4),[1,2,3,4])
  assert.deepEqual(pageSteps(12,21),[1,0,10,11,12,13,14,0,21])
})

test("可用率排序将无数据项置底，最新状态按官网和 API 分开",()=>{
  const q={...defaults,metric:"rate",reverse:false,target:"api",health:""}
  const sites=["quartz","ninegrid","cloudpier"].map(byId)
  const ids=opts=>catalogResults({...q,...opts},sites).map(row=>row.p.id)
  assert.deepEqual(ids({}),["cloudpier","ninegrid","quartz"])
  assert.deepEqual(ids({reverse:true}),["ninegrid","cloudpier","quartz"])
  assert.deepEqual(ids({health:"down"}),["ninegrid"])
  assert.deepEqual(ids({health:"down",target:"web"}),[])
  assert.deepEqual(ids({health:"unknown"}),["quartz"])
})
test("默认目录先展示有效广告再展示管理员置顶，到期后保留置顶，时间排序独立",()=>{
  const q={...defaults,metric:"",reverse:false,target:"api",health:""}
  const rows=["cloudpier","ninegrid","quartz"].map((id,i)=>({...byId(id),listedAt:100+i,adOrder:i<2?i+1:0,adUntil:300,pinOrder:i===2?1:0}))
  const stats={cloudpier:{heat:0,rating:5},ninegrid:{heat:50,rating:null},quartz:{heat:100,rating:2}}
  const ids=(o,now=200,promotions=false)=>catalogResults({...q,...o},rows,stats,now,promotions).map(r=>r.p.id)
  const organic=catalogResults(q,rows.map(({adOrder,adUntil,...p})=>p),stats).map(r=>r.p.id)
  assert.deepEqual(ids({}),organic)
  assert.deepEqual(ids({},200,true),["cloudpier","ninegrid","quartz"])
  assert.equal(ids({},300,true)[0],"quartz")
  assert.deepEqual(catalogResults(q,rows,stats,200,true).map(row=>row.placement),["ad","ad","pin"])
  assert.deepEqual(catalogResults(q,rows,stats,300,true).map(row=>row.placement),["pin",undefined,undefined])
  assert.ok(catalogResults({...q,order:"newest"},rows,stats,200,true).every(row=>!row.placement))
  assert.deepEqual(ids({order:"newest"},200,true),["quartz","ninegrid","cloudpier"])
  assert.deepEqual(ids({metric:"heat"},200,true),["cloudpier","ninegrid","quartz"])
  assert.deepEqual(ids({metric:"heat"},300,true),["quartz","ninegrid","cloudpier"])
  assert.deepEqual(ids({metric:"rating"}),["cloudpier","quartz","ninegrid"])
})

test("综合目录同分项使用稳定域名顺序，降权站点不能靠广告、置顶重返前列",()=>{
  const sites=Array.from({length:15},(_,index)=>({...cloud,id:"same-"+index,index,domain:"tie"+index+".example",simulated:false,adOrder:0,pinOrder:0}))
  Object.assign(sites[0],{adOrder:1,adUntil:Date.UTC(2030,1)})
  Object.assign(sites[1],{pinOrder:1})
  Object.assign(sites[2],{adOrder:2,pinOrder:2,adUntil:Date.UTC(2030,1)})
  const stats={[sites[2].id]:{heat:-200,dishonest:true,rating:null}}
  const order=(time,list=sites)=>catalogResults(base,list,stats,time,true).map(row=>[row.p.id,row.placement])
  const first=order(Date.UTC(2026,11,21,16)-1)
  assert.deepEqual(first,order(Date.UTC(2027,11,21,16),[...sites].reverse()))
  assert.deepEqual(first.slice(0,2),[["same-0","ad"],["same-1","pin"]])
  assert.deepEqual(first.at(-1),["same-2",undefined])
  assert.equal(catalogResults({...base,metric:"heat",reverse:true},sites,stats)[0].p.id,"same-2")
})
