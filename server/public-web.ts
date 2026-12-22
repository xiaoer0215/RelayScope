import {builtResource} from "./preview.ts"
import {readFileSync} from "node:fs"
import type {FastifyInstance} from "fastify"
import type {ServiceRecord} from "../src/contracts.ts"
import {defaultBranding} from "../src/config.ts"
import {defaultLanguage,languages,pathParts,privatePages,publicPages,publicPath,redirectParams,siteRoute,type Language} from "../src/public-paths.ts"
import {rate} from "./auth.ts"
import {configuration,getModels} from "./repository.ts"
import type {Database} from "./database.ts"

const escape=(text:string)=>text.replaceAll("&","&amp;").replaceAll("<","&lt;").replaceAll(">","&gt;").replaceAll('"',"&quot;").replaceAll("'","&#39;")
const json=(data:unknown)=>JSON.stringify(data).replaceAll("<","\\u003c").replaceAll(">","\\u003e").replaceAll("&","\\u0026")
const localeCodes=Object.keys(languages) as Language[]
const guideNames=new Set(["basics","ratio","responses","google","anthropic","openai"])
const accountNames=new Set(["overview","verifications","wallet","listings","reviews","messages","support","benefits","security","merchant","publish","probe","business","profile","company"])
const legacyPages=new Map([["sitemap.php","sitemap.xml"],["robots.php","robots.txt"],["index.html",""],["index.php",""],["home",""],["sites.php","providers"],["sites.html","providers"],["submit.php","submit"],["submit.html","submit"],["progress.html","account/listings"],["progress.php","account/listings"]])
const slugs=Object.keys(publicPages).map(key=>key==="home"?"":key)
const isPrivate=(key:string)=>Object.hasOwn(privatePages,key)
const isPublic=(key:string)=>Object.hasOwn(publicPages,key)
const tidy=(str:string)=>str.replace(/\s+/g," ").trim().slice(0,200)
type Dictionary=Record<string,string>
type Site=Pick<ServiceRecord,"id"|"name"|"domain"|"summary"|"updated"|"simulated">

// Keep the crawlable index independent of sessions, measurement history and private reports.
async function directory(db:Database){
  const rows=await db.rows<{profile:string}>("SELECT profile FROM services WHERE active=1 ORDER BY ordinal_num")
  const sites=new Map<string,Site>()
  for(const {profile} of rows){
    const {id,name,domain,summary,updated,simulated}=JSON.parse(profile) as ServiceRecord
    sites.set(id,{id,name,domain,summary,updated,simulated})
  }
  const models=new Map((await getModels(db)).map(model=>[model.id,model]))
  const listed=[...sites.values()].filter(site=>!site.simulated)
  return {sites,models,listed}
}

export function publicWeb(app:FastifyInstance,db:Database,env:NodeJS.ProcessEnv,preview?:()=>string){
  const origin=env.PUBLIC_ORIGIN??""
  const resources=builtResource(()=>{
    const version=preview?.()
    let template=readFileSync(new URL("../dist/index.html",import.meta.url),"utf8")
    if(version)template=template.replace("</head>",'<meta name="local-preview" content="'+version+'"><script defer src="/__preview/client.js"></script></head>')
    const files=new Map<Language,string>(),dictionaries=new Map<Language,Dictionary>()
    for(const code of localeCodes){
      const file=readFileSync(new URL("../dist/locales/"+code+".json",import.meta.url),"utf8")
      files.set(code,file)
      dictionaries.set(code,JSON.parse(file))
    }
    const keys=new Map(Object.entries(dictionaries.get(defaultLanguage)!).map(([key,value])=>[value,key]))
    return {template,files,dictionaries,keys}
  },preview)
  for(const code of localeCodes){
    app.get("/locales/"+code+".json",{config:rate(180)},async(_,reply)=>reply.type("application/json; charset=utf-8")
      .header("Cache-Control",preview?"no-store":"private, max-age=300, must-revalidate").send(resources().files.get(code)))
  }
  let cache:{revision:number,contents:ReturnType<typeof directory>}|undefined
  function index(revision:number){
    if(cache?.revision===revision)return cache.contents
    const contents=directory(db).catch(error=>{if(cache?.contents===contents)cache=undefined;throw error})
    cache={revision,contents}
    return contents
  }
  app.get("/robots.txt",async(_,reply)=>{
    const {mode,settings:{branding}}=await configuration(db)
    const allowed=mode==="live"&&branding.indexable&&!!origin
    const rules=allowed?["Allow: /","Disallow: /api/","Disallow: /ops","Disallow: /supplier","Disallow: /account",
      ...(branding.sitemap?["Sitemap: "+origin+"/sitemap.xml"]:[])]:["Disallow: /"]
    return reply.type("text/plain; charset=utf-8").send(["User-agent: *",...rules,""].join("\n"))
  })
  async function sitemap(page:number){
    const {mode,revision,settings:{branding}}=await configuration(db)
    if(mode!=="live"||!branding.indexable||!branding.sitemap||!origin)return
    const {listed,models}=await index(revision)
    const paths=[...slugs,...[...models.keys()].map(id=>"model/"+id),...listed.map(siteRoute)]
    const header='<?xml version="1.0" encoding="UTF-8"?>\n'
    const ns=' xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">'
    const total=paths.length*localeCodes.length
    const count=Math.ceil(total/30000)
    if(!page&&count>1)return header+"<sitemapindex"+ns+Array.from({length:count},(_,i)=>"<sitemap><loc>"+escape(origin)+"/sitemap-"+(i+1)+".xml</loc></sitemap>").join("\n")+"</sitemapindex>"
    if(page>count||page&&count===1)return
    const start=Math.max(0,page-1)*30000
    const entries=[]
    for(let i=start;i<Math.min(total,start+30000);i++){
      const url=origin+publicPath(paths[i%paths.length],localeCodes[Math.floor(i/paths.length)])
      entries.push("<url><loc>"+escape(url)+"</loc></url>")
    }
    return header+"<urlset"+ns+entries.join("\n")+"</urlset>"
  }
  app.get("/*",{config:rate(180)},async(req,reply)=>{
    const url=new URL("http://local.invalid"+req.raw.url)
    const {path,lang}=pathParts(url.pathname)
    const params=url.searchParams
    const {keys,dictionaries,template}=resources()
    const dict=dictionaries.get(lang)!
    // Locale files use English source strings as keys while older server code
    // also passes the default-language value. Support both forms so the
    // server-rendered shell and 404 page follow the requested URL language.
    const translate=(value:string)=>dict[value]??dict[keys.get(value)??""]??value
    const missingResource=()=>reply.code(404).header("X-Robots-Tag","noindex,nofollow").type("text/plain; charset=utf-8").send(translate("页面不存在"))
    const missingPage=async()=>{
      const {settings:{branding}}=await configuration(db)
      const title=translate("Not found this page.")
      const description=translate("The link may have been invalid and can be searched again from the homepage.")
      const metadata=[
        "<title>"+escape(title+" · "+branding.name)+"</title>",
        '<meta name="robots" content="noindex,nofollow">',
        '<meta name="description" content="'+escape(description)+'">',
        '<meta name="public-origin" content="'+escape(origin)+'">',
        '<meta name="application-name" content="'+escape(branding.name)+'">'
      ].join("\n")
      const home=publicPath("",lang),providers=publicPath("providers",lang)
      const initial='<main class="not-found-server"><strong>404</strong><p>'+escape(title)+"</p><nav>"+
        '<a href="'+escape(home)+'">'+escape(translate("Return to the main page."))+"</a>"+
        '<a href="'+escape(providers)+'">'+escape(translate("Visit the service provider"))+"</a>"+
        "</nav></main><noscript><p>"+escape(description)+"</p></noscript>"
      const html=template.replace("<html lang=\"zh-CN\">","<html lang=\""+lang+"\" dir=\""+(lang==="ar"?"rtl":"ltr")+"\">")
        .replace(/<!--(metadata|initial)-->/g,(_,slot)=>slot==="metadata"?metadata:initial)
      return reply.code(404).header("X-Robots-Tag","noindex,nofollow").type("text/html; charset=utf-8").send(html)
    }
    if(path.startsWith("api/")||path.startsWith("assets/")||path.startsWith("locales/"))return missingResource()
    const map=url.pathname.match(/^\/sitemap(?:-([1-9]\d{0,4}))?\.xml$/)
    if(map){
      const xml=await sitemap(Number(map[1]??0))
      return xml?reply.type("application/xml; charset=utf-8").send(xml):missingResource()
    }
    const redirect=(dest:string,query="")=>reply.redirect(publicPath(dest,lang)+query,301)
    if(legacyPages.has(path))return redirect(legacyPages.get(path)!,redirectParams(params,false))
    const {revision,mode,settings:{branding:b}}=await configuration(db)
    const {listed,models,sites}=await index(revision)
    const legacy=path.match(/^(?:site\/(\d+)(?:\.html)?|(?:site|claim|go)\.php)$/)
    if(legacy){
      const oldId=legacy[1]||params.get("id")||params.get("site_id")||""
      if(!/^\d{1,16}$/.test(oldId))return missingPage()
      const [row]=await db.rows<{service_id:string}>("SELECT service_id FROM legacy_records WHERE kind='sites' AND source_id=?",[oldId])
      const target=row&&sites.get(row.service_id)
      if(!target||target.simulated)return missingPage()
      if(path==="claim.php")return redirect("account/merchant","?group="+encodeURIComponent(target.id))
      return redirect(siteRoute(target),redirectParams(params,true))
    }
    const [key,id,domain,...extra]=(path||"home").split("/")
    if(extra.length||key!=="site"&&domain!==undefined)return missingPage()
    if(key!=="site"&&key!=="model"&&!isPublic(key)&&!isPrivate(key))return missingPage()
    if(id&&!(["site","model","guide","account","report","check"].includes(key)))return missingPage()
    if(key==="account"&&id&&!accountNames.has(id)||key==="guide"&&id&&!guideNames.has(id))return missingPage()
    if((key==="report"||key==="check")&&!/^[a-z0-9_-]{1,70}$/.test(id??""))return missingPage()
    const site=key==="site"?sites.get(id):undefined
    const model=key==="model"?models.get(id):undefined
    if(key==="site"&&!site||key==="model"&&!model)return missingPage()
    if(site&&path!==siteRoute(site))return redirect(siteRoute(site),redirectParams(params,true))
    let publicReport:{providerName?:string,domain?:string,modelAlias?:string,model?:string,verdict?:string,testedAt?:number}|undefined
    if(key==="check"&&id){
      const [row]=await db.rows<{brief:string}>("SELECT p.brief FROM private_runs p JOIN run_visibility v ON v.run_id=p.run_id WHERE p.run_id=? AND v.is_shared=1 AND (v.expires_at=0 OR v.expires_at>?)",[id,Date.now()])
      if(row)publicReport=JSON.parse(row.brief)
      if(!publicReport){const [row]=await db.rows<{model:string,verdict:string,testedAt:number}>("SELECT c.model_id AS model,r.verdict,c.tested_at AS testedAt FROM model_checks c JOIN report_scores r ON r.run_id=c.run_id WHERE c.run_id=? AND c.is_published=1",[id]);if(row)publicReport=row}
    }
    const pagePath=key==="about"&&params.get("section")==="heat"?"heat":path
    const canonical=origin+publicPath(pagePath,lang)
    const canIndex=!!origin&&mode==="live"&&b.indexable&&(!isPrivate(key)||!!publicReport)&&!site?.simulated&&!(key==="verify"&&params.has("tab"))
    const local=(field:"description"|"subtitle"|"keywords")=>b[field]===defaultBranding[field]?translate(b[field]):b[field]
    const name=publicReport?(publicReport.providerName??publicReport.domain??translate("未收录服务商"))+" · "+(publicReport.modelAlias??publicReport.model??translate("验真报告")):pagePath==="heat"?translate(publicPages.heat):site?site.name+" · "+site.domain:model?model.name:key==="home"?local("subtitle"):translate({...publicPages,...privatePages}[key as keyof typeof publicPages])
    const title=name+" · "+b.name
    const description=site?tidy(site.name+" ("+site.domain+") · "+(site.summary||local("description"))):key==="home"?local("description"):tidy(name+" · "+local("description"))
    const robots=canIndex?"index,follow":"noindex,nofollow"
    const head=[
      "<title>"+escape(title)+"</title>",
      '<meta name="robots" content="'+robots+'">',
      '<meta name="description" content="'+escape(description)+'">',
      '<meta name="public-origin" content="'+escape(origin)+'">',
      '<meta name="application-name" content="'+escape(b.name)+'">',
      '<meta name="keywords" content="'+escape([site?.name,site?.domain,model?.name,local("keywords")].filter(Boolean).join(", "))+'">',
      '<meta property="og:site_name" content="'+escape(b.name)+'">',
      '<meta property="og:type" content="website">',
      '<meta property="og:title" content="'+escape(title)+'">',
      '<meta property="og:description" content="'+escape(description)+'">',
      '<meta property="og:locale" content="'+lang.replace("-","_")+'">'
    ]
    if(canIndex){
      head.push('<link rel="canonical" href="'+escape(canonical)+'">','<meta property="og:url" content="'+escape(canonical)+'">')
      for(const code of [...localeCodes,"x-default"] as const)head.push('<link rel="alternate" hreflang="'+code+'" href="'+escape(origin+publicPath(pagePath,code==="x-default"?defaultLanguage:code))+'">')
      const webpage={"@context":"https://schema.org","@type":publicReport?"Report":key==="home"?"WebSite":key==="providers"||key==="models"?"CollectionPage":"WebPage",name:key==="home"?b.name:name,url:canonical,description,inLanguage:lang,...(site?{about:{"@type":"Organization",name:site.name,url:"https://"+site.domain}}:{})}
      head.push('<script type="application/ld+json">'+json(webpage)+'</script>')
    }
    const links=(dest:string,title:string)=>'<a href="'+escape(publicPath(dest,lang))+'">'+escape(title)+'</a>'
    const navigation=Object.entries(publicPages).map(([k,v])=>links(k==="home"?"":k,translate(v))).join(" · ")
    const children=key==="providers"||key==="home"?listed.slice(0,key==="home"?20:1000).map(item=>links(siteRoute(item),item.name)):key==="models"?[...models.values()].map(item=>links("model/"+item.id,item.name)):[]
    const crawl=canIndex?'<main class="wrap crawl-page"><nav>'+navigation+'</nav><h1>'+escape(name)+'</h1><p>'+escape(description)+'</p>'+children.map(anchor=>"<div>"+anchor+"</div>").join("")+"</main>":""
    const initial='<div class="boot startup" role="status"><strong dir="auto">'+escape(b.name)+'</strong><span>'+escape(translate("正在加载评测数据…"))+'</span></div>'+
      '<noscript>'+(crawl||escape(name))+'</noscript>'
    const html=template.replace('<html lang="zh-CN">','<html lang="'+lang+'" dir="'+(lang==="ar"?"rtl":"ltr")+'">')
      .replace(/<!--(metadata|initial)-->/g,(_,slot)=>slot==="metadata"?head.join("\n"):initial)
    return reply.header("X-Robots-Tag",robots).type("text/html; charset=utf-8").send(html)
  })
}
