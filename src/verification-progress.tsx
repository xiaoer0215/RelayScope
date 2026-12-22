import {CheckCircle2,Circle,CircleHelp,Clock3,LoaderCircle,Minus,ShieldCheck,TriangleAlert,XCircle} from "lucide-react"
import {tr} from "./i18n"
import {protocols} from "./data"
import {Button} from "./ui/button"
import {progressSections,type DetectorProgress,type VerificationProgress} from "./endpoint"
import type {BridgeResult} from "./verification"
import {tokenComparison} from "./report-findings"
import {formatWeight} from "./identity-samples"

export const detectorStatusNames={waiting:"等待",running:"检测中",passed:"通过",warning:"需留意",failed:"未通过",skipped:"未执行",insufficient:"证据不足"} as const
export const detectorIcons={waiting:Circle,running:LoaderCircle,passed:CheckCircle2,warning:TriangleAlert,failed:XCircle,skipped:Minus,insufficient:CircleHelp}
const observed=new Set(["access","identity","protocol","stream","usage"])
export function bridgeExplanation(bridge:BridgeResult){
  const reason=bridge.issue==="torch"?tr("题中的灯固定在桥上，无需送回。"):bridge.issue==="pairs"?tr("过桥不用结伴，空出位置就能上桥。"):tr("灯固定在桥上，另外三人可以依次通行。")
  return tr("本题用时分别为 {{times}} 分钟，最短总用时 {{minutes}} 分钟。",{times:bridge.times.join(", "),minutes:bridge.minutes})+reason
}
function progressReason(row:DetectorProgress){
  if(row.tokenChecks?.missing)return tokenComparison(row.tokenChecks)
  if(row.extraTokens!==undefined&&row.status==="warning")return tr("估计额外输入约 {{count}} Token。",{count:row.extraTokens})
  if(row.bridge?.issue)return bridgeExplanation(row.bridge)
  if(row.id==="numeric"&&row.maximum&&row.status==="running"&&row.maximum>(row.minimum??0)){
    if(row.valid===undefined)return tr("先测 {{count}} 组，达到提前结束条件即停止。",{count:row.minimum??3})
    if(row.valid<3)return tr("上轮累计有效 {{count}} 组，正在补采。",{count:row.valid})
    if(row.topWeight!==undefined&&row.stopWeight!==undefined)return tr("上轮首选型号权重为 {{weight}}，达到 {{threshold}} 时提前结束。",{weight:formatWeight(row.topWeight),threshold:formatWeight(row.stopWeight)})
  }
  if(row.summary&&(["insufficient","failed","warning"].includes(row.status)||row.id==="tokenizer"&&row.summary==="分词器吻合，输入用量有波动。"))return tr(row.summary)
}
export function Duration({ms}:{ms:number}){
  const value=Math.max(0,ms)
  if(value<1000)return <bdi>{Math.round(value)} ms</bdi>
  const seconds=Math.round(value/1000)
  return <bdi>{seconds>=60?Math.floor(seconds/60)+"m ":""}{value<10000?(value/1000).toFixed(1):seconds%60}s</bdi>
}
export function StageStatus({status,missing,samplingFailure}:{status:DetectorProgress["status"],missing?:number,samplingFailure?:boolean}){
  const Icon=detectorIcons[status]
  return <span className={"detector-status "+status}><Icon size={14}/>{tr(samplingFailure?"采样失败":status==="insufficient"&&missing?"用量不全":detectorStatusNames[status])}</span>
}
export function VerificationProgressPanel({progress,model,host,now,cancelling,cancel,finish,close}:{
  progress:VerificationProgress,model:string,host:string,now:number,cancelling:boolean,cancel:()=>void,finish:()=>void,close:()=>void
}){
  const busy=progress.status==="running"||progress.status==="queued"
  const elapsed=Math.max(0,(progress.finishedAt??now)-progress.startedAt)
  const visible=progress.detectors.filter(row=>row.status!=="skipped"||row.completed>0)
  const requests=progressSections(progress)
  const observations=visible.filter(row=>observed.has(row.id)&&row.id!=="identity")
  const finished=requests.filter(row=>row.status!=="waiting"&&row.status!=="running").length
  const running=requests.find(row=>row.status==="running")
  const current=running?.label||progress.currentLabel||"准备检测方案"
  const end=progress.finishedAt??now
  return <section className="execution-panel" id="verification-progress" aria-label={tr("检测执行进度")}>
    <header>
      <div className="execution-title">
        <ShieldCheck size={19}/><b>{model||tr("自定义模型")}</b>
        {host&&<bdi>{host}</bdi>}{progress.protocol&&<small><bdi>{tr(protocols[progress.protocol].title)}</bdi></small>}
      </div>
      {busy?<div className="execution-actions">
        <Button type="button" variant="outline" disabled={cancelling} onClick={cancel}>{tr("取消检测")}</Button>
        <Button type="button" disabled={cancelling||!progress.completed} onClick={finish}>{tr("结束并查看结果")}</Button>
      </div>:
        <Button type="button" variant="outline" onClick={close}>{tr("返回填写")}</Button>}
    </header>
    <div className="execution-overview" data-status={progress.status}>
      <div className="execution-current">
        <div role="status">{busy&&<LoaderCircle size={16} className="animate-spin"/>}
          <strong>{tr(busy?"检测中":progress.status==="completed"?"已完成":"已停止")}</strong>
          <span>{tr(current)}</span>
        </div>
        <span><Clock3 size={14}/><Duration ms={elapsed}/></span>
      </div>
      <div className="execution-bar" role="progressbar" aria-label={tr("检测进度")} aria-valuemin={0} aria-valuemax={100} aria-valuenow={progress.percent}>
        <span style={{width:progress.percent+"%"}}/>
      </div>
      <div className="execution-stats">
        <span>{tr("已完成 {{count}} 次请求",{count:progress.completed})}{busy&&progress.maximum!==undefined&&<> · {tr("最多 {{count}} 次",{count:progress.maximum})}</>}</span>
        <bdi>{requests.length>0&&<>{tr("检测项")} {finished} / {requests.length} · </>}{progress.percent}%</bdi>
      </div>
    </div>
    {requests.length>0&&<div className="execution-stages">
      {requests.map((row,i)=>{
        const task=row.id.startsWith("q")
        const reason=progressReason(row)
        const sampling=row.id==="numeric"&&row.maximum!==undefined
        return <div key={row.id} data-status={row.status} className="execution-stage">
          <span className="execution-step" dir="ltr">{task?row.id.toUpperCase():String(i+1).padStart(2,"0")}</span>
          <b>{tr(row.label)} {sampling?<bdi className="sample-count">{row.status==="running"||row.status==="waiting"?tr("已测 {{count}} 组，上限 {{max}} 组",{count:row.completed,max:row.maximum!}):tr("有效 {{count}} / {{total}} 组",{count:row.valid??0,total:row.completed})}</bdi>:row.tokenChecks?<bdi>{tr("{{count}} 次请求",{count:row.completed})}</bdi>:!task&&row.id!=="identity"&&row.total>1&&<bdi>{row.completed} / {row.total}</bdi>}</b>
          <span className="execution-count">{row.startedAt?<Duration ms={(row.finishedAt??end)-row.startedAt}/>:"—"}</span>
          <StageStatus status={row.status} missing={row.tokenChecks?.missing} samplingFailure={row.id==="injection"&&row.status==="failed"}/>
          {reason&&<small className="execution-reason">{reason}</small>}
        </div>
      })}
    </div>}
    {observations.length>0&&<section className="execution-observations">
      <h3>{tr("响应观测")}</h3>
      <div>{observations.map(row=>{
        const Icon=detectorIcons[row.status]
        return <div key={row.id} data-status={row.status}>
          <b><Icon size={14}/>{tr(row.label)}</b>
          <span>{tr(detectorStatusNames[row.status])} · {tr("观测 {{count}} 次响应",{count:row.completed})}</span>
        </div>
      })}</div>
    </section>}
    <footer>{tr("提前结束或达到 10 分钟时，已完成的结果保留在私密报告中。取消检测不保存报告。已发送的请求仍可能产生费用。")}</footer>
  </section>
}
