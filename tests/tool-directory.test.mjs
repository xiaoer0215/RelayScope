import test from "node:test"
import assert from "node:assert/strict"
import {readFileSync} from "node:fs"
import {languages} from "../src/public-paths.ts"
import {tools,toolsDescription,toolCategories} from "../src/tool-catalog.ts"

test("工具导航区分厂商下载页、安装指南与官网，保留独立的千问客户端和命令行入口",()=>{
  const entries=new Map(tools.map(tool=>[tool.url,tool]))
  assert.equal(entries.size,tools.length)
  for(const tool of tools){
    const page=new URL(tool.url)
    assert.equal(page.protocol,"https:",tool.name)
    assert.equal(page.username+page.password,"",tool.name)
    assert.ok(Object.hasOwn(toolCategories,tool.category),tool.name)
  }
  for(const [url,category,destination] of [
    ["https://www.qianwen.com/download","client","download"],
    ["https://www.doubao.com/download","client","download"],
    ["https://yuanbao.tencent.com/download","client","download"],
    ["https://github.com/QwenLM/qwen-code#installation","cli","guide"],
    ["https://github.com/MoonshotAI/kimi-code#install","cli","guide"],
    ["https://www.kimi.com/","client","website"],
    ["https://opencode.ai/desktop#download","editor","download"]
  ]){
    const entry=entries.get(url)
    assert.ok(entry,url)
    assert.equal(entry.category,category,url)
    assert.equal(entry.destination,destination,url)
  }
})

test("工具导航的中文品牌、说明和页面简介在各语言中均有本地化内容",()=>{
  const dictionary=code=>JSON.parse(readFileSync(new URL("../src/locales/"+code+".json",import.meta.url),"utf8"))
  const keys=new Map(Object.entries(dictionary("zh-CN")).map(([key,value])=>[value,key]))
  const chinese=/\p{Script=Han}/u
  const copy=[toolsDescription,...Object.values(toolCategories),...tools.flatMap(tool=>[tool.name,tool.description])].filter(value=>chinese.test(value))
  for(const lang of Object.keys(languages)){
    const strings=dictionary(lang)
    for(const source of copy){
      const label=strings[keys.get(source)]
      assert.ok(label?.trim(),lang+" "+source)
      if(!lang.startsWith("zh")&&lang!=="ja")assert.doesNotMatch(label,chinese,lang+" "+source)
    }
  }
})
