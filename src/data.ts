import type {Contacts} from "./contact.ts"
import {displayFactor,type Commerce,type ModelPrice} from "./commerce.ts"
import type {ServiceRecord,ServiceSummary} from "./contracts.ts"
import {tools} from "./tool-catalog.ts"
// Model identifiers are shared by the catalog, monitoring and verification records.
export const models:Model[] = [
  {id:"sonnet",name:"Claude Sonnet 4.5",family:"Claude",brand:"claude",vendor:"Anthropic",type:"编程与推理",alias:"claude-sonnet-4-5"},
  {id:"gpt",name:"GPT-5.2",family:"GPT",brand:"openai",vendor:"OpenAI",type:"通用对话",alias:"gpt-5.2"},
  {id:"gemini",name:"Gemini 3 Pro",family:"Gemini",brand:"gemini",vendor:"Google",type:"多模态",alias:"gemini-3-pro"},
  {id:"deepseek",name:"DeepSeek V3.2",family:"DeepSeek",brand:"deepseek",vendor:"DeepSeek",type:"通用对话",alias:"deepseek-v3.2"},
  {id:"opus",name:"Claude Opus 4.5",family:"Claude",brand:"claude",vendor:"Anthropic",type:"编程与推理",alias:"claude-opus-4-5"},
  {id:"qwen",name:"Qwen3 Max",family:"Qwen",brand:"qwen",vendor:"通义千问",type:"通用对话",alias:"qwen3-max"},
  {id:"kimi",name:"Kimi K2",family:"Kimi",brand:"kimi",vendor:"月之暗面",type:"长文本",alias:"kimi-k2"},
  {id:"mini",name:"GPT-5 mini",family:"GPT",brand:"openai",vendor:"OpenAI",type:"日常问答",alias:"gpt-5-mini"},
  {id:"flash",name:"Gemini 3 Flash",family:"Gemini",brand:"gemini",vendor:"Google",type:"多模态",alias:"gemini-3-flash"},
  {id:"grok",name:"Grok 4",family:"Grok",brand:"grok",vendor:"xAI",type:"通用对话",alias:"grok-4"}
]
export type Model={id:string,name:string,family:string,brand:string,vendor:string,type:string,alias:string,price?:ModelPrice|null,officialPrice?:ModelPrice,priceRevision?:number,releasedOn?:string}
export const families=[...new Map(models.map(m=>[m.brand,m])).values()]
export const protocols={
  openai:{name:"OpenAI",title:"OpenAI Chat Completions",endpoint:"/v1/chat/completions",prefix:"/v1",tool:"Cherry Studio"},
  responses:{name:"Responses",title:"OpenAI Responses",endpoint:"/v1/responses",prefix:"/v1",tool:"Codex"},
  anthropic:{name:"Anthropic",title:"Anthropic Messages",endpoint:"/v1/messages",prefix:"",tool:"Claude Code"},
  google:{name:"Gemini",title:"Gemini 原生",endpoint:"/v1beta/models",prefix:"",tool:"Gemini CLI"}
}
export type Protocol=keyof typeof protocols
export function preferredProtocol(brand?:string):Protocol{
  return brand==="claude"||brand==="anthropic"?"anthropic":brand==="gemini"||brand==="google"?"google":"openai"
}
export const topics = ["综合接入","编程开发","国产模型","多模态","长文本"]
export type Group={
  hidden?:boolean,
  // Only public catalog records carry protocol alternatives. History and
  // grants retain their exact route even when a native protocol is offered.
  planId?:string,
  id:string,name:string,ratio:number|null,protocol:Protocol,models:Model[],
  use:string,concurrency:number|null,rpm:number|null
}
// Public declarations may be less specific than a runnable model route.
export type DeclaredPlan={name:string,ratio:number|null,models:string[],groupId?:string}
export type ListingDetails={
  brands:string[],modelIds:string[],plans:DeclaredPlan[],asOf:number|null,
  website?:string,features?:string[],billing?:string,quota?:string
}
export type Provider={
  publicPaymentMethods?:Commerce["methods"],publicNoticeCount?:number,
  id:string,name:string,color:string,area:string,summary:string,intro:string,topics:string[],
  domain:string,access:string,groups:Group[],models:Model[],protocols:Protocol[],index:number,listing?:ListingDetails,
  contacts?:Contacts,commerce?:Commerce,profileRevision?:number,pinOrder?:number,listedAt?:number,adOrder?:number,adUntil?:number,platform?:string,logoId?:string,merchantLogo?:boolean,announcements?:string[],verifiedOwner?:boolean,updated:string,notice:string,registration:string,simulated?:boolean
}
type Channel = [name:string,ratio:number|null,protocol:Protocol,ids:string[],use:string,concurrency:number|null,rpm:number|null]
type Profile = [id:string,name:string,color:string,area:string,categories:number[],summary:string,intro:string,notice:string,channels:Channel[]]
const profiles: Profile[] = [
  ["cloudpier","云帆 API","#3678F6","香港 / 新加坡",[0,1,3],
    "整合 Claude、GPT 与 Gemini，支持日常对话、编程助手和图片理解。",
    "云帆将通用对话、代码任务和多模态请求分开管理。已有 OpenAI 格式应用可以使用通用组，Claude Code 和 Codex 则各有独立入口。适合需要在聊天客户端与开发工具间切换的个人开发者。",
    "每个密钥只能绑定一个分组。更换客户端时，先核对分组支持的协议。",
    [
      ["通用组",1,"openai",["gpt","mini","sonnet","gemini","deepseek","qwen","kimi","flash","grok"],"日常问答、翻译和内容整理",5,60],
      ["Claude 编程",1.2,"anthropic",["sonnet","opus"],"Claude Code、工具调用和代码审阅",3,30],
      ["Codex 专线",.8,"responses",["gpt","mini"],"Codex 多轮编辑与自动补全",4,45],
      ["Gemini 原生",1.1,"google",["gemini","flash"],"图片理解、文档解析和多模态问答",2,20]
    ]],
  ["nexora","Nexora","#7853E7","新加坡",[1],
    "专注开发工具接入，提供 Claude Code 和 Codex 独立分组。",
    "Nexora 面向经常在终端和编辑器中调用模型的开发者。分组按协议划分，可将日常代码补全和需要长时间推理的任务分开。支持流式响应和工具调用。",
    "编程分组按账号共享并发上限。长时间运行的工具请求也会占用并发。",
    [
      ["Claude Code",1,"anthropic",["sonnet","opus"],"代码审查、仓库问答与多文件编辑",4,40],
      ["Codex",.9,"responses",["gpt","mini"],"终端代理和代码重构",3,30],
      ["轻量补全",.65,"openai",["mini","deepseek","qwen"],"编辑器内短文本补全",8,90]
    ]],
  ["pineflow","松屿智能","#00966D","上海",[2,4],
    "面向中文知识库与长文档，覆盖 DeepSeek、通义千问和 Kimi。",
    "松屿智能侧重中文内容处理。统一使用 OpenAI 兼容协议，文档分组针对长输入任务单独设置并发，适合接入个人知识库、合同摘要和语义检索后的问答环节。",
    "文档组只接收文本。扫描件需先转换为可识别的文字。",
    [
      ["国产通用",.8,"openai",["deepseek","qwen","kimi"],"中文对话和知识库问答",10,120],
      ["文档长上下文",1.25,"openai",["kimi","qwen"],"长文归纳、会议纪要和文档摘录",3,25],
      ["推理组",1,"openai",["deepseek"],"逻辑分析和数学推理",4,40]
    ]],
  ["lumen","Lumen API","#ED812D","东京",[3,0],
    "提供 Gemini 原生通道，适合图片识别、图文问答与文档解析。",
    "Lumen 支持 Gemini 原生接口和 OpenAI 兼容接口。多模态应用可使用原生分组上传图片，已有文本应用可继续使用兼容分组。对图片输入另有文件大小限制。",
    "单次请求最多携带 8 张图片，每张不超过 8 MB。兼容组暂不支持视频输入。",
    [
      ["视觉理解",1,"google",["gemini","flash"],"图片识别与图文问答",4,50],
      ["文本兼容",.75,"openai",["gpt","mini","gemini","flash"],"文本对话与摘要生成",6,80]
    ]],
  ["polar","北辰云","#282F46","首尔 / 东京",[0,1],
    "为小型团队提供多协议接入，可按应用分开管理调用额度。",
    "北辰云将团队项目拆为独立工作空间。可按成员或应用创建多个密钥，用通用分组运行内部知识助手，再给开发工具分配独立分组。各分组的并发独立统计。",
    "团队组需要由工作空间管理员开启。普通成员默认只能使用通用组。",
    [
      ["通用组",1,"openai",["gpt","sonnet","gemini","qwen"],"内部助手与知识问答",8,90],
      ["团队编程",1.3,"anthropic",["sonnet","opus"],"协作开发与代码审阅",12,120],
      ["应用集成",1.1,"responses",["gpt","mini"],"多轮工具调用和应用嵌入",6,70]
    ]],
  ["byteport","BytePort","#079DB5","新加坡",[4,0],
    "支持长上下文与流式输出，适合研究资料整理和批量摘要。",
    "BytePort 将即时会话与批量文本处理分开。长文本分组面向多篇资料的摘录和对照阅读，批量组则适合低并发的定时任务。对每个分组独立分配请求限额。",
    "批量组只接受非流式输出。即时对话请使用标准组或长文本组。",
    [
      ["标准组",1,"openai",["gpt","sonnet","mini","gemini"],"对话和流式应用",6,75],
      ["长文本",1.5,"anthropic",["sonnet","opus"],"长文档比对与分析",2,15],
      ["离线摘要",.6,"openai",["mini","flash"],"非实时的批量摘要",2,20]
    ]],
  ["ninegrid","九格 API","#DD4A6A","广州",[2,1],
    "以国产模型为主，提供适配代码补全与知识问答的通道。",
    "九格将主流国产模型统一到同一种请求格式中。可在本地编辑器、笔记工具或自建应用中切换模型标识。代码分组针对短请求设置了独立的每分钟限额。",
    "代码补全组仅适合短文本，不支持图片附件和在线搜索。",
    [
      ["中文对话",1,"openai",["deepseek","qwen","kimi"],"中文写作与知识问答",5,60],
      ["代码补全",.7,"openai",["deepseek","qwen"],"编辑器自动补全",8,140]
    ]],
  ["orbitfox","OrbitFox","#5459C9","香港",[3,1],
    "面向设计研发协作，兼容视觉问答、界面分析与代码生成。",
    "OrbitFox 将视觉理解和代码生成拆为两个入口。前者使用 Gemini 原生格式读取设计稿，后者使用 Anthropic Messages 进行代码审阅与界面开发。",
    "视觉组仅支持静态图像输入。代码组不会自动读取视觉组的会话记录。",
    [
      ["设计稿解析",1.15,"google",["gemini","flash"],"设计走查与信息提取",3,25],
      ["前端编程",1,"anthropic",["sonnet","opus"],"组件实现与代码解释",5,55]
    ]],
  ["isle","浅湾智算","#098889","新加坡 / 上海",[0,2],
    "同一兼容接口覆盖海外和国产模型，适合应用原型开发。",
    "浅湾将多家模型的文本接口归到同一请求格式，适合接入轻量工作流和聊天应用。国产通道单独管理额度，便于切换中文应用的默认模型。",
    "当前支持文本和工具调用。图像输入只在多模态组开放。",
    [
      ["通用组",1,"openai",["gpt","mini","sonnet","gemini","grok"],"聊天应用和智能工作流",4,40],
      ["国产组",.85,"openai",["deepseek","kimi","qwen"],"中文问答与写作",7,75],
      ["多模态",1.4,"google",["gemini","flash"],"图片问答",3,25]
    ]],
  ["flycore","FlyCore","#D45C34","东京",[1],
    "围绕终端编程和智能代理，提供 Responses 与 Messages 接口。",
    "FlyCore 以终端工具为主要接入方式，区分代码规划和执行两种任务。不同工具需要分别配置接口地址，不提供传统聊天接口。",
    "不支持 Chat Completions。使用前请确认客户端可设置 Responses 或 Messages 协议。",
    [
      ["终端助手",1,"responses",["gpt","mini"],"Codex 和命令行编程",6,60],
      ["代码规划",1.2,"anthropic",["sonnet","opus"],"任务拆解和代码分析",3,40]
    ]],
  ["quartz","石英云","#60718E","首尔",[4,3],
    "针对研究场景提供图文档案解析和长上下文阅读。",
    "石英云支持通用图文输入和长文本解析。可以把论文图表交给视觉分组，再将已提取的文字用于文本归档或知识问答。部分分组的倍率尚未公布。",
    "长文组的倍率和请求上限尚待站方补充，使用前请查阅最新公告。",
    [
      ["图文组",1,"google",["gemini","flash"],"研究图表和扫描资料整理",3,30],
      ["长文组",null,"openai",["kimi","qwen","sonnet"],"文档梳理与资料归档",null,null]
    ]],
  ["hexalink","HexaLink","#A2549B","香港",[0,3],
    "为轻量客户端提供统一 API，支持对话、工具调用和多模态输入。",
    "HexaLink 可在同一站点开通多个协议，适合需要频繁在手机和桌面客户端切换的用户。多媒体分组采用原生接口，兼容分组以日常对话为主。",
    "部分分组仅向已登记的应用开放。未公开的限制请向站方确认。",
    [
      ["通用接入",1,"openai",["gpt","mini","sonnet","gemini","deepseek"],"常用聊天客户端",5,60],
      ["多媒体",null,"google",["gemini","flash"],"图文理解和内容整理",null,null],
      ["开发者",1.2,"anthropic",["sonnet","opus"],"IDE 内的工具调用",3,45]
    ]]
]

const featured:Provider[]=profiles.map(([id,name,color,area,categories,summary,intro,notice,channels],index)=>{
  const groups=channels.map(([name,ratio,protocol,ids,use,concurrency,rpm],i)=>({
    id:"g"+(i+1),name,ratio,protocol,models:ids.map(key=>models.find(m=>m.id===key)!),use,concurrency,rpm
  }))
  return {id,index,name,color,area,summary,intro,notice,simulated:true,topics:categories.map(i=>topics[i]),groups,
    domain:id+".example",access:"https://api."+id+".example",
    models:[...new Set(groups.flatMap(g=>g.models))],
    protocols:[...new Set(groups.map(g=>g.protocol))],
    updated:"2026-12-"+String(17-(index*5)%9).padStart(2,"0"),
    registration:index===4?"团队邀请":index===7?"邀请码注册":index===11?"申请开通":"邮箱注册"
  }
})
// The first records are hand-written. Extra fictional profiles make pagination and global filtering testable offline.
const namesA = "瑜 桥 观 岚 赤 竹 星 墨 光 岩 川 清 栖 鹿 沧 白 林 雾 晨 蓝 野 宁 风 远 碧 晴 海 青 月 知 凌 映".split(" ")
const namesB = "川 航 图 维 森 环 岛 序 望 枢 途 舟 简 语 谷 潮 塔 迹 境 果 谱 原 桥 帆 研 洲 沐 智 流 数 象 阁".split(" ")
const namedExamples = [
  ["meridian","Meridian"], ["torchline","炬光智能"], ["quillapi","Quill API"], ["pocketai","方寸智算"],
  ["voltrun","VoltRun"], ["cloudbank","云岸 API"], ["codelake","CodeLake"], ["clearflow","澄流科技"]
]
const shades=["#5570df","#108e91","#d09021","#9650cd","#008569","#4277bd","#e36247","#3382ad","#7364d6","#c34673"]
const totalProfiles = 1024
function extraProvider(index:number):Provider {
  const pos=index-profiles.length
  const serial=(pos*199+87)%1024
  const [id,name]=namedExamples[pos]??["relay"+String(index+1).padStart(4,"0"),namesA[Math.floor(serial/32)]+namesB[serial%32]+[" API","智能","云","科技"][index%4]]
  const base=featured[(pos*7+3)%featured.length]
  const groups=base.groups.map((g,gi)=>{
    const start=(index*11+gi)%g.models.length
    const ratio = g.ratio===null?null:Math.round((0.7+((serial*5+gi*3)%17)*0.05)*100)/100
    return {...g,ratio,models:[...g.models.slice(start),...g.models.slice(0,start)]}
  })
  const domain=id+".example"
  const area=featured[(pos*5+1)%featured.length].area
  const intro=name+" 提供 "+groups.map(g=>g.name).join("、")+" 等分组，主要用于"+groups[0].use+"。可通过 "+protocols[groups[0].protocol].title+" 接入 "+groups[0].models.slice(0,3).map(m=>m.name).join("、")+" 等模型。"
  return {...base,id,index,name,groups,domain,area,intro,access:"https://api."+domain,
    color:shades[(pos*7+Math.floor(pos/10))%shades.length],
    updated:new Date(Date.UTC(2026,11,17-serial%70)).toISOString().slice(0,10)}
}
export const providers=[...featured,...Array.from({length:totalProfiles-featured.length},(_,i)=>extraProvider(i+featured.length))]
const lookup=new Map(providers.map(p=>[p.id,p]))
// Summary catalogs intentionally omit long-form provider fields. Keep the
// marker separate from the public Provider shape so old catalog responses
// remain fully compatible.
const summaryIds=new Set<string>()
export const byId=(id:string)=>lookup.get(id)
export const isCatalogSummary=(id:string)=>summaryIds.has(id)
export const formatCount = (n:number)=>n.toLocaleString(typeof document==="undefined"?"en-US":document.documentElement.lang||"en-US")
export let groupCount=providers.reduce((n,p)=>n+p.groups.length,0)

export function serializeProvider(p:Provider):ServiceRecord{
  const {models:all,protocols:supported,groups,profileRevision,...profile}=p
  return {...profile,active:true,revision:1,groups:groups.map(({models,...g})=>({...g,modelIds:models.map(m=>m.id)}))}
}

type CatalogServiceRecord=ServiceRecord|ServiceSummary
export function hydrateProvider(doc:CatalogServiceRecord,available:Model[]=models):Provider{
  const {groups:stored,active,revision,...profile}=doc
  const groups=stored.map(item=>{
    const plan=item.planId&&stored.find(base=>base.id===item.planId)
    const name=plan?plan.name:item.name
    if("modelRefs" in item){
      const {modelRefs,...g}=item
      const models=modelRefs.map(index=>available[index])
      if(models.some(model=>!model))throw Error("未找到分组对应的型号")
      return {...g,name,use:g.use??name,concurrency:null,rpm:null,models}
    }
    const {modelIds,...g}=item
    const models=modelIds.map(id=>{
      const model=available.find(m=>m.id===id)
      if(!model)throw Error("未找到分组对应的型号")
      return model
    })
    return {...g,name,models}
  })
  const listing=profile.listing&&("modelIds" in profile.listing?profile.listing:{...profile.listing,modelIds:profile.listing.modelRefs.map(index=>available[index]?.id).filter((id):id is string=>!!id)})
  const declared=groups.length?[]:listing?.modelIds??[]
  const supported=[...groups.flatMap(g=>g.models),...available.filter(m=>declared.includes(m.id))]
  return {
    ...profile,
    intro:"intro" in profile?profile.intro:"",
    notice:"notice" in profile?profile.notice:"",
    listing,profileRevision:revision,groups,models:[...new Set(supported)],protocols:[...new Set(groups.map(g=>g.protocol))]
  }
}

export function installCatalog(entries:(ServiceRecord|ServiceSummary)[],catalog:Model[],summary=false){
  models.splice(0,models.length,...catalog)
  families.splice(0,families.length,...new Map(models.map(m=>[m.brand,m])).values())
  modelTerms.clear()
  for(const m of models)modelTerms.set(m,[m.alias,m.name,m.family,m.vendor].join(" ").toLowerCase())
  const data=entries.map(doc=>hydrateProvider(doc))
  const published=data.some(p=>p.listing)?data.filter(p=>!p.simulated):data
  providers.splice(0,providers.length,...published)
  lookup.clear()
  for(const p of data)lookup.set(p.id,p)
  summaryIds.clear()
  if(summary)for(const p of data)summaryIds.add(p.id)
  groupCount=providers.reduce((n,p)=>n+planCount(p),0)
}

/** Merge one full provider record into a summary catalog without rebuilding
 * the monitoring and verification stores loaded by the initial response. */
export function installCatalogService(entry:ServiceRecord){
  const provider=hydrateProvider(entry)
  const previous=lookup.get(provider.id)
  lookup.set(provider.id,provider)
  const position=providers.findIndex(item=>item.id===provider.id)
  if(position>=0)providers[position]=provider
  if(previous)summaryIds.delete(provider.id)
  groupCount=providers.reduce((n,p)=>n+planCount(p),0)
  return provider
}

export const ratioText=(n:number|null)=>n===null?"未公布":(Number.isInteger(n)?n.toFixed(1):displayFactor(n))+"×"
export const familiesAt=(p:Provider)=>{
  const declared=p.groups.length?[]:families.filter(m=>p.listing?.brands.includes(m.brand))
  return [...new Map([...p.models,...declared].map(m=>[m.brand,m])).values()]
}
export const planCount=(p:{groups:{id:string,name:string,planId?:string}[],listing?:ListingDetails})=>
  p.groups.length?new Set(p.groups.map(g=>g.planId??g.id)).size:p.listing?.plans.length??0

// Project one route per model, keeping every actual route in p.groups for
// historical measurements and tokens restricted to a compatible endpoint.
const publishedRoutes=new WeakMap<Group[],Group[][]>()
export function publishedGroups(groups:Group[]){
  const cached=publishedRoutes.get(groups)
  if(cached)return cached
  if(!groups.some(g=>g.planId))return groups.map(g=>[g])
  const plans=new Map<string,Group[]>()
  for(const group of groups){
    const key=group.planId??group.id
    const rows=plans.get(key)
    if(!rows)plans.set(key,[group])
    else if(group.id===key)rows.unshift(group)
    else rows.push(group)
  }
  const published=[...plans.values()].map(routes=>{
    if(routes.length===1)return routes
    const offers=new Map<string,Group>()
    for(const group of routes)for(const model of group.models){
      const current=offers.get(model.id),native=preferredProtocol(model.brand)
      if(!current||group.protocol===native||current.protocol!==native&&group.protocol==="openai")offers.set(model.id,group)
    }
    return routes.flatMap(group=>{
      const models=group.models.filter(m=>offers.get(m.id)===group)
      if(!models.length)return []
      return models.length===group.models.length?[group]:[{...group,models}]
    })
  })
  publishedRoutes.set(groups,published)
  return published
}
const primaryRoutes=(groups:Group[])=>groups.some(g=>g.planId)?publishedGroups(groups).flat():groups

// Old links can point to a compatible route that is no longer advertised
// separately. Resolve within the same plan, never across billing terms.
export function publishedGroup(p:Provider,id?:string,probe?:string){
  const groups=primaryRoutes(p.groups)
  const raw=p.groups.find(g=>g.id===id)
  if(!raw)return groups.find(g=>g.models.some(m=>m.id===probe))??groups[0]
  const requested=probe||raw.models[0]?.id
  const samePlan=(g:Group)=>(g.planId??g.id)===(raw.planId??raw.id)
  return groups.find(g=>samePlan(g)&&g.models.some(m=>m.id===requested))??
    groups.find(g=>g.id===id)??groups.find(samePlan)??groups[0]
}
export const apiRoot=(access:string)=>access.replace(/\/$/,"").replace(/\/v1$/,"")
export const address=(p:Provider,g:Group)=>apiRoot(p.access)+protocols[g.protocol].prefix
export function requestPath(g:Group,model:Model){
  const path=protocols[g.protocol].endpoint
  return g.protocol==="google"?path+"/"+model.alias+":streamGenerateContent?alt=sse":path
}
export function groupModel(group:Group,probe?:string){
  return group.models.find(m=>m.id===probe)??group.models[0]
}

export function sitePath(p:Provider,g?:Group|null,model?:Model|null){
  if(!g)return "site/"+p.id+"?target=web"
  model??=g.models[0]
  const route=publishedGroup(p,g.id,model.id)??g
  const first=p.groups.find(r=>r.id===route.id)?.models[0]
  return "site/"+p.id+"?group="+route.id+(model.id===first?.id?"":"&probe="+model.id)
}

const modelTerms=new Map(models.map(m=>[m,[m.alias,m.name,m.family,m.vendor].join(" ").toLowerCase()]))
const searchCache=new WeakMap<Group,string>()
function groupSearchText(g:Group){
  const existing=searchCache.get(g)
  if(existing)return existing
  const protocol=protocols[g.protocol]
  const toolNames:Record<Protocol,string[]>={
    openai:["Cherry Studio","Chatbox","Cursor","OpenCode","Postman","Bruno"],
    responses:["Codex","Codex CLI","Cursor","OpenCode"],
    anthropic:["Claude Code","Cursor","OpenCode"],
    google:["Gemini CLI"]
  }
  const supportedTools=tools.filter(tool=>toolNames[g.protocol].some(name=>
    tool.name.toLowerCase()===name.toLowerCase()||tool.name.toLowerCase().includes(name.toLowerCase())
  )).flatMap(tool=>[tool.name,tool.keywords??"",tool.description])
  const text=[g.name,g.use,protocol.name,protocol.tool,protocol.tool.replaceAll(" ","-"),protocol.title,...toolNames[g.protocol],...supportedTools].join(" ").toLowerCase()
  searchCache.set(g,text)
  return text
}
export const orders={default:"综合排名",newest:"最新上架",heat:"热度优先",recent:"最近更新",name:"按名称排序"}
export type Query={q:string,topic:string,family:string,variant:string,protocol:string,order:keyof typeof orders}
export const defaults:Query={q:"",topic:"",family:"",variant:"",protocol:"",order:"default"}

// Tool names match the protocol, while model keywords must all describe one supported model.
export function groupMatcher(query:Query,includeAlternates=false){
  const terms=query.q.trim().toLowerCase()
    .replace(/\b(claude|gemini|cherry)\s+(code|cli|studio)\b/g,"$1-$2")
    .split(/\s+/).filter(Boolean)
  const modelKeys=terms.filter(t=>(t.length>=2||/^\d$/.test(t))&&models.some(m=>modelTerms.get(m)!.includes(t)))
  const otherKeys=terms.filter(t=>!modelKeys.includes(t))
  const allowed=new Set(models.filter(m=>
    (!query.family||query.family===m.brand)&&(!query.variant||query.variant===m.id)&&
    modelKeys.every(t=>modelTerms.get(m)!.includes(t))
  ))
  return function matchingGroups(p:Provider){
    if(!allowed.size||query.topic&&!p.topics.includes(query.topic))return []
    const core=otherKeys.length?[p.name,p.domain,...p.topics].join(" ").toLowerCase():""
    const groupKeys=otherKeys.filter(t=>!core.includes(t)&&(
      p.groups.some(g=>groupSearchText(g).includes(t))||!p.summary.toLowerCase().includes(t)
    ))
    const result:{group:Group,models:Model[]}[]=[]
    for(const group of includeAlternates?p.groups:primaryRoutes(p.groups)){
      if(query.protocol&&query.protocol!==group.protocol)continue
      if(!groupKeys.every(t=>groupSearchText(group).includes(t)))continue
      const matched=allowed.size===models.length?group.models:group.models.filter(m=>allowed.has(m))
      if(matched.length)result.push({group,models:matched})
    }
    return result
  }
}
export const groupsForModel=(m:Model)=>providers.flatMap(p=>{
  const groups=primaryRoutes(p.groups).filter(g=>g.models.includes(m))
  return groups.length||!p.groups.length&&p.listing?.modelIds.includes(m.id)?[{p,groups}]:[]
})

export function listingMatches(p:Provider,q:Query){
  if(p.groups.length||!p.listing||q.protocol||q.topic&&!p.topics.includes(q.topic))return false
  const families=familiesAt(p)
  if(q.family&&!families.some(m=>m.brand===q.family)||q.variant&&!p.models.some(m=>m.id===q.variant))return false
  const words=q.q.toLowerCase().trim().split(/\s+/).filter(Boolean)
  if(!words.length)return true
  const text=[p.name,p.domain,p.summary,p.platform,...p.topics,...p.listing.features??[],
    ...families.flatMap(m=>[m.family,m.vendor]),...p.listing.plans.flatMap(v=>[v.name,...v.models])].join(" ").toLowerCase()
  const other=words.filter(t=>!text.includes(t))
  return !other.length||p.models.some(m=>(!q.family||m.brand===q.family)&&(!q.variant||m.id===q.variant)&&other.every(t=>modelTerms.get(m)?.includes(t)))
}
