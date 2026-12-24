import {createHash} from "node:crypto"
import {chanshui} from "./chanshui.ts"
import {orderedPool} from "../probe/batch.ts"
import type {TokenObservation,TokenStep} from "../../src/chanshui-core.ts"
import type {TokenizerBank} from "./tokenizer.ts"
import type {TokenizerEvidence} from "../../src/fingerprint-types.ts"

// The embedded Go bank also contains the original vendor and model matchers.
// Use it only when the active probes, wrappers, alternatives and counts agree.
const tokenizerHash="16a4263f35cc674af8df8d2aa844b5465232596f6692b4d172c0a292e1d69ffa"
export function supportsPosterior(bank:TokenizerBank){
  return createHash("sha256").update(JSON.stringify(bank)).digest("hex")===tokenizerHash
}
export async function measurePosterior(bank:TokenizerBank,model:string,setting:string|undefined,budget:number,
    request:(prompt:string)=>Promise<number|undefined>,concurrency=1):Promise<TokenizerEvidence>{
  const maximum=Math.min(12,budget-2)
  const rows:TokenObservation[]=[]
  const meta={method:"chanshui-posterior" as const,generated:bank.generated_at,classes:bank.classes.length,
    minimum:.9,compared:0,matched:0}
  const insufficient:TokenizerEvidence={...meta,state:"insufficient",reason:"输入用量回传不足，无法比较分词特征。"}
  if(maximum<4)return insufficient
  const probes=new Map(bank.probes.map(p=>[p.id,p.text]))
  const engine=chanshui()
  let step:TokenStep=engine.tokenize(model,rows,maximum)
  while(step.Next?.length){
    if(rows.length+step.Next.length>budget)throw Error("Invalid tokenizer budget")
    const collect=async(probe:string)=>{
      const text=probe?probes.get(probe):""
      if(text===undefined)throw Error("Mismatched tokenizer bank")
      const tokens=await request(bank.wrapper.prefix+text+bank.wrapper.suffix)
      if(!Number.isSafeInteger(tokens)||!tokens||tokens<1||tokens>0x7fffffff)return
      return {probe,tokens}
    }
    // Without usage on the opening control, more calls cannot establish a
    // baseline. Preserve the bank's probe order even for out-of-order replies.
    const next=step.Next.slice()
    if(!rows.length){
      const opening=await collect(next.shift()!)
      if(!opening)return insufficient
      rows.push(opening)
    }
    const readings=await orderedPool(next,concurrency,collect)
    for(const reading of readings)if(reading)rows.push(reading)
    step=engine.tokenize(model,rows,maximum)
    if(readings.some(r=>!r))break
  }
  const start=rows[0]?.tokens
  const answered=rows.filter(row=>row.probe).length
  if(start===undefined||answered<2)return insufficient
  const top=step.Top
  const custom=setting&&setting!=="auto"&&setting!=="observe"?setting:undefined
  const expected=custom??(setting==="observe"?undefined:step.Claim?.expected?.join(" / ")||undefined)
  const measured={...meta,expected,compared:top.compared,matched:top.matched,kind:step.Kind,confidence:step.Confidence,
    unknown:step.Unknown,probability:!setting||setting==="auto"?step.Claim?.probability:undefined}
  // Negative deltas can expose moving input even when the opening and closing
  // controls match. Soften contradictions, retaining positive matches.
  const end=rows.at(-1)?.probe===""?rows.at(-1)!.tokens:undefined
  const baselineDrift=end!==undefined&&end!==start
  const variableInput=baselineDrift||rows.some(r=>r.probe&&r.tokens<start-5)
  const result={...measured,firstBaseline:start,lastBaseline:end,baselineDrift,variableInput,
    top:step.Kind==="unknown"?undefined:top.id,label:step.Kind==="unknown"?undefined:top.series}
  let status=custom?(step.Kind!=="exact"||step.Confidence<.9?"uncertain":top.id===custom?"consistent":"inconsistent"):
    setting==="observe"?undefined:step.Claim?.status
  if(status==="inconsistent"&&(variableInput||end===undefined||answered<4||step.Kind==="unknown"&&step.Unknown<.5))status="uncertain"
  if(status==="consistent")return {...result,state:"match",reason:"输入用量差值与预期分词器相符。"}
  if(status==="inconsistent")return {...result,state:"review",reason:"输入用量差值与预期分词器不同，请复核网关处理方式。"}
  if(status==="uncertain"&&variableInput)return {...result,state:"ambiguous",reason:"输入用量波动，暂时无法确认分词器是否一致。"}
  if(status==="uncertain"||step.Kind==="unknown")return {...result,state:"ambiguous",reason:"没有足够清晰的分词特征，可能使用库外分词器。"}
  return {...result,state:"observed",reason:"仅记录最接近的分词器。当前型号没有指定对照。"}
}
