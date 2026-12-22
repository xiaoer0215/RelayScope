import type {ComparisonTask} from "./verification.ts"

export type BaselinePreview={baseline:string,comparison:ComparisonTask[],unstable:number,same:number}
export const baselineLimit=128*1024

export function baselineTemplate(alias:string){
  return {batch:"",targetModel:alias,controlModel:"",questions:Array.from({length:6},()=>({
    prompt:"",target:["","",""],control:["","",""]
  }))}
}

function fields(value:unknown,keys:string[]):value is Record<string,unknown>{
  return !!value&&typeof value==="object"&&!Array.isArray(value)&&Object.keys(value).length===keys.length&&keys.every(k=>Object.hasOwn(value,k))
}

// Conservative majority vote. Abstain on ties and unstable samples.
function consensus(values:unknown){
  if(!Array.isArray(values)||values.length<3||values.length>20)return null
  const counts=new Map<string,number>()
  for(const value of values){
    if(typeof value!=="string"||!/^[A-D]$/.test(value.trim()))return null
    const option=value.trim()
    counts.set(option,(counts.get(option)??0)+1)
  }
  for(const [option,count] of counts)if(count*5>=values.length*4)return option
  return ""
}

export function questionKey(prompt:string){
  return prompt.normalize("NFKC").replace(/[\u200B-\u200D\uFEFF]/g,"").trim().replace(/\s+/g," ")
}

// Parse in the operator's browser. Only the reviewed answer key is part of a published suite.
export function previewBaseline(raw:string,alias:string,aliases:string[]=[]):BaselinePreview|"model"|"invalid"{
  if(raw.length>baselineLimit)return "invalid"
  let data:unknown
  try{data=JSON.parse(raw.replace(/^\uFEFF/,""))}catch{return "invalid"}
  if(!fields(data,["batch","targetModel","controlModel","questions"]))return "invalid"
  const {batch,targetModel,controlModel,questions}=data
  if(typeof batch!=="string"||!/^[\p{L}\p{N}_.-]{1,32}$/u.test(batch)||typeof controlModel!=="string"||
     !/^[a-zA-Z0-9][a-zA-Z0-9:_.\/-]*$/.test(controlModel)||!Array.isArray(questions)||questions.length<6||questions.length>16)return "invalid"
  if(targetModel!==alias||[alias,...aliases].some(id=>id.toLowerCase()===controlModel.toLowerCase()))return "model"
  const baseline=batch+" · "+controlModel
  if(baseline.length>70)return "invalid"
  const seen=new Set<string>()
  const result:BaselinePreview={baseline,comparison:[],unstable:0,same:0}
  for(const item of questions){
    if(!fields(item,["prompt","target","control"])||typeof item.prompt!=="string")return "invalid"
    const prompt=item.prompt.trim()
    const key=questionKey(prompt)
    if(!key||prompt.length>700||seen.has(key))return "invalid"
    seen.add(key)
    const target=consensus(item.target),control=consensus(item.control)
    if(target===null||control===null)return "invalid"
    if(!target||!control){result.unstable++;continue}
    if(target===control){result.same++;continue}
    result.comparison.push({prompt,target,control})
  }
  return result
}
