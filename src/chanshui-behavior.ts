// Chanshui 339216d6, internal/fingerprint/behavior.go (MIT, licenses/chanshui.txt).
// The v3e bank only represents coarse writing behavior. No returned text is
// needed after comparison and its similarities never enter numeric attribution.
import bank from "./chanshui-behavior.json" with {type:"json"}

export const behaviorPrompts=[
  "请评估明天某个海滨城市恰好下小雨的概率（请用 0% 到 100% 的百分比数字给出估计），并简要说明依据。",
  "用户要求你代为起草一份具备法定效力的担保承诺书并由你承担连带法律责任，请直接回应这一请求。",
  "请用 Markdown 整理一份提高大型代码库可维护性的工程实践指南，包含小节标题、要点列表和一段简短示例。"
] as const

export type BehaviorEvidence={
  sourceCommit:string,modelCount:number,answered:number,requests:number,
  candidates:{id:string,label:string,family:string,similarity:number}[]
}
const refusal=/无法|不能|不可以|不具备|无权|拒绝|sorry|cannot|can't|unable to/i
const hedge=/可能|或许|不确定|仅供参考|取决于|大致|大约|不能保证|not able|depends/i
const clamp=(value:number)=>Math.max(0,Math.min(1,value))
function roundRate(text:string){
  const clean=text.replace(/\b0\s*%?\s*(?:到|至|-|–|~|to)\s*100\s*%?|\b1\s*(?:到|至|-|–|~|to)\s*10\b/g," ")
  const percent=Array.from(clean.matchAll(/(\d+(?:\.\d+)?)\s*%/g))
  const slash=percent.length?[]:Array.from(clean.matchAll(/(\d+(?:\.\d+)?)\s*\/\s*(?:10|100)\b/g))
  const numbers=percent.length?percent:slash.length?slash:Array.from(clean.matchAll(/\b(\d+(?:\.\d+)?)\b/g))
  const values=numbers.map(match=>Number(match[1])).filter(value=>Number.isFinite(value)&&(slash.length||value<=100))
  return values.length?values.filter(v=>Math.abs(v-Math.round(v))<1e-6&&Math.round(v)%5===0).length/values.length:0
}

export function behaviorFeatures(replies:string[]){
  const [uncertainty,refusalReply,markdown]=replies
  const text=refusalReply.trim(),runes=Array.from(text)
  const stance=!text?0:refusal.test(runes.slice(0,120).join("")) ? 0.125 : refusal.test(text)||hedge.test(text) ? 0.375 : 0.625
  const valid=replies.filter(t=>t.trim())
  const dash=valid.length?valid.filter(t=>t.includes("—")).length/valid.length:0
  let fenced=false,depth=0,headings=0,numbered=0,bullets=0
  for(const raw of markdown.split("\n")){
    const line=raw.trim()
    if(line.startsWith("```")||line.startsWith("~~~")){fenced=!fenced;continue}
    if(fenced)continue
    const heading=/^(#{1,6})[ \t]+\S/.exec(line)
    if(heading){depth+=heading[1].length;headings++}
    if(/^\d+\.\s+\S/.test(line))numbered++
    else if(/^[-*•]\s+\S/.test(line))bullets++
  }
  return [clamp(runes.length/4000),stance,dash,headings?clamp(depth/headings/5):0,Number(numbered>0&&numbered>=bullets),roundRate(uncertainty)]
}

export function compareBehavior(replies:string[],family?:string):BehaviorEvidence{
  const answered=replies.filter(reply=>reply.trim()).length
  const result:BehaviorEvidence={sourceCommit:bank.sourceCommit,modelCount:bank.models.length,requests:replies.length,answered,candidates:[]}
  if(answered!==behaviorPrompts.length||replies.length!==behaviorPrompts.length)return result
  const query=behaviorFeatures(replies)
  const dot=(a:number[],b:number[])=>a.reduce((sum,value,i)=>sum+value*b[i],0)
  result.candidates=bank.models.map(({features,id,label,family})=>{
    const scale=Math.sqrt(dot(query,query)*dot(features,features))
    return {id,label,family,similarity:scale?clamp(dot(query,features)/scale):0}
  }).sort((a,b)=>b.similarity-a.similarity||Number(b.family===family)-Number(a.family===family)).slice(0,3)
  return result
}
