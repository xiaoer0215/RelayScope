import {useEffect,useRef,useState,type FormEvent} from "react"
import {ArrowLeft,ArrowRight,CalendarDays,Check,Coins,Globe2,IdCard,KeyRound,Minus,Plus,Power,UserRoundCog,Wallet} from "lucide-react"
import {useTranslation} from "react-i18next"
import {language,tr} from "../i18n"
import {get,messageFor,timestamp} from "../api"
import type {Moderation} from "../community"
import {roleNames} from "../access"
import {Button} from "../ui/button"
import {Input} from "../ui/input"
import {NativeSelect} from "../ui/native-select"
import {Block,Flag,Grid,useOps} from "./context"

type User=Moderation["members"][number]
type Details={id:string,publicId:string,nickname:string,signature:string,merchantNameLocked?:boolean,epoch:number,passwordSet:boolean,credit:number,points:number,version:string}
type Props={user:User,close:()=>void}
const tabs=[
  ["profile","编辑资料",UserRoundCog],["wallet","余额与积分",Wallet],["password","重置密码",KeyRound],
  ["publicId","公开 ID",IdCard],["status","状态",Power]
] as const
type Tab=typeof tabs[number][0]
const roles=(user:User)=>user.access?tr(roleNames[user.access.role]):tr("普通用户")
const points=(n:number)=>n.toLocaleString(language)
const currency=(n:number)=>(n/100).toLocaleString(language,{style:"currency",currency:"CNY",minimumFractionDigits:2,maximumFractionDigits:2})

function ProfileForm({info,close}:{info:Details,close:()=>void}){
  const {busy,save}=useOps()
  const [name,setName]=useState(info.nickname)
  const [bio,setBio]=useState(info.signature)
  const nickname=name.trim(),signature=bio.trim()
  return <form className="user-profile-fields" onSubmit={async e=>{
    e.preventDefault()
    if(await save("members/profile",{id:info.id,version:info.version,nickname,signature},tr("个人资料已保存")))close()
  }}>
    <div className="user-profile-name"><label>{tr("昵称")}<Input autoComplete="off" value={name} readOnly={!!info.merchantNameLocked} minLength={2} maxLength={24}
      required={info.merchantNameLocked!==undefined} placeholder={tr("留空显示公开 ID")} onChange={e=>setName(e.target.value)}/></label>
    {info.merchantNameLocked!==undefined&&<p>{tr(info.merchantNameLocked?"此商家已使用昵称修改机会。":"认证后系统分配商家昵称，仅可修改一次。修改头像和签名不占用次数。")}</p>}
    </div>
    <label><span>{tr("个性签名")}<small dir="ltr">{bio.length} / 100</small></span>
      <textarea value={bio} onChange={e=>setBio(e.target.value)} maxLength={100} rows={2} placeholder={tr("简单介绍自己，请勿填写联系方式或广告。")}/>
    </label>
    <footer><Button type="submit" disabled={busy||nickname===info.nickname&&signature===info.signature}><Check/>{tr("保存资料")}</Button></footer>
  </form>
}

function PasswordForm({info,close}:{info:Details,close:()=>void}){
  const {busy,save,fail}=useOps()
  if(!info.passwordSet)return <p>{tr("该账号仅使用快捷登录，用户需先自行设置密码。")}</p>
  return <form className="user-password-fields" autoComplete="off" onSubmit={async e=>{
    e.preventDefault()
    const form=e.currentTarget,values=new FormData(form)
    const newPassword=String(values.get("newPassword"))
    if(newPassword!==values.get("confirmation"))return fail(tr("两次输入的新密码不一致"))
    if(!confirm(info.publicId+" · "+tr("确认重置密码并退出所有会话？")))return
    form.reset()
    if(await save("members/password",{id:info.id,epoch:info.epoch,newPassword,confirmed:true},tr("登录密码已重置")))close()
  }}>
    <label>{tr("新密码")}<Input name="newPassword" type="password" autoComplete="new-password" minLength={10} maxLength={160} required/></label>
    <label>{tr("确认新密码")}<Input name="confirmation" type="password" autoComplete="new-password" minLength={10} maxLength={160} required/></label>
    <p>{tr("重置密码后，原有登录和邮箱验证码立即失效。")}</p>
    <footer><Button type="submit" disabled={busy}><KeyRound/>{tr("重置密码")}</Button></footer>
  </form>
}

// Parse the decimal string directly so amounts such as 1.15 never lose a cent.
function units(value:string,credit:boolean){
  const entered=value.trim()
  if(!/^\d{1,10}(?:[.,]\d{1,2})?$/.test(entered)||!credit&&/[.,]/.test(entered))return 0
  const [whole,fraction=""]=entered.split(/[.,]/)
  return credit?Number(whole)*100+Number(fraction.padEnd(2,"0")):Number(whole)
}
function WalletForm({info,close}:{info:Details,close:()=>void}){
  const {busy,save}=useOps()
  const [asset,select]=useState<"credit"|"points">("credit")
  const [sign,direction]=useState(1)
  const [value,enter]=useState("")
  const [reason,write]=useState("")
  const [requestId]=useState(()=>crypto.randomUUID())
  const credit=asset==="credit",expected=info[asset],delta=sign*units(value,credit)
  const next=expected+delta,format=credit?currency:points
  const valid=!!delta&&next>=0&&next<=1000000000
  const label=tr(credit?"调整余额":"调整积分")
  async function submit(e:FormEvent<HTMLFormElement>){
    e.preventDefault()
    if(!valid||!reason.trim()||busy)return
    if(!confirm(info.publicId+" · "+label+"\n"+format(expected)+" → "+format(next)+"\n"+reason.trim()))return
    if(await save("members/adjust",{id:info.id,asset,delta,expected,requestId,reason:reason.trim(),confirmed:true},tr(credit?"余额已调整":"积分已调整")))close()
  }
  return <form className="user-wallet-fields" onSubmit={submit}>
    <div className="user-assets">
      {(["credit","points"] as const).map(key=>{
        const Icon=key==="credit"?Wallet:Coins
        return <Button key={key} type="button" variant="outline" aria-pressed={asset===key}
          className="h-auto min-w-0 flex-wrap justify-start gap-2 whitespace-normal px-3 py-2 aria-pressed:border-primary aria-pressed:bg-accent" onClick={()=>{select(key);enter("")}}>
          <Icon/>{tr(key==="credit"?"余额":"积分")}<bdi className="ms-auto font-semibold tabular-nums">{key==="credit"?currency(info.credit):points(info.points)}</bdi>
        </Button>
      })}
    </div>
    <div className="user-adjustment"><div role="group" aria-label={label} className="flex flex-wrap gap-2">
      {([1,-1] as const).map(n=><Button key={n} type="button" size="sm" variant={sign===n?"secondary":"outline"}
        className="aria-pressed:border-slate-400" aria-pressed={sign===n} onClick={()=>direction(n)}>
        {n>0?<Plus/>:<Minus/>}{tr(n>0?"增加":"扣减")}
      </Button>)}
    </div>
    <label>{credit?tr("金额")+" (CNY)":tr("积分")}<Input dir="ltr" autoComplete="off" inputMode={credit?"decimal":"numeric"} required
      value={value} maxLength={13} placeholder={credit?"0.00":"0"} onChange={e=>enter(e.target.value)}/></label>
    <div aria-live="polite" className="flex flex-wrap items-center gap-2 rounded-md bg-muted px-3 py-2 text-sm tabular-nums">
      <span>{label}</span><bdi className="ms-auto">{format(expected)}</bdi><ArrowRight size={15} className="rtl:rotate-180"/>
      <bdi className={delta<0?"font-semibold text-destructive":"font-semibold text-emerald-800"}>{valid?format(next):"—"}</bdi>
    </div>
    {value&&!valid&&<span role="alert" className="text-destructive">{tr("请核对数额、可用余额和积分。")}</span>}
    </div>
    <label>{tr("调整理由")}<textarea rows={2} required maxLength={180} value={reason} onChange={e=>write(e.target.value)}/></label>
    <footer><Button type="submit" disabled={busy||!valid||!reason.trim()}><Check/>{tr("确认修改")}</Button></footer>
  </form>
}

function PublicIdForm({user,close}:Props){
  const {save,busy}=useOps()
  const [suffix,change]=useState(user.publicId?.slice(4)??"")
  const publicId="Max_"+suffix
  return <form className="user-id-fields" onSubmit={async e=>{
    e.preventDefault()
    if(await save("members/public-id",{id:user.id,previous:user.publicId,publicId},tr("公开 ID 已更新")))close()
  }}>
    <label>{tr("公开 ID")}
      <span dir="ltr" className="user-id-prefix"><b>Max_</b>
        <Input value={suffix} onChange={e=>change(e.target.value.toUpperCase())} dir="ltr" autoComplete="off" minLength={5} maxLength={5}
          pattern="(?=.*[0-9])[a-zA-Z0-9]{5}" required placeholder="A3F72"/>
      </span>
    </label>
    <p>{tr("保留 Max_ 前缀。后五位可用英文字母和数字组合，或仅用数字。登录账号不变。")}</p>
    <footer><Button type="submit" disabled={busy||publicId===user.publicId||!/^[A-Z0-9]{5}$/.test(suffix)||!/[0-9]/.test(suffix)}>{tr("修改公开 ID")}</Button></footer>
  </form>
}

function MemberEditor({user,close,sites}:Props&{sites:number}){
  const {busy,save}=useOps()
  const {t}=useTranslation()
  const [tab,setTab]=useState<Tab>(user.enabled?"profile":"status")
  const [info,load]=useState<Details>()
  const [issue,fail]=useState("")
  const [retry,again]=useState(0)
  const header=useRef<HTMLDivElement>(null)
  useEffect(()=>{
    header.current?.focus({preventScroll:true})
    window.scrollTo({top:0,behavior:"instant"})
    if(!user.enabled)return
    const controller=new AbortController()
    fail("")
    get<Details>("ops/members/"+user.id,controller.signal).then(data=>{
      if(!controller.signal.aborted)load(data)
    }).catch(error=>{if(!controller.signal.aborted)fail(messageFor(error))})
    return ()=>controller.abort()
  },[user.id,user.enabled,retry])
  const publicId=info?.publicId??user.publicId
  const name=(info?.nickname??user.nickname)||publicId||user.handle
  return <div ref={header} tabIndex={-1} className="ops-user-editor" aria-labelledby="ops-user-name">
    <section className="ops-block user-overview">
      <div className="user-overview-line">
        <span className="user-monogram" aria-hidden="true">{Array.from(name)[0]?.toLocaleUpperCase(language)}</span>
        <div className="user-card-id">
          <div><h2 id="ops-user-name"><bdi>{name}</bdi></h2><Flag on={user.enabled}>{tr(user.enabled?"正常":"已停用")}</Flag>
            <span className="user-role">{roles(user)}</span></div>
          <p><span>{tr("登录账号")} <bdi>{user.handle}</bdi></span>
            {publicId&&publicId!==name&&<span>{tr("公开 ID")} <bdi dir="ltr">{publicId}</bdi></span>}
          </p>
        </div>
        <Button type="button" size="sm" variant="outline" disabled={busy} onClick={close}><ArrowLeft className="rtl:rotate-180"/>{tr("返回列表")}</Button>
      </div>
      <dl className="user-facts">
        <div><dt><Wallet/>{tr("余额")}</dt><dd><bdi>{currency(info?.credit??user.credit)}</bdi></dd></div>
        <div><dt><Coins/>{tr("积分")}</dt><dd><bdi>{points(info?.points??user.points)}</bdi></dd></div>
        <div><dt><Globe2/>{tr("已认证站点")}</dt><dd>{points(sites)}</dd></div>
        <div><dt><CalendarDays/>{tr("注册时间")}</dt><dd><bdi>{timestamp(user.joinedAt)}</bdi></dd></div>
      </dl>
    </section>
    <section className="ops-block user-operations">
      <div role="group" aria-label={t("Manage account")} className="user-tools">
        {tabs.map(([key,label,Icon])=><button key={key} type="button" aria-pressed={tab===key}
          disabled={busy||!user.enabled&&key!=="status"||key==="publicId"&&!publicId} onClick={()=>setTab(key)}>
          <Icon size={16} aria-hidden="true"/>{tr(label)}
        </button>)}
      </div>
      <div className="govern-form">
        {tab==="status"?<div className="user-account-status">
          <p>{tr("停用后账号无法登录，公开评价暂时隐藏，站点活动和托管授权会被撤销。")}</p>
          <Button type="button" variant={user.enabled?"destructive":"outline"} disabled={busy} onClick={async()=>{
            if(!confirm((user.enabled?tr("停用账号将撤销关联福利和探测授权，确认停用 "):tr("确认恢复 "))+user.handle+"？"))return
            if(await save("members",{id:user.id,enabled:!user.enabled},tr("用户状态已更新")))close()
          }}><Power/>{tr(user.enabled?"停用":"恢复")}</Button>
        </div>:issue?<div role="alert">{issue} <Button type="button" variant="outline" onClick={()=>again(n=>n+1)}>{tr("重试")}</Button></div>
          :!info?<div role="status">{tr("正在读取工作台…")}</div>
          :tab==="profile"?<ProfileForm info={info} close={close}/>
          :tab==="wallet"?<WalletForm info={info} close={close}/>
          :tab==="password"?<PasswordForm info={info} close={close}/>
          :<PublicIdForm user={{...user,publicId:info.publicId}} close={close}/>}
      </div>
    </section>
  </div>
}

export function Members(){
  const {data,busy}=useOps()
  const {t}=useTranslation()
  const list=data.community
  const [active,edit]=useState("")
  const [filter,choose]=useState("")
  const opener=useRef<{button:HTMLElement,scroll:number}|null>(null)
  const locked=(m:User)=>m.publicId===data.actor||!!m.access&&(data.access.role==="admin"||m.access.role==="superadmin"&&data.access.role!=="owner")
  const accounts=list.members.filter(user=>!filter||user.enabled===(filter==="active")).sort((a,b)=>
    Number(!!a.access)-Number(!!b.access)||b.joinedAt-a.joinedAt)
  const selected=list.members.find(m=>m.id===active&&!locked(m))
  const siteCounts=new Map<string,number>()
  for(const claim of list.claims)if(claim.stage==="approved")siteCounts.set(claim.applicant,(siteCounts.get(claim.applicant)??0)+1)
  const headers=[tr("用户"),tr("状态"),tr("余额"),tr("积分"),tr("角色"),tr("已认证站点"),tr("注册时间"),tr("操作")]
  return <>
    {selected&&<MemberEditor key={selected.id} user={selected} sites={siteCounts.get(selected.handle)??0} close={()=>{
      edit("")
      requestAnimationFrame(()=>{
        if(!opener.current)return
        window.scrollTo({top:opener.current.scroll,behavior:"instant"})
        opener.current.button.focus({preventScroll:true})
      })
    }}/>}
    <div className="ops-user-directory" hidden={!!selected}>
      <Block title={tr("平台账号")} action={data.access.role!=="admin"&&<a className="read-link" href="#access">{tr("管理权限")}</a>}>
        <Grid items={accounts} terms={m=>[m.handle,m.publicId,m.nickname,m.id].join(" ")}
          placeholder={tr("搜索公开 ID、昵称或登录账号")} filters={<NativeSelect aria-label={tr("状态")} value={filter} onChange={e=>choose(e.target.value)}>
            <option value="">{tr("全部状态")}</option><option value="active">{tr("正常")}</option><option value="disabled">{tr("已停用")}</option>
          </NativeSelect>}
          headers={headers} render={m=><tr key={m.id}>
            <td className="person" title={m.publicId}><bdi>{m.nickname||m.publicId||m.handle}</bdi>
              <small>{m.nickname&&m.publicId&&<><bdi>{m.publicId}</bdi> · </>}<bdi>{m.handle}</bdi></small></td>
            <td className="state"><Flag on={m.enabled}>{tr(m.enabled?"正常":"已停用")}</Flag></td>
            <td className="balance" data-label={headers[2]}><bdi>{currency(m.credit)}</bdi></td>
            <td className="points" data-label={headers[3]}>{points(m.points)}</td>
            <td className="role" data-label={headers[4]}>{roles(m)}</td>
            <td className="sites" data-label={headers[5]}>{siteCounts.get(m.handle)??"—"}</td>
            <td className="joined" data-label={headers[6]}><bdi>{timestamp(m.joinedAt)}</bdi></td>
            <td className="manage"><Button type="button" size="sm" variant="outline" disabled={busy||locked(m)} onClick={e=>{
              opener.current={button:e.currentTarget,scroll:window.scrollY}
              edit(m.id)
            }}><UserRoundCog/>{t("Manage account")}</Button></td>
          </tr>}/>
      </Block>
    </div>
  </>
}
