import test from "node:test"
import assert from "node:assert/strict"
import {mkdir,rm} from "node:fs/promises"
import {join,resolve} from "node:path"
import {pathToFileURL} from "node:url"
import {randomUUID} from "node:crypto"
import {build} from "esbuild"
import React from "react"
import {renderToStaticMarkup} from "react-dom/server"
import {parseFragment} from "parse5"

test("服务商异常记录每页固定六条，后续页替换记录并保留页码边界",async t=>{
  const directory=resolve(".runtime/tmp")
  await mkdir(directory,{recursive:true})
  const output=join(directory,"monitor-pagination-"+randomUUID()+".mjs")
  t.after(()=>rm(output,{force:true}))
  await build({stdin:{contents:[
    'export {Evidence} from "./src/monitor.tsx"',
    'export {Scope} from "./src/state.tsx"',
    'export {byId} from "./src/data.ts"',
    'export {historyFor} from "./src/health.ts"'
  ].join("\n"),resolveDir:resolve(".")},bundle:true,packages:"external",outfile:output,
    platform:"node",format:"esm",jsx:"automatic",target:"node24",define:{MODEL_ICONS:"{}"}})
  const {Evidence,Scope,byId,historyFor}=await import(pathToFileURL(output).href)
  const p=byId("cloudpier"),g=p.groups[0],model=g.models[0]
  const h=historyFor(p,g,"web","day",model)
  h.events=h.buckets[0].slices.slice(0,7).map((sample,index)=>[{...sample,note:"异常样本-"+(index+1),status:"down",code:"503"}])
  const render=num=>{
    const r={target:"web",bucket:0,period:"day",num,sample:-1,line:"main"}
    const markup=renderToStaticMarkup(React.createElement(Scope.Provider,{value:{r,patch:()=>{}}},
      React.createElement(Evidence,{p,g,model,h})))
    const root=parseFragment(markup)
    const find=(node,predicate)=>predicate(node)?node:(node.childNodes??[]).map(child=>find(child,predicate)).find(Boolean)
    const attr=(node,name)=>node.attrs?.find(item=>item.name===name)?.value
    const section=find(root,node=>attr(node,"class")==="incidents")
    const content=node=>node.nodeName==="#text"?node.value:(node.childNodes??[]).map(content).join("")
    const records=section.childNodes.filter(node=>node.tagName==="button").map(content)
    const pager=find(section,node=>attr(node,"class")?.split(" ").includes("incident-pages"))
    const previous=find(pager,node=>attr(node,"aria-label")==="上一页")
    const next=find(pager,node=>attr(node,"aria-label")==="下一页")
    return {markup,records,previousDisabled:attr(previous,"disabled")!==undefined,nextDisabled:attr(next,"disabled")!==undefined}
  }
  const first=render(1)
  assert.equal(first.records.length,6)
  assert.match(first.records[0],/异常样本-1/)
  assert.match(first.records.at(-1),/异常样本-6/)
  assert.match(first.markup,/1–6 条，共 7 条/)
  assert.equal(first.previousDisabled,true)
  assert.equal(first.nextDisabled,false)
  assert.doesNotMatch(first.markup,/查看全部|收起记录/)
  const second=render(2)
  assert.equal(second.records.length,1)
  assert.match(second.records[0],/异常样本-7/)
  assert.match(second.markup,/7–7 条，共 7 条/)
  assert.equal(second.previousDisabled,false)
  assert.equal(second.nextDisabled,true)
  assert.deepEqual(render(999).records,second.records)
})
