// Pinned offline comparison. Never import code or read keys from the running service.
import {readFileSync,mkdirSync,mkdtempSync,writeFileSync,rmSync} from "node:fs"
import {createHash} from "node:crypto"
import {execFileSync} from "node:child_process"
import {fileURLToPath} from "node:url"
import {resolve} from "node:path"
import assert from "node:assert/strict"
import {decodeDetector,analyzeSharedOutputs} from "../src/vendor/dubias/engine.mjs"
import index from "../src/vendor/dubias/index.json" with {type:"json"}
import {classifyIdentity,manualNumbers,validateSamples} from "../src/identity-samples.ts"
import {createIdentityEngine} from "../src/identity-engine.ts"
import {defaultNumericPlan} from "../src/detection.ts"
import {attributeNumeric,parseNumbers} from "../server/fingerprint/math.ts"
import {referenceName} from "../src/fingerprint-types.ts"

const base=fileURLToPath(new URL("../",import.meta.url))
const dubias=resolve(process.argv[2]??resolve(base,".runtime/references/dubias-9db0f219"))
const chanshui=resolve(process.argv[3]??resolve(base,".runtime/references/chanshui-current"))
const runtime=resolve(base,".runtime")
const hashes={
  "attr.go":"c0f1d23230053744783e53e0d595f3ef69b1f08c1a2dd50069766e5ed2ada64a",
  "bank.generated.json":"eefe243abbb5da1d2239d900f5f94d375f6bcd075daa2965fdbd654401c831e4",
  "bank.go":"8ca644f8f9f58df1c5b540aded541afa791ab882fb0831bc50f958b6bd87a907",
  "feature.go":"635cd07f38c1f34ecf794c6abf1ebf85d448250aafa70697da7fd8f04adeada3",
  "local.go":"9834efbc435c8524af81c60224e00a32b67dff558177c333c59a94a19a2882ac",
  "local.references.json":"2c849af7ef78d7de0064832402cfb5e7058720686d5897deceb099f2be6d2452",
  "validate.go":"8fbf63a55c79d237ee8f9412af0fc76674cf288cbfb924dfbd10bcc869a6c525"
}
const digest=raw=>createHash("sha256").update(raw).digest("hex")
const checked=(path,hash)=>{
  const data=readFileSync(path)
  assert.equal(digest(data),hash,path)
  return data
}
const report=JSON.parse(checked(resolve(dubias,"holdout/report/latest.json"),"1368260e87c2c0ce6e91a915ab2b539f2df17ac1d02ba03dd86d653d5e4222d4"))
const jsonLines=(name,hash)=>checked(resolve(dubias,name),hash).toString().trim().split("\n").map(JSON.parse)
const records=new Map(jsonLines("holdout/samples.jsonl",report.dataset_sha256).map(r=>[r.sample_id+"#"+r.attempt,r]))
const groups=report.groups.filter(g=>g.complete).map(g=>({set:"Dubias",id:g.id,label:g.model,expected:g.result.prediction,outputs:g.samples.map(s=>{
  const r=records.get(s.id+"#"+s.selected_attempt)
  assert.equal(r.status,"accepted")
  assert.equal(digest(r.text),r.text_sha256)
  return {text:r.text,expected_count:r.expected_count}
})}))
for(const [file,blob,label] of [
  ["deepseek-flash-20261005.json","62bbca992155a598003f5f51d0b39b3fe2274309","deepseek-v4.1-flash"],
  ["grok-4.6-20261005.json","b50a715e6b0fceefade18f5b773c52a5921c6f3a","grok-4.6"],
  ["grok-4.7-20261005.json","59dfdecc4ca9d324dc3d8161b4ba84c17a616b9f","grok-4.7"]
]){
  const raw=readFileSync(resolve(chanshui,"data_ref/captures",file))
  assert.equal(createHash("sha1").update("blob "+raw.length+"\0").update(raw).digest("hex"),blob)
  const holdout=JSON.parse(raw).records.filter(r=>r.split==="holdout"&&r.usable&&r.http_status===200&&r.stop_reason==="stop")
  assert.equal(holdout.length,12)
  for(let pos=0;pos<12;pos+=3)groups.push({set:"Chanshui",label,id:label+"-"+pos,outputs:
    holdout.slice(pos,pos+3).map(row=>({text:row.answer,expected_count:row.expected_count}))})
}
const prefix=values=>values.slice(0,100).join(",")
const training=new Set(jsonLines("data/unified_reference.jsonl",report.reference_sha256).flatMap(row=>row.samples.map(r=>prefix(parseNumbers(r.text)))))
const local=JSON.parse(checked(resolve(chanshui,"internal/fingerprint/local.references.json"),hashes["local.references.json"]))
for(const row of local)for(const sample of row.samples)training.add(prefix(sample))
for(const group of groups)for(const reply of group.outputs)assert.ok(!training.has(prefix(parseNumbers(reply.text))),"Sample overlap: "+group.id)

function chanshuiAttribution(){
  mkdirSync(runtime,{recursive:true})
  const work=mkdtempSync(resolve(runtime,"identity-replay-"))
  try{
    const pkg=resolve(work,"internal/fingerprint")
    mkdirSync(pkg,{recursive:true})
    for(const [name,hash] of Object.entries(hashes))writeFileSync(resolve(pkg,name),checked(resolve(chanshui,"internal/fingerprint",name),hash))
    writeFileSync(resolve(work,"go.mod"),"module comparison\n\ngo 1.22\n")
    writeFileSync(resolve(work,"main.go"),readFileSync(resolve(base,"scripts/identity-oracle.go.txt")))
    const data=groups.map(g=>({Label:g.label,Outputs:g.outputs.map(o=>({Text:o.text,ExpectedCount:o.expected_count}))}))
    const env={...process.env,GOWORK:"off",GOENV:"off",GOPROXY:"off",GOTOOLCHAIN:"local",CGO_ENABLED:"0",GOFLAGS:"-mod=readonly",
      GOTMPDIR:work,GOCACHE:resolve(runtime,"go-cache"),GOPATH:resolve(runtime,"go")}
    return JSON.parse(execFileSync("go",["run","."],{cwd:work,env,input:JSON.stringify(data),maxBuffer:8e6}))
  }finally{rmSync(work,{recursive:true,force:true})}
}
const other=chanshuiAttribution()
const binary=checked(resolve(base,"server/data/dubias-detector.bin"),index.checksum)
const original=decodeDetector(binary)
const bank=JSON.parse(checked(resolve(dubias,"data/unified_bank.json"),report.bank_sha256))
const apiBank=JSON.parse(readFileSync(resolve(base,"server/data/numeric-reference.json")))
const families=new Map(index.models.map(row=>[row.id,row.family]))
const manual=createIdentityEngine(binary)
// Controls only change the claim. Reuse the same replies and never select a model by its predicted score.
const controls=[]
const supported=index.models.filter(model=>apiBank.numeric.models.some(other=>referenceName(other.id)===referenceName(model.id)))
const results=groups.map((group,i)=>{
  const {label,outputs}=group
  const top=analyzeSharedOutputs(outputs,bank,original,{allowPartial:true}).prediction
  if(group.expected!==undefined)assert.equal(top,group.expected,group.id)
  const c=other.items[i]
  const valid=validateSamples(outputs.map(x=>({numbers:manualNumbers(x.text),requested:x.expected_count}))).filter(s=>!s.issue)
  const ranking=valid.length===3?manual(valid):undefined
  const result=ranking&&classifyIdentity(ranking,label,families)
  const api=attributeNumeric(outputs.map(x=>({numbers:parseNumbers(x.text),requested:x.expected_count,durationMs:0})),apiBank,defaultNumericPlan,[label])
  const primary=api.state==="match"?"aligned":api.state==="mismatch"?api.familyAgreement?"version":"substituted":api.state
  const joint=api.claimedReferences.length===1&&result?.clear&&result.decision===primary&&referenceName(api.candidates[0].id)===referenceName(ranking.winner)
  if(group.set==="Dubias"&&c.ID&&supported.some(m=>m.id===label)){
    const siblings=supported.filter(m=>m.family===families.get(label))
    const version=siblings[(siblings.findIndex(m=>m.id===label)+1)%siblings.length]
    const otherFamily=supported.find(m=>m.family!==families.get(label))
    for(const [kind,claim] of [["version",version],["family",otherFamily]]){
      if(!claim||claim.id===label)continue
      const second=ranking&&classifyIdentity(ranking,claim.id,families)
      const first=attributeNumeric(outputs.map(x=>({numbers:parseNumbers(x.text),requested:x.expected_count,durationMs:0})),apiBank,defaultNumericPlan,[claim.id])
      const joint=first.claimedReferences.length===1&&second?.clear&&referenceName(first.candidates[0].id)===referenceName(ranking.winner)
      const decision=first.state==="match"?"aligned":first.state==="mismatch"?first.familyAgreement?"version":"substituted":"review"
      controls.push({id:group.id,kind,claim:claim.id,manual:second?.decision??"invalid",both:joint&&second.decision===decision?decision:"review"})
    }
  }
  return {set:group.set,id:group.id,label,dubias:top,chanshui:c.Top,covered:!!c.ID,dubiasHit:top===label,chanshuiHit:!!c.ID&&c.ID===c.Top,
    manual:result?.decision??"invalid",primary,both:joint?primary:"review"}
})
function summary(label,rows){
  const sum=filter=>rows.filter(filter).length
  const count=field=>Object.fromEntries([...new Set(rows.map(r=>r[field]))].sort().map(v=>[v,sum(r=>r[field]===v)]))
  console.log(label,JSON.stringify({n:rows.length,dubias:sum(r=>r.dubiasHit),chanshui:sum(r=>r.chanshuiHit),
    onlyDubias:sum(r=>r.dubiasHit&&!r.chanshuiHit),onlyChanshui:sum(r=>!r.dubiasHit&&r.chanshuiHit),
    bothMiss:sum(r=>!r.dubiasHit&&!r.chanshuiHit),sameWrong:sum(r=>!r.dubiasHit&&!r.chanshuiHit&&r.dubias===r.chanshui),
    manual:count("manual"),primary:count("primary"),both:count("both")}))
}
const common=results.filter(r=>r.set==="Dubias"&&r.covered)
console.log("Models",index.models.length,other.size,"complete",results.length-12,"missing",results.filter(x=>!x.covered).map(x=>x.id))
summary("Common",common)
for(const prefix of ["claude","gpt-","gemini","deepseek","grok"])summary(prefix,common.filter(r=>r.label.startsWith(prefix)))
summary("Chanshui holdout",results.filter(r=>r.set==="Chanshui"))
for(const kind of ["version","family"]){
  const group=controls.filter(x=>x.kind===kind)
  const outcomes=key=>Object.fromEntries([...new Set(group.map(x=>x[key]))].sort().map(v=>[v,group.filter(x=>x[key]===v).length]))
  console.log("Changed claim",kind,group.length,JSON.stringify({manual:outcomes("manual"),both:outcomes("both")}))
}
writeFileSync(resolve(runtime,"identity-controls.json"),JSON.stringify(controls,null,2)+"\n")
console.log("Detailed file",resolve(runtime,"identity-replay.json"))
writeFileSync(resolve(runtime,"identity-replay.json"),JSON.stringify(results,null,2)+"\n")
