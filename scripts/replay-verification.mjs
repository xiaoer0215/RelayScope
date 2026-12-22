// Offline check against the pinned Chanshui holdouts shared by ff823004 and 329cd9b1.
import {createHash} from "node:crypto"
import {readFile} from "node:fs/promises"
import {resolve} from "node:path"
import {fileURLToPath} from "node:url"
import {attributeNumeric,parseNumbers,samplingRound} from "../server/fingerprint/math.ts"
import {formatWeight} from "../src/identity-samples.ts"
import {fingerprintFileSchema} from "../server/fingerprint/schema.ts"
import {defaultNumericPlan} from "../src/detection.ts"

const root=fileURLToPath(new URL("../",import.meta.url))
const folder=process.argv[2]??resolve(root,".runtime/references/chanshui-current/data_ref/captures")
const filename=process.argv[3]??resolve(root,"server/data/numeric-reference.json")
const bank=fingerprintFileSchema.parse(JSON.parse(await readFile(filename,"utf8")))
// Each control reuses the same observations, changing only the requested reference.
const captures=[
  ["deepseek-flash-20261005.json","62bbca992155a598003f5f51d0b39b3fe2274309","deepseek-v4.1-flash","deepseek-v4-flash","grok-4.6"],
  ["grok-4.6-20261005.json","b50a715e6b0fceefade18f5b773c52a5921c6f3a","grok-4.6","grok-4.7","deepseek-v4.1-flash"],
  ["grok-4.7-20261005.json","59dfdecc4ca9d324dc3d8161b4ba84c17a616b9f","grok-4.7","grok-4.6","deepseek-v4.1-flash"]
]
function controlOutcome(inputs,claim){
  const result=attributeNumeric(inputs,bank,defaultNumericPlan,[claim])
  if(result.state!=="mismatch")return result.state
  return result.familyAgreement?"version-difference":"family-difference"
}
const rows=[],rounds=[]
for(const [file,blob,model,sibling,other] of captures){
  const raw=await readFile(resolve(folder,file))
  const actual=createHash("sha1").update("blob "+raw.length+"\0").update(raw).digest("hex")
  if(actual!==blob)throw Error("Capture does not match the pinned source: "+file)
  const records=JSON.parse(raw.toString("utf8")).records
  const holdout=records.filter(item=>item.split==="holdout"&&item.usable&&item.http_status===200&&item.stop_reason==="stop")
  if(holdout.length!==12)throw Error("Unexpected number of holdout records in "+file)
  const observations=holdout.map(item=>({
    numbers:parseNumbers(item.answer),requested:item.expected_count,durationMs:item.ms
  }))
  // Replay chronological prefixes, never the best-scoring subset. These reuse
  // the holdouts below and must not be counted as independent controls.
  for(const count of [3,6,9,10]){
    const result=attributeNumeric(observations.slice(0,count),bank,defaultNumericPlan,[model])
    const step=samplingRound(result)
    const stop=!result.familyCovered?"unmapped":step.valid>=result.minimumSamples&&step.weight>=step.stopWeight?"threshold":
      count===10?"limit":"continue"
    rounds.push({model,attempted:step.attempted,valid:step.valid,leader:step.leader,
      weight:formatWeight(step.weight),threshold:formatWeight(step.stopWeight),state:result.state,stop})
    if(stop!=="continue")break
  }
  for(let start=0;start<observations.length;start+=3){
    const inputs=observations.slice(start,start+3)
    const result=attributeNumeric(inputs,bank,defaultNumericPlan,[model])
    rows.push({model,batch:start/3+1,valid:result.usedSamples,state:result.state,
      nearest:result.candidates[0]?.id,weight:Number(result.topWeight.toFixed(4)),agreement:Number(result.agreement.toFixed(4)),
      sibling:controlOutcome(inputs,sibling),otherFamily:controlOutcome(inputs,other)})
  }
}
console.log("Archive replay only. These records do not establish real-world accuracy.",bank.label,bank.sourceCommit)
console.log("Cumulative, in capture order. Stop at the first qualifying round or 10 attempts.")
console.table(rounds)
console.log("Non-overlapping batches of three with relabelled controls.")
console.table(rows)
for(const field of ["state","sibling","otherFamily"]){
  const summary={match:0,suspicious:0,mismatch:0,"version-difference":0,"family-difference":0,insufficient:0,unmapped:0}
  for(const row of rows){
    if(!Object.hasOwn(summary,row[field]))throw Error("Unrecognized outcome: "+row[field])
    summary[row[field]]++
  }
  console.log(field,JSON.stringify(summary))
}
