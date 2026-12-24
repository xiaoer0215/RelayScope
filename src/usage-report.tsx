import {DrawingAssessmentPanel} from "./drawing-review"
import {Bike,ChevronDown,TriangleAlert,Download,ReceiptText,Wrench,Play,Pause,Expand,X} from "lucide-react"
import {useEffect,useRef,useState,type ReactNode} from "react"
import {Button} from "./ui/button"
import {tr} from "./i18n"
import {sectionNames} from "./chanshui-score"
import {claudeParameterLabels} from "./chanshui-claude"
import {protocols} from "./data"
import {outputLimitWarning,toolConclusion} from "./report-findings"
import {Duration,StageStatus} from "./verification-progress"
import {measuredTokens,outputExceedsLimit,type ToolEvidence,type DrawingResult} from "./usage"
import type {Evidence} from "./verification"

const number=(n?:number)=>n===undefined?"—":n.toLocaleString()
type PreviewProps={src:string,still?:string,caption?:string,actions?:ReactNode,lazy?:boolean,initialMoving?:boolean}
export function DrawingPreview({src,still,caption,actions,lazy,initialMoving}:PreviewProps){
  const [open,setOpen]=useState(false)
  const dialog=useRef<HTMLDialogElement>(null)
  const [moving,setMoving]=useState(()=>!window.matchMedia("(prefers-reduced-motion: reduce)").matches)
  useEffect(()=>{
    const preference=window.matchMedia("(prefers-reduced-motion: reduce)")
    const changed=()=>setMoving(!preference.matches)
    preference.addEventListener("change",changed)
    return ()=>preference.removeEventListener("change",changed)
  },[])
  useEffect(()=>{if(open)dialog.current?.showModal()},[open])
  const url=still&&moving?src:still??src
  const thumbnail=still&&initialMoving===false?still:url
  const title=caption||tr("鹈鹕骑自行车")
  const playback=still&&<button className="read-link" type="button" onClick={()=>setMoving(value=>!value)}>
    {moving?<Pause size={15}/>:<Play size={15}/>}{tr(moving?"查看静帧":"播放动画")}
  </button>
  return <>
    <Button type="button" variant="ghost" className="ride-zoom" aria-haspopup="dialog" aria-label={tr("放大查看鹈鹕骑行图")+" · "+title} onClick={()=>setOpen(true)}>
      <img width={540} height={360} alt={tr("鹈鹕骑自行车")} src={thumbnail} loading={lazy?"lazy":"eager"}/>
      <span aria-hidden="true"><Expand size={16}/></span>
    </Button>
    {actions&&<div className="drawing-actions">{playback}{actions}</div>}
    {open&&<dialog className="ride-lightbox" ref={dialog} aria-label={title} onClose={()=>setOpen(false)}
      onClick={event=>{if(event.target===event.currentTarget)event.currentTarget.close()}}>
      <div className="ride-viewer">
        <div className="ride-tools"><bdi>{title}</bdi>{playback}
          <Button size="icon" variant="ghost" type="button" aria-label={tr("关闭预览")} onClick={()=>dialog.current?.close()}><X/></Button>
        </div>
        <img src={url} alt={tr("鹈鹕骑自行车")}/>
      </div>
    </dialog>}
  </>
}
export function DrawingPanel({drawing}:{drawing:DrawingResult}){
  const call=drawing.call
  const failure=drawing.failure&&{
    timeout:"绘图等待超时，上游未返回完整图形。",connection:"无法连接到接口，请检查接口地址和网络。",
    truncated:"已达到输出上限，绘图被截断。",upstream:"上游接口未能完成绘图。"
  }[drawing.failure]
  const used=call?.usage?.outputTokens,limit=call?.limit
  const over=outputExceedsLimit(call)
  const png=drawing.png?"data:image/png;base64,"+drawing.png:""
  const svg=drawing.svg?"data:image/svg+xml;base64,"+drawing.svg:""
  const url=svg&&drawing.animated?svg:png
  const complete=url&&drawing.state==="ready"&&!drawing.failure&&(!call||call.status==="complete")
  return <section className="lab-block bird-result">
    <header><h2><Bike size={18}/>{tr("鹈鹕降智测试")}</h2><span><Duration ms={drawing.durationMs}/></span></header>
    <div>
      {url?<div className="ride-output"><DrawingPreview src={url} still={url===svg?png:undefined} actions={<>
        {svg&&<a className="read-link" download="pelican.svg" href={svg}><Download size={15}/>{tr("下载 SVG")}</a>}
        {png&&<a className="read-link" download="pelican.png" href={png}><Download size={15}/>{tr(svg?"下载 PNG":"下载图片")}</a>}
      </>}/></div>:<p role="alert"><TriangleAlert size={18}/>{tr(failure??(drawing.state==="invalid"?"模型未返回可展示的完整 SVG 图形。":"绘图请求未完成"))}</p>}
      <article>
        {call&&<div className="ride-usage">
          <bdi>{tr(protocols[call.protocol].title)}</bdi>
          {used!==undefined&&<span>{tr("实际输出")} <b>{number(used)}</b>{limit!==undefined&&<> / {number(limit)}</>} Token</span>}
        </div>}
        {svg&&!drawing.animated&&<p className="drawing-mode">{tr("本次模型只返回了静态图。")}</p>}
        {used===undefined&&<p>{tr("未取得绘图请求的输出用量。")}</p>}
        {over&&<p className="audit-caution">{tr(outputLimitWarning)}</p>}
        {call?.status==="incomplete"&&!failure&&<p className="audit-caution">{tr("输出中断或达到上限，图形可能不完整。")}</p>}
      </article>
      <DrawingAssessmentPanel assessment={complete?drawing.assessment:undefined} review={drawing.review}/>
    </div>
  </section>
}
export function ToolReport({value:t}:{value:ToolEvidence}){
  const checks=[["工具名称",t.name],["随机参数",t.arguments],["调用标识",t.identifier],["结果回传",t.returned]] as const
  return <section className="lab-block audit-usage">
    <header><h2><Wrench size={17}/>{tr("工具调用")}</h2><span>{tr("{{count}} 次请求",{count:t.requests})}</span></header>
    <p>{toolConclusion(t)}</p>
    <dl className="lab-specs">{checks.map(([label,ok])=><div key={label}><dt>{tr(label)}</dt>
      <dd>{ok===undefined?tr("未检测"):<StageStatus status={ok?"passed":"failed"}/>}</dd></div>)}</dl>
    <p className="lab-help">{tr("检查工具名称、参数和结果能否正确传递。")}</p>
  </section>
}
export function UsageReport({e}:{e:Evidence}){
  const u=e.usage
  const partial=u&&(u.completeRequests??u.reportedRequests)<u.totalRequests
  return <section className="lab-block token-report audit-usage" id="token-usage">
    <header><h2><ReceiptText size={17}/>{tr("上游用量回传")}</h2>
      <span>{tr("用量覆盖")} {u?.reportedRequests??0} / {u?.totalRequests??e.requestCount??e.formatOK.length}</span></header>
    {u?<><dl className="token-totals">{([[partial?"已知用量":"累计 Tokens",u.totalTokens],["输入 Tokens",measuredTokens(e.protocol,u)],["输出 Tokens",u.outputTokens],["推理 Tokens",u.reasoningTokens],["缓存读取 Tokens",u.cacheReadTokens],["缓存写入 Tokens",u.cacheWriteTokens]] as const).map(([name,value])=><div key={name}><dt>{tr(name)}</dt><dd>{number(value)}</dd></div>)}</dl>
      <p className="lab-help">{tr(e.protocol==="anthropic"?"输入已合并普通输入、缓存读取和缓存写入。":e.protocol==="google"?"缓存包含在输入中，推理与可见输出分别统计。":"缓存已包含在输入中，推理已包含在输出中。")} {tr("这些数值由上游接口报告，兼容层可能省略部分字段，不作为独立计费真实性证明。")}</p>
      {!!u.inconsistent&&<p className="audit-caution">{tr("部分请求分项与总量不符，合计采用上游总量。")}</p>}
      {partial&&<p className="audit-caution">{tr("部分请求未返回完整用量，仅合计已知数据。")}</p>}</>:<p className="lab-help">{tr("上游未提供用量。")}</p>}
    {!!e.calls?.length&&<details className="usage-calls" id="request-details"><summary>{tr("逐次请求明细")}<span>{e.calls.length}</span><ChevronDown size={16} aria-hidden="true"/></summary><div className="audit-table" tabIndex={0}><table>
      <thead><tr>{["#","检测项","接口协议","输入 Tokens","输出 Tokens","输出上限","累计 Tokens","状态"].map(s=><th key={s}>{tr(s)}</th>)}</tr></thead>
      <tbody>{e.calls.map((call,i)=>{
        const exceeded=outputExceedsLimit(call)
        const check=call.claudeCheck
        const claude=check==="metadata"?tr("型号信息"):check==="knowledge"?tr("知识题"):check?claudeParameterLabels[check]:tr("Claude 5.6 专属核对")
        return <tr key={i} data-exceeded={exceeded}><td>{i+1}</td><td>{call.stage==="claude"?claude:tr(call.stage==="behavior"?"行为比对":call.stage==="pelican"?"鹈鹕测试":call.stage==="injection"?"注入大小":call.stage==="tools"?"工具调用":call.stage==="vision"||call.stage==="web"||call.stage==="cache"?sectionNames[call.stage]:e.detectors?.find(x=>x.id===call.stage)?.label??call.stage)}</td><td>{tr(protocols[call.protocol].title)}</td><td>{number(measuredTokens(call.protocol,call.usage))}</td><td>{number(call.usage?.outputTokens)}</td><td>{number(call.limit)}</td><td>{number(call.usage?.totalTokens)}</td>
          <td>{exceeded&&<TriangleAlert role="img" aria-label={tr(outputLimitWarning)} size={14}/>}{tr(call.parameterRejected?"明确不支持":call.status==="complete"?"完成":call.status==="failed"?"失败":"未完成")}</td>
        </tr>
      })}</tbody>
    </table></div></details>}
  </section>
}
