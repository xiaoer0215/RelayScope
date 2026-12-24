import {useEffect,useState} from "react"
import {ExternalLink,LockKeyhole,Mail,ShieldCheck} from "lucide-react"
import {get,messageFor} from "../api"
import {newTabProps,href,tr} from "../i18n"
import {callbackPath,challengeActions,identityProviders,providerNames,type AuthPanel,type ChallengeAction} from "../sign-in-policy"
import {Input} from "../ui/input"
import {Button} from "../ui/button"
import {NativeSelect} from "../ui/native-select"
import {Block,useOps} from "./context"
import {isPageHidden} from "../page-visibility"

export const challengeLabels:Record<ChallengeAction,string>={register:"注册",login:"用户登录",reset:"找回密码",verify:"模型验真",pelican:"鹈鹕测试"}
const actionPaths:Record<ChallengeAction,string>={register:"register",login:"login",reset:"login?next=account&method=reset",verify:"verify",pelican:"verify?tab=pelican"}
function Toggle({name,checked,label=tr("启用"),change}:{name:string,checked:boolean,label?:string,change?:(value:boolean)=>void}){
  return <label className="inline-flex min-w-0 cursor-pointer items-center gap-2 text-sm font-medium wrap-anywhere">
    <input type="checkbox" className="size-4 shrink-0 accent-primary" name={name}
      {...(change?{checked,onChange:(e:React.ChangeEvent<HTMLInputElement>)=>change(e.target.checked)}:{defaultChecked:checked})}/>{label}
  </label>
}
function SecretField({label,name,saved}:{label:string,name:string,saved:boolean}){
  return <label>{label}<Input type="password" name={name} dir="ltr" maxLength={1024} autoComplete="new-password"
    placeholder={saved?tr("已保存，留空保持不变"):tr("尚未配置")}/></label>
}
function SignInSettings({value,update}:{value:AuthPanel,update:(next:AuthPanel)=>void}){
  const {save,busy,data}=useOps()
  const {mail,turnstile,providers}=value
  const [port,changePort]=useState(mail.port)
  const [secure,setSecure]=useState(mail.secure)
  const [protection,changeProtection]=useState(turnstile.enabled)
  const [actions,changeActions]=useState(turnstile.actions)
  const [mailOn,changeMail]=useState(mail.enabled)
  const [siteKey,changeSiteKey]=useState(turnstile.siteKey)
  return <form className="ops-form auth-options grid min-w-0 items-start gap-(--work-gap) @min-[1000px]/admin:grid-cols-2" autoComplete="off" onSubmit={async e=>{
    e.preventDefault()
    const form=e.currentTarget,fields=new FormData(form)
    const text=(key:string)=>String(fields.get(key)??"")
    const result=await save<AuthPanel>("auth",{
      revision:value.revision,
      emailRegistration:fields.has("emailRegistration"),
      mail:{enabled:fields.has("mail"),host:text("host"),port,secure,user:text("user"),from:text("from"),password:text("smtpPassword")},
      turnstile:{enabled:protection,siteKey,secret:text("privateKey").trim(),actions},
      providers:Object.fromEntries(identityProviders.map(id=>[id,{enabled:fields.has(id),clientId:text(id+"Id"),secret:text(id+"Secret")}]))
    },tr("登录与安全设置已保存。"))
    if(result)update(result)
    else for(const input of form.querySelectorAll<HTMLInputElement>('input[type="password"]'))input.value=""
  }}>
    {!value.keyReady&&<p role="alert" className="rounded-md border border-amber-200 bg-amber-50 p-4 text-sm">{tr("请先配置独立的 AUTH_KEY。")}</p>}
    <Block title={tr("邮箱验证码")} hint={tr("用于邮箱登录、找回密码和绑定邮箱，也可为注册发送验证码。")} action={<Toggle name="mail" checked={mailOn} change={changeMail}/>}>
      <div className="form-grid">
        <div className="full flex flex-wrap items-center gap-x-5 gap-y-1 rounded-md bg-slate-50 px-3 py-2.5">
          <Toggle name="emailRegistration" checked={value.emailRegistration??mail.enabled} label={tr("邮箱注册")}/>
          <p className="min-w-0 flex-1 basis-64 text-xs leading-5 text-slate-600">{tr("开启后，注册须验证邮箱。关闭后，可直接用账号和密码注册。")}</p>
        </div>
        <label>{tr("SMTP 主机")}<Input name="host" dir="ltr" defaultValue={mail.host} maxLength={180} placeholder="smtp.example.com"/></label>
        <div className="grid min-w-0 grid-cols-2 gap-3 text-[13px] font-medium">
          <label className="grid min-w-0 gap-1.5">{tr("端口")}
            <NativeSelect value={port} name="port" onChange={event=>{
              const n=Number(event.target.value)
              changePort(n)
              setSecure(n===465)
            }}>{[465,587,25,2525].map(n=><option key={n}>{n}</option>)}</NativeSelect>
          </label>
          <label className="grid min-w-0 gap-1.5">{tr("加密方式")}
            <NativeSelect value={secure?"TLS":"STARTTLS"} name="encryption" onChange={event=>setSecure(event.target.value==="TLS")} disabled={port===465||port===587}>
              <option>TLS</option><option>STARTTLS</option>
            </NativeSelect>
          </label>
        </div>
        <label>{tr("发件邮箱")}<Input defaultValue={mail.from} type="email" name="from" dir="ltr" maxLength={254} placeholder="auth@example.com"/></label>
        <label>{tr("用户名")}<Input autoComplete="off" name="user" maxLength={1024} defaultValue={mail.user}/></label>
        <SecretField label={tr("SMTP 密码或授权码")} name="smtpPassword" saved={mail.hasPassword}/>
        <p className="ops-help"><Mail size={16}/>{tr("更换主机或用户名时，请重新填写密码。")}</p>
      </div>
    </Block>
    <Block title="Cloudflare Turnstile" hint={tr("仅勾选的操作需要人机验证。开启前，请在 Cloudflare 中添加本站域名。")} action={<Toggle name="turnstile" checked={protection} change={changeProtection}/>}>
      <div className="form-grid">
        <label>{tr("站点密钥")}<Input value={siteKey} onChange={e=>changeSiteKey(e.target.value)} name="siteKey" dir="ltr" maxLength={128} placeholder={tr("站点密钥")}/></label>
        <SecretField label={tr("私钥")} name="privateKey" saved={turnstile.hasSecret}/>
        <fieldset className="full grid min-w-0 gap-2 protected-actions">
          <legend className="mb-2 text-sm font-medium">{tr("保护范围")}</legend>
          <div className="min-w-0 divide-y rounded-md border">
            {challengeActions.map(k=>{
              const enabled=protection&&actions.includes(k)
              const pending=enabled!==(turnstile.enabled&&turnstile.actions.includes(k))||
                enabled&&(siteKey.trim()!==turnstile.siteKey||k==="reset"&&mailOn!==mail.enabled)
              const needsMail=k==="reset"&&enabled&&!mailOn
              const status=needsMail?tr("需开启邮箱验证码"):pending?tr("待保存"):enabled?tr("已启用"):tr("未启用")
              return <div key={k} className="flex min-w-0 flex-wrap items-center justify-between gap-1 px-3 py-2">
                <Toggle name={"challenge-"+k} checked={actions.includes(k)} label={tr(challengeLabels[k])}
                  change={checked=>changeActions(current=>checked?[...current,k]:current.filter(item=>item!==k))}/>
                <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 text-xs wrap-anywhere">
                  <span className={pending||needsMail?"text-amber-700":enabled?"text-emerald-700":"text-slate-500"}>{status}</span>
                  {!isPageHidden(actionPaths[k],data.settings.branding.hiddenPages)&&<a href={href(actionPaths[k])} {...newTabProps()} className="inline-flex min-h-7 items-center gap-1 text-slate-600 hover:underline"
                    aria-label={tr("查看前台")+" · "+tr(challengeLabels[k])}>{tr("查看前台")}<ExternalLink size={13}/></a>}
                </div>
              </div>
            })}
          </div>
          <p className="text-xs leading-5 text-slate-600">{tr("保存后，仅在提交受保护的操作时弹出人机验证。注册或登录任一项开启时，快捷登录也需验证。")}</p>
        </fieldset>
      </div>
    </Block>
    <Block title={tr("快捷登录")} hint={tr("在各平台配置下方回调地址。首次授权会创建独立账号，不会按同名邮箱合并。")}>
      <div className="auth-providers grid grid-cols-[repeat(auto-fit,minmax(min(100%,310px),1fr))] gap-3 p-(--work-pad)">
        {identityProviders.map(id=><section key={id} className="min-w-0 rounded-md border border-border">
          <header className="flex flex-wrap items-center justify-between gap-3 px-3.5 pt-3.5">
            <h3 className="flex items-center gap-2 text-sm"><ShieldCheck size={16}/>{providerNames[id]}</h3>
            <Toggle name={id} checked={providers[id].enabled} label={tr("启用 {{name}}",{name:providerNames[id]})}/>
          </header>
          <div className="form-grid">
            <label>{tr("客户端 ID")}<Input name={id+"Id"} defaultValue={providers[id].clientId} maxLength={256} dir="ltr" placeholder={tr("客户端 ID")}/></label>
            <SecretField label={tr("客户端密钥")} name={id+"Secret"} saved={providers[id].hasSecret}/>
            <p className="full flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-600">{tr("回调地址")}
              <bdi className="max-w-full cursor-text rounded-sm bg-slate-50 px-2 py-1 font-mono break-all select-all" dir="ltr">{value.origin?value.origin+callbackPath(id):tr("请先配置 PUBLIC_ORIGIN。")}</bdi>
            </p>
          </div>
        </section>)}
      </div>
    </Block>
    {value.keyReady&&<div className="sticky bottom-0 z-10 flex min-w-0 flex-wrap items-center justify-between gap-3 rounded-md border bg-white px-4 pt-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))] shadow-sm">
      <p className="ops-help min-w-0"><LockKeyhole className="shrink-0" size={15}/>{tr("密钥加密保存，后台不回显。")}</p>
      <Button type="submit" disabled={busy}>{busy?tr("正在保存…"):tr("保存设置")}</Button>
    </div>}
  </form>
}
export function AuthSettingsPage(){
  const [panel,update]=useState<AuthPanel>()
  const [error,show]=useState("")
  const [revision,retry]=useState(0)
  useEffect(()=>{
    const controller=new AbortController()
    show("")
    get<AuthPanel>("ops/auth",controller.signal).then(update).catch(e=>{if(!controller.signal.aborted)show(messageFor(e))})
    return ()=>controller.abort()
  },[revision])
  return panel?<SignInSettings value={panel} update={update} key={panel.revision}/>:error?
    <div className="ops-empty"><p role="alert">{error}</p><Button variant="outline" onClick={()=>retry(n=>n+1)}>{tr("重试")}</Button></div>:
    <p role="status">{tr("正在读取工作台…")}</p>
}
