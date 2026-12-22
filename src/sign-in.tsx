import {useEffect,useRef,useState,type ReactNode} from "react"
import {ArrowRight,CheckCircle2,KeyRound,Mail,UserRound} from "lucide-react"
import {get,messageFor,signInOptions} from "./api"
import {authPath,useCommunity} from "./community-context"
import {mode} from "./config"
import {language,tr} from "./i18n"
import {MemberBlock,stringField,useMemberAction} from "./member-forms"
import {providerNames,type AuthOptions,type MailPurpose} from "./sign-in-policy"
import {Link,useApp} from "./state"
import {Button} from "./ui/button"
import {Input} from "./ui/input"

function useOptions(){
  const [options,setOptions]=useState<AuthOptions>()
  const [error,setError]=useState("")
  useEffect(()=>{
    const controller=new AbortController()
    signInOptions(controller.signal).then(setOptions).catch(e=>{if(!controller.signal.aborted)setError(messageFor(e))})
    return ()=>controller.abort()
  },[])
  return {options,error}
}
function EmailFields({purpose,enabled}:{purpose:MailPurpose,enabled:boolean}){
  const email=useRef<HTMLInputElement>(null)
  const {send,busy,alert}=useMemberAction("inline")
  const [retryAt,setRetryAt]=useState(0)
  const [remaining,count]=useState(0)
  const [sentTo,showSent]=useState("")
  useEffect(()=>{
    if(!retryAt)return
    function update(){
      const seconds=Math.max(0,Math.ceil((retryAt-Date.now())/1000))
      count(seconds)
      if(!seconds)setRetryAt(0)
    }
    update()
    const timer=window.setInterval(update,1000)
    return ()=>clearInterval(timer)
  },[retryAt])
  async function request(){
    const field=email.current
    if(!field?.reportValidity()||remaining||busy)return
    const address=field.value.trim()
    showSent("")
    if(await send("account/email/request",{purpose,email:address,language},"",false)){
      setRetryAt(Date.now()+60000)
      showSent(address)
    }
  }
  return <>
    <label>{tr("邮箱地址")}<Input ref={email} required type="email" dir="ltr" name="email" autoComplete="email" maxLength={254}
      placeholder="name@example.com" onChange={e=>{if(sentTo&&sentTo!==e.currentTarget.value)showSent("")}}/></label>
    <div className="grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-end gap-2">
      <label>{tr("邮箱验证码")}<Input name="code" required dir="ltr" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" minLength={6} maxLength={6} placeholder="000000"/></label>
      <Button className="max-w-[10rem] whitespace-normal" type="button" disabled={!enabled||busy||remaining>0} onClick={request} variant="outline">
        {remaining?tr("{{count}} 秒后重发",{count:remaining}):busy?tr("正在发送…"):tr("获取验证码")}
      </Button>
    </div>
    {sentTo&&<p className="!mt-0" role="status">{tr("如该邮箱可用于本次操作，你会收到一封验证码邮件。验证码 10 分钟内有效。")}</p>}
    {alert}
  </>
}
export function SignIn({next,embedded=false}:{next?:string,embedded?:boolean}){
  const {r,go}=useApp()
  const {account,accountError}=useCommunity()
  const {options,error}=useOptions()
  const {send,busy,alert,fail}=useMemberAction("inline")
  const params=new URLSearchParams(location.search)
  const register=r.page==="register",method=r.page==="login"?params.get("method"):""
  useEffect(()=>fail(""),[method])
  const reset=method==="reset",emailLogin=method==="email"
  const registrationOpen=!!options?.mail&&!!options.emailRegistration
  const emailFlow=register||emailLogin||reset
  const back=next??r.next
  const login=authPath(back)
  const title=register?tr("创建个人账号"):reset?tr("找回密码"):emailLogin?tr("邮箱验证码登录"):tr("登录用户中心")
  const action=register?tr("注册"):reset?tr("重置密码"):tr("登录")
  const needsMail=emailFlow&&!options?.mail
  const oauthFailed=params.get("oauth")==="failed"
  const Symbol=reset?KeyRound:emailLogin?Mail:UserRound
  if(account?.member)return <section className="wrap page member-narrow"><h1>{tr("已登录")}</h1><Link className="read-link" to={back}>{tr("继续访问")}<ArrowRight size={15}/></Link></section>
  return <section className={"login-page"+(embedded?" login-embedded":"")}>
    <div className="member-login min-w-0">
      <div className="login-symbol"><Symbol size={25}/></div>
      <h1>{title}</h1>
      {register&&!registrationOpen?<p role="status">{error||accountError||(options?tr("密码注册暂未开放，请联系管理员。"):tr("正在加载…"))}</p>:<>
      <p>{register?tr("注册时须验证邮箱，验证后可用于登录和找回密码。"):emailFlow?tr("请输入账号已绑定的邮箱。"):tr("管理验真报告、评价、福利和收录申请。")}</p>
      <form key={register?"register":method} className="member-form" onSubmit={async event=>{
        event.preventDefault()
        if(needsMail||busy||register&&!options)return
        const form=event.currentTarget,fields=new FormData(form)
        const password=String(fields.get("password")??"")
        if((register||reset)&&password!==fields.get("confirm")){fail(tr("两次填写的密码不一致"));return}
        const proof={email:stringField(fields,"email"),code:stringField(fields,"code")}
        const credentials={handle:stringField(fields,"handle"),password}
        const success=register?await send("account/register",{...credentials,...proof,nickname:stringField(fields,"nickname")||undefined},tr("账号已创建")):
          reset?await send("account/password/reset",{...proof,newPassword:password},tr("密码已修改，请重新登录")):
          emailLogin?await send("account/email/login",proof,tr("已登录")):await send("account/login",credentials,tr("已登录"))
        if(success){form.reset();go("#/"+(reset?login:back))}
      }}>
        {!reset&&!emailLogin&&<label>{register?tr("登录账号"):tr("账号或邮箱")}<Input required name="handle" minLength={3} maxLength={register?24:254} autoComplete="username"
          placeholder={register?tr("3～24 位中文、字母、数字、下划线或短横线"):tr("账号或邮箱")}/></label>}
        {register&&<label>{tr("昵称（选填）")}<Input name="nickname" autoComplete="nickname" minLength={2} maxLength={24} placeholder={tr("留空显示公开 ID")}/></label>}
        {emailFlow&&<EmailFields purpose={reset?"reset":register?"register":"login"} enabled={!!options?.mail&&!busy}/>}
        {!emailLogin&&<label>{reset?tr("新密码"):tr("密码")}<Input required name="password" type="password" minLength={10} maxLength={160} placeholder={tr("至少 10 个字符")} autoComplete={register||reset?"new-password":"current-password"}/></label>}
        {(register||reset)&&<label>{tr("确认密码")}<Input required name="confirm" type="password" minLength={10} maxLength={160} autoComplete="new-password" placeholder={tr("再次输入密码")}/></label>}
        {alert??((error||accountError||oauthFailed||options&&needsMail)&&<p role="alert" className="member-error">{error||accountError||(oauthFailed?tr("快捷登录失败，请重新授权。"):tr("邮箱服务尚未开启，请联系管理员。"))}</p>)}
        <Button type="submit" disabled={busy||needsMail||register&&!options}>{busy?tr("正在验证…"):action}<ArrowRight size={15}/></Button>
        {!register&&<div className="flex flex-wrap justify-between gap-2">
          {emailFlow?<Link to={login}>{tr("密码登录")}</Link>:options?.mail&&<Link to={login+"&method=email"}>{tr("邮箱验证码登录")}</Link>}
          {!reset&&<Link to={login+"&method=reset"}>{tr("找回密码")}</Link>}
        </div>}
      </form></>}
      {register&&!registrationOpen&&alert}
      {!!options?.providers.length&&!reset&&<section className="mt-5 grid gap-2 border-t pt-4">
        <h2 className="text-center text-sm text-slate-500">{tr("快捷登录")}</h2>
        <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,7rem),1fr))] gap-2">{options.providers.map(id=>
          <Button key={id} type="button" variant="outline" disabled={busy} onClick={async()=>{
            const response=await send<{url:string}>("account/oauth/start",{provider:id,next:back,language},"",false)
            if(response)location.assign(response.url)
          }}>{providerNames[id]}</Button>
        )}</div>
      </section>}
      <p>{register?tr("已有账号？"):tr("还没有账号？")} <Link to={authPath(back,!register)}>{register?tr("立即登录"):tr("注册账号")}</Link></p>
      <nav className="account-policies"><Link to="terms">{tr("用户协议")}</Link><Link to="privacy">{tr("隐私政策")}</Link></nav>
      {mode==="demo"&&<small>{tr("本机演示环境，请使用独立测试密码。")}</small>}
    </div>
  </section>
}

export function EmailSecurity({children}:{children:ReactNode}){
  const {options,error}=useOptions()
  const {send,busy,alert}=useMemberAction("inline")
  const [record,show]=useState<{email:string|null,passwordSet:boolean}>()
  const [problem,setProblem]=useState("")
  const [revision,refresh]=useState(0)
  useEffect(()=>{
    const controller=new AbortController()
    get<NonNullable<typeof record>>("account/email",controller.signal).then(show).catch(e=>{if(!controller.signal.aborted)setProblem(messageFor(e))})
    return ()=>controller.abort()
  },[revision])
  return <>
    <MemberBlock title={tr("绑定邮箱")} note={tr("验证后可使用邮箱登录和找回密码。")}>
      {problem||error?<p className="member-error" role="alert">{problem||error}</p>:!record?<p role="status">{tr("正在读取账号…")}</p>:
        record.email?<div className="flex min-w-0 items-center gap-2 p-5"><CheckCircle2 color="#168159" size={17}/><bdi className="break-all">{record.email}</bdi></div>:
        options?.mail?<form className="member-form small-form" onSubmit={async event=>{
          event.preventDefault()
          const form=event.currentTarget,fields=new FormData(form)
          if(await send("account/email/verify",{email:stringField(fields,"email"),code:stringField(fields,"code"),password:record.passwordSet?String(fields.get("password")):undefined},tr("邮箱已绑定。"),false)){
            form.reset();refresh(value=>value+1)
          }
        }}>
          <EmailFields purpose="bind" enabled={!busy}/>
          {record.passwordSet&&<label>{tr("当前密码")}<Input type="password" name="password" autoComplete="current-password" required minLength={10} maxLength={160}/></label>}
          {alert}
          <Button type="submit" disabled={busy}><Mail/>{tr("绑定邮箱")}</Button>
        </form>:options&&<p className="p-5 text-sm" role="status">{tr("邮箱服务尚未开启，请联系管理员。")}</p>}
    </MemberBlock>
    {record?.passwordSet!==false?children:record.email&&<p className="p-4">{tr("首次设置密码，请退出后使用「找回密码」。")}</p>}
  </>
}
