import type {FastifyInstance} from "fastify"
import {z} from "zod"
import {operator,rate} from "./auth.ts"
import type {Database} from "./database.ts"
import {configuration,recordChange} from "./repository.ts"
import {AppError} from "./validation.ts"
import {configurablePages} from "../src/page-visibility.ts"

const field=(limit:number)=>z.string().trim().min(1).max(limit).regex(/^[^<>\u0000-\u001f\u007f]+$/u,"请使用纯文本")
const siteSettings=z.object({
  revision:z.number().int().min(1),name:field(36),subtitle:field(96),
  description:field(320),keywords:field(250).or(z.literal("")),
  footerNote:z.string().transform(text=>text.replace(/\r\n?/g,"\n").trim()).pipe(z.string().max(160).regex(/^[^<>\u0000-\u0009\u000b-\u001f\u007f]*$/u,"请使用纯文本")).optional(),
  indexable:z.boolean(),sitemap:z.boolean(),defaultTarget:z.enum(["api","web"]).optional(),
  hiddenPages:z.array(z.enum(configurablePages)).max(configurablePages.length).refine(pages=>new Set(pages).size===pages.length).optional()
}).strict()

export function registerBranding(app:FastifyInstance,db:Database){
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
      if(footerNote!==settings.branding.footerNote)details.push(footerNote?"修改页脚说明":"恢复默认页脚说明")
      if(defaultTarget!==settings.branding.defaultTarget)details.push("默认监测来源 "+(defaultTarget==="web"?"在线率":"API 调用"))
      const hiddenPages=input.hiddenPages??settings.branding.hiddenPages
      const changed=configurablePages.filter(key=>settings.branding.hiddenPages.includes(key)!==hiddenPages.includes(key))
      if(changed.length)details.push(...changed.map(key=>(hiddenPages.includes(key)?"隐藏 ":"显示 ")+key))
      settings.branding={...input,defaultTarget,hiddenPages,footerNote,revision:input.revision+1}
      await tx.run("UPDATE app_config SET settings=? WHERE config_id=1",[JSON.stringify(settings)])
      await recordChange(tx,actor,"更新网站设置","SEO",details.join(" · "),true)
      return settings.branding
    })
  })
}
