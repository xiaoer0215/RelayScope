import {waiverExplanation,waiverScoringNote,waiverTitle} from "./gpt-waiver-note"
import {tr,localizedBankLabel} from "./i18n"
import {DrawingPanel,ToolReport,UsageReport} from "./usage-report"
import {ClaudeEvidenceReport} from "./claude-evidence"
import {auditFindings,coverageNote,injectionNote,toolConclusion,outputLimitWarning,prefixMessage,problemName,scoreLabel,tokenizerNote} from "./report-findings"
import {ChartNoAxesColumn,ChevronDown,ChevronRight,ListChecks,ArrowRight,CheckCircle2,CircleHelp,ShieldAlert,TriangleAlert,FlaskConical,Clock3,Hash,Layers3} from "lucide-react"
import {sectionNames,channelCalculation} from "./chanshui-score"
import {timestamp} from "./api"
import {models,protocols} from "./data"
import {displayVerdicts as verdicts,version,type CheckBrief,type CheckResult,type DisplayVerdict as Verdict} from "./verification"
import {FingerprintReport} from "./fingerprint-report"
import {fingerprintScoringNote,scoreTone,targetTone,reportOutcome,outcomeTone} from "./report-rating"
import {formatWeight as weight} from "./identity-samples"
import {BehaviorReport} from "./behavior-report"
import {DetectorReport} from "./detector-report"
import {ProtocolReport} from "./protocol-report"
import {bridgeExplanation,Duration} from "./verification-progress"

const badges={consistent:CheckCircle2,review:TriangleAlert,conflict:ShieldAlert,insufficient:CircleHelp,questionable:ShieldAlert,quick:FlaskConical}
export function VerificationEligibility({minChecks}:{minChecks:number}){
  return <>{tr("进入验真通过榜需要最近一次有效公开验真为“{{verdict}}”，所选时段内至少有 {{count}} 份报告。",{verdict:tr(verdicts.consistent),count:minChecks})} {tr("每个分组和型号只统计当前方案的公开报告，从最近一次往前每隔至少 6 小时取一份。证据不足的报告计入总数，个人检测不计入。")}</>
}
export function VerdictTag({verdict}:{verdict:Verdict}){
  const Icon=badges[verdict]
  return <span className={"verdict "+outcomeTone(verdict)}><Icon size={14}/>{tr(verdicts[verdict])}</span>
}
export const originLabel=(c:CheckBrief)=>c.private||c.custom?tr("个人检测"):c.origin==="demo"?tr("演示样本"):c.origin==="supplier"?tr("授权探测"):tr("采样端")
export const scoreText=(value:number|null)=>value==null?"—":String(value)
type Summary=Pick<CheckBrief,"gptWaiver"|"score"|"scoreKind"|"kind"|"verdict"|"outcome">
export function summaryScore(report:Summary){
  const label=report.kind==="quick"?"快测得分":report.scoreKind==="ability"?"能力得分":report.scoreKind==="channel"?"渠道真实度":"检测得分"
  return tr(label)+" "+scoreText(report.score)+(report.gptWaiver?" · "+tr("指纹免扣"):"")
}
export function CompactScore({report}:{report:Summary}){
  const verdict=reportOutcome(report)
  const Icon=badges[verdict]
  const title=tr(verdicts[verdict])+" · "+summaryScore(report)
  return <span className="compact-score" title={title}><Icon size={14} role="img" aria-label={tr(verdicts[verdict])}/><b>{scoreText(report.score)}</b></span>
}
export function Rating({report}:{report:CheckBrief}){
  return <span className="rating"><b title={summaryScore(report)}>{scoreText(report.score)}</b><VerdictTag verdict={reportOutcome(report)}/></span>
}
function ChannelFormula({calculation,waived}:{waived:boolean,calculation:NonNullable<ReturnType<typeof channelCalculation>>}){
  const {items,totalWeight}=calculation
  return <details className="channel-formula">
    <summary>{tr("查看计分过程")}<ChevronDown size={14} aria-hidden="true"/></summary>
    <table>
      <thead><tr><th scope="col">{tr("检测项")}</th><th scope="col">{tr("原始分")}</th><th scope="col">{tr("权重")}</th><th scope="col">{tr("计入总分")}</th></tr></thead>
      <tbody>{items.map(row=><tr key={row.key}>
        <th scope="row">{tr(row.name)}</th>
        <td><span aria-hidden="true">{tr("原始分")}</span><bdi dir="ltr">{row.known?row.rawPoints+" / "+row.rawMax:"—"}</bdi></td>
        <td><span aria-hidden="true">{tr("权重")}</span><bdi dir="ltr">{row.weight} / {totalWeight}</bdi></td>
        <td><span aria-hidden="true">{tr("计入总分")}</span><bdi dir="ltr">{row.points} / {row.max}</bdi></td>
      </tr>)}</tbody>
    </table>
    <p>{tr("先按权重分配 100 分，余下分数依小数余数从大到小补齐。各项按原始得分比例折算，取整数后相加。")}</p>
    {items.some(item=>item.key==="fingerprint"&&item.rawMax===100)&&<p>{tr(waived?waiverScoringNote:fingerprintScoringNote)}</p>}
  </details>
}
export function ScoreBreakdown({report}:{report:CheckResult}){
  const {evidence:e,details:d}=report,passed=e.taskOK.filter(Boolean).length
  const pct=(value:number)=>d.compared?(value*100).toFixed(1)+"%":"—"
  const token=(value:number|undefined)=>value===undefined?"—":value.toLocaleString()
  const requests=e.requestCount??e.formatOK.length
  const provisional=d.provisional
  const reportVersion=d.version.split(" / ")[0]
  const rawScore=provisional?Math.round(100*provisional.earned/provisional.possible):undefined
  const shortage=e.numeric?.state==="insufficient"&&e.numeric.usedSamples<e.numeric.minimumSamples?e.numeric:undefined
  const closest=e.numeric?.usedSamples?e.numeric.candidates[0]:undefined
  const sameFamily=report.verdict==="review"&&e.numeric?.state==="mismatch"&&e.numeric.familyAgreement
  const inspectDetails=(id:"numeric-samples"|"request-details",exceeded=false)=>{
    const list=document.getElementById(id)
    if(!(list instanceof HTMLDetailsElement))return
    list.open=true
    list.querySelector("summary")?.focus({preventScroll:true})
    const target=exceeded?list.querySelector("tr[data-exceeded=true] td:nth-child(5)"):null
    const table=list.querySelector(".audit-table")
    if(!target&&table)table.scrollTop=0
    const destination=target??list.querySelector("summary")??list
    destination.scrollIntoView({block:"center",inline:"nearest"})
  }
  const identity=d.method==="chanshui"&&e.kind!=="quick"&&!d.abilityOnly
  const modelTone=targetTone(e.numeric)
  const outcome=reportOutcome(report)
  const questionable=outcome==="questionable"
  const Outcome=badges[outcome]
  const familyKnown=!!e.numeric?.winningFamily&&e.numeric.winningFamily!=="unknown"
  const familyOnly=identity&&!e.partial&&familyKnown&&e.numeric?.lowConfidence&&e.numeric.familyAgreement&&(e.numeric.familyWeight??0)>=.6&&e.numeric.usedSamples>=3&&!e.numeric.replay?.length&&report.verdict==="insufficient"
  const second=e.numeric?.candidates[1]
  const noMatch=identity&&!familyOnly&&report.verdict==="insufficient"&&!e.partial&&!!e.numeric?.claimedReferences.length&&e.numeric.usedSamples>=3
  const fpPart=d.items.find(item=>item.name==="数值指纹")
  const legacyFingerprint=identity&&reportVersion!==version&&fpPart?.rawMax!==100
  const retained=legacyFingerprint&&!closest?.claimed&&!e.partial&&report.verdict!=="consistent"&&fpPart&&fpPart.points===fpPart.max&&e.numeric&&e.numeric.usedSamples>=3&&!e.numeric.replay?.length&&e.numeric.topWeight<.999
  const findings=auditFindings(report)
  const observationsOnly=identity&&report.score===100&&!e.partial
  const scored=d.items.filter(item=>item.max>0)
  const injectionScored=scored.some(item=>item.key==="injection")
  const calculation=identity?channelCalculation(d):undefined
  const losses=calculation?.items.filter(item=>item.points<item.max)??[]
  const weightedTarget=identity&&fpPart?.rawMax===100&&e.numeric?.claimedReferences.length?e.numeric:undefined
  const ringLabel=e.partial?"部分报告":report.score===null?"未评分"
    :outcome==="quick"?"能力快测":questionable?"型号存疑":report.verdict==="insufficient"?"尚难判断":report.verdict==="review"?"需要复核"
    :report.verdict==="conflict"?"疑似不符":report.score===0?"未通过"
    :report.score<100||d.skippedSections?.length?"部分通过":d.gptWaiver?"指纹免扣":"完全匹配"
  const coverage=coverageNote(d)
  const scoringNote=e.kind==="quick"?"本次只评估协议和客观任务，未执行身份对照。"
    :!d.skippedSections?"按适用项目分配 100 分，未完成的计分项得 0 分。"
    :d.score===null?"没有可计分的证据，本次不出分。"
    :"只在有有效证据的项目间分配 100 分，明确未通过的项目仍会扣分。"
  const partial=e.usage&&(e.usage.completeRequests??e.usage.reportedRequests)<e.usage.totalRequests
  const rejected=shortage?.samples.find(s=>!s.usable&&s.error)
  return <div className="verification-result">
    {e.partial&&<p className="partial-notice" role="status">
      <strong>{tr(e.partial==="requested"?"已提前结束":e.partial==="upstream"?"上游限流或拒绝了后续请求":"已达到检测时限")} · {tr("部分报告")}</strong>{" "}
      {tr("保留已收到的结果和已知用量，仅本人查看，不参与排名或热度计算。")}
    </p>}
    <div className="report-lead" data-outcome={outcomeTone(outcome)} data-identity={identity}>
      <section className="verification-summary">
        <div className="summary-primary">
          <div className="score-figure" data-score-tone={scoreTone(report.score)} data-zero={report.score===0}>
            <div className="score-value relative flex aspect-square w-full flex-col items-center justify-center" dir="ltr">
              <svg viewBox="0 0 120 120" aria-hidden="true" focusable="false">
                <circle cx="60" cy="60" r="53" className="score-track"/>
                {report.score!==null&&report.score>0&&<circle cx="60" cy="60" r="53" pathLength="100"
                  strokeDasharray={Math.min(100,report.score)+" 100"} transform="rotate(-90 60 60)"/>}
              </svg>
              <strong>{scoreText(report.score)}{report.score!==null&&"%"}</strong>
              <small dir="auto">{tr(ringLabel)}</small>
            </div>
            <span>{scoreLabel(report)}</span>
          </div>
          <div className="score-note">
            <h2><Outcome size={20}/>{outcome==="quick"||questionable?tr(verdicts[outcome]):noMatch?tr("未能确认 {{model}}",{model:models.find(m=>m.id===report.model)?.name??tr(e.requested)}):tr(familyOnly?"家族吻合，版本待确认":verdicts[report.verdict])}{findings.length>0&&!observationsOnly&&<small className="issue-count">{tr("{{count}} 处疑点",{count:findings.length})}</small>}</h2>
            {questionable?<p className="model-caution">{tr("所测型号的参考权重偏低，可能存在能力下降或调用其他型号的情况。建议更换时段复测。")}</p>
              :<p>{shortage?tr("判断型号需要 {{minimum}} 组有效样本，本次取得 {{valid}} 组，还缺 {{missing}} 组。",{minimum:shortage.minimumSamples,valid:shortage.usedSamples,missing:shortage.minimumSamples-shortage.usedSamples}):familyOnly&&closest?tr("家族吻合。首选型号权重为 {{weight}}，低于 60% 的判定线。",{weight:weight(closest.weight)}):tr(d.reason)}</p>}
            {closest&&<dl className="score-comparison">
              <div><dt>{tr("所测型号")}</dt><dd><bdi>{tr(e.requested)}</bdi>{e.numeric&&modelTone!=="neutral"&&<em dir="ltr" data-weight-tone={modelTone}>{weight(e.numeric.targetWeight)}</em>}</dd></div>
              {familyKnown&&e.numeric?.method==="chanshui"&&e.numeric.familyWeight!==undefined&&e.numeric.usedSamples>=3&&<div>
                <dt>{tr("模型家族")}</dt><dd><bdi>{e.numeric.candidates.find(c=>c.family===e.numeric!.winningFamily)?.familyName??e.numeric.winningFamily}</bdi><em dir="ltr" data-weight-tone={scoreTone(e.numeric.familyWeight*100)}>{weight(e.numeric.familyWeight)}</em></dd>
              </div>}
              {!closest.claimed&&<div><dt>{tr(e.numeric!.usedSamples<e.numeric!.minimumSamples?"初步候选":"最接近的型号")}</dt><dd><bdi>{closest.label}</bdi><em>{weight(closest.weight)}</em></dd></div>}
              {second&&!second.claimed&&<div><dt>{tr("第二候选")}</dt><dd><bdi>{second.label}</bdi><em>{weight(second.weight)}</em></dd></div>}
            </dl>}
            {identity&&e.numeric&&e.numeric.usedSamples>=3&&<p className="evidence-count">
              {tr("有效样本")} <bdi dir="ltr">{e.numeric.usedSamples} / {e.numeric.adaptive?.limit??e.numeric.samples.length}</bdi>
              {e.numeric.adaptive&&<> · {tr("采样请求")} <bdi dir="ltr">{e.numeric.samples.length} / {e.numeric.adaptive.limit}</bdi></>} · {tr("库内相对权重")}
            </p>}
            {typeof d.confidence==="number"&&d.confidence>=0&&d.confidence<=1&&<p className="evidence-count">{tr("判定置信度")} <bdi>{weight(d.confidence)}</bdi></p>}
            {shortage&&<button type="button" className="inspect-samples" onClick={()=>inspectDetails("numeric-samples")} aria-controls="numeric-samples">
              <ListChecks size={14}/>{rejected?tr("样本 {{index}}",{index:rejected.index})+" · "+problemName(rejected):tr("查看采样质量")}<ChevronRight size={14}/>
            </button>}
          </div>
        </div>
        {d.gptWaiver&&e.numeric&&closest&&<aside className="gpt-waiver-note" role="note">
          <strong><CheckCircle2 size={16} aria-hidden="true"/>{waiverTitle(d.gptWaiver)}</strong>
          <p>{waiverExplanation(d.gptWaiver,closest.id,second?.id,e.numeric.targetWeight)}</p>
          <p>{tr(waiverScoringNote)}</p>
        </aside>}
        {coverage&&<p className="channel-full-note">{coverage} {d.skippedSections?.map(name=>tr(name)).join(" · ")}</p>}
        {findings.length>0&&<div className="finding-group">{observationsOnly&&<h3><CircleHelp size={14}/>{tr("观察项 · 不扣分，不据此判假")}</h3>}<ul className="audit-findings">{findings.map(finding=><li key={finding}>{finding}
          {finding===tr(outputLimitWarning)&&<button type="button" aria-controls="request-details" onClick={()=>inspectDetails("request-details",true)}>{tr("查看明细")}<ChevronRight size={13}/></button>}
        </li>)}</ul></div>}
        {e.preset==="fast"?<div className="summary-ability"><ListChecks size={16}/>{tr("快速验真")}<span>{tr("本方案未执行能力题")}</span></div>:
        <div className="summary-ability"><FlaskConical size={16}/>{(e.preset==="standard"||e.preset==="deep")&&<strong>{tr(e.preset==="deep"?"深度取证":"完整体检")}</strong>}{tr("任务能力")} <bdi>{report.ability===null?tr("未执行"):report.ability+"%"}</bdi>
          {e.taskOK.length>0&&<span>{tr("通过 {{passed}} / {{total}} 题",{passed,total:e.taskOK.length})}</span>}
        </div>}
        <p className="report-caption">{tr(e.kind==="quick"?"快测只评估接口和答题能力。请发起完整验真以核对型号。" :d.method==="chanshui"?d.limitation:sameFamily?"同系列的相邻版本可能难以区分，请核对版本别名并复测。":"真实度衡量本次证据与所测型号的吻合程度，分数不代表真品概率。")}</p>
      </section>
      <section className="score-composition" id="score-composition" tabIndex={-1}>
        <header><h2><ChartNoAxesColumn size={16}/>{tr("评分构成")}</h2>
          <span>{reportVersion}</span></header>
        <div className="score-lines">{scored.map(item=><div className="point-row" key={item.name} data-lost={item.points<item.max} data-score-tone={scoreTone(item.points/item.max*100)}>
          <strong>{tr(item.name)}</strong><span className="score-meter"><i style={{width:Math.max(0,Math.min(100,item.points/item.max*100))+"%"}}/></span>
          <span><b>{item.points}</b> / {item.max}</span></div>)}</div>
        {losses.length>0&&<div className="score-deductions">
          {losses.map(item=><div key={item.key}>
            <strong>{tr(item.name)} · {tr("扣 {{points}} 分",{points:item.max-item.points})}</strong>
            <p>{item.key==="fingerprint"&&weightedTarget?
              tr("所测型号权重为 {{weight}}，指纹原始分为 {{raw}} / 100，计入总分 {{points}} / {{max}}。",{weight:weight(weightedTarget.targetWeight),raw:item.rawPoints,points:item.points,max:item.max}):
              item.note?tr(item.note):item.key==="tools"&&e.toolCheck?toolConclusion(e.toolCheck):tr("计入总分")+" "+item.points+" / "+item.max}</p>
          </div>)}
        </div>}
        {provisional?<div className="provisional-formula">
          <bdi dir="ltr">{provisional.earned} / {provisional.possible} × 100 ≈ {rawScore}{rawScore!==report.score&&<><ArrowRight size={14}/>{report.score}</>}</bdi>
          <span>{tr("按有效计分项折算，四舍五入。证据不足时最高 {{cap}} 分。",{cap:provisional.cap})}</span>
          {e.numeric?.claimedReferences.length&&!d.items.some(row=>row.name==="数值指纹")?<span>{tr(e.numeric.state==="insufficient"?"候选区分不足，指纹项暂停计分。":"指纹证据存在分歧，该项未计入总分。")}</span>:null}
          {d.items.some(row=>row.name==="数值指纹")&&<span>{tr("数值指纹得分按目标权重和有效样本达标比例计算。")}</span>}
        </div>:d.method==="chanshui"?<p className="report-caption">{tr(scoringNote)}</p>:<p className="report-caption">{tr("按本次冻结的方案权重计算。冲突和复核条件可能限制最终得分。")}
          {e.numeric?.claimedReferences.length&&report.verdict==="review"&&!d.items.some(row=>row.name==="数值指纹")?tr("指纹证据存在分歧，该项未计入总分。"):null}</p>}
        {retained&&closest?<div className="score-explanation" data-uncertain="true">
          <p>{tr("首选型号权重 {{weight}}，未达到 99.9% 的替换判定线，指纹项保留 {{points}} 分。渠道满分也无法确认所测型号。",{weight:weight(closest.weight),points:fpPart.points})}</p>
        </div>:legacyFingerprint&&fpPart&&d.items.length===1&&e.numeric?.claimedReferences.length&&e.numeric.usedSamples>=3?<div className="score-explanation">
          <p>{tr("本次只有数值指纹计分。{{weight}} 是目标型号在候选中的相对权重，与得分分开计算。",{weight:weight(e.numeric.targetWeight)})}</p>
          <p>{tr("至少 3 组有效回复。其他候选权重达到 99.9% 或检测到回放特征时，指纹项计零分。满分不证明型号。")}</p>
        </div>:null}
        {calculation&&<ChannelFormula calculation={calculation} waived={!!d.gptWaiver}/>}
        {d.originalVersion?<p className="report-caption historical-score">{tr("渠道得分按 {{current}} 重新计算，检测证据和型号判定保留自 {{original}}。",{original:d.originalVersion,current:reportVersion})}</p>:
          reportVersion.startsWith("RS-ID ")&&reportVersion!==version?<p className="report-caption historical-score">{tr("本报告保留 {{original}} 的评分。再次验真将采用 {{current}}。",{original:reportVersion,current:version})}</p>:null}
        {identity&&((e.numeric&&!shortage)||!!e.calls?.length)&&<div className="evidence-links">
          {e.numeric&&!shortage&&<button type="button" aria-controls="numeric-samples" onClick={()=>inspectDetails("numeric-samples")}><ListChecks size={15}/>{tr("查看采样质量")}<ChevronRight size={13}/></button>}
          {!!e.calls?.length&&<button type="button" aria-controls="request-details" onClick={()=>inspectDetails("request-details")}><Layers3 size={15}/>{tr("逐次请求明细")}<ChevronRight size={13}/></button>}
        </div>}
      </section>
    </div>
    <div className="report-metrics">
      <div><Clock3 size={17}/><span>{tr("实际耗时")}</span><b>{e.durationMs!==undefined?<Duration ms={e.durationMs}/>:"—"}</b></div>
      <div><Hash size={17}/><span>{tr("真实请求")}</span><b>{requests}</b></div>
      <div><CheckCircle2 size={17}/><span>{tr("有效响应")}</span><b>{e.validReplies??e.formatOK.filter(Boolean).length}<small> / {requests}</small></b></div>
      <div><Layers3 size={17}/><span>{tr(partial?"已知用量":"累计回传用量")}</span><b>{token(e.usage?.totalTokens)}<small> Tokens</small></b></div>
    </div>
    {(e.vision||e.cache||e.web||e.channelChecks?.length)&&<section className="lab-block token-report audit-usage">
      <header><h2>{tr("渠道检测明细")}</h2></header>
      {e.vision&&<p><strong>{tr(e.vision.strict?"识图能力":"识图连通")}</strong> · {d.skippedSections&&e.vision.error?tr("未完成"):<>
        {tr(e.vision.recognized?"已识别":"未识别")}{e.vision.deviation!==undefined&&<> · {tr("收盘价总和误差 {{count}}",{count:e.vision.deviation})}</>} · <bdi dir="ltr">{e.vision.score}%</bdi></>}</p>}
      {e.web&&<p><strong>{tr("联网检测")}</strong> · {tr(d.skippedSections&&!e.web.known?"未完成":e.web.passed?"已收到搜索事件和来源":"未取得完整搜索证据")}</p>}
      {e.cache&&<p><strong>{tr("缓存读写")}</strong> · {tr(d.skippedSections&&!e.cache.known?"未完成":e.cache.passed?"末轮缓存命中":"未核实缓存命中")}</p>}
      {e.conversation&&<p><strong>{tr("多轮对话与缓存")}</strong> · {tr(e.conversation.known?e.conversation.passed?"首轮信息复述正确":"首轮信息复述不符":"未完成")}</p>}
      {e.channelChecks?.map(check=><section className="vendor-observations" key={check.key}>
        <h3>{tr(sectionNames[check.key])}<bdi dir="ltr">{check.passed} / {check.total}</bdi></h3>
        <dl>{check.observations?.map(item=><div key={item.label}><dt>{tr(item.label)}</dt><dd data-pass={item.passed}>{tr(item.passed?"通过":"未通过")}</dd></div>)}</dl>
        <p>{tr("仅统计本次协议检查的请求，不含分词器短请求。兼容该协议不能证明上游身份。")}</p>
      </section>)}
    </section>}
    {e.injection&&<section className="lab-block token-report audit-usage">
      <header><h2>{tr("注入大小")}</h2><span>{!injectionScored&&tr("仅观察")+" · "}{tr("{{count}} 次请求",{count:e.injection.requests})}</span></header>
      <p>{injectionNote(e.injection)}</p>
      {e.injection.hi&&<div className="usage-control">
        <strong>{tr(e.injection.hi.source==="suite"?"自定义短请求基线 · hi 输入 {{count}} Token":"掺水短请求基线 · hi 输入 {{count}} Token",{count:e.injection.hi.reference})}</strong>
        <span>{e.injection.hi.measured!==undefined&&tr("实测 {{count}} Token",{count:e.injection.hi.measured})}</span>
        <p>{tr(e.injection.hi.state==="aligned"?"用量与短请求基线一致，无法据此确认具体型号。":
          e.injection.hi.state==="higher"?"输入高于基线，请核对网关附加内容和缓存用量。":"短请求证据不足，未参与评分。")}</p>
      </div>}
      {!injectionScored&&<p className="lab-help">{tr("注入大小仅反映额外输入的估算值，不影响渠道得分或型号判定。")}</p>}
      {e.injection.state==="measured"&&<p className="lab-help">{e.injection.method==="cache"&&e.injection.nominal!==undefined&&e.injection.threshold!==undefined?
        tr("缓存基准 {{nominal}} Token，首次命中时输入 {{threshold}} Token。该差值用于估算，网关的缓存规则可能影响结果。",{nominal:e.injection.nominal,threshold:e.injection.threshold}):
        tr(e.injection.method==="cache"?"按缓存阈值与输入用量估算。":"按长短请求的输入差值估算。")}</p>}
    </section>}
    {e.toolCheck&&<ToolReport value={e.toolCheck}/>}
    {e.claude&&<ClaudeEvidenceReport value={e.claude}/>}
    {e.pelican&&<DrawingPanel drawing={e.pelican}/>}
    {e.numeric&&<FingerprintReport value={e.numeric}/>}
    {e.behavior&&<BehaviorReport value={e.behavior}/>}
    {e.tokenizer&&<section className="lab-block token-report">
      <header><h2>{tr("分词器交叉核对")}</h2><span>{tr("{{count}} 类分词器",{count:e.tokenizer.classes})} · {tr("参考库版本")} {e.tokenizer.generated}</span></header>
      <dl className="lab-specs">
        <div><dt>{tr("预期分词器")}</dt><dd dir="ltr">{e.tokenizer.expected??"—"}</dd></div>
        <div><dt>{tr("最接近的分词器")}</dt><dd dir="ltr">{e.tokenizer.label??"—"}</dd></div>
        <div><dt>{tr("差值匹配")}</dt><dd>{e.tokenizer.matched} / {e.tokenizer.compared}</dd></div>
        {e.tokenizer.confidence!==undefined&&<div><dt>{tr("分词器识别置信度")}</dt><dd>{weight(e.tokenizer.confidence)}</dd></div>}
        {e.tokenizer.probability!==undefined&&<div><dt>{tr("分词器兼容概率")}</dt><dd>{weight(e.tokenizer.probability)}</dd></div>}
      </dl>
      {e.tokenizer.baselineDrift&&e.tokenizer.firstBaseline!==undefined&&e.tokenizer.lastBaseline!==undefined?<p className="audit-caution">{tr("同一空白对照前后为 {{start}} 和 {{end}} 个输入 Token。用量波动时，分词差异不作为替换型号的依据。",{start:e.tokenizer.firstBaseline,end:e.tokenizer.lastBaseline})}</p>:
        e.tokenizer.variableInput&&<p className="audit-caution">{tr("部分请求的输入用量低于空白对照，请结合网关的用量统计方式判断。")}</p>}
      {e.tokenizer.state==="drift"&&e.tokenizer.method==="chanshui-posterior"&&<p>{tr("旧版报告在用量波动时暂停判断，以上兼容概率来自当时保存的计算结果。")}</p>}
      <p className="lab-help">{tokenizerNote(e)} {tr("分词特征只能辅助判断，共用词表和网关计数方式可能影响结果。")}</p>
    </section>}
    {!e.injection&&!!e.prefix?.count&&<section className="lab-block prefix-report">
      <header><h2>{tr("额外输入检测")}</h2><span>{e.prefix?tr("{{count}} 组短输入",{count:e.prefix.count}):tr("未检测")}</span></header>
      <p className={e.prefix?.state==="elevated"?"audit-caution":"lab-help"}>{prefixMessage(e.prefix)}</p>
      {e.prefix?.low!==undefined&&<p className="lab-help">{tr("短请求回传输入 {{low}}–{{high}} Token，包含缓存。",{low:e.prefix.low,high:e.prefix.high!})} {tr("系统提示、网关包装和协议开销都可能产生额外输入。")}</p>}
    </section>}
    <UsageReport e={e}/>
    <ProtocolReport evidence={e}/>
    <DetectorReport evidence={e}/>
    {!!e.taskOK.length&&<section className="lab-block ability-report"><header><h2>{tr("能力测试明细")}</h2><span>{tr("通过 {{passed}} / {{total}} 项",{passed,total:e.taskOK.length})}</span></header>
      <div className="task-outcomes">{e.taskOK.map((ok,index)=>{
        const result=e.taskResults?.[index]
        const label=result?.label??e.taskLabels?.[index]??"任务"
        const detail=result?.error?tr(result.error):result?.bridge?(result.bridge.issue==="answer"?tr("最终答案未命中本题判定规则。"):"")+bridgeExplanation(result.bridge):
          ok?"":label==="夜间过桥"?tr("夜间过桥每次使用不同参数，固定灯无需送回。旧报告只保留判分，无法还原本次具体答错的原因。"):
          result?.half?tr("只答对了部分要求。"):result?tr("最终答案未命中本题判定规则。"):""
        return <span key={index} className={ok?"ok":"fail"}>
          {ok?<CheckCircle2 size={15}/>:<TriangleAlert size={15}/>}
          <span><bdi dir="ltr">Q{result?.index??index+1}</bdi> {tr(label)}</span>
          <small>{result&&Number.isFinite(result.durationMs)?<Duration ms={result.durationMs}/>:""}</small>
          <b>{result?.error?tr("未完成"):result?.max?(result.half?tr("半分")+" · ":"")+result.points+" / "+result.max:tr(ok?"通过":"未通过")}</b>
          {detail&&<small className="task-reason">{detail}</small>}
        </span>
      })}</div>
      <p className="lab-help">{tr(e.iq?"按掺水规则，半分只在明细展示，不计入能力分。能力分不参与型号判定。":"能力分依据客观任务的精确答案。它反映本次任务表现，不用于证明官方身份。")}</p>
    </section>}
    {e.baseline&&<section className="lab-block"><header><h2>{tr("题库行为对照")}</h2><span>{e.baseline}</span></header>
      <div className="comparison-stats"><div><span>{tr("匹配目标模型")}</span><b>{pct(d.similarity)}</b></div><div><span>{tr("匹配对照模型")}</span><b>{pct(d.control)}</b></div>
        <div><span>{tr("重复回答一致率")}</span><b>{(e.rounds??e.trials.length)<2?"—":pct(d.consistency)}</b></div><div><span>{tr("可比回答")}</span><b>{d.compared}{d.expected!==undefined?" / "+d.expected:""}</b></div></div>
      <p className="lab-help">{tr("只统计目标与对照答案不同的题目。相似行为、协议兼容或相同的型号标识均不能单独证明上游身份。")}</p>
    </section>}
    <section className="lab-block report-scope"><header><h2>{tr("检测范围与版本")}</h2><time>{timestamp(report.testedAt)}</time></header>
      <dl className="lab-specs">
        <div><dt>{tr("请求型号")}</dt><dd dir="ltr">{tr(e.requested)}</dd></div><div><dt>{tr("返回标识")}</dt><dd>{tr(e.returned||"未提供")}</dd></div>
        <div><dt>{tr("接口协议")}</dt><dd>{tr(protocols[e.protocol].title)}</dd></div><div><dt>{tr("检测方案")}</dt><dd>{e.profile?.label??d.version} {e.profile?"v"+e.profile.number:""}</dd></div>
        <div><dt>{tr("数据来源")}</dt><dd>{originLabel(report)}</dd></div><div><dt>{tr("报告可见性")}</dt><dd>{tr(report.private?"私密":report.published?"公开":"已撤下")}</dd></div>
        {e.numeric&&<><div><dt>{tr("参考库版本")}</dt><dd>{localizedBankLabel(e.numeric.bankLabel)}</dd></div><div><dt>{tr("基线校验值")}</dt><dd><code>{e.numeric.checksum?.slice(0,16)??"—"}</code></dd></div></>}
      </dl>
      <p className="lab-help">{tr("不同型号、方案版本和参考库的得分不宜直接比较。历史报告保留检测当时的配置与证据。")}</p>
    </section>
  </div>
}
