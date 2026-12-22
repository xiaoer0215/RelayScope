import {useEffect,useRef,useState} from "react"
import {ArrowLeft,ArrowRight,ShieldCheck} from "lucide-react"
import {brandName,href,tr} from "./i18n"
import {LanguageMenu} from "./language-menu"
import {Brand} from "./visuals"
import {Input} from "./ui/input"
import {Button} from "./ui/button"
import {messageFor,post,timestamp} from "./api"
import type {GrantInfo} from "./contracts"

type Preview={website:string|null,grant:GrantInfo&{baseUrl:string,protocol:string,alias:string},provider:string,model:string,group:string}
type Approval={id:string,revokeCode:string}

export function Supplier(){
 const [revoking,switchMode]=useState(false)
 const [detail,display]=useState<Preview>()
 const [approval,approved]=useState<Approval>()
 const [revoked,done]=useState(false)
 const [error,fail]=useState("")
 const [busy,working]=useState(false)
 const invitation=useRef("")
 const secret=useRef<HTMLInputElement>(null)
 const code=useRef<HTMLInputElement>(null)
 useEffect(()=>{
   document.title=tr("供应商授权")+" · "+brandName()
   const clear=()=>{
     invitation.current=""
     if(secret.current)secret.current.value=""
     if(code.current)code.current.value=""
     approved(undefined)
     display(undefined)
   }
   window.addEventListener("pagehide",clear)
   return ()=>window.removeEventListener("pagehide",clear)
 },[])
 function toggle(next:boolean){
   switchMode(next)
   fail("")
   done(false)
   display(undefined)
   approved(undefined)
   invitation.current=""
   if(code.current)code.current.value=""
 }
 const submit=async(event:React.FormEvent<HTMLFormElement>)=>{
   event.preventDefault()
   if(busy)return
   fail("")
   working(true)
   try{
     if(revoking){
       const text=code.current?.value.trim()
       if(code.current)code.current.value=""
       await post("supplier/revoke",{code:text})
       done(true)
     }else if(!detail){
       const text=code.current!.value.trim()
       code.current!.value=""
       const result=await post<Preview>("supplier/preview",{code:text})
       invitation.current=text
       display(result)
     }else{
       const token=secret.current?.value
       if(secret.current)secret.current.value=""
       const suiteEnabled=!!event.currentTarget.querySelector("[name=suite]:checked")
       const result=await post<Approval>("supplier/accept",{id:detail.grant.id,code:invitation.current,confirmed:true,suiteEnabled,repeatSuite:suiteEnabled,website:event.currentTarget.querySelector("[name=website]:checked")?detail.website:undefined,token})
       invitation.current=""
       display(undefined)
       approved(result)
     }
   }catch(e){fail(messageFor(e))}
   finally{working(false)}
 }
 return <div className="ops supplier-page">
   <header className="ops-mast"><div className="wrap"><a href={href("")}><Brand/></a><span>{tr("供应商授权")}</span>
     <a className="ops-return" href={href("verify")}><ArrowLeft size={15}/>{tr("个人验真")}</a><LanguageMenu/></div></header>
   <main className="wrap">
    <div className="supplier-box">
      <ShieldCheck className="supplier-icon" size={29}/>
      <h1>{approval?tr("授权已生效"):revoked?tr("授权已撤销"):revoking?tr("撤销供应商授权"):tr("供应商持续探测授权")}</h1>
      {approval?<><p>{tr("请妥善保管下方撤销码。离开后无法再次查看。遗失时可联系平台管理员撤销。")}</p>
       <div className="code-once"><b>{tr("撤销码")}</b><code>{approval.revokeCode}</code></div>
       <div className="ops-links"><Button variant="outline" onClick={()=>toggle(true)}>{tr("撤销授权")}</Button><a href={href("")}>{tr("我已记下，返回首页")}</a></div>
      </>:revoked?<><p>{tr("托管内容已清除，后续探测已停止。")}</p><a className="read-link" href="/">{tr("返回首页")}<ArrowRight size={14}/></a></>:<>
       <p>{revoking?tr("输入授权时收到的撤销码。确认后将清除托管令牌并停止后续探测。"):tr("本页仅供已受邀的服务商使用。个人检测请前往模型验真，无需托管令牌。")}</p>
       <form key={revoking?"revoke":detail?"authorize":"preview"} onSubmit={submit} autoComplete="off">
        {!detail?<label>{revoking?tr("撤销码"):tr("一次性邀请码")}<Input type="password" autoComplete="off" ref={code} required minLength={48} maxLength={48} placeholder={tr("输入 48 位授权凭证")} data-1p-ignore="true" data-lpignore="true"/></label>:
          <>
           <dl className="supplier-details">
             <div><dt>{tr("服务商")}</dt><dd>{detail.provider} · {detail.group}</dd></div>
             <div><dt>{tr("检测对象")}</dt><dd>{detail.model} · {detail.grant.protocol}</dd></div>
             <div><dt>{tr("接入根地址")}</dt><dd>{detail.grant.baseUrl}</dd></div>
             <div><dt>{tr("邀请有效期")}</dt><dd>{timestamp(detail.grant.expiresAt)}</dd></div>
           </dl>
           <label>{tr("探测专用令牌")}<Input type="password" ref={secret} required maxLength={4096} autoComplete="off" placeholder={tr("请使用限额、仅可调用该型号的专用密钥")} data-1p-ignore="true" data-lpignore="true"/></label>
           <p className="lab-help">{tr("建议提供独立探测账号的限额令牌，预留 10～100 元等值可用额度。授权持续至撤销。检测结果公开展示。真实检测可能消耗服务商额度，令牌将加密托管并绑定以上目标，可随时撤销。")}</p>
           <label className="agree"><input type="checkbox" required/>{tr("我有权代表该供应商，明确同意加密托管专用令牌并允许按全局频率检测连通性，每小时最多一次。")}</label>
           {detail.website&&<label className="agree"><input type="checkbox" name="website"/>{tr("允许采样时访问官网 https://")}{detail.website}{tr("/，不携带 API 令牌。")}</label>}
           <label className="agree"><input type="checkbox" name="suite"/>{tr("另行允许每次采样时执行完整模型验真，每次最多 63 个请求。")}</label>
          </>}
        {revoking&&<label className="agree"><input type="checkbox" required/>{tr("我确认停止检测并清除托管授权。")}</label>}
        {error&&<div className="form-error" role="alert">{error}</div>}
        <Button type="submit" disabled={busy}>{busy?tr("正在处理…"):revoking?tr("确认撤销"):detail?tr("同意并授权"):tr("核对邀请")}<ArrowRight size={15}/></Button>
       </form>
       <button type="button" className="supplier-toggle" onClick={()=>toggle(detail?false:!revoking)}>{detail?tr("重新填写邀请码"):revoking?tr("返回授权"):tr("已有授权，使用撤销码")}</button>
      </>}
    </div>
   </main>
 </div>
}
