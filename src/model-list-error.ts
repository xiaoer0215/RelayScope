import {messageFor,RequestError} from "./api"
import {tr} from "./i18n"

export function modelListError(error:unknown){
  const status=error instanceof RequestError?error.upstreamStatus:undefined
  if(status===401)return tr("认证失败，请检查 API Key 是否正确或已过期。")
  if(status===403)return tr("上游返回 HTTP 403，拒绝了此次请求。请确认该接口允许公开读取，或提供接口要求的认证方式。")
  if(status===404||status===405)return tr("请核对 API 地址，并确认上游支持读取模型列表。")
  if(status===429)return tr("请求被限流，请稍后重试。")
  if(status&&status>=500)return tr("上游服务暂时不可用，请稍后重试。")
  if(status&&status>=300)return tr("无法获取型号，请检查接口地址和令牌是否填写正确。")
  return messageFor(error)
}
