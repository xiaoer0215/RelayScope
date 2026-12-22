import {z} from "zod"
import type {TokenizerEvidence} from "../../src/fingerprint-types.ts"

// Fixed wrappers and token deltas come from the Chanshui / dubias reference data.
// RelayScope selects distinct probes greedily and requires a stable closing control.
const id=z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,79}$/)
const count=z.number().int().min(0).max(4096)
export const tokenizerSchema=z.object({
  schema:z.literal("tokenizer-bank-v1"),generated_at:z.string().max(32),
  wrapper:z.object({prefix:z.string().min(1).max(100),suffix:z.string().min(1).max(100)}),
  probes:z.array(z.object({id,text:z.string().min(1).max(800)})).min(4).max(256),
  classes:z.array(z.object({id,series:z.string().min(1).max(140),counts:z.array(count).min(4).max(256),
    alternatives:z.record(z.string().regex(/^(0|[1-9]\d{0,2})$/),z.array(count).min(1).max(16)).optional()})).min(2).max(256)
}).superRefine((bank,ctx)=>{
  const size=bank.probes.length
  if(new Set(bank.probes.map(item=>item.id)).size!==size||new Set(bank.classes.map(item=>item.id)).size!==bank.classes.length||
    bank.classes.some(item=>item.counts.length!==size||Object.keys(item.alternatives??{}).some(key=>Number(key)>=size)))
    ctx.addIssue({code:"custom",message:"分词参考库的标识或样本维度不一致"})
})
export type TokenizerBank=z.infer<typeof tokenizerSchema>

export {measuredTokens} from "../../src/usage.ts"

function expectedClass(model:string,setting?:string){
  if(setting&&setting!=="auto")return setting==="observe"?undefined:setting
  const alias=model.toLowerCase().split("/").at(-1)??""
  if(/^(?:gpt-(?:4o|4\.[15]|[56])|chatgpt-4o|o[134]|codex-mini|gpt-oss)(?:[.-]|$)/.test(alias))return "o200k"
  if(/^(?:gpt-4|gpt-3\.5-turbo|gpt-35-turbo)(?:-|$)/.test(alias))return "cl100k"
  return undefined
}

type Reading={index:number,tokens?:number}
type TokenizerClass=TokenizerBank["classes"][number]
function distance(row:TokenizerClass,index:number,delta:number){
  const options=row.alternatives?.[String(index)]??[row.counts[index]]
  return Math.min(...options.map(count=>Math.abs(count-delta)))
}

export function nextTokenizerProbe(bank:TokenizerBank,readings:Reading[]){
  const baseline=readings[0]?.tokens
  const used=new Set(readings.map(item=>item.index))
  const ranked=bank.classes.map(row=>{
    let error=0
    if(baseline!==undefined)for(const sample of readings){
      if(sample.index<0||sample.tokens===undefined)continue
      error+=Math.min(8,distance(row,sample.index,sample.tokens-baseline))
    }
    return {row,error}
  }).sort((a,b)=>a.error-b.error)
  const viable=ranked.filter(item=>item.error<=ranked[0].error+2)
  const candidates=viable.length>=3?viable:ranked.slice(0,Math.min(5,ranked.length))
  let best=-1,bestGain=-1
  for(let index=0;index<bank.probes.length;index++){
    if(used.has(index))continue
    const groups=new Map<number,number>()
    for(const {row} of candidates){
      const value=row.counts[index]
      groups.set(value,(groups.get(value)??0)+1)
    }
    const gain=1-[...groups.values()].reduce((sum,count)=>sum+(count/candidates.length)**2,0)
    if(gain>bestGain){bestGain=gain;best=index}
  }
  return best
}

export function tokenizerEvidence(bank:TokenizerBank,readings:Reading[],model:string,setting:string|undefined,minimum:number):TokenizerEvidence{
  const baseline=readings[0]?.tokens,end=readings.at(-1)
  const expected=expectedClass(model,setting)
  const valid=readings.filter((item):item is Required<Reading>=>item.index>=0&&item.tokens!==undefined)
  const shape={method:"input-delta-v1" as const,generated:bank.generated_at,classes:bank.classes.length,compared:valid.length,
    expected:bank.classes.some(item=>item.id===expected)?expected:undefined,matched:0,minimum}
  if(baseline===undefined||!end||end.index!==-1||end.tokens===undefined||valid.length<4)
    return {...shape,state:"insufficient",reason:"输入用量回传不足，无法比较分词特征。"}
  if(end.tokens!==baseline)return {...shape,state:"drift",reason:"前后空白对照的输入用量发生变化，本次差分无效。"}
  const candidates=bank.classes.map(row=>{
    const errors=valid.map(item=>distance(row,item.index,item.tokens-baseline))
    return {id:row.id,label:row.series,matched:errors.filter(value=>!value).length,error:errors.reduce((a,b)=>a+b,0)}
  }).sort((a,b)=>b.matched-a.matched||a.error-b.error)
  const [top,runner]=candidates
  const detail={...shape,matched:top.matched}
  if(top.matched<Math.max(4,Math.ceil(valid.length*minimum))||top.matched===runner.matched)
    return {...detail,state:"ambiguous",reason:"没有足够清晰的分词特征，可能使用库外分词器。"}
  const result={...detail,top:top.id,label:top.label}
  if(!shape.expected)return {...result,state:"observed",reason:"仅记录最接近的分词器。当前型号没有指定对照。"}
  return top.id===expected?{...result,state:"match",reason:"输入用量差值与预期分词器相符。"}:
    {...result,state:"review",reason:"输入用量差值与预期分词器不同，请复核网关处理方式。"}
}
