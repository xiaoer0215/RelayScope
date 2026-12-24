import {ListChecks} from "lucide-react"
import {language,tr} from "./i18n"
import {claudeParameterLabels,claudeParameters,type ClaudeEvidence} from "./chanshui-claude"

const parameterResults={accepted:"接口接受",unsupported:"明确不支持",otherModel:"返回其他型号",unknown:"信息不足"}
const answers={correct:"正确",incorrect:"错误",unknown:"信息不足"}

export function ClaudeEvidenceReport({value}:{value:ClaudeEvidence}){
  const {parameters,output,knowledge}=value
  return <section className="lab-block audit-usage">
    <header><h2><ListChecks size={17}/>{tr("Claude 5.6 专属核对")}</h2><span>{tr("{{count}} 次请求",{count:value.requests})}</span></header>
    <p><bdi>{value.model}</bdi> · {tr("参考规则")} <bdi>Chanshui {value.revision.slice(0,8)}</bdi></p>
    {parameters&&<>
      <p>{tr("参数核对")} · {tr("参考值")} {tr("明确不支持")}</p>
      <dl className="lab-specs">{claudeParameters.map(key=><div key={key}>
        <dt><bdi>{claudeParameterLabels[key]}</bdi></dt>
        <dd>{parameters[key]?tr(parameterResults[parameters[key]]):tr("未检测")}</dd>
      </div>)}</dl>
    </>}
    {output&&<><p>{tr("型号声明的输出上限")} · {output.declared===undefined?tr("信息不足"):<bdi>{output.declared.toLocaleString(language)} Tokens</bdi>}
      {" · "}{tr("参考值")} <bdi>{output.reference.toLocaleString(language)} Tokens</bdi></p>
      <p className="lab-help">{tr("输出上限来自型号声明，未请求长文本。")}</p></>}
    {knowledge&&<>
      <p>{tr("知识下界参考")} · <bdi>{knowledge.reference}</bdi></p>
      <dl className="lab-specs">{knowledge.results.map(row=><div key={row.date}>
        <dt className="min-w-0 shrink! wrap-anywhere">{tr(row.date==="2025-11-04"?"纽约市长选举":"日本自民党总裁选举")} · <bdi>{row.date}</bdi></dt>
        <dd>{tr(answers[row.state])}</dd>
      </div>)}</dl>
    </>}
    <p className="lab-help">{tr("仅供参考，不参与评分。网关可能改写参数，答题结果不能证明训练截止日期。")}</p>
  </section>
}
