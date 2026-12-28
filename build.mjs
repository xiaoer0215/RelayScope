import {readFileSync, writeFileSync, mkdirSync, readdirSync, existsSync, rmSync} from "node:fs"
import {dirname, join, resolve, relative} from "node:path"
import {createHash} from "node:crypto"
import {fileURLToPath} from "node:url"
import {build,transform} from "esbuild"
import {compile} from "@tailwindcss/node"
import {Scanner} from "@tailwindcss/oxide"

const root=dirname(fileURLToPath(import.meta.url))
process.chdir(root)
const target=resolve(root,"dist")
const read=path=>readFileSync(path,"utf-8")
const fontPath="node_modules/@fontsource-variable/public-sans/files/public-sans-latin-wght-normal.woff2"
const fontBytes=readFileSync(fontPath)
const uri=(path,type)=>"data:"+type+";base64,"+readFileSync(path).toString("base64")
const icons={}
for(const file of [
  "claude-color","gemini-color","openai","deepseek-color","qwen-color","kimi-color","grok","zhipu-color","minimax-color","mistral-color",
  "google-color","claudecode-color","codex-color","geminicli-color","cherrystudio-color","cursor","opencode","lmstudio","ollama",
  "doubao-color","yuanbao-color","trae-color","codebuddy-color","wenxin-color","chatglm-color","spark-color","hunyuan-color"
]){
  const key=file.replace(/-color$/,"")
  icons[key]=uri("node_modules/@lobehub/icons-static-svg/icons/"+file+".svg","image/svg+xml")
}
for(const name of ["vscode","postman","bruno"])icons[name]=uri("src/vendor/tool-icons/"+name+".svg","image/svg+xml")
icons.chatbox="data:image/png;base64,"+read("src/vendor/tool-icons/chatbox.png.b64").trim()
const {tools}=await import("./src/tool-catalog.ts")
for(const tool of tools)if(!Object.hasOwn(icons,tool.icon))throw Error("Missing tool icon: "+tool.name)
const fingerprint=value=>createHash("sha256").update(value).digest("hex").slice(0,16)
const {languages}=await import("./src/public-paths.ts")
const translations=Object.fromEntries(Object.keys(languages).map(code=>[code,read("src/locales/"+code+".json")]))
const localeVersions=Object.fromEntries(Object.entries(translations).map(([code,json])=>[code,fingerprint(json)]))
// The retry label must be available even when the locale request itself fails.
const localeRetry=Object.fromEntries(Object.entries(translations).map(([code,json])=>[code,JSON.parse(json)["Could not load the page. Retry"]]))
const worker=await build({entryPoints:["src/identity-worker.ts"],platform:"browser",target:"es2022",bundle:true,
  write:false,format:"iife",minify:true,legalComments:"inline"})
const workerJS=worker.outputFiles[0].text
const iqWorker=await build({entryPoints:["src/iq-worker.ts"],platform:"browser",target:"es2022",bundle:true,
  write:false,format:"iife",minify:true,legalComments:"inline"})
const iqJS=iqWorker.outputFiles[0].text
const bundle=await build({
  entryPoints:["src/start.ts"],platform:"browser",target:"es2022",bundle:true,write:false,format:"esm",splitting:true,
  outdir:join(target,"assets"),entryNames:"client",chunkNames:"chunks/[name]-[hash]",
  jsx:"automatic",define:{ "process.env.NODE_ENV":'"production"',MODEL_ICONS:JSON.stringify(icons),IDENTITY_WORKER_VERSION:JSON.stringify(fingerprint(workerJS)),IQ_WORKER_VERSION:JSON.stringify(fingerprint(iqJS)),LOCALE_VERSIONS:JSON.stringify(localeVersions),LOCALE_RETRY:JSON.stringify(localeRetry) },
  metafile:true,minify:true,legalComments:"inline"
})
const entryFile=bundle.outputFiles.find(file=>file.path.endsWith("client.js"))
if(!entryFile)throw Error("Missing client entry output")
const js=entryFile.text
const input=Object.keys(bundle.metafile.inputs).filter(p=>p.startsWith("src/")&&p.endsWith(".tsx"))
const scanner=new Scanner({sources:[]})
const candidates=scanner.scanFiles(input.map(path=>({content:read(path),extension:"tsx"})))
// Run Tailwind once so all @apply rules share one theme and one utility layer.
// The boundaries retain the original cascade when selecting page components.
const {pageStyles}=await import("./src/page-styles.ts")
const pages=pageStyles.filter(name=>name!=="install")
const reports=["site","verify","ops"]
const workspaces=["account","ops"]
const communityPages=["site","account","ops"]
const sections={
  styles:null,pages:null,monitor:null,responsive:null,discovery:null,"home-verification":["home"],
  station:["site"],product:pageStyles,"product-mobile":pages,"test-lab":reports,ops:["ops"],
  community:pages,member:communityPages,workbench:workspaces,international:pageStyles,"directory-ui":pages,
  "verification-ui":reports,"reference-library":reports,"manual-identity":reports,
  commerce:[...reports,"account"],"report-layout":[...reports,"account"],audit:reports,"behavior-report":reports,
  profiles:communityPages,governance:workspaces,rulebook:pages,"sign-in":["account"],"merchant-probe":workspaces,
  install:["install"],workspace:workspaces,"personal-workspace":["account"],"owner-workspace":["account"],
  "catalog-workspace":workspaces,"admin-workspace":["ops"],"account-records":["account"],
  "field-help":pageStyles,support:["docs","account","ops"],controls:pageStyles
}
// The compiler hoists comments. Use removable sentinel rules instead.
const cssSource=Object.keys(sections).map(name=>"rs-section-"+name+"{--rs:1}\n"+read("src/"+name+".css")).join("\n")+"\nrs-section-end{--rs:1}"
const compiler=await compile('@import "tailwindcss" source(none);\n'+cssSource,{base:root,onDependency(){}})
const font="/assets/public-sans.woff2?v="+fingerprint(fontBytes)
const styles=compiler.build(candidates).replace("PUBLIC_SANS_FILE",font)
const parts=styles.split(/rs-section-([a-z-]+)\s*\{\s*--rs:\s*1;?\s*\}/)
const sources={base:parts[0],...Object.fromEntries(pageStyles.map(name=>[name,""]))}
if(parts.length!==2*Object.keys(sections).length+3||parts.at(-2)!=="end")throw Error("Missing CSS section")
for(let i=1;i<parts.length-2;i+=2){
  const name=parts[i]
  if(!Object.hasOwn(sections,name)||!parts[i+1].trim())throw Error("Missing CSS section "+name)
  for(const route of sections[name]??["base"])sources[route]+=parts[i+1]
}
sources.base+=parts.at(-1) // Tailwind's generated @property rules.
const minifyCSS=async source=>(await transform(source,{loader:"css",minify:true,target:"es2022",legalComments:"inline"})).code
const bundles=Object.fromEntries(await Promise.all(Object.entries(sources).map(async([name,source])=>[name,await minifyCSS(source)])))
const versions=pageStyles.map(name=>'data-'+name+'="'+fingerprint(bundles[name])+'"').join(" ")
const css=await minifyCSS(parts.filter((_,index)=>index%2===0).join("")) // Existing tabs still use /assets/site.css.
const licenses=["shadcn","lobehub","tool-icons","chanshui","dubias","modeltrace"].map(n=>n+"\n"+read("licenses/"+n+".txt"))
const packages=new Set(["node_modules/@fontsource-variable/public-sans","node_modules/tailwindcss"])
for(const file of Object.keys(bundle.metafile.outputs).flatMap(k=>Object.keys(bundle.metafile.outputs[k].inputs))){
  if(!file.startsWith("node_modules/")) continue
  let folder=dirname(file)
  while(folder!==dirname(folder)&&folder!=="."){
    const found=readdirSync(folder).find(f=>/^licen[cs]e(\.md|\.txt)?$/i.test(f))
    if(found){packages.add(folder);break}
    folder=dirname(folder)
  }
}
for(const dir of [...packages].sort()){
  if(!existsSync(dir)) continue
  const found=readdirSync(dir).find(f=>/^licen[cs]e(\.md|\.txt)?$/i.test(f))
  if(found) licenses.push(dir.replace("node_modules/","")+"\n"+read(join(dir,found)))
}
const favicon="data:image/svg+xml,"+encodeURIComponent('<svg viewBox="0 0 36 36" xmlns="http://www.w3.org/2000/svg"><path fill="#f4512d" d="M0 33 15 3h10L9 33zm16-10L28 3h8L26 23zm0 3h10l7 7H21Z"/></svg>')
const html=[
  '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">',
  '<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">',
  '<meta name="theme-color" content="#ffffff"><!--metadata-->',
  '<link rel="icon" href="'+favicon+'">',
  '<meta name="page-styles" '+versions+'>',
  '<link rel="stylesheet" href="/assets/styles/base.css?v='+fingerprint(bundles.base)+'">',
  '<!--page-style--></head><body><div id="root"><!--initial--></div>',
  '<script type="module" src="/assets/client.js?v='+fingerprint(js)+'"></script>',
  '<!-- Third-party notices\n'+licenses.join("\n\n").replaceAll("-->","-- >")+'\n-->',
  '</body></html>'
].join("\n")
const reference=JSON.parse(translations["zh-CN"])
for(const code of Object.keys(languages)){
  const strings=JSON.parse(translations[code])
  const missing=Object.keys(reference).filter(key=>typeof strings[key]!=="string"||!strings[key].trim())
  if(missing.length||Object.keys(strings).length!==Object.keys(reference).length)
    throw Error("Incomplete locale "+code+" "+missing.slice(0,6).join(", "))
}
mkdirSync(join(target,"assets/styles"),{recursive:true})
for(const [name,source] of Object.entries(bundles))writeFileSync(join(target,"assets/styles/"+name+".css"),source)
writeFileSync(join(target,"assets/site.css"),css)
writeFileSync(join(target,"assets/public-sans.woff2"),fontBytes)
rmSync(join(target,"assets/chunks"),{recursive:true,force:true})
for(const file of bundle.outputFiles){
  const destination=join(target,"assets",relative(join(target,"assets"),file.path))
  mkdirSync(dirname(destination),{recursive:true})
  writeFileSync(destination,file.contents)
}
writeFileSync(join(target,"assets/identity-worker.js"),workerJS)
writeFileSync(join(target,"assets/iq-worker.js"),iqJS)
const localeDir=join(target,"locales")
mkdirSync(localeDir,{recursive:true})
for(const code of Object.keys(languages))writeFileSync(join(localeDir,code+".json"),translations[code])
// The HTTP shell can start fetching exactly the entry modules for this URL
// before the locale and catalog have finished loading. Never execute them early.
const modules=Object.fromEntries(Object.entries(bundle.metafile.outputs).flatMap(([file,output])=>{
  if(!output.entryPoint||!output.entryPoint.endsWith(".tsx"))return []
  const url="/"+relative(target,resolve(root,file)).replaceAll("\\","/")
  if(!/^\/assets\/chunks\/[\w-]+\.js$/.test(url))throw Error("Invalid module entry "+url)
  return [[output.entryPoint,url]]
}))
writeFileSync(join(target,"entries.json"),JSON.stringify({modules,localeVersions}),"utf8")
// The local preview publishes a build only after all assets have been written.
writeFileSync(join(target,"index.html"),html)
console.log("dist ·",Math.round(Buffer.byteLength(html+js+css)/1024),"KiB ·",input.length,"TSX ·",licenses.length,"notices")
