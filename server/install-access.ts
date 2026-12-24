import {isIP} from "node:net"
import type {FastifyRequest} from "fastify"
import {secret} from "./database.ts"
import {AppError} from "./validation.ts"

export function installationTransport(env:NodeJS.ProcessEnv){
  const remote=!!env.HOST&&!["127.0.0.1","localhost","::1"].includes(env.HOST)
  const sessionSecret=secret(env,"SESSION_SECRET")
  const secure=env.PUBLIC_ORIGIN?.startsWith("https://")??false
  // This flag is set by the loopback-only Compose deployment, never by a request.
  const localContainer=env.RS_LOOPBACK_PUBLISH==="1"&&env.TRUST_PROXY!=="1"&&
    /^http:\/\/127\.0\.0\.1:\d+$/.test(env.PUBLIC_ORIGIN??"")
  if(env.PUBLIC_ORIGIN&&new URL(env.PUBLIC_ORIGIN).origin!==env.PUBLIC_ORIGIN)
    throw Error("PUBLIC_ORIGIN 只接受域名来源，不含路径或尾部斜线")
  if(remote&&sessionSecret.length<32)throw Error("非回环部署必须设置足够长的 SESSION_SECRET")
  if(remote&&!secure&&!localContainer)throw Error("正式部署必须配置 HTTPS 的 PUBLIC_ORIGIN")
  return {remote,sessionSecret,secure,localContainer}
}

export function wizardPolicy(env:NodeJS.ProcessEnv){
  const transport=installationTransport(env)
  const allowed=env.SETUP_ADMIN_IP?.trim()
  if(allowed&&!isIP(allowed))throw Error("SETUP_ADMIN_IP 需要为有效的管理员 IP 地址")
  const publicHost=env.PUBLIC_ORIGIN?new URL(env.PUBLIC_ORIGIN).host:undefined
  function authorize(req:FastifyRequest){
    const peer=req.raw.socket.remoteAddress?.replace(/^::ffff:/,"")
    const localPeer=peer==="127.0.0.1"||peer==="::1"
    const forwarded=["forwarded","x-forwarded-for","x-forwarded-host","x-forwarded-proto","x-real-ip"]
      .some(name=>req.headers[name]!==undefined)
    const localHost=/^(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/i.test(req.headers.host??"")
    if(transport.localContainer&&!forwarded&&req.host===publicHost)return
    if(localPeer&&!forwarded&&localHost&&!transport.secure&&(!publicHost||req.host===publicHost))return
    if(transport.secure&&allowed&&req.ip.replace(/^::ffff:/,"")===allowed&&
      req.protocol==="https"&&req.host===publicHost)return
    if(!transport.secure)throw new AppError(403,"请使用配置的本机地址安装，或先配置 HTTPS 和管理员 IP 再远程安装。")
    if(req.protocol!=="https"||req.host!==publicHost)
      throw new AppError(403,"请使用部署配置的 HTTPS 地址打开安装向导，并确认反向代理正确传递原始主机和协议。")
    throw new AppError(403,"请从部署主机或指定的管理员 IP 完成首次安装。")
  }
  return {...transport,authorize}
}
