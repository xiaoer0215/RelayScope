import assert from "node:assert/strict"
import test from "node:test"
import {randomUUID} from "node:crypto"
import {mkdir,rm} from "node:fs/promises"
import {join,resolve} from "node:path"
import {pathToFileURL} from "node:url"
import {build} from "esbuild"
import React from "react"
import {renderToStaticMarkup} from "react-dom/server"
import {projectGptReport} from "../server/fingerprint/waiver.ts"
import {gptReport,targetModel,peerModel} from "./gpt-report.mjs"

test("报告、公开摘要和证书保留 GPT 实测权重与相近型号提示，不展示计分策略标签",async t=>{
  const rules={revision:1,pairs:[[targetModel,peerModel]],waiveAbove90:false}
  const threshold={revision:1,pairs:[],waiveAbove90:true}
  const directory=resolve(".runtime/tmp")
  await mkdir(directory,{recursive:true})
  const output=join(directory,"gpt-report-"+randomUUID()+".mjs")
  t.after(()=>rm(output,{force:true}))
  await build({stdin:{contents:[
    'export {ScoreBreakdown,summaryScore} from "./src/score.tsx"',
    'export {certificateConclusion,certificateEvidence} from "./src/certificate-art.ts"'
  ].join("\n"),resolveDir:resolve(".")},bundle:true,packages:"external",outfile:output,
    platform:"node",format:"esm",jsx:"automatic",target:"node24",define:{MODEL_ICONS:"{}"}})
  const {ScoreBreakdown,summaryScore,certificateConclusion,certificateEvidence}=await import(pathToFileURL(output).href)
  for(const [result,weight,paired] of [
    [projectGptReport(gptReport(.9387,.0561,false,{known:true,passed:true,requests:2}),rules),"93.87%",true],
    [projectGptReport(gptReport(.9135,.08),threshold),"91.35%",false]
  ]){
    const markup=renderToStaticMarkup(React.createElement(ScoreBreakdown,{report:result}))
    const evidence=certificateEvidence(result).join("\n")
    assert.equal(summaryScore(result),"渠道真实度 100")
    assert.ok(markup.includes(paired?"完全匹配":"部分通过"))
    assert.match(certificateConclusion(result),/渠道真实度 100\/100$/)
    for(const text of [markup,evidence]){
      assert.doesNotMatch(text,/免扣|平台按身份一致处理|仅数值指纹按满分计|所测型号权重超过 90%/)
      assert.ok(text.includes(weight))
      if(!paired)assert.match(text,/缓存读写/)
      assert.equal(text.includes("GPT-6.3 Astra 和 GPT-6.2 Astra"),paired)
      assert.equal(text.includes("难以区分具体版本"),paired)
    }
  }
})
