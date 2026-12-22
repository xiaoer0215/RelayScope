import {z} from "zod"
import type {FastifyInstance} from "fastify"
import type {Database} from "./database.ts"
import {operator,rate} from "./auth.ts"
import {AppError,shortId,serviceId,modelDate} from "./validation.ts"
import {recordChange,dateOf,getServices} from "./repository.ts"
import {marketRates,sitePriceTerms} from "./market-rates.ts"
import {withModelPrice} from "./price-list.ts"
import type {Model} from "../src/data.ts"
import {rates,officialRates,registerPriceSource} from "./price-source.ts"

const input=z.object({
  model:shortId,revision:z.number().int().nonnegative(),
  price:rates.nullable().optional(),reset:z.literal(true).optional(),
  officialPrice:officialRates.nullable().optional(),releasedOn:modelDate.nullable().optional()
}).strict().refine(body=>{
  const changes=Number(body.price!==undefined)+Number(!!body.reset)+Number(body.officialPrice!==undefined)
  return changes===1||changes===0&&body.releasedOn!==undefined
})

export function registerModelPrices(app:FastifyInstance,db:Database,demo:boolean){
  const parseModel=registerPriceSource(app,db)
  app.get("/api/v1/market-rates",{config:rate(60)},async()=>marketRates(db))
  app.get("/api/v1/services/:id/pricing",{config:rate(60)},async req=>{
    const {id}=z.object({id:serviceId}).parse(req.params)
    const [site]=await getServices(db,false,id)
    if(!site||site.simulated&&!demo)throw new AppError(404,"未找到服务商")
    return sitePriceTerms(db,site,demo)
  })
  app.post("/api/v1/ops/model-price",{onRequest:app.csrfProtection,config:rate(80)},async req=>{
    const actor=operator(req)
    const {model,revision,price,reset,officialPrice,releasedOn}=input.parse(req.body)
    return db.transaction(async tx=>{
      const [row]=await tx.rows<{profile:string}>("SELECT profile FROM catalog_models WHERE model_id=?"+(tx.driver==="mysql"?" FOR UPDATE":""),[model])
      if(!row)throw new AppError(404,"未收录该型号")
      const data:Model=JSON.parse(row.profile)
      if((data.priceRevision??0)!==revision)throw new AppError(409,"价格已更新，请刷新后重试")
      data.priceRevision=revision+1
      if(releasedOn===null)delete data.releasedOn
      else if(releasedOn)data.releasedOn=releasedOn
      if(officialPrice===null)delete data.officialPrice
      else if(officialPrice)data.officialPrice={...officialPrice,source:"operator",asOf:dateOf(Date.now())}
      else if(reset)delete data.price
      else if(price!==undefined)data.price=price?{...price,asOf:dateOf(Date.now()),source:"operator"}:null
      await tx.run("UPDATE catalog_models SET profile=? WHERE model_id=?",[JSON.stringify(data),model])
      const result=withModelPrice(data)
      const current=officialPrice!==undefined?result.officialPrice:result.price
      const action=officialPrice!==undefined?"更新官方报价":price!==undefined||reset?"更新模型价格":"更新型号发布日期"
      const summary=[current?"USD / 1M · "+current.input+" / "+current.output:"未配置"]
      if(releasedOn!==undefined)summary.push("发布日期 "+(releasedOn??"清除"))
      await recordChange(tx,actor,action,model,summary.join(" · "),true)
      return result
    })
  })
  return parseModel
}
