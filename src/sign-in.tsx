import {useEffect,useId,useRef,useState,type ReactNode} from "react"
import {ArrowRight,CheckCircle2,ClipboardCheck,Eye,EyeOff,Globe2,KeyRound,Mail,MessageSquareText,ShieldCheck,UserRound,UserRoundPlus} from "lucide-react"
import {AccountConnections} from "./account-connections"
import {get,messageFor,signInOptions} from "./api"
import {AuthProviderIcon} from "./auth-provider"
import {authPath,useCommunity} from "./community-context"
import {mode} from "./config"
import {brandName,language,tr} from "./i18n"
import {MemberBlock,stringField,useMemberAction} from "./member-forms"
import {providerNames,type AuthOptions,type MailPurpose} from "./sign-in-policy"
import {Link,useApp} from "./state"
import {Button} from "./ui/button"
import {Checkbox} from "./ui/checkbox"
import {Input} from "./ui/input"

function useOptions(watchRegistration=false){
  const [options,setOptions]=useState<AuthOptions>()
  const [error,setError]=useState("")
  const [revision,reload]=useState(0)
  useEffect(()=>{
    const controller=new AbortController()
    signInOptions(controller.signal).then(next=>{
      if(controller.signal.aborted)return
      setError("")
      setOptions(next)
    }).catch(e=>{if(!controller.signal.aborted)setError(messageFor(e))})
    return ()=>controller.abort()
  },[watchRegistration,revision])
  useEffect(()=>{
    if(!watchRegistration)return
    const refresh=()=>{if(!document.hidden)reload(n=>n+1)}
    document.addEventListener("visibilitychange",refresh)
    window.addEventListener("focus",refresh)
    return ()=>{
      document.removeEventListener("visibilitychange",refresh)
      window.removeEventListener("focus",refresh)
    }
  },[watchRegistration])
  return {options,error,refresh:()=>reload(n=>n+1)}
}
function EmailFields({purpose,enabled,onFailure,policiesAccepted,agreement}:{purpose:MailPurpose,enabled:boolean,onFailure?:()=>void,policiesAccepted?:boolean,agreement?:ReactNode}){
  const email=useRef<HTMLInputElement>(null)
  const {send,busy}=useMemberAction()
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
    if(!enabled||!field?.reportValidity()||remaining||busy||purpose!=="bind"&&!policiesAccepted)return
    const address=field.value.trim()
    showSent("")
    if(await send("account/email/request",{purpose,email:address,language,...(purpose!=="bind"?{policiesAccepted}:{})},"",false)){
      setRetryAt(Date.now()+60000)
      showSent(address)
    }else onFailure?.()
  }
  return <>
    <label>{tr("邮箱地址")}<Input ref={email} required type="email" dir="ltr" name="email" autoComplete="email" maxLength={254}
      placeholder="name@example.com" onChange={e=>{if(sentTo&&sentTo!==e.currentTarget.value)showSent("")}}/></label>
    {agreement}
    <div className="auth-code grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-end gap-2">
      <label>{tr("邮箱验证码")}<Input name="code" required dir="ltr" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" minLength={6} maxLength={6} placeholder="000000"/></label>
      <Button className="max-w-[10rem] whitespace-normal" type="button" disabled={!enabled||busy||remaining>0} onClick={request} variant="outline">
        {remaining?tr("{{count}} 秒后重发",{count:remaining}):busy?tr("正在发送…"):tr("获取验证码")}
      </Button>
    </div>
    {sentTo&&<p className="!mt-0" role="status">{tr("如该邮箱可用于本次操作，你会收到一封验证码邮件。验证码 10 分钟内有效。")}</p>}
  </>
}
function PasswordField({confirm=false,newPassword=false,reset=false,forgot}:{confirm?:boolean,newPassword?:boolean,reset?:boolean,forgot?:string}){
  const id=useId()
  const [visible,toggle]=useState(false)
  const label=confirm?tr("确认密码"):reset?tr("新密码"):tr("密码")
  const control=visible?tr("隐藏密码"):tr("显示密码")
  return <div className="auth-password">
    <div>
      <label htmlFor={id}>{label}</label>
      {forgot&&<Link to={forgot}>{tr("找回密码")}</Link>}
    </div>
    <div>
      <Input id={id} required name={confirm?"confirm":"password"} type={visible?"text":"password"} minLength={10} maxLength={160}
        placeholder={confirm?tr("再次输入密码"):newPassword?tr("至少 10 个字符"):tr("密码")} autoComplete={newPassword?"new-password":"current-password"}/>
      <Button type="button" variant="ghost" size="icon" aria-label={control+" · "+label} aria-controls={id}
        title={control} onClick={()=>toggle(current=>!current)}>{visible?<EyeOff/>:<Eye/>}</Button>
    </div>
  </div>
}

export function SignIn({next,embedded=false}:{next?:string,embedded?:boolean}){
  const {r,go,notify}=useApp()
  const {account,accountError}=useCommunity()
  const {send,busy,fail}=useMemberAction()
  const handleHint=useId()
  const consentId=useId()
  const consent=useRef<HTMLElement>(null)
  const [accepted,accept]=useState(false)
  const params=new URLSearchParams(location.search)
  const register=r.page==="register",method=r.page==="login"?params.get("method"):""
  const {options,error,refresh}=useOptions(register)
  const reset=method==="reset",emailLogin=method==="email"
  const emailRegistration=register&&!!(options?.emailRegistration??options?.mail)
  useEffect(()=>{notify("");fail("");accept(false)},[method,register,emailRegistration])
  const emailFlow=emailRegistration||emailLogin||reset
  const back=next??r.next
  const login=authPath(back)
  const title=register?tr("创建个人账号"):reset?tr("找回密码"):emailLogin?tr("邮箱验证码登录"):tr("登录用户中心")
  const action=register?tr("注册"):reset?tr("重置密码"):tr("登录")
  const needsMail=emailFlow&&!options?.mail
  const oauthFailed=params.get("oauth")==="failed"
  const Symbol=reset?KeyRound:register?UserRoundPlus:emailLogin?Mail:UserRound
  useEffect(()=>{if(error)notify(error,"error")},[error])
  useEffect(()=>{if(accountError)notify(accountError,"error")},[accountError])
  useEffect(()=>{
    if(!oauthFailed)return
    notify(tr("快捷登录失败，请重新授权。"),"error")
    const url=new URL(location.href)
    url.searchParams.delete("oauth")
    history.replaceState(history.state,"",url)
  },[oauthFailed])
  const agreement=<div className="auth-consent flex items-start gap-2.5">
    <Checkbox ref={consent} id={consentId} name="policiesAccepted" checked={accepted} required disabled={busy}
      aria-labelledby={consentId+"-label"} onCheckedChange={value=>{accept(value);fail("")}}/>
    <div id={consentId+"-label"}><label htmlFor={consentId}>{tr("我已阅读并同意")}</label>{" "}
      <Link to="terms">{tr("用户协议")}</Link><span aria-hidden="true"> / </span><Link to="privacy">{tr("隐私政策")}</Link>
    </div>
  </div>
  if(account?.member)return <section className="wrap page member-narrow"><h1>{tr("已登录")}</h1><Link className="read-link" to={back}>{tr("继续访问")}<ArrowRight size={15}/></Link></section>
  return <section className={"login-page"+(embedded?" login-embedded":"")}>
    <div className="auth-shell grid w-full min-w-0 items-center gap-8 lg:grid-cols-[minmax(0,1fr)_minmax(0,440px)] lg:gap-16">
    {!embedded&&<aside className="auth-overview hidden min-w-0 lg:block" aria-label={tr("用户中心")}>
      <Link to="" className="auth-brand-name"><span><ShieldCheck size={22}/></span><bdi>{brandName()}</bdi></Link>
      <h2>{tr("检测与反馈，都有记录可查。")}</h2>
      <p>{tr("管理验真报告、评价、福利和收录申请。")}</p>
      <ul>
        <li><ClipboardCheck size={20}/><span>{tr("我的验真")}</span></li>
        <li><MessageSquareText size={20}/><span>{tr("我的评价")}</span></li>
        <li><Globe2 size={20}/><span>{tr("收录申请")}</span></li>
      </ul>
      <small><ShieldCheck size={15}/>{tr("使用个人账号登录后，可查看进度和处理记录。")}</small>
    </aside>}
    <div className="member-login auth-panel">
      <header>
        <span className="login-symbol"><Symbol size={21}/></span>
        <h1>{title}</h1>
      </header>
      {register&&!options?<p role="status">{tr("正在加载…")}{(error||accountError)&&<Button type="button" variant="outline" onClick={refresh}>{tr("重试")}</Button>}</p>:<>
      <p className="auth-intro" aria-live="polite">{emailRegistration?tr("注册时须验证邮箱，验证后可用于登录和找回密码。"):register?tr("注册后可评价、提交收录和申请站长认证。"):emailFlow?tr("请输入账号已绑定的邮箱。"):tr("管理验真报告、评价、福利和收录申请。")}</p>
      {!register&&!reset&&(options?.mail||emailLogin)&&<nav className="auth-methods" aria-label={tr("登录")}>
        <Link to={login} aria-current={!emailLogin?"page":undefined}><KeyRound size={15}/>{tr("密码登录")}</Link>
        <Link to={login+"&method=email"} aria-current={emailLogin?"page":undefined}><Mail size={15}/>{tr("邮箱验证码登录")}</Link>
      </nav>}
      <form key={register?"register":method} className="member-form" onSubmit={async event=>{
        event.preventDefault()
        if(needsMail||busy||register&&!options)return
        if(!accepted){fail(tr("请先阅读并同意用户协议和隐私政策。"));consent.current?.focus();return}
        const form=event.currentTarget,fields=new FormData(form)
        const password=String(fields.get("password")??"")
        if((register||reset)&&password!==fields.get("confirm")){fail(tr("两次填写的密码不一致"));return}
        const proof={email:stringField(fields,"email"),code:stringField(fields,"code"),policiesAccepted:accepted}
        const credentials={handle:stringField(fields,"handle"),password,policiesAccepted:accepted}
        const success=register?await send("account/register",{...credentials,...(emailRegistration?proof:{})},tr("账号已创建")):
          reset?await send("account/password/reset",{...proof,newPassword:password},tr("密码已修改，请重新登录")):
          emailLogin?await send("account/email/login",proof,tr("已登录")):await send("account/login",credentials,tr("已登录"))
        if(success){form.reset();go("#/"+(reset?login:back))}
        else if(register)refresh()
      }}>
        {!reset&&!emailLogin&&<div className="grid min-w-0 gap-1">
          <label>{register?tr("登录账号"):tr("账号或邮箱")}<Input required name="handle" minLength={3} maxLength={register?24:254} autoComplete="username"
            aria-describedby={register?handleHint:undefined} placeholder={register?undefined:tr("账号或邮箱")}/></label>
          {register&&<small id={handleHint} className="text-xs leading-5 text-slate-600">{tr("3～24 位，可用汉字、英文字母、数字、下划线或短横线。")}</small>}
        </div>}
        {emailFlow&&<EmailFields purpose={reset?"reset":register?"register":"login"} enabled={!!options?.mail&&!busy&&accepted} policiesAccepted={accepted} agreement={agreement} onFailure={register?refresh:undefined}/>}
        {!emailLogin&&<PasswordField newPassword={register||reset} reset={reset} forgot={options?.mail&&!register&&!reset?login+"&method=reset":undefined}/>}
        {(register||reset)&&<PasswordField confirm newPassword/>}
        {!emailFlow&&agreement}
        {options&&needsMail&&<p className="auth-inline-note">{tr("邮箱服务尚未开启，请联系管理员。")}</p>}
        <Button type="submit" disabled={!accepted||busy||needsMail||register&&!options}>{busy?tr("正在验证…"):action}<ArrowRight size={15}/></Button>
      </form></>}
      {!!options?.providers.length&&!reset&&<section className="auth-social">
        <h2>{tr("快捷登录")}</h2>
        <div className="auth-networks">{options.providers.map(id=>
          <Button key={id} type="button" variant="outline" disabled={!accepted||busy} onClick={async()=>{
            if(!accepted){fail(tr("请先阅读并同意用户协议和隐私政策。"));consent.current?.focus();return}
            const response=await send<{url:string}>("account/oauth/start",{provider:id,next:back,language,policiesAccepted:accepted},"",false)
            if(response)location.assign(response.url)
          }}><AuthProviderIcon provider={id}/><bdi>{providerNames[id]}</bdi></Button>
        )}</div>
      </section>}
      <p className="auth-switch">{reset?<Link to={login}>{tr("立即登录")}</Link>:<>{register?tr("已有账号？"):tr("还没有账号？")} <Link to={authPath(back,!register)}>{register?tr("立即登录"):tr("注册账号")}</Link></>}</p>
      {mode==="demo"&&<small>{tr("本机演示环境，请使用独立测试密码。")}</small>}
    </div>
    </div>
  </section>
}

export function EmailSecurity({children}:{children:ReactNode}){
  const {account}=useCommunity()
  const memberId=account?.member?.id
  const {options,error}=useOptions()
  const {send,busy}=useMemberAction()
  const {notify}=useApp()
  const [record,show]=useState<{email:string|null,passwordSet:boolean}>()
  const [problem,setProblem]=useState("")
  const [revision,refresh]=useState(0)
  useEffect(()=>{
    const controller=new AbortController()
    get<NonNullable<typeof record>>("account/email",controller.signal).then(show).catch(e=>{if(!controller.signal.aborted)setProblem(messageFor(e))})
    return ()=>controller.abort()
  },[revision])
  useEffect(()=>{if(problem)notify(problem,"error")},[problem])
  useEffect(()=>{if(error)notify(error,"error")},[error])
  return <>
    {memberId&&<AccountConnections key={memberId+"-"+revision} memberId={memberId}/>}
    <MemberBlock title={tr("绑定邮箱")} note={tr("验证后可使用邮箱登录和找回密码。")}>
      {problem||error?<div className="member-error"><span>{tr("账号设置暂时无法读取，请检查提示并重试。")}</span>
        <Button type="button" size="sm" variant="outline" onClick={()=>{setProblem("");refresh(value=>value+1)}}>{tr("重试")}</Button>
      </div>:!record?<p role="status">{tr("正在读取账号…")}</p>:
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
          <Button type="submit" disabled={busy}><Mail/>{tr("绑定邮箱")}</Button>
        </form>:options&&<p className="p-5 text-sm" role="status">{tr("邮箱服务尚未开启，请联系管理员。")}</p>}
    </MemberBlock>
    {record?.passwordSet!==false?children:record.email&&<p className="p-4">{tr("首次设置密码，请退出后使用「找回密码」。")}</p>}
  </>
}
