import {useEffect,useRef,useState} from "react"
import {ArrowLeft,ArrowRight,ShieldCheck} from "lucide-react"
import {brandName,href,tr} from "./i18n"
import {LanguageMenu} from "./language-menu"
import {Brand} from "./visuals"
import {Input} from "./ui/input"
import {Button} from "./ui/button"
import {messageFor,post} from "./api"

import {isPageHidden} from "./page-visibility"

export function Supplier(){
 const hidden=document.querySelector<HTMLMetaElement>('meta[name="hidden-pages"]')?.content.split(" ")
 const [revoked,done]=useState(false)
 const [error,fail]=useState("")
 const [busy,working]=useState(false)
 const code=useRef<HTMLInputElement>(null)
 useEffect(()=>{
   document.title=tr("撤销供应商授权")+" · "+brandName()
   const clear=()=>{if(code.current)code.current.value=""}
   window.addEventListener("pagehide",clear)
   return ()=>window.removeEventListener("pagehide",clear)
 },[])
 const submit=async(event:React.FormEvent<HTMLFormElement>)=>{
   event.preventDefault()
   if(busy||!code.current)return
   const value=code.current.value.trim()
   code.current.value=""
   fail("")
   working(true)
   try{
     await post("supplier/revoke",{code:value})
     done(true)
   }catch(e){fail(messageFor(e))}
   finally{working(false)}
 }
 return <div className="ops supplier-page">
   <header className="ops-mast"><div className="wrap"><a href={href("")}><Brand/></a><span>{tr("供应商授权")}</span>
     {!isPageHidden("verify",hidden)&&<a className="ops-return" href={href("verify")}><ArrowLeft size={15}/>{tr("个人验真")}</a>}<LanguageMenu/></div></header>
   <main className="wrap">
    <div className="supplier-box">
      <ShieldCheck className="supplier-icon" size={29}/>
      <h1>{revoked?tr("授权已撤销"):tr("撤销供应商授权")}</h1>
      <p>{tr("邀请已停用，请由认证站长自助授权。")}</p>
      {!isPageHidden("account/probe",hidden)&&<a className="read-link" href={href("account/probe")}>{tr("主动探测授权")}<ArrowRight size={14}/></a>}
      {revoked?<p role="status">{tr("托管内容已清除，后续探测已停止。")}</p>:<>
       <p>{tr("输入授权时收到的撤销码。确认后将清除托管令牌并停止后续探测。")}</p>
       <form onSubmit={submit} autoComplete="off">
        <label>{tr("撤销码")}<Input type="password" autoComplete="off" ref={code} required minLength={48} maxLength={48} placeholder={tr("输入 48 位授权凭证")} data-1p-ignore="true" data-lpignore="true"/></label>
        <label className="agree"><input type="checkbox" required/>{tr("我确认停止检测并清除托管授权。")}</label>
        {error&&<div className="form-error" role="alert">{error}</div>}
        <Button type="submit" disabled={busy}>{busy?tr("正在处理…"):tr("确认撤销")}<ArrowRight size={15}/></Button>
       </form>
      </>}
    </div>
   </main>
 </div>
}
