import {buildDubiasBank,downloadDubias,parseDubiasSnapshot,dubiasRevision,supplementRevision} from "../server/fingerprint/dubias.ts"
import {claudeUsageReferences} from "../src/chanshui-claude.ts"
import {mappedReferences} from "../src/fingerprint-types.ts"
import {fingerprintFileSchema} from "../server/fingerprint/schema.ts"
import {readFile,mkdir,writeFile} from "node:fs/promises"
import {createHash} from "node:crypto"
import {isDeepStrictEqual} from "node:util"
const root=new URL("../",import.meta.url)
const offline=process.argv[2]==="--check-local"
const check=offline||process.argv[2]==="--check"
const online=check&&!offline
const upstream="kiss-kedaya/chanshui"
const api="https://api.github.com/repos/"+upstream
// Both repositories are fixed. Never follow a URL from a data file.
async function download(url,limit,accept="application/vnd.github+json"){
  const response=await fetch(url,{signal:AbortSignal.timeout(20000),redirect:"error",credentials:"omit",headers:{Accept:accept}})
  if(!response.ok||!response.body)throw Error("Chanshui returned HTTP "+response.status)
  const chunks=[]
  let size=0
  for await(const chunk of response.body){
    size+=chunk.length
    if(size>limit)throw Error("Chanshui file exceeds the expected size")
    chunks.push(chunk)
  }
  return Buffer.concat(chunks)
}
const revision=check?(process.argv[3]??(online?JSON.parse(await download(api+"/commits/main",4*1024*1024)).sha:supplementRevision)):
  process.argv[2]??supplementRevision
const numericRevision=process.argv[check?4:3]??(online?undefined:dubiasRevision)
if(numericRevision!==undefined&&!/^[a-f0-9]{40}$/.test(numericRevision))throw Error("Use a full Dubias commit SHA")
if(!check&&revision!==supplementRevision)throw Error("Review and pin the Chanshui supplement revision before writing")
if(!/^[a-f0-9]{40}$/.test(revision))throw Error("Use a full Chanshui commit SHA")
const reference=new URL("../.runtime/references/chanshui-"+revision.slice(0,8)+"/",import.meta.url)
const tree=JSON.parse(online?await download(api+"/git/trees/"+revision+"?recursive=1",4*1024*1024):await readFile(new URL("tree.json",reference),"utf8"))
if(tree.sha!==revision||tree.truncated||!Array.isArray(tree.tree))throw Error("Unexpected or incomplete Chanshui tree")
async function verifiedFile(name,asText=false){
  const entry=tree.tree.find(item=>item.path===name&&item.type==="blob")
  if(!entry||!Number.isSafeInteger(entry.size)||entry.size<1||entry.size>8*1024*1024)throw Error("Invalid upstream entry: "+name)
  let raw
  if(!online)raw=await readFile(new URL(name,reference))
  else{
    if(!/^[0-9a-f]{40}$/.test(entry.sha))throw Error("Invalid upstream SHA: "+name)
    try{
      raw=await download(api+"/git/blobs/"+entry.sha,entry.size,"application/vnd.github.raw+json")
    }catch(primary){
      try{raw=await download("https://raw.githubusercontent.com/"+upstream+"/"+revision+"/"+name,entry.size,"*/*")}
      catch(secondary){throw new AggregateError([primary,secondary],"Could not download Chanshui file: "+name)}
    }
  }
  const sha=createHash("sha1").update("blob "+raw.length+"\0").update(raw).digest("hex")
  if(raw.length!==entry.size||sha!==entry.sha)throw Error("Upstream file mismatch: "+name)
  return asText?raw.toString("utf8"):JSON.parse(raw)
}
const [raw,extras,tokens,license]=await Promise.all([
  verifiedFile("internal/fingerprint/bank.generated.json"),verifiedFile("internal/fingerprint/local.references.json"),
  verifiedFile("internal/tokenizer/tokenizer_bank.json"),verifiedFile("LICENSE",true)
])
const behavior=raw.behavioral.models.map(({modelId:id,displayName:label,family,refusalLadder:r,formatting:f,uncertainty:u})=>({
  id,label,family,features:[r.avgRefusalLengthAvg/4000,r.firstRefusalRungAvg/8,f.usesEmDashRate,
    f.headerDepthAvg/5,Number(f.bulletCharMode==="1."),u.isRoundRate].map(x=>Math.max(0,Math.min(1,x)))
}))
if(!behavior.length||behavior.some(row=>!row.id||!row.label||!row.family||!row.features.every(Number.isFinite)))throw Error("Invalid behavioral bank")
const dubias=new URL("../.runtime/references/dubias-"+numericRevision?.slice(0,8)+"/",import.meta.url)
const snapshot=online?await downloadDubias(numericRevision):parseDubiasSnapshot(
  JSON.parse(await readFile(new URL("tree.json",dubias),"utf8")),await readFile(new URL("data/unified_bank.json",dubias)),numericRevision)
const supplemental=extras.map(({id,display_name,family,family_name,aliases,samples})=>({id,display_name,family,family_name,aliases,samples}))
const data=buildDubiasBank(snapshot,supplemental,tokens,revision)
const {numeric}=data
if(check){
  const local=fingerprintFileSchema.parse(JSON.parse(await readFile(new URL("server/data/numeric-reference.json",root),"utf8")))
  // Match the JSON written by the importer. Optional properties with an
  // undefined value (aliases, tokenizer alternatives) are absent on disk.
  const candidate=JSON.parse(JSON.stringify(data))
  const prior=JSON.parse(await readFile(new URL("src/chanshui-behavior.json",root),"utf8"))
  const controls=await verifiedFile("internal/claudecheck/fingerprint.go",true)
  const refs=controls.match(/var hiRefs\s*=\s*\[\]struct[\s\S]*?\}\s*\{([\s\S]*?)\n\}/)?.[1]
  if(!refs)throw Error("Review updated Chanshui hiRefs format")
  const hi=new Map([...refs.matchAll(/\{\s*"([^"]+)"\s*,\s*(\d+)\s*\}/g)].map(m=>["claude-"+m[1],Number(m[2])]))
  const models=claudeUsageReferences.map(({model,tokens})=>({
    model,hiInputTokens:hi.get(model)??null,hiMatches:hi.get(model)===tokens,
    numericReferences:mappedReferences(numeric.models,[model])
  }))
  console.log(JSON.stringify({source:data.source,sourceCommit:data.sourceCommit,supplementCommit:revision,localCommit:local.sourceCommit,
    counts:{numeric:numeric.models.length,extra:extras.length,behavior:behavior.length,tokenizer:data.tokenizer.classes.length},
    changed:{numeric:!isDeepStrictEqual(local.numeric,candidate.numeric),behavior:!isDeepStrictEqual(prior.models,behavior),
      tokenizer:!isDeepStrictEqual(local.tokenizer,candidate.tokenizer)},models},null,2))
  process.exit(0)
}
await mkdir(new URL("server/data/",root),{recursive:true})
const content=JSON.stringify(data)
const index={source:data.source,commit:data.sourceCommit,label:data.label,bytes:Buffer.byteLength(content),
  checksum:createHash("sha256").update(content).digest("hex"),minimum:numeric.minimum_valid_numbers,
  models:numeric.models.map(m=>({id:m.id,display_name:m.display_name,family:m.family,family_name:m.family_name,
    aliases:m.aliases??[],response_count:m.response_count??m.reference_samples,valid_number_count:m.counts.reduce((n,x)=>n+x,0)}))}
await writeFile(new URL("server/data/chanshui-supplements.json",root),JSON.stringify({revision,items:supplemental})+"\n")
await writeFile(new URL("src/chanshui-index.json",root),JSON.stringify(index)+"\n")
await writeFile(new URL("src/chanshui-behavior.json",root),
  '{\n  "sourceCommit": "'+revision+'",\n  "models": [\n'+behavior.map(row=>"    "+JSON.stringify(row)).join(",\n")+"\n  ]\n}\n")
await writeFile(new URL("server/data/numeric-reference.json",root),content)
await writeFile(new URL("licenses/chanshui.txt",root),license)
console.log(JSON.stringify({models:data.numeric.models.length,tokenizerClasses:tokens.classes.length,sourceCommit:data.sourceCommit,bytes:content.length,checksum:createHash("sha256").update(content).digest("hex")}))
