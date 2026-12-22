import {missingTokenizerUsage} from "./usage"
import {tr} from "./i18n"
import type {DetectorResult,Evidence} from "./verification"
import {StageStatus,Duration} from "./verification-progress"
import {tokenizerNote} from "./report-findings"

const groups=[{label:"接入与协议",ids:["access","identity","protocol","stream"]},{label:"型号行为证据",ids:["numeric","fingerprint","repeat","tokenizer"]},{label:"任务与用量",ids:["ability","usage"]}]
function detectorNote(row:DetectorResult,e:Evidence){
  if(row.status==="skipped")return tr("本方案未执行此项")
  const values={passed:row.passed??0,total:row.total??0}
  if(row.id==="access")return tr("有效响应 {{passed}} / {{total}} 次",values)
  if(row.id==="identity"&&row.total)return tr(row.summary)+" · "+row.passed+" / "+row.total
  if(row.id==="protocol")return tr("完整响应结构 {{passed}} / {{total}} 次",values)
  if(row.id==="stream")return tr("完整流式响应 {{passed}} / {{total}} 次",values)
  if(row.id==="ability")return tr("客观题通过 {{passed}} / {{total}} 题",values)
  if(row.id==="repeat"&&row.total)return tr("复测回答一致 {{passed}} / {{total}} 次",values)
  if(row.id==="usage")return tr("返回用量信息 {{passed}} / {{total}} 次",values)
  if(row.id==="tokenizer"&&e.tokenizer)return tokenizerNote(e)
  if(row.id==="numeric")return tr(e.numeric?.reason??row.summary)
  if(row.id==="fingerprint")return e.baseline?tr("有效对照回答 {{count}} 次",{count:row.total??0}):tr("没有已配置的题库行为基线")
  return tr(row.summary)
}
export function DetectorReport({evidence:e}:{evidence:Evidence}){
  const rows=e.detectors
  if(!rows?.length)return null
  const passed=rows.filter(row=>row.status==="passed").length
  const pending=rows.filter(row=>row.status==="warning"||row.status==="insufficient"||row.status==="failed").length
  return <section className="lab-block detector-report"><header><h2>{tr("检测明细")}</h2><span>{tr("通过 {{passed}} 项 · 待复核 {{pending}} 项",{passed,pending})}</span></header>
    <div className="report-scroll" tabIndex={0}><table>
      <thead><tr><th>{tr("检测项")}</th><th>{tr("结果")}</th><th>{tr("证据说明")}</th><th>{tr("请求与观测")}</th><th>{tr("执行耗时")}</th></tr></thead>
      {groups.map(group=><tbody key={group.label}><tr className="detector-group"><th colSpan={5}>{tr(group.label)}</th></tr>
        {rows.filter(row=>group.ids.includes(row.id)).map(row=><tr key={row.id}>
          <th scope="row">{tr(row.label)}</th><td><StageStatus status={row.status} missing={row.id==="tokenizer"?missingTokenizerUsage(e.calls):undefined}/></td><td>{detectorNote(row,e)}</td>
          <td>{row.status==="skipped"?"—":row.requestCount?tr("{{count}} 次请求",{count:row.requestCount}):row.observations?tr("{{count}} 次观测",{count:row.observations}):"—"}</td>
          <td>{row.status==="skipped"?"—":!row.requestCount?tr("共享响应"):<Duration ms={Math.max(0,row.finishedAt-row.startedAt)}/>}</td>
        </tr>)}</tbody>)}
    </table></div>
  </section>
}
