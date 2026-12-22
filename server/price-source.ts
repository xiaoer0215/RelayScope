import {createHash,randomUUID} from "node:crypto"
import {isIP} from "node:net"
import {z} from "zod"
import type {FastifyInstance} from "fastify"
import manifest from "../package.json" with {type:"json"}
import type {Database,Executor} from "./database.ts"
import {operator,rate} from "./auth.ts"
import {AppError,modelDate,modelInput,shortId} from "./validation.ts"
import {dateOf,recordChange} from "./repository.ts"
import {officialSources,withModelPrice} from "./price-list.ts"
import {publicHost} from "./network.ts"
import {readPublic} from "./detect.ts"
import {aliasPattern} from "../src/endpoint.ts"
import type {Model} from "../src/data.ts"
import type {PriceSource,PricePreview,RepositoryQuote,ReleaseCheck} from "../src/price-source.ts"

const amount=z.number().min(0).max(1000000).refine(n=>Number(n.toFixed(6))===n)
export const rates=z.object({input:amount,output:amount}).strict()
const sourceUrl=z.string().trim().url().max(400).refine(value=>{
  try{
    const url=new URL(value)
    return url.protocol==="https:"&&!url.username&&!url.password&&!url.port&&!/[?#@\\\s]/.test(value)&&
      !isIP(url.hostname)&&/^(?:[a-z0-9-]+\.)+[a-z]{2,63}$/.test(url.hostname)&&!/\.(?:localhost|local|internal|lan|home|arpa)$/.test(url.hostname)
  }catch{return false}
})
export const officialRates=rates.extend({sourceUrl}).strict()
const quote=officialRates.extend({alias:z.string().max(80).regex(aliasPattern),asOf:modelDate,releasedOn:modelDate.optional()}).strict()
const priceFile=z.object({version:z.literal(1),unit:z.literal("USD/1M"),models:z.array(quote).min(1).max(2000)}).strict()
  .refine(data=>new Set(data.models.map(row=>row.alias.toLowerCase())).size===data.models.length)
const revision=z.number().int().nonnegative()
const sourceInput=z.object({
  revision,enabled:z.boolean(),
  repository:z.string().trim().max(140).regex(/^(?:[a-zA-Z0-9][a-zA-Z0-9-]{0,38}\/[a-zA-Z0-9_][a-zA-Z0-9_.-]{0,99})?$/),
  ref:z.string().trim().max(80).regex(/^[A-Za-z0-9_-][A-Za-z0-9._-]*$/),
  path:z.string().trim().max(240).regex(/^(?:[A-Za-z0-9_-][A-Za-z0-9._-]*\/)*[A-Za-z0-9_-][A-Za-z0-9._-]*\.json$/)
}).strict().refine(s=>(!s.enabled||!!s.repository)&&![s.repository,s.path,s.ref].some(text=>text.includes("..")))
const provider=z.literal("models.dev").optional()
const applyInput=z.object({
  provider,vendorChecked:z.literal(true).optional(),
  revision,digest:z.string().regex(/^[a-f0-9]{64}$/),
  selected:z.array(z.object({model:shortId,revision}).strict()).min(1).max(500)
}).strict().refine(d=>new Set(d.selected.map(row=>row.model)).size===d.selected.length)
  .refine(d=>!!d.provider===!!d.vendorChecked)
const rollbackInput=z.object({batchId:z.uuid()}).strict()
const conflict=()=>new AppError(409,"报价或仓库设置已更新，请重新预览。")
const emptySource:PriceSource={enabled:false,revision:0,repository:"",ref:"main",path:"prices.json"}

async function readSource(tx:Executor,lock=false):Promise<PriceSource>{
  const [row]=await tx.rows<{revision:number,settings:string}>("SELECT revision,settings FROM model_price_source WHERE slot=1"+(lock&&tx.driver==="mysql"?" FOR UPDATE":""))
  return row?sourceInput.parse({...JSON.parse(row.settings),revision:Number(row.revision)}):emptySource
}

// Fixed public hosts only. Pinned HTTPS, no credentials, no redirects.
async function readRepository(hostname:"raw.githubusercontent.com"|"api.github.com",path:string){
  const signal=AbortSignal.timeout(10000)
  try{
    const host=await publicHost(hostname,signal)
    const data=await readPublic(host,path,signal,1024*1024)
    if(!data)throw Error("Missing or oversized response")
    return JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(data)) as unknown
  }catch{
    throw new AppError(502,"无法读取公开仓库，请检查仓库、分支、路径和文件大小。")
  }
}
// models.dev also lists aggregators and reseller prices. Only use each vendor's
// own namespace and link to a known vendor page, never a URL from the feed.
const vendors:Record<string,[string,string]>={
  openai:["openai",officialSources.OpenAI],claude:["anthropic",officialSources.Anthropic],
  gemini:["google",officialSources.Google],deepseek:["deepseek",officialSources.DeepSeek],
  kimi:["moonshotai",officialSources.Kimi],grok:["xai",officialSources.xAI],
  qwen:["alibaba","https://www.alibabacloud.com/help/en/model-studio/model-pricing"],
  zhipu:["zai","https://docs.z.ai/guides/overview/pricing"],
  minimax:["minimax","https://platform.minimax.io/docs/pricing/overview"],
  mistral:["mistral","https://mistral.ai/pricing"]
}
type Quote=RepositoryQuote&{brand?:string,name?:string}
type Snapshot={quotes:Quote[],digest:string,readAt?:number}
const vendorModel=z.object({
  id:quote.shape.alias,cost:rates.strip(),release_date:z.string().optional(),
  name:z.string().trim().min(1).max(48).regex(/^[^<>\p{Cc}\p{Cf}]+$/u).optional().catch(undefined),
  modalities:z.object({input:z.array(z.string()),output:z.array(z.string())})
})

async function readDirectory():Promise<Snapshot>{
  const signal=AbortSignal.timeout(20000)
  let data:unknown
  try{
    const host=await publicHost("models.dev",signal)
    const bytes=await readPublic(host,"/api.json",signal,16*1024*1024)
    if(!bytes)throw Error("Missing or oversized response")
    data=JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(bytes))
  }catch{
    throw new AppError(502,"无法读取 models.dev 公开价表，请稍后重试。")
  }
  const readAt=Date.now(),asOf=dateOf(readAt)
  const unique=new Map<string,Quote|null>()
  if(data&&typeof data==="object")for(const [brand,[id,link]] of Object.entries(vendors)){
    const vendor=(data as Record<string,{id?:string,models?:unknown}>)[id]
    if(vendor?.id!==id||!vendor.models||typeof vendor.models!=="object"||Array.isArray(vendor.models))continue
    for(const [alias,raw] of Object.entries(vendor.models)){
      const parsed=vendorModel.safeParse(raw)
      if(!parsed.success||parsed.data.id!==alias)continue
      const {cost,modalities,release_date}=parsed.data
      if(!modalities.input.includes("text")||!modalities.output.includes("text"))continue
      const key=brand+"/"+alias.toLowerCase()
      const released=modelDate.safeParse(release_date)
      const sourceUrl=brand==="grok"?link+"/"+encodeURIComponent(alias):link
      const entry:Quote={brand,alias,input:cost.input,output:cost.output,sourceUrl,asOf}
      if(parsed.data.name)entry.name=parsed.data.name
      if(released.success)entry.releasedOn=released.data
      // Case-insensitive collisions are ambiguous even when the amounts agree.
      unique.set(key,unique.has(key)?null:entry)
    }
  }
  const quotes=[...unique.values()].filter(row=>row!==null).sort((a,b)=>a.alias.localeCompare(b.alias,"en"))
  if(!quotes.length)throw new AppError(422,"未读取到有效的模型文本报价。")
  const digest=createHash("sha256").update("models.dev\n"+JSON.stringify(quotes)).digest("hex")
  return {quotes,digest,readAt}
}

export const modelCreation=modelInput.extend({
  repositoryQuote:rates.extend({vendorChecked:z.literal(true),brand:modelInput.shape.brand,alias:quote.shape.alias}).strict().optional()
})

// Re-read the selected vendor quote before opening the write transaction.
// The browser cannot supply a trusted source URL, source tag or timestamp.
async function confirmedDirectoryModel(input:z.infer<typeof modelCreation>,fresh:()=>Promise<Snapshot>):Promise<Model>{
  const {repositoryQuote:selection,...model}=input
  if(!selection)return model
  if(model.brand!==selection.brand||model.alias!==selection.alias)throw conflict()
  const {quotes}=await fresh()
  const match=quotes.find(row=>row.brand===model.brand&&row.alias===model.alias)
  if(!match||match.input!==selection.input||match.output!==selection.output)throw conflict()
  const {input:cost,output,sourceUrl,asOf}=match
  return {...model,officialPrice:{input:cost,output,sourceUrl,asOf,source:"models.dev"},priceRevision:1}
}

function difference(models:Model[],{quotes,digest,readAt}:Snapshot):PricePreview{
  const key=(alias:string,brand?:string)=>(brand?brand+"/":"")+alias.toLowerCase()
  const byAlias=new Map(models.map(model=>[key(model.alias,readAt?model.brand:undefined),model]))
  const result:PricePreview={changes:[],protected:0,unmatched:readAt?models.length:0,unchanged:0,digest,readAt}
  for(const entry of quotes){
    const model=byAlias.get(key(entry.alias,entry.brand))
    if(!model){if(!readAt)result.unmatched++;continue}
    if(readAt)result.unmatched--
    const current=withModelPrice(model).officialPrice
    if(model.price===null||model.officialPrice?.source==="operator"||current&&current.asOf>entry.asOf){
      result.protected++
      continue
    }
    const same=current&&current.input===entry.input&&current.output===entry.output&&
      (!!readAt||current.sourceUrl===entry.sourceUrl&&current.asOf===entry.asOf)
    if(same&&(!entry.releasedOn||model.releasedOn)){
      result.unchanged++
      continue
    }
    const next={...entry}
    if(model.releasedOn)delete next.releasedOn
    result.changes.push({model:model.id,name:model.name,current,revision:model.priceRevision??0,quote:next,...(same?{dateOnly:true}:{})})
  }
  return result
}

export function registerPriceSource(app:FastifyInstance,db:Database){
  const path="/api/v1/ops/model-price/repository"
  const protect={onRequest:app.csrfProtection,config:rate(12)}
  app.get(path,{config:rate(60)},async()=>readSource(db))
  app.post(path,protect,async req=>{
    const actor=operator(req)
    const {revision,...settings}=sourceInput.parse(req.body)
    return db.transaction(async tx=>{
      if(tx.driver==="mysql")await tx.rows("SELECT config_id FROM app_config WHERE config_id=1 FOR UPDATE")
      const current=await readSource(tx,true)
      if(current.revision!==revision)throw conflict()
      if(revision===0)await tx.run("INSERT INTO model_price_source(slot,revision,settings) VALUES(1,1,?)",[JSON.stringify(settings)])
      else await tx.run("UPDATE model_price_source SET settings=?,revision=revision+1 WHERE slot=1",[JSON.stringify(settings)])
      await recordChange(tx,actor,"更新报价仓库","model-price",settings.enabled?settings.repository+" @ "+settings.ref+" / "+settings.path:"已关闭")
      return {...settings,revision:revision+1}
    })
  })
  async function saved(rev:number){
    const source=await readSource(db)
    if(rev!==source.revision)throw conflict()
    if(!source.enabled)throw new AppError(409,"请先启用并保存仓库设置。")
    return source
  }
  async function fetchPrices(rev:number){
    const {repository,ref,path}=await saved(rev)
    const payload=await readRepository("raw.githubusercontent.com","/"+repository+"/"+ref+"/"+path)
    const parsed=priceFile.safeParse(payload)
    if(!parsed.success)throw new AppError(422,"报价文件格式有误，请检查单位、型号、金额、日期和来源链接。")
    const digest=createHash("sha256").update(JSON.stringify(parsed.data)).digest("hex")
    return {quotes:parsed.data.models,digest}
  }
  // Coalesce simultaneous reads. Previews reuse a short-lived copy of the
  // normalized quotes. Confirmation always rechecks the upstream feed.
  let cached:Snapshot|undefined,pending:Promise<Snapshot>|undefined
  async function sourceSnapshot(input:{revision:number,provider?:"models.dev"},fresh=false):Promise<Snapshot>{
    if(!input.provider)return fetchPrices(input.revision)
    if((await readSource(db)).revision!==input.revision)throw conflict()
    return directorySnapshot(fresh)
  }
  async function directorySnapshot(fresh=false):Promise<Snapshot>{
    if(!fresh&&cached?.readAt&&Date.now()-cached.readAt<300000)return cached
    if(!pending)pending=readDirectory().then(result=>cached=result).finally(()=>{pending=undefined})
    return pending
  }
  const versionInput=z.object({revision}).strict()
  const previewInput=versionInput.extend({provider})
  app.post(path+"/preview",protect,async req=>{
    const snapshot=await sourceSnapshot(previewInput.parse(req.body))
    const rows=await db.rows<{profile:string}>("SELECT profile FROM catalog_models ORDER BY model_id")
    return difference(rows.map(row=>JSON.parse(row.profile)),snapshot)
  })
  app.get(path+"/models",{config:rate(20)},async req=>{
    operator(req)
    const {q,brand}=z.object({q:z.string().trim().max(80).optional(),brand:modelInput.shape.brand.optional()}).strict().parse(req.query)
    const terms=q?.toLowerCase().split(/\s+/)??[]
    const {quotes}=await directorySnapshot()
    return quotes.filter(item=>{
      if(!item.brand||brand&&item.brand!==brand)return false
      const text=[item.alias,item.name,item.brand,vendors[item.brand][0]].join(" ").toLowerCase()
      return terms.every(term=>text.includes(term))
    }).sort((a,b)=>(b.releasedOn??"").localeCompare(a.releasedOn??"")||b.alias.localeCompare(a.alias,"en",{numeric:true})).slice(0,100)
  })
  app.post(path+"/apply",protect,async req=>{
    const actor=operator(req)
    const input=applyInput.parse(req.body)
    // Re-read outside the transaction. A moved branch requires fresh confirmation.
    const snapshot=await sourceSnapshot(input,true)
    const {digest}=snapshot
    if(input.digest!==digest)throw conflict()
    const selected=new Map(input.selected.map(item=>[item.model,item.revision]))
    return db.transaction(async tx=>{
      if((await readSource(tx,true)).revision!==input.revision)throw conflict()
      const marks=input.selected.map(()=>"?").join(",")
      const rows=await tx.rows<{profile:string}>("SELECT profile FROM catalog_models WHERE model_id IN ("+marks+") ORDER BY model_id"+(tx.driver==="mysql"?" FOR UPDATE":""),[...selected.keys()])
      const models:Model[]=rows.map(row=>JSON.parse(row.profile))
      const {changes}=difference(models,snapshot)
      if(changes.length!==selected.size||changes.some(change=>selected.get(change.model)!==change.revision))throw conflict()
      const byId=new Map(models.map(model=>[model.id,model]))
      const batchId=randomUUID()
      await tx.run("DELETE FROM model_price_rollback_batches")
      await tx.run("INSERT INTO model_price_rollback_batches(batch_id,created_at) VALUES(?,?)",[batchId,Date.now()])
      for(const {model,quote,revision,dateOnly} of changes){
        const entry=byId.get(model)!
        await tx.run("INSERT INTO model_price_rollback_items(batch_id,model_id,imported_revision,previous_official_price,previous_released_on) VALUES(?,?,?,?,?)",
          [batchId,model,revision+1,entry.officialPrice?JSON.stringify(entry.officialPrice):null,entry.releasedOn??null])
        if(!dateOnly)entry.officialPrice={input:quote.input,output:quote.output,asOf:quote.asOf,sourceUrl:quote.sourceUrl,source:input.provider??"repository"}
        if(quote.releasedOn)entry.releasedOn=quote.releasedOn
        entry.priceRevision=revision+1
        await tx.run("UPDATE catalog_models SET profile=? WHERE model_id=?",[JSON.stringify(entry),model])
        const summary=dateOnly?quote.releasedOn!:"USD / 1M · "+quote.input+" / "+quote.output+" · "+quote.asOf
        await recordChange(tx,actor,dateOnly?"更新型号发布日期":"导入官方报价",model,(input.provider??"GitHub")+" · "+summary+" · "+digest.slice(0,12))
      }
      await tx.run("UPDATE app_config SET revision=revision+1 WHERE config_id=1")
      return {updated:changes.length}
    })
  })
  app.get(path+"/rollback",{config:rate(60)},async req=>{
    operator(req)
    const [row]=await db.rows<{batch_id:string,created_at:number,count:number}>(
      "SELECT b.batch_id,b.created_at,COUNT(i.model_id) AS count FROM model_price_rollback_batches b LEFT JOIN model_price_rollback_items i ON i.batch_id=b.batch_id GROUP BY b.batch_id,b.created_at")
    return row?{available:true,batchId:row.batch_id,createdAt:Number(row.created_at),count:Number(row.count)}:{available:false,count:0}
  })
  app.post(path+"/rollback",protect,async req=>{
    const actor=operator(req)
    const {batchId}=rollbackInput.parse(req.body)
    return db.transaction(async tx=>{
      if(tx.driver==="mysql")await tx.rows("SELECT config_id FROM app_config WHERE config_id=1 FOR UPDATE")
      const [batch]=await tx.rows<{batch_id:string}>(
        "SELECT batch_id FROM model_price_rollback_batches WHERE batch_id=?"+(tx.driver==="mysql"?" FOR UPDATE":""),[batchId])
      if(!batch)throw new AppError(409,"最近一次报价导入已变更或撤销，请刷新后重试。")
      const items=await tx.rows<{model_id:string,imported_revision:number,previous_official_price:string|null,previous_released_on:string|null}>(
        "SELECT model_id,imported_revision,previous_official_price,previous_released_on FROM model_price_rollback_items WHERE batch_id=? ORDER BY model_id",[batchId])
      if(!items.length)throw new AppError(409,"撤销快照不完整，请刷新后重试。")
      const marks=items.map(()=>"?").join(",")
      const rows=await tx.rows<{profile:string}>(
        "SELECT profile FROM catalog_models WHERE model_id IN ("+marks+") ORDER BY model_id"+(tx.driver==="mysql"?" FOR UPDATE":""),items.map(item=>item.model_id))
      const models=rows.map(row=>JSON.parse(row.profile) as Model)
      const byId=new Map(models.map(model=>[model.id,model]))
      if(models.length!==items.length||items.some(item=>byId.get(item.model_id)?.priceRevision!==item.imported_revision))
        throw new AppError(409,"导入后已有型号价格被修改，整批撤销已取消以保护后续变更。")
      for(const item of items){
        const model=byId.get(item.model_id)!
        if(item.previous_official_price)model.officialPrice=JSON.parse(item.previous_official_price)
        else delete model.officialPrice
        if(item.previous_released_on)model.releasedOn=item.previous_released_on
        else delete model.releasedOn
        model.priceRevision=(model.priceRevision??0)+1
        await tx.run("UPDATE catalog_models SET profile=? WHERE model_id=?",[JSON.stringify(model),item.model_id])
        await recordChange(tx,actor,"撤销导入官方报价",item.model_id,"恢复批量导入前的官方报价与型号发布日期")
      }
      await tx.run("UPDATE app_config SET revision=revision+1 WHERE config_id=1")
      await tx.run("DELETE FROM model_price_rollback_batches WHERE batch_id=?",[batchId])
      return {updated:items.length}
    })
  })
  app.post(path+"/release",protect,async req=>{
    const {revision}=versionInput.parse(req.body)
    const {repository}=await saved(revision)
    const payload=await readRepository("api.github.com","/repos/"+repository+"/releases/latest")
    const tag=z.object({tag_name:z.string().regex(/^v?\d{1,8}\.\d{1,8}\.\d{1,8}$/),draft:z.literal(false),prerelease:z.literal(false)}).safeParse(payload)
    if(!tag.success)throw new AppError(422,"未找到有效的正式版本。")
    const latest=tag.data.tag_name.replace(/^v/,"")
    const current=manifest.version
    const newer=latest.localeCompare(current,"en",{numeric:true})>0
    return {current,latest,newer,url:"https://github.com/"+repository+"/releases/tag/"+tag.data.tag_name} satisfies ReleaseCheck
  })
  return (body:unknown)=>confirmedDirectoryModel(modelCreation.parse(body),()=>directorySnapshot(true))
}
