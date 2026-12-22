import test from "node:test"
import assert from "node:assert/strict"
import {mkdir,rm} from "node:fs/promises"
import {join,resolve} from "node:path"
import {pathToFileURL} from "node:url"
import {randomUUID} from "node:crypto"
import {build} from "esbuild"
import React from "react"
import {renderToStaticMarkup} from "react-dom/server"

test("企业资料上传卡片直接展示带水印预览，不显示水印添加状态文案",async t=>{
  const runtime=resolve(".runtime")
  await mkdir(runtime,{recursive:true})
  const output=join(runtime,"company-upload-render-"+randomUUID()+".mjs")
  t.after(()=>rm(output,{force:true}))
  await build({
    entryPoints:["src/company-form.tsx"],bundle:true,packages:"external",outfile:output,
    platform:"node",format:"esm",jsx:"automatic",target:"node22"
  })
  const {DocumentInput}=await import(pathToFileURL(output).href)
  const markup=renderToStaticMarkup(React.createElement(DocumentInput,{
    name:"license",member:"render-test",disabled:false,
    preview:{image:"UklGRg==",signature:"signature",expiresAt:Date.now()+60000},
    change:()=>{}
  }))
  assert.match(markup,/data:image\/webp;base64,UklGRg==/)
  assert.match(markup,/放大预览/)
  assert.doesNotMatch(markup,/正在添加水印|已添加水印/)
})
