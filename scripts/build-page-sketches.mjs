import {readFileSync,writeFileSync,mkdirSync} from "node:fs"
import {resolve,join} from "node:path"
import {fileURLToPath} from "node:url"
import {build,transform} from "esbuild"
import {compile} from "@tailwindcss/node"
import {Scanner} from "@tailwindcss/oxide"

const root=resolve(fileURLToPath(new URL("..",import.meta.url)))
const output=join(root,"草图","页面改版-20261224")
const read=path=>readFileSync(join(root,path),"utf8")
const entries=["src/page-sketches.tsx","src/visuals.tsx","src/ui/button.tsx","src/ui/checkbox.tsx","src/ui/input.tsx","src/ui/utils.ts"]
const scanner=new Scanner({sources:[]})
const candidates=scanner.scanFiles(entries.map(path=>({content:read(path),extension:path.split(".").pop()})))
const compiler=await compile('@import "tailwindcss" source(none);\n'+read("src/styles.css")+"\n"+read("src/page-sketches.css"),{base:root,onDependency(){}})
const css=compiler.build(candidates).replace("PUBLIC_SANS_FILE","data:font/woff2;base64,"+readFileSync(join(root,"node_modules/@fontsource-variable/public-sans/files/public-sans-latin-wght-normal.woff2")).toString("base64"))
const transformed=await transform(css,{loader:"css",minify:true,target:"es2022"})
const bundle=await build({entryPoints:[join(root,"src/page-sketches.tsx")],bundle:true,write:false,format:"iife",platform:"browser",target:"es2022",jsx:"automatic",minify:true,legalComments:"none"})
mkdirSync(join(output,"assets"),{recursive:true})
writeFileSync(join(output,"assets/preview.css"),transformed.code)
writeFileSync(join(output,"assets/preview.js"),bundle.outputFiles[0].text)
const pages=[
  ["index","页面改版草图总览"],
  ["home","首页背景动效方案"],
  ["login","登录页重设计方案"],
  ["site","服务商详情重设计方案"],
]
for(const [page,title] of pages){
  const html='<!doctype html>\n<html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover"><meta name="robots" content="noindex,nofollow"><meta name="referrer" content="no-referrer"><meta name="theme-color" content="#ffffff"><meta http-equiv="Content-Security-Policy" content="default-src \'self\' data:; script-src \'self\'; style-src \'self\' \'unsafe-inline\'; img-src \'self\' data:; font-src \'self\' data:"><title>'+title+' · RelayScope</title><link rel="stylesheet" href="./assets/preview.css"></head><body data-page="'+page+'"><div id="root"></div><script defer src="./assets/preview.js"></script></body></html>\n'
  writeFileSync(join(output,page+".html"),html)
}
console.log("页面草图已生成到 草图/页面改版-20261224 · 4 个页面 · 本地 React、Tailwind 与项目 UI 组件")
