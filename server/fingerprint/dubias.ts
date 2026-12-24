import {createHash} from "node:crypto"
import {z} from "zod"
import {mergeReference} from "../../src/chanshui-numeric.ts"
import {fingerprintFileSchema,numericBankSchema,type FingerprintFile} from "./schema.ts"

export const dubiasRevision="567fb2bf8c381a30f5871a7311babc1530cb7492"
export const supplementRevision="04c97094a9e06d5126244ab64baca5d09b747b03"
const repository="Ikaleio/dubias"
const path="data/unified_bank.json"
const maxBytes=64*1024*1024
const commit=z.string().regex(/^[a-f0-9]{40}$/)
const treeSchema=z.object({sha:commit,truncated:z.literal(false),tree:z.array(z.object({
  type:z.string(),path:z.string(),sha:commit,size:z.number().int().nonnegative().optional()
}))})

// Downloads use only fixed repository paths and a validated snapshot revision.
// No redirect, credential, user-supplied URL or executable code is involved.
async function download(url:string,limit:number,signal:AbortSignal){
  const response=await fetch(url,{signal,redirect:"error",credentials:"omit",headers:{"User-Agent":"RelayScope-reference-sync"}})
  if(!response.ok||!response.body||Number(response.headers.get("content-length"))>limit){
    await response.body?.cancel()
    throw Error("Reference download failed")
  }
  const chunks:Uint8Array[]=[]
  let length=0
  const reader=response.body.getReader()
  try{
    for(;;){
      const {value,done}=await reader.read()
      if(done)break
      length+=value.byteLength
      if(length>limit)throw Error("Oversized reference")
      chunks.push(value)
    }
  }finally{await reader.cancel()}
  return Buffer.concat(chunks)
}

export function parseDubiasSnapshot(treeData:unknown,raw:Buffer,expected?:string){
  const tree=treeSchema.parse(treeData)
  if(expected!==undefined&&tree.sha!==commit.parse(expected))throw Error("Unexpected Dubias revision")
  const entry=tree.tree.find(item=>item.type==="blob"&&item.path===path)
  const digest=createHash("sha1").update("blob "+raw.length+"\0").update(raw).digest("hex")
  if(!entry||entry.size!==raw.length||raw.length>maxBytes||digest!==entry.sha)throw Error("Invalid Dubias blob")
  if(tree.sha===dubiasRevision&&createHash("sha256").update(raw).digest("hex")!=="1968cc40427d4f6b437c7630975fe60e58eb010bd53ae15e325bf34eaaae7899")
    throw Error("Pinned Dubias snapshot mismatch")
  const input=JSON.parse(raw.toString("utf8"))
  if(input.schema!=="robust-number-fingerprint-bank"||input.robust?.robust_ready!==true||
     !z.iso.datetime().safeParse(input.built_at).success)throw Error("Unexpected Dubias format")
  const numeric=numericBankSchema.parse(input)
  for(const [index,model] of numeric.models.entries()){
    const original=input.models[index]
    if(!model.response_count||!Array.isArray(original.frequency_references)||original.frequency_references.length!==model.response_count||
       model.counts.reduce((a,b)=>a+b,0)!==original.valid_number_count)throw Error("Invalid Dubias sample counts")
    const totals=Array<number>(355).fill(0)
    for(const row of original.frequency_references){
      if(!Array.isArray(row)||row.length!==totals.length)throw Error("Invalid Dubias frequency vector")
      for(const [i,value] of row.entries()){
        if(!Number.isSafeInteger(value)||value<0)throw Error("Invalid Dubias frequency")
        totals[i]+=value
      }
    }
    if(totals.some((total,i)=>total!==model.counts[i]))throw Error("Inconsistent Dubias frequency totals")
  }
  return {numeric,revision:tree.sha,date:String(input.built_at).slice(0,10)}
}

export async function downloadDubias(revision?:string){
  const signal=AbortSignal.timeout(60000)
  const api="https://api.github.com/repos/"+repository
  const sha=commit.parse(revision??JSON.parse((await download(api+"/commits/main",4*1024*1024,signal)).toString("utf8")).sha)
  const tree=treeSchema.parse(JSON.parse((await download(api+"/git/trees/"+sha+"?recursive=1",4*1024*1024,signal)).toString("utf8")))
  const entry=tree.tree.find(item=>item.type==="blob"&&item.path===path)
  if(tree.sha!==sha||!entry?.size||entry.size>maxBytes)throw Error("Invalid Dubias file size")
  const raw=await download("https://raw.githubusercontent.com/"+repository+"/"+sha+"/"+path,entry.size,signal)
  return parseDubiasSnapshot(tree,raw,sha)
}

// The new centroids, scaling, projection and calibration form one unit.
// Reproject the supplementary training sequences into that same space.
export function buildDubiasBank(snapshot:ReturnType<typeof parseDubiasSnapshot>,
  supplements:Parameters<typeof mergeReference>[1][],tokenizer:FingerprintFile["tokenizer"],supplementCommit=supplementRevision){
  const {numeric,revision,date}=snapshot
  for(const ref of supplements)mergeReference(numeric,ref)
  const file=fingerprintFileSchema.parse({
    format:"relayscope-numeric-v1",label:"Dubias 数值参考 · "+date,
    source:"https://github.com/"+repository,sourceCommit:revision,
    notice:"第三方参考采样，不代表官方认证。参考型号名称来自上游记录，部分采样可能经第三方网关。候选权重仅表示当前参考库内的相对匹配程度。",
    upstream:{repository:"kiss-kedaya/chanshui",commit:supplementCommit,path:"internal/fingerprint/local.references.json"},
    numeric,tokenizer
  })
  if(Buffer.byteLength(JSON.stringify(file))>8*1024*1024)throw Error("Converted bank exceeds the portable format size limit")
  return file
}
