import {ArrowRight,Cable,CheckCircle2,CircleHelp} from "lucide-react"
import {protocols,type Protocol} from "./data"
import {protocolPath,protocolSources} from "./endpoint"
import {tr} from "./i18n"
import type {Evidence} from "./verification"

// Only fixed protocol vocabulary is public. Never interpolate a host, path prefix, or user model ID.
const fields:Record<Protocol,Record<"structure"|"delta"|"complete"|"ended"|"identified"|"usage",string>>={
  openai:{
    structure:"choices[].delta",delta:"delta.content",complete:"finish_reason = stop",
    ended:"[DONE]",identified:"model",usage:"usage.completion_tokens"
  },
  responses:{
    structure:"response.created",delta:"response.output_text.delta",complete:"response.status = completed",
    ended:"response.completed",identified:"response.model",usage:"response.usage.output_tokens"
  },
  anthropic:{
    structure:"message_start/message",delta:"content_block_delta/text_delta",complete:"stop_reason = end_turn | stop_sequence",
    ended:"message_stop",identified:"message.model",usage:"usage.output_tokens"
  },
  google:{
    structure:"candidates[].content.parts",delta:"parts[].text",complete:"finishReason = STOP",
    ended:"finishReason",identified:"modelVersion",usage:"usageMetadata.candidatesTokenCount"
  }
}

export function ProtocolReport({evidence:e}:{evidence:Evidence}){
  const data=e.protocolEvidence,markers=fields[e.protocol]
  const decision=e.protocolDecision
  if(!data?.total)return null
  const enabled=(id:string)=>!e.detectors?.some(row=>row.id===id&&row.status==="skipped")
  const checks=[
    ["HTTP 200","POST",data.received,true],
    ["Content-Type","text/event-stream",data.sse,enabled("stream")],
    [tr("响应结构"),markers.structure,data.structure,enabled("protocol")],
    [tr("文本增量"),markers.delta,data.delta,enabled("stream")],
    [tr("正常结束"),markers.complete,data.complete,enabled("protocol")],
    [tr("流式终止标记"),markers.ended,data.ended,enabled("stream")],
    [tr("型号字段"),markers.identified,data.identified,enabled("identity")],
    [tr("用量字段"),markers.usage,data.usage,enabled("usage")]
  ] as const
  return <section className="lab-block protocol-report" id="protocol-evidence" tabIndex={-1}>
    <header><h2><Cable size={18}/>{tr("接口协议实测")}</h2><bdi>{tr(protocols[e.protocol].title)}</bdi></header>
    <div className="protocol-endpoint" dir="ltr"><strong>POST</strong><code>{protocolPath(e.protocol)}</code></div>
    {decision&&<p className="protocol-decision">
      <span>{tr(protocolSources[decision.source])}</span>
      {decision.rejectedStatus?<>{tr("首选 {{first}} 返回 HTTP {{code}}，已切换到同站 {{actual}}。",{
        first:tr(protocols[decision.first].title),code:decision.rejectedStatus,actual:tr(protocols[e.protocol].title)
      })}</>:<bdi>{tr(protocols[e.protocol].title)}</bdi>}
    </p>}
    <dl className="protocol-checks">
      {checks.filter(([, , ,visible])=>visible).map(([label,field,count])=>{
        const full=count===data.total,Icon=full?CheckCircle2:CircleHelp
        return <div key={label} data-complete={full}>
          <dt><Icon size={15}/><span>{label}</span><code dir="ltr">{String(field).includes("/")?<>{String(field).split("/")[0]}<ArrowRight size={13} className="inline mx-1"/>{String(field).split("/")[1]}</>:field}</code></dt>
          <dd dir="ltr">{count}<span> / {data.total}</span></dd>
        </div>
      })}
    </dl>
    {data.invalid>0&&<p className="protocol-warning">{tr("有 {{count}} 次响应包含错误或无效流式数据。",{count:data.invalid})}</p>}
    <p className="lab-help">{tr("仅统计本次协议检查的请求，不含分词器短请求。兼容该协议不能证明上游身份。")}</p>
  </section>
}
