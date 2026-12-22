import {tr} from "./i18n"
import {useRef,useState,type ReactNode} from "react"
import {ArrowRight,ShieldCheck} from "lucide-react"
import {Link,useApp} from "./state"
import {isReviewAction,messageFor,post,RequestError} from "./api"
import {authPath,useCommunity} from "./community-context"

export const stringField=(data:FormData,key:string)=>String(data.get(key)??"").trim()
export function useMemberAction(feedback:"inline"|"toast"="toast"){
  const {refresh,refreshStats}=useCommunity()
  const {notify}=useApp()
  const [busy,wait]=useState(false)
  const [error,setError]=useState("")
  const fail=(message:string)=>{
    if(message&&feedback==="toast")notify(message,"error")
    else setError(message)
  }
  const pending=useRef(false)
  async function send<T=unknown>(path:string,input:unknown,success="",reload=true):Promise<T|undefined>{
    if(pending.current)return
    pending.current=true
    wait(true)
    fail("")
    try{
      const result=await post<T>(path,input)
      if(reload){
        const current=await refresh()
        if((path==="account/register"||path==="account/login"||path==="account/email/login")&&!current?.member){
          fail(tr("无法确认登录状态，请刷新后再试。"))
          return
        }
      }
      if(path==="reviews")await refreshStats()
      if(success)notify(success)
      return result
    }catch(e){
      const authForm=path==="account/login"||path==="account/register"||path==="account/email/login"
      if(e instanceof RequestError&&!authForm&&(e.status===401||isReviewAction(path)&&[403,409].includes(e.status))){
        const current=await refresh()
        if(!current?.member){
          notify(tr("登录状态已失效，请重新登录后继续。"),"error")
          return
        }
      }
      fail(messageFor(e))
    }
    finally{wait(false);pending.current=false}
  }
  return {send,busy,error,fail,alert:error?<p className="member-error" role="alert">{error}</p>:null}
}
export function LoginPrompt({text,next,compact=false}:{text:string,next?:string,compact?:boolean}){
  const {accountError}=useCommunity()
  return <section className="login-prompt">
    {!compact&&<ShieldCheck size={21}/>}<div><b>{text}</b>{(accountError||!compact)&&<p>{accountError||tr("使用个人账号登录后，可查看进度和处理记录。")}</p>}</div>
    <Link className="primary-link" to={authPath(next)}>{tr("登录")}<ArrowRight size={14}/></Link>
    <Link className="read-link" to={authPath(next,true)}>{tr("注册账号")}</Link>
  </section>
}
export function MemberBlock({title,note,children,action}:{title:string,note?:string,action?:ReactNode,children:ReactNode}){
  return <section className="member-panel">
    <header><div><h2>{title}</h2>{note&&<p>{note}</p>}</div>{action}</header>
    {children}
  </section>
}
export function EmptyList({children}:{children:ReactNode}){return <p className="empty-line">{children}</p>}
export function ProbeAdvice(){
  return <p className="probe-advice">{tr("持续探测由站方单独授权。建议建立专用低权限账号，预留 10～100 元等值余额，并为探测令牌设置限额和有效期。请勿提交主账号密码或个人密钥。")}</p>
}
