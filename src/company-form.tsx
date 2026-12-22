import {useCallback,useEffect,useRef,useState} from "react"
import {FileCheck2,LockKeyhole,Upload,X,ZoomIn} from "lucide-react"
import {tr} from "./i18n"
import {messageFor,post,RequestError} from "./api"
import {documentFields,type DocumentField,type Enterprise} from "./access"
import {Input} from "./ui/input"
import {Button} from "./ui/button"
import {NativeSelect} from "./ui/native-select"
import {MemberBlock,stringField,useMemberAction} from "./member-forms"
import {readPhoto} from "./member-media"

type DocumentPreview={image:string,signature:string,expiresAt:number}
type DocumentInputProps={
  name:DocumentField,member:string,disabled:boolean,preview?:DocumentPreview,
  change:(field:DocumentField,value?:DocumentPreview)=>void
}
export function DocumentInput({name,member,disabled,preview,change}:DocumentInputProps){
  const [reading,wait]=useState(false)
  const [error,fail]=useState("")
  const request=useRef<AbortController|null>(null)
  const picker=useRef<HTMLInputElement>(null)
  const dialog=useRef<HTMLDialogElement>(null)
  const label=tr(documentFields[name])
  const url=preview?"data:image/webp;base64,"+preview.image:""
  useEffect(()=>()=>request.current?.abort(),[])
  useEffect(()=>{
    if(!preview)return
    const timer=window.setTimeout(()=>{
      dialog.current?.close()
      change(name)
      fail(tr("图片预览已过期，请重新选择。"))
    },Math.max(0,preview.expiresAt-Date.now()))
    return ()=>window.clearTimeout(timer)
  },[name,preview,change])
  function clear(){
    request.current?.abort()
    request.current=null
    change(name)
    wait(false)
    fail("")
  }
  async function choose(file:File){
    clear()
    const controller=new AbortController()
    request.current=controller
    const {signal}=controller
    wait(true)
    try{
      const materials=await readPhoto(file)
      signal.throwIfAborted()
      const marked=await post<DocumentPreview>("account/company/preview",{expectedMember:member,field:name,materials},signal)
      signal.throwIfAborted()
      const image=new Image()
      image.src="data:image/webp;base64,"+marked.image
      await image.decode()
      signal.throwIfAborted()
      change(name,marked)
    }catch(error){
      if(signal.aborted)return
      if(error instanceof RequestError||error instanceof TypeError)fail(messageFor(error))
      else fail(error instanceof Error&&!(error instanceof DOMException)?error.message:tr("无法读取图片，请重新选择。"))
    }finally{
      if(!signal.aborted){wait(false);request.current=null}
    }
  }
  const hints={
    license:"副本完整入镜，企业名称与登记编号清晰可读",
    front:"人像面朝上，姓名与照片清晰可见",
    back:"国徽面朝上，签发机关与有效期清晰可见",
    authorization:"写明经办人、授权事项和期限，加盖企业公章"
  }
  return <div className="flex min-w-0 flex-col gap-1">
    <input ref={picker} name={name} type="file" accept="image/jpeg,image/png,image/webp" hidden disabled={disabled} aria-label={label} onChange={e=>{
      const file=e.currentTarget.files?.[0]
      e.currentTarget.value=""
      if(file)void choose(file)
    }}/>
    <button type="button" className="company-file grow text-start" disabled={disabled} aria-busy={reading}
      aria-haspopup={preview?"dialog":undefined} onClick={()=>preview?dialog.current?.showModal():picker.current?.click()}>
    {preview?<img src={url} alt={label} draggable={false}/>:<span className={"document-sample "+name} aria-hidden="true">
      <span>{tr("示例")}</span>
      <svg viewBox="0 0 136 78" fill="none" stroke="currentColor" strokeWidth="1.8">
        <rect x="4" y="4" width="128" height="70" rx="4" fill="white"/>
        {name==="front"?<>
          <circle cx="104" cy="31" r="9"/><path d="M89 56q2-15 15-15t15 15M17 21h51M17 34h40M17 47h54M17 60h55"/>
        </>:name==="back"?<>
          <circle cx="24" cy="23" r="10"/><path d="M43 23h68M18 45h97M18 58h77"/>
        </>:<>
          <path d="M43 17h50M17 30h96M17 41h74M17 52h66M17 62h40"/>
          <circle cx="107" cy="54" r="12" stroke="#d58b75"/>
        </>}
      </svg>
    </span>}
    <span className="document-label">{preview?<FileCheck2 size={16}/>:<Upload size={16}/>}{label}</span>
    <small aria-live="polite">{reading?null:preview?
      <span className="flex flex-wrap items-center gap-1"><ZoomIn size={14}/>{tr("放大预览")}</span>:
      error?<span className="text-red-700" role="alert">{error}</span>:tr(hints[name])}</small>
    </button>
    {(reading||preview)&&<div className="flex flex-wrap justify-between gap-1">
      <Button type="button" variant="ghost" size="xs" disabled={disabled} onClick={()=>picker.current?.click()}>{tr("重新选择")}</Button>
      <Button type="button" variant="ghost" size="xs" disabled={disabled} onClick={clear}>{reading?tr("取消"):tr("移除")}</Button>
    </div>}
    {preview&&<dialog ref={dialog} className="photo-viewer" aria-label={label} onClick={e=>{if(e.target===e.currentTarget)dialog.current?.close()}}>
      <Button type="button" variant="outline" size="icon-sm" aria-label={tr("关闭")} onClick={()=>dialog.current?.close()}><X size={16}/></Button>
      <img src={url} alt={label} draggable={false}/>
    </dialog>}
  </div>
}
export function CompanyForm({current,member}:{current?:Enterprise,member:string}){
  const [kind,select]=useState(current?.kind??"enterprise")
  const [delegated,delegate]=useState(false)
  const [previews,setPreviews]=useState<Partial<Record<DocumentField,DocumentPreview>>>({})
  const change=useCallback((field:DocumentField,value?:DocumentPreview)=>{
    setPreviews(previous=>({...previous,[field]:value}))
  },[])
  const required=(Object.keys(documentFields) as DocumentField[]).filter(k=>delegated||k!=="authorization")
  const ready=required.every(k=>!!previews[k])
  const {busy,send,fail}=useMemberAction()
  return <MemberBlock title={tr("提交企业认证")} note={tr("平台将人工核验登记信息。通过后对外显示企业全称和认证身份，登记编号与核验说明仅供审核。")}>
    <form className="member-form company-form" autoComplete="off" onSubmit={async e=>{
      e.preventDefault()
      if(!ready||busy)return
      if(required.some(k=>previews[k]!.expiresAt<=Date.now())){
        fail(tr("图片预览已过期，请重新选择。"))
        return
      }
      const form=e.currentTarget,fields=new FormData(form)
      const field=(k:string)=>stringField(fields,k)
      const representative=field("representative")
      const materials={...previews,representative,agent:delegated?field("agent"):representative,delegated,
        contact:field("contact"),consent:fields.has("consent"),authorization:delegated?previews.authorization:undefined}
      if(await send("account/company",{expectedMember:member,name:field("name"),registration:field("registration"),kind,evidence:field("evidence"),materials},tr("已提交企业认证申请"))){
        form.reset();setPreviews({});delegate(false)
      }
    }}>
      <label>{tr("认证类型")}<NativeSelect value={kind} onChange={e=>select(e.target.value as typeof kind)}>
        <option value="enterprise">{tr("企业认证")}</option>
        <option value="merchant">{tr("商家认证")}</option>
      </NativeSelect></label>
      <p>{kind==="merchant"?tr("申请商家身份，商家中心功能开发中。此认证不会授予站点管理权限。"):tr("用于展示企业身份。管理网站还需单独验证域名归属。")}</p>
      <div className="panel-pair">
        <label>{tr("企业全称")}<Input name="name" minLength={2} maxLength={100} required defaultValue={current?.name}/></label>
        <label>{tr("统一社会信用代码或登记编号")}<Input name="registration" dir="ltr" required minLength={6} maxLength={64} pattern="[A-Za-z0-9\-]{6,64}"/></label>
      </div>
      <div className="panel-pair">
        <label>{tr("法定代表人姓名")}<Input name="representative" minLength={2} maxLength={80} required/></label>
        <label>{tr("联系电话或邮箱")}<Input name="contact" dir="ltr" maxLength={160} required/></label>
      </div>
      <label className="member-check"><input type="checkbox" disabled={busy} checked={delegated} onChange={e=>{
        if(!e.target.checked)change("authorization")
        delegate(e.target.checked)
      }}/>{tr("由法定代表人委托他人办理")}</label>
      {delegated&&<label>{tr("经办人姓名")}<Input name="agent" minLength={2} maxLength={80} required/></label>}
      <fieldset className="company-documents">
        <legend>{tr("核验资料")}</legend>
        <p>{tr("支持 JPG、PNG、WebP，最大 3 MB。")}</p>
        <div>{required.map(k=><DocumentInput key={k} name={k} member={member} disabled={busy} preview={previews[k]} change={change}/>)}</div>
      </fieldset>
      <label>{tr("核验说明")}<textarea rows={3} name="evidence" minLength={8} maxLength={1500} required placeholder={tr("例如，我是本公司法定代表人。公司登记于市市场监督管理局，可在国家企业信用信息公示系统按企业名称核验。")}/></label>
      <p className="profile-help"><LockKeyhole size={15}/>{tr("证件、联系人与核验说明加密保存，仅供授权审核人员查看。审核完成、申请撤回或待审满 30 天后清除。")}</p>
      <label className="member-check"><input type="checkbox" name="consent" required/>{tr("我已获得企业和经办人授权，同意平台为本次认证处理上述资料。")}</label>
      <footer><Button type="submit" disabled={busy||!ready}>{tr("提交审核")}</Button></footer>
    </form>
  </MemberBlock>
}
