import {useRef,useState} from "react"
import {ArrowRight,BadgeCheck,Building2,Camera,CircleMinus,CircleX,Clock3,Eye,Globe2,LockKeyhole,ShieldCheck,Store,Trash2} from "lucide-react"
import {tr} from "./i18n"
import {Link} from "./state"
import {timestamp} from "./api"
import type {AccountData} from "./community"
import type {OwnProfile,ProfileCard,ProfileSettings} from "./access"
import {Button} from "./ui/button"
import {Input} from "./ui/input"
import {CompanyForm} from "./company-form"
import {MemberBlock,useMemberAction} from "./member-forms"
import {readPhoto} from "./member-media"
import {Avatar,PublicCard} from "./profile-card"

export function ProfileEditor({profile,joinedAt}:{profile:OwnProfile,joinedAt:number}){
  const {id,card,avatar,avatarSeed,merchantNameLocked,access,...current}=profile
  const [fields,set]=useState<ProfileSettings>(current)
  const [photo,replace]=useState<string|null>()
  const [loading,load]=useState(false)
  const file=useRef<HTMLInputElement>(null)
  const {send,busy,fail}=useMemberAction()
  const forced=!!(card.webmaster||card.merchant||card.official||card.company)
  const image=photo===undefined?avatar:photo??undefined
  const publicId=forced||fields.showId?id:undefined
  const preview:ProfileCard={...card,id:publicId,avatar:fields.showAvatar?image:undefined,avatarSeed:fields.showAvatar&&!image?avatarSeed:undefined,
    nickname:fields.showNickname&&fields.nickname.trim()||publicId||"用户",
    joinedAt:fields.showJoined?joinedAt:undefined,signature:fields.showSignature?fields.signature:undefined}
  const visibility=[
    ["showNickname",tr("昵称")],["showAvatar",tr("头像")],["showId",tr("公开 ID")],
    ["showSignature",tr("个性签名")],["showJoined",tr("加入时间")]
  ] as const
  return <div className="profile-editor-layout">
    <MemberBlock title={tr("编辑资料")} note={tr("登录账号不会公开。公开 ID 由系统分配，不能自行修改。")}>
      <form className="member-form" onSubmit={async e=>{
        e.preventDefault()
        const saved=await send<OwnProfile>("account/profile",{...fields,nickname:fields.nickname.trim(),signature:fields.signature.trim(),avatar:photo},tr("个人资料已保存"))
        if(saved){
          const {id,access,card,avatar,avatarSeed,merchantNameLocked,...next}=saved
          set(next)
          replace(undefined)
        }
      }}>
        <div className="avatar-editor">
          <Avatar card={{...card,avatarSeed,avatar:image}}/>
          <div>
            <input ref={file} type="file" hidden accept="image/jpeg,image/png,image/webp" onChange={async e=>{
              const selected=e.currentTarget.files?.[0]
              e.currentTarget.value=""
              if(!selected)return
              load(true)
              try{replace(await readPhoto(selected))}
              catch(err){fail((err as Error).message)}
              finally{load(false)}
            }}/>
            <Button type="button" variant="outline" size="sm" onClick={()=>file.current?.click()} disabled={loading||busy}><Camera size={15}/>{tr("更换头像")}</Button>
            {image&&<Button type="button" variant="ghost" size="sm" onClick={()=>replace(null)} disabled={loading||busy}><Trash2 size={14}/>{tr("移除")}</Button>}
            <small>{tr("支持 JPG、PNG、WebP，最大 3 MB。")}</small>
          </div>
        </div>
        <div className="panel-pair">
          <label>{tr("昵称")}<Input name="nickname" autoComplete="nickname" readOnly={merchantNameLocked} required={!!card.merchant} value={fields.nickname} minLength={2} maxLength={24} onChange={e=>set({...fields,nickname:e.target.value})} placeholder={tr("留空显示公开 ID")}/></label>
          <label>{tr("公开 ID")}<Input dir="ltr" readOnly value={id}/></label>
        </div>
        {card.merchant&&<p className="profile-help"><LockKeyhole size={14}/>{tr(merchantNameLocked?"此商家已使用昵称修改机会。":"认证后系统分配商家昵称，仅可修改一次。修改头像和签名不占用次数。")}</p>}
        <label>{tr("个性签名")}
          <textarea name="signature" value={fields.signature} maxLength={100} rows={3} placeholder={tr("简单介绍自己，请勿填写联系方式或广告。")} onChange={e=>set({...fields,signature:e.target.value})}/>
        </label>
        <fieldset className="profile-visibility">
          <legend><Eye size={15}/>{tr("公开展示")}</legend>
          {visibility.map(([key,label])=><label key={key} className="member-check">
            <input type="checkbox" name={key} checked={key==="showId"&&forced||fields[key]} disabled={key==="showId"&&forced} onChange={e=>set({...fields,[key]:e.target.checked})}/>{label}
          </label>)}
        </fieldset>
        {forced&&<p className="profile-help"><LockKeyhole size={14}/>{tr("认证标识、公开 ID 以及已认证站点或企业名称始终可见。评价同类站点时会隐藏签名并提示同行关系。仅有商家或站长身份不会触发签名隐藏。")}</p>}
        <footer><Button type="submit" disabled={busy||loading}>{tr("保存资料")}</Button></footer>
      </form>
    </MemberBlock>
    <div className="profile-aside">
      <MemberBlock title={tr("公开资料预览")}>
        <PublicCard card={preview}/>
      </MemberBlock>
      <Link to="account/company"><Building2 size={17}/>{tr("企业认证")}<ArrowRight size={15}/></Link>
      <Link to="account/security"><ShieldCheck size={17}/>{tr("账号安全")}<ArrowRight size={15}/></Link>
    </div>
  </div>
}
export function CompanyPage({data}:{data:AccountData}){
  const current=data.enterprise
  const {busy,send}=useMemberAction()
  const Status=current?{approved:BadgeCheck,pending:Clock3,rejected:CircleX,revoked:CircleMinus}[current.stage]:Clock3
  const labels={approved:tr("已通过"),pending:tr("审核中"),rejected:tr("未通过"),revoked:tr("已撤销")}
  return <>
    {current&&<MemberBlock title={tr("认证记录")}>
      <article className="certification-record" data-stage={current.stage}>
        <div className="certification-identity">
          <div className="certification-symbol" aria-hidden="true">{current.kind==="merchant"?<Store size={20}/>:<Building2 size={20}/>}</div>
          <div>
            <h3><bdi>{current.name}</bdi></h3>
            <div className="certification-meta">
              <span>{current.kind==="merchant"?tr("商家认证"):tr("企业认证")}</span>
              <time dir="ltr" dateTime={new Date(current.createdAt).toISOString()} title={tr("提交时间")}>{timestamp(current.createdAt)}</time>
            </div>
          </div>
        </div>
        <div className="certification-actions">
          <span className="certification-stage"><Status size={14} aria-hidden="true"/>{labels[current.stage]}</span>
          {current.stage==="pending"&&<Button type="button" variant="outline" size="sm" disabled={busy} onClick={()=>{
            if(confirm(tr("确认撤回申请并清除核验资料？")))void send("account/company/withdraw",{id:current.id},tr("申请已撤回"))
          }}>{tr("撤回申请")}</Button>}
        </div>
        {current.note&&<div className="certification-feedback"><b>{tr("处理意见")}</b><p>{tr(current.note)}</p></div>}
      </article>
    </MemberBlock>}
    {current?.stage!=="approved"&&current?.stage!=="pending"&&data.member&&<CompanyForm key={data.member.id} member={data.member.id} current={current}/>} 
    <div className="profile-destinations">
      <Link to="account/merchant"><Globe2 size={16}/>{tr("站长中心")}<ArrowRight size={15}/></Link>
      <Link to="account/business"><Store size={16}/>{tr("商家中心")}<ArrowRight size={15}/></Link>
    </div>
  </>
}
export function BusinessPage({data}:{data:AccountData}){
  return <MemberBlock title={tr("商家中心")} note={tr("开发中")}>
    <div className="business-preview">
      <Store size={28}/>
      <div><h3>{tr("商家服务正在开发中")}</h3>
        <p>{data.profile?.card.merchant?data.profile.card.company:tr("可先申请商家认证。管理已收录的网站，请前往站长中心。")}</p>
        <div className="panel-actions"><Link to="account/company">{tr("企业认证")}<ArrowRight size={14}/></Link><Link to="account/merchant">{tr("站长中心")}<ArrowRight size={14}/></Link></div>
      </div>
    </div>
  </MemberBlock>
}
