import {tr} from "../i18n"
import {useState} from "react"
import {ArrowRight,LockKeyhole,ShieldCheck} from "lucide-react"
import {post,messageFor} from "../api"
import type {SessionStatus} from "../contracts"
import {Input} from "../ui/input"
import {Button} from "../ui/button"

export function AccessScreen({state,enter}:{state:SessionStatus,enter:(next:SessionStatus)=>void}){
 const setup=!state.initialized
 const [pending,working]=useState(false)
 const [error,show]=useState("")
 return <section className="ops-access min-w-0">
   <form className="ops-access-body w-full rounded-md border border-ops-line bg-card px-[18px] py-[22px] shadow-sm sm:px-[34px] sm:py-[31px] [&>label]:mt-4 [&>label]:grid [&>label]:min-w-0 [&>label]:gap-1.5 [&>label]:text-ops-body [&>label]:font-[550] [&>label]:text-slate-700" onSubmit={async event=>{
     event.preventDefault()
     if(pending)return
     const form=event.currentTarget
     const data=new FormData(form)
     const value=(key:string)=>String(data.get(key)??"")
     if(setup&&value("password")!==value("repeat")){show(tr("两次密码不一致"));return}
     working(true);show("")
     try{
       const session=await post<SessionStatus>("session/"+(setup?"setup":"login"),{login:value("login"),password:value("password"),code:value("code")})
       form.reset()
       enter(session)
     }catch(e){show(messageFor(e))}
     finally{working(false)}
   }}>
     <div className="ops-access-icon mx-auto mb-[18px] grid size-11 place-items-center rounded-md bg-accent text-primary">{setup?<ShieldCheck size={23}/>:<LockKeyhole size={22}/>}</div>
     <h1 className="mb-1.5 text-center text-xl sm:text-[22px]">{setup?tr("初始化管理工作台"):tr("登录管理工作台")}</h1>
     <p className="mb-5 text-center text-ops-body leading-[1.8] text-ops-muted">{setup?tr("创建首个管理账号，用于维护资料、检测与验真规则。"):tr("使用本平台管理账号登录。")}</p>
     <label>{tr("管理账号")}<Input autoComplete="username" required name="login" minLength={3} maxLength={40} pattern={setup?"[A-Za-z0-9_.\\-]+":undefined} placeholder={tr(setup?"3–40 位字母、数字或 _ . -":"请输入已授权的账号")}/></label>
     <label>{tr("密码")}<Input type="password" autoComplete={setup?"new-password":"current-password"} required name="password" minLength={setup?12:10} maxLength={160} placeholder={tr(setup?"至少 12 个字符":"请输入密码")}/></label>
     {setup&&<label>{tr("确认密码")}<Input type="password" autoComplete="new-password" required name="repeat" minLength={12} maxLength={160} placeholder={tr("再次输入密码")}/></label>}
     {setup&&state.needsCode&&<label>{tr("安装授权码")}<Input required name="code" autoComplete="off" type="password" placeholder={tr("由部署人员提供")}/></label>}
     {error&&<div className="form-error" role="alert">{error}</div>}
     <Button className="mt-5 h-10 w-full" type="submit" disabled={pending}>{pending?tr("正在验证…"):setup?tr("创建账号并进入"):tr("登录")}<ArrowRight size={15}/></Button>
   </form>
 </section>
}
