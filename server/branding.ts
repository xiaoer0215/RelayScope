import type {FastifyInstance} from "fastify"
import {z} from "zod"
import {operator,rate} from "./auth.ts"
import type {Database} from "./database.ts"
import {configuration,recordChange} from "./repository.ts"
import {AppError,shortId} from "./validation.ts"
import {homeVerificationLimit} from "../src/config.ts"
import {homePlans} from "./probe/plan-summary.ts"
import {configurablePages} from "../src/page-visibility.ts"

const field=(limit:number)=>z.string().trim().min(1).max(limit).regex(/^[^<>\u0000-\u001f\u007f]+$/u,"请使用纯文本")
const siteSettings=z.object({
  revision:z.number().int().min(1),name:field(36),subtitle:field(96),
  description:field(320),keywords:field(250).or(z.literal("")),
  footerNote:z.string().transform(text=>text.replace(/\r\n?/g,"\n").trim()).pipe(z.string().max(160).regex(/^[^<>\u0000-\u0009\u000b-\u001f\u007f]*$/u,"请使用纯文本")).optional(),
  indexable:z.boolean(),sitemap:z.boolean(),defaultTarget:z.enum(["api","web"]).optional(),
  homeVerificationModels:z.array(shortId).max(homeVerificationLimit).refine(ids=>new Set(ids).size===ids.length).optional(),
  homeVerificationPopularModels:z.array(shortId).max(homeVerificationLimit).refine(ids=>new Set(ids).size===ids.length).optional(),
  hiddenPages:z.array(z.enum(configurablePages)).max(configurablePages.length).refine(pages=>new Set(pages).size===pages.length).optional()
}).strict()

export function registerBranding(app:FastifyInstance,db:Database){
  app.get("/api/v1/ops/branding/verification-models",async req=>{
    operator(req)
    return (await homePlans(db)).map(plan=>plan.model)
  })
  app.post("/api/v1/ops/branding",{onRequest:app.csrfProtection,config:rate(20),bodyLimit:6400},async req=>{
    const actor=operator(req)
    const input=siteSettings.parse(req.body)
    return db.transaction(async tx=>{
      if(tx.driver==="mysql")await tx.rows("SELECT config_id FROM app_config WHERE config_id=1 FOR UPDATE")
      const {settings}=await configuration(tx)
      if(input.revision!==settings.branding.revision)throw new AppError(409,"网站设置已变更，请刷新后再保存")
      const defaultTarget=input.defaultTarget??settings.branding.defaultTarget
      const footerNote=input.footerNote??settings.branding.footerNote
      const details=[input.name]
      const previous=settings.branding.homeVerificationModels
      const homeVerificationModels=input.homeVerificationModels??previous
      const previousPopular=settings.branding.homeVerificationPopularModels
      // Older clients do not send this field. Keep their edits compatible by
      // retaining only popular models that remain on the home page.
      const homeVerificationPopularModels=input.homeVerificationPopularModels??previousPopular.filter(id=>homeVerificationModels.includes(id))
      if(homeVerificationPopularModels.some(id=>!homeVerificationModels.includes(id)))
        throw new AppError(400,"热门验真型号必须同时加入首页展示")
      if(homeVerificationModels.join(",")!==previous.join(",")){
        // A retired model in an old configuration must not block unrelated edits.
        const added=homeVerificationModels.filter(id=>!previous.includes(id))
        if(added.length&&(await homePlans(tx,added)).length!==added.length)
          throw new AppError(409,"检测方案已更新，请刷新后重试")
        details.push("首页快捷验真 · "+homeVerificationModels.length+" 个型号")
      }
      if(homeVerificationPopularModels.join(",")!==previousPopular.join(",")){
        const added=homeVerificationPopularModels.filter(id=>!previousPopular.includes(id))
        if(added.length&&(await homePlans(tx,added)).length!==added.length)
          throw new AppError(409,"检测方案已更新，请刷新后重试")
        details.push("首页热门验真 · "+homeVerificationPopularModels.length+" 个型号")
      }
      if(footerNote!==settings.branding.footerNote)details.push(footerNote?"修改页脚说明":"恢复默认页脚说明")
      if(defaultTarget!==settings.branding.defaultTarget)details.push("默认监测来源 "+(defaultTarget==="web"?"在线率":"API 调用"))
      const hiddenPages=input.hiddenPages??settings.branding.hiddenPages
      const changed=configurablePages.filter(key=>settings.branding.hiddenPages.includes(key)!==hiddenPages.includes(key))
      if(changed.length)details.push(...changed.map(key=>(hiddenPages.includes(key)?"隐藏 ":"显示 ")+key))
      settings.branding={...input,defaultTarget,hiddenPages,footerNote,homeVerificationModels,homeVerificationPopularModels,revision:input.revision+1}
      await tx.run("UPDATE app_config SET settings=? WHERE config_id=1",[JSON.stringify(settings)])
      await recordChange(tx,actor,"更新网站设置","SEO",details.join(" · "),true)
      return settings.branding
    })
  })
}
