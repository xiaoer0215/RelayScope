import {localizedError,tr} from "./i18n.ts"
import {settings} from "./config.ts"

// Older workers used 502 for both HTTP gateway errors and local transport failures.
export function grantSummary(summary:string){
  const legacy=summary.replace(/^API 异常 · 502(?= · |$)/,"API 异常 · 502 · 网关异常或连接中断，旧记录未区分原因")
  const status=legacy.startsWith("API 异常 · ")?legacy.replace(/ · 验真未完成$/," · API 探测失败，未启动自动验真"):legacy
  return status.split(" · ").map(localizedError).join(" · ")
}

export function monitorPoint(line:string){
  const name=settings.lines.find(item=>item.id===line)?.name
  return tr("监测点 {{line}}",{line:!name||name==="默认采样"?line:tr(name)+" · "+line})
}

export function grantAdvice(summary:string){
  if(summary.startsWith("API 正常返回 · ")&&summary.endsWith(" · 验真未完成"))
    return tr("旧记录未保存失败原因，请重新探测。")
  const reason=summary.startsWith("API 异常 · ")?summary.slice("API 异常 · ".length):summary.split(" · 验真未完成 · ")[1]
  if(!reason)return
  if(reason.includes("上游暂时没有可用渠道或额度")||reason.includes("上游余额不足或计费受限"))
    return tr("请检查该分组的可用渠道、模型权限和剩余额度。")
  if(/^(?:HTTP )?401(?: · |$)/.test(reason))
    return tr("请核对令牌是否正确、已启用且在有效期内。失效后请更换专用令牌。")
  if(/^(?:HTTP )?403(?: · |$)/.test(reason))
    return tr("请核对令牌的分组和型号权限，以及监测点的 IP 访问限制。")
  if(/^(?:HTTP )?429(?: · |$)/.test(reason))
    return tr("请核对令牌的额度、并发和请求频率限制。")
  if(/^HTTP 502(?: · |$)/.test(reason))
    return tr("接口网关返回了 502。请按探测时间核对该分组的上游服务、路由和网关日志。")
  if(/^502(?: · |$)/.test(reason))
    return tr("请先核对网关日志。若没有收到请求，请检查域名解析和监测点到接口的网络。")
  if(/^(?:HTTP )?5\d\d(?: · |$)/.test(reason))
    return tr("上游服务暂时不可用，请稍后重试。")
  if(/无法解析接口域名|无法连接到接口|连接超时|响应中断/.test(reason))
    return tr("请核对接口域名、HTTPS 证书和防火墙，确认监测点能访问该接口。")
}
