import {mergeReference} from "../src/chanshui-numeric.ts"
import {fingerprintFileSchema,numericBankSchema} from "../server/fingerprint/schema.ts"
import {readFile,mkdir,writeFile,copyFile} from "node:fs/promises"
import {createHash} from "node:crypto"
const root=new URL("../",import.meta.url)
const revision=process.argv[2]??"329cd9b15858d250a76df536d5b6520817b14a58"
if(!/^[a-f0-9]{40}$/.test(revision))throw Error("Use a full Chanshui commit SHA")
const reference=new URL("../.runtime/references/chanshui-"+revision.slice(0,8)+"/",import.meta.url)
const tree=JSON.parse(await readFile(new URL("tree.json",reference),"utf8"))
if(tree.sha!==revision)throw Error("Unexpected reference revision")
async function verifiedFile(name){
  const raw=await readFile(new URL(name,reference))
  const sha=createHash("sha1").update("blob "+raw.length+"\0").update(raw).digest("hex")
  if(sha!==tree.tree.find(item=>item.path===name)?.sha)throw Error("Upstream file mismatch: "+name)
  return JSON.parse(raw)
}
const raw=await verifiedFile("internal/fingerprint/bank.generated.json")
const behavior=raw.behavioral.models.map(({modelId:id,displayName:label,family,refusalLadder:r,formatting:f,uncertainty:u})=>({
  id,label,family,features:[r.avgRefusalLengthAvg/4000,r.firstRefusalRungAvg/8,f.usesEmDashRate,
    f.headerDepthAvg/5,Number(f.bulletCharMode==="1."),u.isRoundRate].map(x=>Math.max(0,Math.min(1,x)))
}))
if(!behavior.length||behavior.some(row=>!row.id||!row.label||!row.family||!row.features.every(Number.isFinite)))throw Error("Invalid behavioral bank")
const numeric=numericBankSchema.parse(raw.numeric)
const extras=await verifiedFile("internal/fingerprint/local.references.json")
for(const extra of extras)mergeReference(numeric,extra)
const tokens=await verifiedFile("internal/tokenizer/tokenizer_bank.json")
const data=fingerprintFileSchema.parse({
  format:"relayscope-numeric-v1",label:"Chanshui 数值参考 · 2026-12-20",
  source:"https://github.com/kiss-kedaya/chanshui",sourceCommit:tree.sha,
  notice:"第三方参考采样，不代表官方认证。参考型号名称来自上游记录，部分采样可能经第三方网关。候选权重仅表示当前参考库内的相对匹配程度。",
  upstream:{repository:raw.source.repository,commit:raw.source.commit,path:raw.source.path},
  numeric,tokenizer:{schema:tokens.schema,generated_at:tokens.generated_at,wrapper:tokens.wrapper,
    probes:tokens.probes.map(({id,text})=>({id,text})),classes:tokens.classes.map(({id,series,counts,alternatives})=>({id,series,counts,alternatives}))}
})
await mkdir(new URL("server/data/",root),{recursive:true})
const content=JSON.stringify(data)
const index={source:data.source,commit:revision,label:data.label,bytes:Buffer.byteLength(content),
  checksum:createHash("sha256").update(content).digest("hex"),minimum:numeric.minimum_valid_numbers,
  models:numeric.models.map(m=>({id:m.id,display_name:m.display_name,family:m.family,family_name:m.family_name,
    aliases:m.aliases??[],response_count:m.response_count??m.reference_samples,valid_number_count:m.counts.reduce((n,x)=>n+x,0)}))}
await writeFile(new URL("src/chanshui-index.json",root),JSON.stringify(index)+"\n")
await writeFile(new URL("src/chanshui-behavior.json",root),
  '{\n  "sourceCommit": "'+revision+'",\n  "models": [\n'+behavior.map(row=>"    "+JSON.stringify(row)).join(",\n")+"\n  ]\n}\n")
await writeFile(new URL("server/data/numeric-reference.json",root),content)
await copyFile(new URL("LICENSE",reference),new URL("licenses/chanshui.txt",root))
console.log(JSON.stringify({models:data.numeric.models.length,tokenizerClasses:tokens.classes.length,sourceCommit:data.sourceCommit,bytes:content.length,checksum:createHash("sha256").update(content).digest("hex")}))
