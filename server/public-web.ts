import {publicAnnouncement,recentAnnouncements} from "./announcements.ts"
import {builtResource} from "./preview.ts"
import {withPageStyle} from "./frontend-assets.ts"
import {sendDocument,versionedAsset} from "./http-content.ts"
import {readFileSync} from "node:fs"
import type {FastifyInstance} from "fastify"
import type {ServiceRecord} from "../src/contracts.ts"
import {defaultBranding} from "../src/config.ts"
import {isPageHidden} from "../src/page-visibility.ts"
import {reportDisclaimer,reportIdentity,reportTitle} from "../src/report-provider.ts"
import {displayVerdicts as verdicts,type DisplayVerdict as Verdict} from "../src/verification.ts"
import {outcomeSql} from "./report-outcomes.ts"
import {tools,toolsDescription} from "../src/tool-catalog.ts"
import {defaultLanguage,languages,pathParts,privatePages,publicPages,publicPath,providerPageName,redirectParams,ruleRedirect,siteRoute,type Language} from "../src/public-paths.ts"
import {rate} from "./auth.ts"
import {configuration,getModels} from "./repository.ts"
import {publicProfileText} from "./public-profile-text.ts"
import type {Database,Executor} from "./database.ts"

const escape=(text:string)=>text.replaceAll("&","&amp;").replaceAll("<","&lt;").replaceAll(">","&gt;").replaceAll('"',"&quot;").replaceAll("'","&#39;")
const json=(data:unknown)=>JSON.stringify(data).replaceAll("<","\\u003c").replaceAll(">","\\u003e").replaceAll("&","\\u0026")
const localeCodes=Object.keys(languages) as Language[]
const guideNames=new Set(["basics","ratio","responses","google","anthropic","openai"])
const accountNames=new Set(["overview","favorites","verifications","wallet","listings","reviews","messages","support","benefits","security","merchant","publish","probe","business","profile","company","replies"])
const legacyPages=new Map([["sitemap.php","sitemap.xml"],["robots.php","robots.txt"],["index.html",""],["index.php",""],["home",""],["sites.php","providers"],["sites.html","providers"],["submit.php","submit"],["submit.html","submit"],["progress.html","account/listings"],["progress.php","account/listings"]])
const slugs=Object.keys(publicPages).map(key=>key==="home"?"":key)
const isPrivate=(key:string)=>Object.hasOwn(privatePages,key)
const isPublic=(key:string)=>Object.hasOwn(publicPages,key)
const pageModules:Record<string,string>={
  home:"discovery",providers:"discovery",saved:"discovery",site:"station",status:"monitor",
  ranking:"leaderboard",model:"pages",models:"pages",report:"reports",reports:"reports",
  verify:"verify",check:"verify",login:"account",register:"account",account:"account",
  announcements:"messages",guide:"resources",tools:"tools",offers:"benefits",submit:"submit",
  ops:"ops/index",supplier:"supplier"
}
const tidy=(str:string)=>str.replace(/\s+/g," ").trim().slice(0,200)
type Dictionary=Record<string,string>
type Site=Pick<ServiceRecord,"id"|"name"|"domain"|"summary"|"updated"|"simulated">
type PublicReport={id:string,testedAt:number,service:string|null,model:string,verdict:Verdict,providerName:string|null,domain:string|null}

// Use the same visibility checks for HTML and XML. Only a single report lookup
// projects display fields. Sitemap queries never select report bodies or viewer data.
function reportSource(tx:Executor,line:string,id?:string){
  const mysql=tx.driver==="mysql"
  const field=(column:string,key:string)=>mysql
    ?"JSON_UNQUOTE(JSON_EXTRACT("+column+",'$."+key+"'))"
    :"json_extract("+column+",'$."+key+"')"
  const disabled=(column:string,key:string)=>"COALESCE("+field(column,key)+", '0') IN "+(mysql?"('0','false')":"(0,'0','false')")
  const enabledSite=disabled("s.profile","simulated")
  const member=mysql?"JSON_CONTAINS(JSON_EXTRACT(g.profile,'$.modelIds'),JSON_QUOTE(c.model_id))=1":
    "EXISTS (SELECT 1 FROM json_each(g.profile,'$.modelIds') listed WHERE listed.value=c.model_id)"
  const filter=(alias:string)=>alias+".tested_at BETWEEN 1 AND 253402300799999 AND "+(id?alias+".run_id=?":mysql
    ?alias+".run_id REGEXP '^[a-z0-9_-]{1,70}$'"
    :"length("+alias+".run_id) BETWEEN 1 AND 70 AND "+alias+".run_id NOT GLOB '*[^a-z0-9_-]*'")
  const personal="SELECT p.run_id AS id,p.tested_at AS testedAt"+
    (id?",s.service_id AS service,p.model_id AS model,"+outcomeSql(tx,"personal","p")+" AS verdict,"+field("p.brief","providerName")+" AS providerName,"+field("p.brief","domain")+" AS domain":"")+
    " FROM private_runs p JOIN run_visibility v ON v.run_id=p.run_id"+
    " LEFT JOIN services s ON s.service_id=v.service_id AND s.active=1 AND s.domain=v.bound_domain"+
    " WHERE v.is_shared=1 AND (v.expires_at=0 OR v.expires_at>?)"+
    " AND (v.service_id IS NULL OR (s.service_id IS NOT NULL AND "+enabledSite+"))"+
    " AND COALESCE("+field("p.brief","origin")+",'user')='user' AND "+filter("p")
  const platform="SELECT c.run_id AS id,c.tested_at AS testedAt"+
    (id?",c.service_id AS service,c.model_id AS model,"+outcomeSql(tx,"platform","c")+" AS verdict,NULL AS providerName,NULL AS domain":"")+
    " FROM model_checks c JOIN report_scores r ON r.run_id=c.run_id"+
    " JOIN services s ON s.service_id=c.service_id AND s.active=1"+
    " JOIN service_groups g ON g.service_id=c.service_id AND g.group_id=c.group_id"+
    " JOIN catalog_models m ON m.model_id=c.model_id"+
    " LEFT JOIN user_checks u ON u.run_id=c.run_id"+
    " LEFT JOIN target_history h ON h.service_id=c.service_id AND h.group_id=c.group_id AND h.model_id=c.model_id"+
    " WHERE c.is_published=1 AND c.origin IN ('collector','supplier') AND u.run_id IS NULL AND c.line_id=?"+
    " AND NOT EXISTS (SELECT 1 FROM private_runs existing WHERE existing.run_id=c.run_id)"+
    " AND (h.valid_from IS NULL OR c.tested_at>=h.valid_from) AND "+enabledSite+" AND "+disabled("g.profile","hidden")+
    " AND "+member+" AND "+filter("c")
  return {source:" FROM ("+personal+" UNION ALL "+platform+") public_reports",args:id?[Date.now(),id,line,id]:[Date.now(),line]}
}

// Free text can contain a pasted endpoint, account or key. Never derive a
// public name from an address, request alias, evidence, or a stale binding.
function publicIdentity(report:PublicReport,site?:Site){
  if(site)return {name:site.name,domain:site.domain}
  const {providerName,domain}=reportIdentity(report)
  return {name:providerName,domain}
}

// Keep the crawlable index independent of sessions, measurement history and private reports.
async function directory(db:Database){
  const rows=await db.rows<{profile:string}>("SELECT profile FROM services WHERE active=1 ORDER BY ordinal_num")
  const sites=new Map<string,Site>()
  for(const {profile} of rows){
    const {id,name,domain,summary,updated,simulated}=JSON.parse(profile) as ServiceRecord
    sites.set(id,{id,name,domain,summary:publicProfileText(summary),updated,simulated})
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
    const files=new Map<Language,Buffer>(),dictionaries=new Map<Language,Dictionary>()
    for(const code of localeCodes){
      const file=readFileSync(new URL("../dist/locales/"+code+".json",import.meta.url))
      files.set(code,file)
      dictionaries.set(code,JSON.parse(file.toString("utf8")))
    }
    const keys=new Map(Object.entries(dictionaries.get(defaultLanguage)!).map(([key,value])=>[value,key]))
    const assets=new Map<Language,ReturnType<typeof versionedAsset>>()
    const entries=JSON.parse(readFileSync(new URL("../dist/entries.json",import.meta.url),"utf8")) as {
      modules:Record<string,string>,localeVersions:Record<Language,string>
    }
    return {template,files,dictionaries,keys,assets,entries}
  },preview)
  for(const code of localeCodes){
    app.get("/locales/"+code+".json",{config:rate(180)},(req,reply)=>{
      const {assets,files}=resources()
      if(!assets.has(code))assets.set(code,versionedAsset(files.get(code)!,"application/json"))
      return assets.get(code)!(req,reply)
    })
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
    const {mode,revision,settings:{branding,lines}}=await configuration(db)
    if(mode!=="live"||!branding.indexable||!branding.sitemap||!origin)return
    const {listed,models}=await index(revision)
    const paths=[...slugs.filter(path=>!isPageHidden(path,branding.hiddenPages)),...(isPageHidden("models",branding.hiddenPages)?[]:[...models.keys()].map(id=>"model/"+id)),...listed.map(siteRoute)]
    const header='<?xml version="1.0" encoding="UTF-8"?>\n'
    const ns=' xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">'
    const {source,args}=reportSource(db,lines[0].id)
    const [{total}]=await db.rows<{total:number}>("SELECT COUNT(*) AS total"+source,args)
    const size=Math.floor(30000/localeCodes.length)
    const count=Math.ceil((paths.length+Number(total))/size)
    if(!page&&count>1)return header+"<sitemapindex"+ns+Array.from({length:count},(_,i)=>"<sitemap><loc>"+escape(origin)+"/sitemap-"+(i+1)+".xml</loc></sitemap>").join("\n")+"</sitemapindex>"
    if(page>count||page&&count===1)return
    const start=Math.max(0,page-1)*size
    const current=paths.slice(start,start+size)
    const offset=Math.max(0,start-paths.length)
    if(current.length<size&&offset<Number(total)){
      const reports=await db.rows<{id:string}>("SELECT id"+source+" ORDER BY testedAt DESC,id DESC LIMIT "+(size-current.length)+" OFFSET "+offset,args)
      for(const row of reports)if(/^[a-z0-9_-]{1,70}$/.test(row.id))current.push("check/"+row.id)
    }
    const entries=current.flatMap(path=>localeCodes.map(lang=>"<url><loc>"+escape(origin+publicPath(path,lang))+"</loc></url>"))
    return header+"<urlset"+ns+entries.join("\n")+"</urlset>"
  }
  app.get("/*",{config:rate(180)},async(req,reply)=>{
    const url=new URL("http://local.invalid"+req.raw.url)
    const {path,lang}=pathParts(url.pathname)
    if(path==="setup")return reply.redirect(publicPath("ops",lang))
    const params=url.searchParams
    const {keys,dictionaries,template:source,entries}=resources()
    const template=withPageStyle(source,path)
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
        (isPageHidden("providers",branding.hiddenPages)?"":'<a href="'+escape(providers)+'">'+escape(translate("Visit the service provider"))+"</a>")+
        "</nav></main><noscript><p>"+escape(description)+"</p></noscript>"
      const html=template.replace("<html lang=\"zh-CN\">","<html lang=\""+lang+"\" dir=\""+(lang==="ar"?"rtl":"ltr")+"\">")
        .replace(/<!--(metadata|initial)-->/g,(_,slot)=>slot==="metadata"?metadata:initial)
      return sendDocument(req,reply.code(404).header("X-Robots-Tag","noindex,nofollow"),"text/html",html)
    }
    if(path.startsWith("api/")||path.startsWith("assets/")||path.startsWith("locales/"))return missingResource()
    const map=url.pathname.match(/^\/sitemap(?:-([1-9]\d{0,4}))?\.xml$/)
    if(map){
      reply.header("Cache-Control","no-store")
      const xml=await sitemap(Number(map[1]??0))
      return xml?reply.type("application/xml; charset=utf-8").send(xml):missingResource()
    }
    const redirect=(dest:string,query="")=>reply.redirect(publicPath(dest,lang)+query,301)
    const {revision,mode,settings:{branding:b,lines}}=await configuration(db)
    const legacyPath=legacyPages.get(path)
    if(isPageHidden((legacyPath??path)+url.search,b.hiddenPages))return missingPage()
    if(legacyPath!==undefined)return redirect(legacyPath,redirectParams(params,false))
    const ruleTarget=ruleRedirect(path)
    if(ruleTarget)return redirect(ruleTarget)
    const legacy=path.match(/^(?:site\/(\d+)(?:\.html)?|(?:site|claim|go)\.php)$/)
    const [key,id,domain,...extra]=(path||"home").split("/")
    const needsDirectory=legacy||["home","providers","site","models","model","check"].includes(key)
    const directory=needsDirectory?await index(revision):undefined
    if(legacy){
      const oldId=legacy[1]||params.get("id")||params.get("site_id")||""
      if(!/^\d{1,16}$/.test(oldId))return missingPage()
      const [row]=await db.rows<{service_id:string}>("SELECT service_id FROM legacy_records WHERE kind='sites' AND source_id=?",[oldId])
      const target=row&&directory?.sites.get(row.service_id)
      if(!target||target.simulated)return missingPage()
      if(path==="claim.php")return isPageHidden("account/merchant",b.hiddenPages)?missingPage():redirect("account/merchant","?group="+encodeURIComponent(target.id))
      return redirect(siteRoute(target),redirectParams(params,true))
    }
    if(extra.length||key!=="site"&&domain!==undefined)return missingPage()
    if(key!=="site"&&key!=="model"&&!isPublic(key)&&!isPrivate(key))return missingPage()
    if(id&&!(["site","model","guide","account","report","check","announcements"].includes(key)))return missingPage()
    if(key==="account"&&id&&!accountNames.has(id)||key==="guide"&&id&&!guideNames.has(id))return missingPage()
    if((key==="report"||key==="check")&&!/^[a-z0-9_-]{1,70}$/.test(id??""))return missingPage()
    const notice=key==="announcements"&&id?await publicAnnouncement(db,id):undefined
    if(key==="announcements"&&id&&!notice)return missingPage()
    if(notice)reply.header("Cache-Control","no-store")
    const site=key==="site"?directory?.sites.get(id):undefined
    const model=key==="model"?directory?.models.get(id):undefined
    if(key==="site"&&(!site||mode==="live"&&site.simulated))return missingPage()
    if(key==="model"&&!model)return missingPage()
    if(site&&path!==siteRoute(site))return redirect(siteRoute(site),redirectParams(params,true))
    const indexable=!!origin&&mode==="live"&&b.indexable
    let publicReport:PublicReport|undefined
    if(key==="check"&&id){
      reply.header("Cache-Control","private, no-store")
      reply.header("Vary","Accept")
      if(indexable){
        const {source,args}=reportSource(db,lines[0].id,id)
        const [row]=await db.rows<PublicReport>("SELECT *"+source,args)
        if(row?.id===id)publicReport=row
      }
    }
    const pagePath=key==="about"&&params.get("section")==="heat"?"positions":path
    const canonical=origin+publicPath(pagePath,lang)
    const canIndex=indexable&&(!isPrivate(key)||!!publicReport)&&!site?.simulated&&!(key==="verify"&&params.has("tab"))
    const local=(field:"description"|"subtitle"|"keywords")=>b[field]===defaultBranding[field]?translate(b[field]):b[field]
    const linked=publicReport?.service?directory?.sites.get(publicReport.service):undefined
    const identity=publicReport?publicIdentity(publicReport,linked):undefined
    const target=publicReport?directory?.models.get(publicReport.model):undefined
    const tested=publicReport?new Date(Number(publicReport.testedAt)):undefined
    const day=tested?.toLocaleDateString(lang,{timeZone:"Asia/Shanghai",year:"numeric",month:"short",day:"numeric"})
    const result=publicReport&&Object.hasOwn(verdicts,publicReport.verdict)?translate(verdicts[publicReport.verdict]):undefined
    const name=publicReport?[identity?.name??translate("自定义接口"),target?.name??translate("自定义模型"),translate(reportTitle)].join(" · "):
      notice?notice.title+" · "+translate(publicPages.announcements):pagePath==="positions"?translate(publicPages.positions):site?providerPageName(site.name,translate):model?model.name:key==="home"?local("subtitle"):translate({...publicPages,...privatePages}[key as keyof typeof publicPages])
    const title=name+(site&&lang.startsWith("zh")?"丨":" · ")+b.name
    const description=publicReport?tidy([name,day,result,identity?.domain!==identity?.name&&identity?.domain].filter(Boolean).join(" · ")):
      notice?tidy(notice.body):key==="tools"?translate(toolsDescription):site?tidy(site.name+" ("+site.domain+") · "+(site.summary||local("description"))):key==="home"?local("description"):tidy(name+" · "+local("description"))
    const robots=canIndex?"index,follow":"noindex,nofollow"
    const reportMetadata=key==="check"&&req.headers.accept==="application/json"
    if(reportMetadata&&!publicReport)return reply.header("X-Robots-Tag",robots).type("application/json").send("null")
    const head=[
      "<title>"+escape(title)+"</title>",
      '<meta name="robots" content="'+robots+'">',
      '<meta name="description" content="'+escape(description)+'">',
      '<meta name="public-origin" content="'+escape(origin)+'">',
      '<meta name="application-name" content="'+escape(b.name)+'">',
      '<meta name="keywords" content="'+escape([...new Set([site?.name,site?.domain,model?.name,identity?.name,identity?.domain,target?.name,local("keywords")].filter(Boolean))].join(", "))+'">',
      '<meta property="og:site_name" content="'+escape(b.name)+'">',
      '<meta property="og:type" content="'+(publicReport||notice?"article":"website")+'">',
      '<meta property="og:title" content="'+escape(title)+'">',
      '<meta property="og:description" content="'+escape(description)+'">',
      '<meta property="og:locale" content="'+lang.replace("-","_")+'">'
    ]
    for(const code of new Set([defaultLanguage,lang])){
      head.push('<link rel="preload" as="fetch" crossorigin href="/locales/'+code+'.json?v='+entries.localeVersions[code]+'">')
    }
    for(const name of ["main",pageModules[key]]){
      const module=name&&entries.modules["src/"+name+".tsx"]
      if(module)head.push('<link rel="modulepreload" href="'+escape(module)+'">')
    }
    if(key==="supplier")head.push('<meta name="hidden-pages" content="'+escape(b.hiddenPages.join(" "))+'">')
    if(canIndex){
      head.push('<link rel="canonical" href="'+escape(canonical)+'">','<meta property="og:url" content="'+escape(canonical)+'">')
      for(const code of [...localeCodes,"x-default"] as const)head.push('<link rel="alternate" hreflang="'+code+'" href="'+escape(origin+publicPath(pagePath,code==="x-default"?defaultLanguage:code))+'">')
      const webpage={"@context":"https://schema.org","@type":publicReport?"Report":notice?"Article":key==="home"?"WebSite":key==="providers"||key==="models"||key==="tools"?"CollectionPage":"WebPage",name:key==="home"?b.name:name,url:canonical,description,inLanguage:lang,
        ...(site?{about:{"@type":"Organization",name:site.name,url:"https://"+site.domain}}:{}),
        ...(notice?{headline:notice.title,datePublished:new Date(Number(notice.createdAt)).toISOString()}:{}),
        ...(tested?{headline:name,datePublished:tested.toISOString(),publisher:{"@type":"Organization",name:b.name,url:origin},
          about:[
            ...(identity?.name?[{"@type":"Organization",name:identity.name,...(identity.domain?{url:"https://"+identity.domain}:{}),...(linked?{mainEntityOfPage:origin+publicPath(siteRoute(linked),lang)}:{})}]:[]),
            {"@type":"Thing",name:target?.name??translate("自定义模型"),...(target&&!isPageHidden("models",b.hiddenPages)?{url:origin+publicPath("model/"+target.id,lang)}:{})}
          ]}:{})}
      if(reportMetadata)return reply.header("X-Robots-Tag",robots).send(webpage)
      head.push('<script type="application/ld+json">'+json(webpage)+'</script>')
    }
    const links=(dest:string,title:string)=>'<a href="'+escape(publicPath(dest,lang))+'">'+escape(title)+'</a>'
    const navigation=Object.entries(publicPages).filter(([key])=>!isPageHidden(key,b.hiddenPages)).map(([k,v])=>links(k==="home"?"":k,translate(v))).join(" · ")
    const children=directory&&(key==="providers"||key==="home")?directory.listed.slice(0,key==="home"?30:1000).map(item=>links(siteRoute(item),item.name)):directory&&key==="models"?[...directory.models.values()].map(item=>links("model/"+item.id,item.name)):[]
    if(key==="announcements"&&!notice&&canIndex){
      for(const row of await recentAnnouncements(db))children.push(links("announcements/"+row.id,row.title))
    }
    if(key==="tools")for(const tool of tools)children.push('<a href="'+escape(tool.url)+'" target="_blank" rel="noopener noreferrer" title="'+escape(translate("在新标签页打开"))+'">'+escape(translate(tool.name))+'</a>')
    if(linked)children.push(links(siteRoute(linked),linked.name))
    if(target&&!isPageHidden("models",b.hiddenPages))children.push(links("model/"+target.id,target.name))
    const crawl=canIndex?'<main class="wrap crawl-page"><nav>'+navigation+'</nav><h1>'+escape(name)+'</h1><p>'+escape(notice?.body??description)+'</p>'+(publicReport?'<p>'+escape(translate(reportDisclaimer))+'</p>':'')+children.map(anchor=>"<div>"+anchor+"</div>").join("")+"</main>":""
    const initial='<div class="boot startup" role="status"><strong dir="auto">'+escape(b.name)+'</strong><span>'+escape(translate("正在加载评测数据…"))+'</span></div>'+
      '<noscript>'+(crawl||escape(name))+'</noscript>'
    const html=template.replace('<html lang="zh-CN">','<html lang="'+lang+'" dir="'+(lang==="ar"?"rtl":"ltr")+'">')
      .replace(/<!--(metadata|initial)-->/g,(_,slot)=>slot==="metadata"?head.join("\n"):initial)
    return sendDocument(req,reply.header("X-Robots-Tag",robots),"text/html",html)
  })
}
