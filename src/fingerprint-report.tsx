import {replayLabels} from "./chanshui-replay"
import {CheckCircle2,CircleHelp,Fingerprint,Info} from "lucide-react"
import {newTabProps,tr,language,localizedBankLabel} from "./i18n"
import {useContext} from "react"
import {Link,Scope} from "./state"
import {publicPath} from "./public-paths"
import {numericThresholds,type NumericEvidence} from "./fingerprint-types"
import {Duration,StageStatus} from "./verification-progress"

import {problemName} from "./report-findings"
import {scoreTone,targetTone} from "./report-rating"
import {formatWeight as weight} from "./identity-samples"
export function FingerprintReport({value:n}:{value:NumericEvidence}){
  const navigation=useContext(Scope)
  const library="verify?tab=library"+(n.claimedReferences.length===1?"&q="+encodeURIComponent(n.claimedReferences[0]):"")
  const candidates=n.candidates.filter((candidate,index)=>index<5||candidate.claimed)
  const gates=numericThresholds(n)
  const last=n.samplingRounds?.at(-1)
  let stopReason=""
  if(last&&last.attempted===n.samples.length&&n.adaptive&&n.adaptive.limit>n.adaptive.base){
    if(last.attempted>=n.adaptive.limit)stopReason=tr("已达到采样上限")
    else if(last.valid>=n.minimumSamples&&last.stopWeight!==undefined&&last.weight!==undefined&&last.weight>=last.stopWeight)
      stopReason=tr("已达到提前结束门槛")
  }
  const cross=n.cross
  const crossLabel={aligned:"与目标型号吻合",version:"疑似版本不符",substituted:"疑似模型替换",unclear:"证据不足",unavailable:"未完成"} as const
  const rules=n.method==="chanshui"?[
    ["有效样本",gates.samples,String],
    ["首选型号权重",gates.weight,weight],
  ] as const:[
    ["有效样本",gates.samples,String],
    ["首选型号权重",gates.weight,weight],
    ["领先第二名",gates.margin,(v:number)=>tr("{{value}} 个百分点",{value:(100*v).toFixed(1)})],
    [n.agreementMode?"移除单组后首选稳定率":"跨样本一致率",gates.agreement,weight]
  ] as const
  return <section className="lab-block numeric-report">
    <header><div><h2><Fingerprint size={18}/>{tr("数值行为识别")}</h2><p>{tr(n.reason)}</p></div><span>{localizedBankLabel(n.bankLabel)}</span></header>
    <div className="reference-metrics">
      <div><span>{tr("本次有效样本")}</span><b dir="ltr">{n.usedSamples}<small> / {n.adaptive?.limit??n.samples.length}</small></b>
        {n.adaptive&&<small>{tr("采样请求")} <bdi dir="ltr">{n.samples.length} / {n.adaptive.limit}</bdi></small>}
      </div>
      <div><span>{tr("目标参考权重")}</span><b dir="ltr" data-weight-tone={targetTone(n)}>{n.claimedReferences.length&&n.usedSamples>0?weight(n.targetWeight):"—"}</b></div>
      <div><span>{tr(n.method==="chanshui"?"家族匹配权重":"跨样本一致率")}</span><b>{n.method==="chanshui"?n.usedSamples&&n.familyWeight!==undefined?weight(n.familyWeight):"—":gates.agreement.value===null?"—":weight(n.agreement)}</b></div>
      <div><span>{tr("目标参考样本")}</span><b>{n.referenceSamples?.toLocaleString(language)??"—"}</b>
        {n.referenceNumbers!==undefined&&<small>{tr("{{count}} 个有效数值",{count:n.referenceNumbers.toLocaleString(language)})}</small>}
      </div>
    </div>
    {!!n.localReferences?.length&&<p className="lab-help">{tr("自采参考")} · <bdi>{n.localReferences.join(" / ")}</bdi></p>}
    {!!n.replay?.length&&<p className="lab-help">{n.replay.map(code=>tr(replayLabels[code])).join(" · ")}</p>}
    {n.adaptive&&<p className="lab-help">{tr("计划 {{min}}–{{max}} 组，扩采 {{more}} 组，补采 {{extra}} 组。",{min:n.adaptive.base,max:n.adaptive.limit,more:n.samples.filter(x=>x.extended).length,extra:n.samples.filter(x=>x.supplemental).length})}
      {n.method==="chanshui"&&n.adaptive.limit>n.adaptive.base&&tr("首选权重未达到提前结束门槛时可扩采，补采用于替换无效回复。两者都受本次请求上限约束。")}
      {n.agreementMode&&tr("稳定率表示每次移除一组后，汇总首选保持不变的比例。")}</p>}
    {n.samplingRounds&&n.samplingRounds.length>0&&<section className="sample-rounds">
      <h3>{tr("各轮累计结果")}{stopReason&&<span>{stopReason}</span>}</h3>
      <div className="report-scroll" tabIndex={0}>
        <table><thead><tr><th scope="col">{tr("有效样本")}</th><th scope="col">{tr("最接近的型号")}</th>
          <th scope="col">{tr("首选型号权重")}</th><th scope="col">{tr("提前结束门槛")}</th></tr></thead>
          <tbody>{n.samplingRounds.map(round=><tr key={round.attempted}>
            <th scope="row"><span aria-hidden="true">{tr("有效样本")}</span><bdi dir="ltr">{round.valid} / {round.attempted}</bdi></th>
            <td><span aria-hidden="true">{tr("最接近的型号")}</span><bdi dir="ltr">{round.leader??"—"}</bdi></td>
            <td><span aria-hidden="true">{tr("首选型号权重")}</span><bdi dir="ltr">{round.weight===undefined?"—":weight(round.weight)}</bdi></td>
            <td><span aria-hidden="true">{tr("提前结束门槛")}</span><bdi dir="ltr">{round.stopWeight===undefined?"—":weight(round.stopWeight)}</bdi></td>
          </tr>)}</tbody>
        </table>
      </div>
      <p>{tr("至少需要 3 组有效回复。首选权重低于 60% 时证据不足。达到 60% 时，目标型号领先则吻合，其他型号领先需复核，达到 99.9% 才提示疑似替换。")}</p>
    </section>}
    <div className="numeric-comparison" data-chart={n.usedSamples>0}>
    {n.usedSamples>0&&<div className="candidate-chart">
      <div className="candidate-heading"><b>{tr(n.usedSamples===1?"单组候选，仅供观察":"参考型号匹配")}</b><span>{tr("库内相对权重")}</span></div>
      {candidates.map(candidate=><div className="candidate-row" key={candidate.id} data-claimed={candidate.claimed}>
        <div><b dir="ltr">{candidate.label}</b>{candidate.claimed&&<span>{tr("目标参考")}</span>}</div>
        <span className={"candidate-track is-"+(candidate.claimed?scoreTone(candidate.weight*100):n.state==="mismatch"&&candidate.id===n.candidates[0].id&&!n.familyAgreement?"red":"orange")}><i style={{width:Math.max(0,Math.min(100,candidate.weight*100))+"%"}}/></span>
        <strong>{n.usedSamples?weight(candidate.weight):"—"}</strong>
      </div>)}
    </div>}
    <div className="numeric-gates">
      {n.method==="chanshui"&&<p className="lab-help">{tr("至少 3 组有效回复。其他候选权重达到 99.9% 或检测到回放特征时，指纹项计零分。满分不证明型号。")}</p>}
      <table>
        <thead><tr><th scope="col">{tr("判定条件")}</th><th scope="col">{tr("实测值")}</th><th scope="col">{tr("最低要求")}</th></tr></thead>
        <tbody>{rules.map(([label,rule,format])=>{
          const Icon=rule.met?CheckCircle2:CircleHelp
          const status=rule.value===null?"证据不足":rule.met?"通过":"未通过"
          return <tr key={label} data-met={rule.met}>
            <th scope="row"><span><Icon size={14} role="img" aria-label={tr(status)}/>{tr(label)}</span></th>
            <td>{rule.value===null?"—":format(rule.value)}</td><td>{format(rule.minimum)}</td>
          </tr>
        })}</tbody>
      </table>
    </div>
    </div>
    {cross&&<div className="cross-evidence">
      <header><h3>{tr("第二次指纹核对")} · Dubias</h3><code>{cross.version.slice(0,8)}</code></header>
      <div><b>{tr(crossLabel[cross.state])}</b>{cross.winner&&<><span>{tr("最接近的型号")} <bdi>{cross.winner}</bdi></span>
        <span>{tr(cross.blocks?"分批平均权重":"库内相对权重")} <bdi>{weight(cross.weight!)}</bdi></span>
        {cross.blocks&&<span>{tr("首选一致批次")} <bdi>{cross.concordant} / {cross.blocks}</bdi></span>}
        <span>{tr("逐条命中")} <bdi>{cross.votes} / {cross.checked??3}</bdi></span></>}
        {!cross.winner&&cross.blocks&&<span>{tr("已核对 {{batches}} 批，共 {{count}} 组",{batches:cross.blocks,count:cross.checked??cross.blocks*3})}</span>}</div>
      <p>{tr("两种算法使用同一批回复。结果冲突时需要复核，不增加接口调用。")}</p>
    </div>}
    <p className="reference-limit"><Info size={15}/><span>{n.usedSamples<2&&tr("至少要有两组有效样本才能比较一致率。")} {tr("这里显示的是当前参考库内的相对匹配权重，并非模型真实身份的概率。库外型号、版本变动和转发方式都可能影响结果。")}</span></p>
    <details className="numeric-samples" id="numeric-samples" open={n.usedSamples<n.minimumSamples}><summary>{tr("查看采样质量")}<span>{n.samples.length} {tr("组")}</span></summary>
      <div className="report-scroll" tabIndex={0}><table><thead><tr><th>{tr("样本")}</th><th>{tr("有效数值 / 请求数量")}</th><th>{tr("候选型号")}</th><th>{tr("耗时")}</th><th>{tr("结果")}</th></tr></thead>
        <tbody>{n.samples.map(sample=><tr key={sample.index}><td>{String(sample.index).padStart(2,"0")}{sample.extended&&<small>{tr("扩采")}</small>}{sample.supplemental&&<small>{tr("补采")}</small>}</td><td dir="ltr">{sample.received} / {sample.requested}</td>
          <td><bdi dir="ltr">{sample.topModel??"—"}</bdi></td>
          <td><Duration ms={sample.durationMs}/></td><td>{sample.error?<span className="sample-problem">{problemName(sample)}{sample.httpStatus&&<bdi> · HTTP {sample.httpStatus}</bdi>}</span>:<StageStatus status={sample.usable?"passed":"insufficient"}/>}</td></tr>)}</tbody>
      </table></div>
    </details>
    <div className="reference-source">
      {navigation?<Link newTab to={library}>{tr("查看当前样本库")}</Link>:
        <a href={publicPath(library,language)} {...newTabProps()}>{tr("查看当前样本库")}</a>}
      <span>{tr("库内参考型号")} {n.modelCount}</span><code>{n.sourceCommit.slice(0,12)}</code><span>{tr("本报告使用固定基线快照")}</span></div>
  </section>
}
