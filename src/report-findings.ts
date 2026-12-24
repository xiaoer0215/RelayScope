import {tr} from "./i18n"
import {referenceName,type NumericSample} from "./fingerprint-types"
import type {DetectorProgress} from "./endpoint"
import type {CheckResult,Evidence} from "./verification"
import {missingTokenizerUsage,outputExceedsLimit,type ToolEvidence,type PrefixReading} from "./usage"
export function tokenComparison({missing,matched,compared}:NonNullable<DetectorProgress["tokenChecks"]>){
  return tr("{{missing}} 次请求缺少有效用量，{{compared}} 组可比，{{matched}} 组匹配。",{missing,matched,compared})
}
export function injectionNote(value:NonNullable<Evidence["injection"]>){
  if(value.state==="measured")return tr("估计额外输入约 {{count}} Token。",{count:value.tokens??0})
  if(value.issue==="timeout")return tr("请求超时，无法估算额外输入。")
  if(value.issue==="usage")return tr("接口缺少输入用量，无法估算。")
  if(value.issue==="request")return tr(value.state==="failed"?"上游请求未完成":"上游未完成请求，本项不计分。")
  return tr(value.state==="unstable"?"用量波动较大，无法可靠估算，本项不计分。":"未取得完整的输入用量。")
}
export function coverageNote(details:CheckResult["details"]){
  if(details.method!=="chanshui"||!details.skippedSections)return ""
  if(details.score===null)return tr("没有可计分的证据，本次不出分。")
  if(!details.skippedSections.length)return ""
  return tr("有效证据覆盖 {{coverage}}% 的权重，以下项目未计分。",{coverage:details.evidenceCoverage})
}
export function tokenizerNote(e:Evidence){
  const result=e.tokenizer
  if(!result)return ""
  const missing=missingTokenizerUsage(e.calls)
  if(missing)return tokenComparison({missing,matched:result.matched,compared:result.compared})
  return tr(result.variableInput&&result.state==="match"?"分词器吻合，输入用量有波动。":result.reason)
}
export function scoreLabel(r:CheckResult){
  return tr(r.evidence.kind==="quick"?"快测得分":r.details.abilityOnly?"能力得分":r.details.method==="chanshui"?"渠道真实度":"检测得分")
}
export const outputLimitWarning="回传用量超过请求上限，请核对上游计数方式。"
const errors={request:"请求未完成",empty:"没有有效数值",truncated:"样本不足或响应未结束",excess:"返回数量超出范围",pattern:"规律化输出",repeated:"重复前缀"}
export function problemName(sample:NumericSample){
  const error=sample.error==="pattern"&&sample.received>sample.requested*1.5?"excess":sample.error
  return error?tr(errors[error]):""
}
export function prefixMessage(p?:PrefixReading){
  if(!p)return tr("这份报告没有逐次输入记录，无法回溯判断是否有额外前缀。")
  if(p.state==="insufficient")return tr("有效短输入少于三组，无法估算额外开销。")
  if(p.state==="varying")return tr("短请求的输入用量波动较大，无法确定固定前缀。")
  if(p.state==="elevated")return tr("短请求持续多出约 {{count}} Token，疑似存在额外前缀。",{count:p.excess!})
  return tr("本次未观察到明显的固定输入增量。")
}
export function toolConclusion(t:ToolEvidence){
  return tr(t.state==="passed"?"工具调用和结果回传均通过。":t.state==="invalid"?"工具名称、参数、调用标识或回传结果不匹配。":
    t.state==="incomplete"?"已收到工具调用，结果回传未完成。":"未收到完整的工具调用，接口可能不支持此功能。")
}
export function auditFindings(r:CheckResult){
  const e=r.evidence,n=e.numeric,rows:string[]=[]
  const first=n?.candidates[0]
  if(n&&(n.claimedReferences.length||n.familyCovered)){
    if(n.usedSamples<n.minimumSamples){
      const invalid=n.samples.find(s=>s.error)
      rows.push(tr("有效样本不足")+(invalid?" · "+tr("样本 {{index}}",{index:invalid.index})+" "+problemName(invalid)+" ("+invalid.received+" / "+invalid.requested+")":""))
    }else if(first&&n.cross?.winner&&referenceName(first.id)!==referenceName(n.cross.winner)){
      rows.push(tr("两种指纹算法的首选不同")+" · "+first.label+" / "+n.cross.winner)
    }else if(n.state==="mismatch"||n.state==="insufficient"||n.state==="suspicious")rows.push(tr(n.reason))
    else if(n.cross&&n.cross.state!=="aligned")rows.push(tr("第二次指纹核对未达到判定要求，建议用新对话复测。"))
  }
  if(!e.injection&&(e.prefix?.state==="elevated"||e.prefix?.state==="varying"))rows.push(prefixMessage(e.prefix))
  if(e.injection?.state==="failed"&&!r.details.skippedSections)rows.push(tr("注入大小")+" · "+injectionNote(e.injection))
  if(e.tokenizer?.state==="drift"||e.tokenizer?.state==="review")rows.push(tr(e.tokenizer.reason))
  for(const id of ["identity","protocol","stream","repeat","ability"]){
    const stage=e.detectors?.find(row=>row.id===id)
    if(stage&&["warning","failed"].includes(stage.status))rows.push(tr(stage.label)+" · "+tr("通过 {{passed}} / {{total}} 项",{passed:stage.passed??0,total:stage.total??0}))
  }
  if(e.toolCheck?.state==="invalid")rows.push(toolConclusion(e.toolCheck))
  if(e.usage?.inconsistent)rows.push(tr("部分请求分项与总量不符，合计采用上游总量。"))
  if(e.calls?.some(outputExceedsLimit))rows.push(tr(outputLimitWarning))
  return [...new Set(rows)].filter(row=>row!==tr(r.details.reason))
}
