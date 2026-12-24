import {useConfirm} from "../ui/confirm"
import {useEffect,useRef,useState,type FormEvent} from "react"
import {ArrowLeft,ArrowRight,CalendarDays,Check,ClipboardList,Coins,Globe2,IdCard,KeyRound,MessageSquareText,Minus,Plus,Power,Search,UserRoundCog,Wallet} from "lucide-react"
import {useTranslation} from "react-i18next"
import {language,tr} from "../i18n"
import {get,messageFor,timestamp} from "../api"
import {roleNames} from "../access"
import {Button} from "../ui/button"
import {Input} from "../ui/input"
import {NativeSelect} from "../ui/native-select"
import {useResource} from "../verify"
import {Block,Flag,Grid,useOps} from "./context"
import {opsLocation} from "./location"
import {useOpsLocation} from "./use-location"
import type {MemberCheck,MemberPage,MemberReview,MemberRow as User} from "./member-data"

type Details={id:string,publicId:string,nickname:string,signature:string,merchantNameLocked?:boolean,epoch:number,passwordSet:boolean,credit:number,points:number,version:string}
type Props={user:User,close:()=>void}
const tabs=[
  ["profile","编辑资料",UserRoundCog],["reviews","用户评价",MessageSquareText],["checks","验真记录",ClipboardList],
  ["wallet","余额与积分",Wallet],["password","重置密码",KeyRound],["publicId","公开 ID",IdCard],["status","状态",Power]
] as const
type Tab=typeof tabs[number][0]
const accountFields="grid min-w-0 items-start gap-x-[22px] gap-y-4 @max-[656px]/editor:grid-cols-1 @max-[656px]/editor:gap-3"
const roles=(user:User)=>user.access?tr(roleNames[user.access.role]):tr("普通用户")
const points=(n:number)=>n.toLocaleString(language)
const currency=(n:number)=>(n/100).toLocaleString(language,{style:"currency",currency:"CNY",minimumFractionDigits:2,maximumFractionDigits:2})

function ProfileForm({info,close}:{info:Details,close:()=>void}){
  const {busy,save}=useOps()
  const [name,setName]=useState(info.nickname)
  const [bio,setBio]=useState(info.signature)
  const nickname=name.trim(),signature=bio.trim()
  return <form className={`user-profile-fields grid-cols-[minmax(0,2fr)_minmax(0,3fr)] ${accountFields}`} onSubmit={async e=>{
    e.preventDefault()
    if(await save("members/profile",{id:info.id,version:info.version,nickname,signature},tr("个人资料已保存")))close()
  }}>
    <div className="user-profile-name min-w-0 [&>p]:mt-[7px]"><label>{tr("昵称")}<Input autoComplete="off" value={name} readOnly={!!info.merchantNameLocked} minLength={2} maxLength={24}
      required={info.merchantNameLocked!==undefined} placeholder={tr("留空显示公开 ID")} onChange={e=>setName(e.target.value)}/></label>
    {info.merchantNameLocked!==undefined&&<p>{tr(info.merchantNameLocked?"此商家已使用昵称修改机会。":"认证后系统分配商家昵称，仅可修改一次。修改头像和签名不占用次数。")}</p>}
    </div>
    <label><span className="flex items-center justify-between gap-2">{tr("个性签名")}<small className="text-xs font-normal text-[#60728a]" dir="ltr">{bio.length} / 100</small></span>
      <textarea value={bio} onChange={e=>setBio(e.target.value)} maxLength={100} rows={2} placeholder={tr("简单介绍自己，请勿填写联系方式或广告。")}/>
    </label>
    <footer><Button type="submit" disabled={busy||nickname===info.nickname&&signature===info.signature}><Check/>{tr("保存资料")}</Button></footer>
  </form>
}

function PasswordForm({info,close}:{info:Details,close:()=>void}){
  const confirmAction=useConfirm()
  const {busy,save,fail}=useOps()
  if(!info.passwordSet)return <p>{tr("该账号仅使用快捷登录，用户需先自行设置密码。")}</p>
  return <form className={`user-password-fields grid-cols-2 ${accountFields}`} autoComplete="off" onSubmit={async e=>{
    e.preventDefault()
    const form=e.currentTarget,values=new FormData(form)
    const newPassword=String(values.get("newPassword"))
    if(newPassword!==values.get("confirmation"))return fail(tr("两次输入的新密码不一致"))
    if(!await confirmAction(info.publicId+" · "+tr("确认重置密码并退出所有会话？")))return
    form.reset()
    if(await save("members/password",{id:info.id,epoch:info.epoch,newPassword,confirmed:true},tr("登录密码已重置")))close()
  }}>
    <label>{tr("新密码")}<Input name="newPassword" type="password" autoComplete="new-password" minLength={10} maxLength={160} required/></label>
    <label>{tr("确认新密码")}<Input name="confirmation" type="password" autoComplete="new-password" minLength={10} maxLength={160} required/></label>
    <p className="col-span-full">{tr("重置密码后，原有登录和邮箱验证码立即失效。")}</p>
    <footer><Button type="submit" disabled={busy}><KeyRound/>{tr("重置密码")}</Button></footer>
  </form>
}

function Activity({user,kind}:{user:User,kind:"reviews"|"checks"}){
  const {data}=useOps()
  const [query,setQuery]=useState({page:1,size:10})
  const [revision,retry]=useState(0)
  const path="ops/members/"+user.id+"/activity?kind="+kind+"&page="+query.page+"&size="+query.size
  const {item,error}=useResource<MemberPage<MemberReview|MemberCheck>>(path,revision)
  if(error)return <div className="ops-empty" role="alert">{error} <Button variant="outline" onClick={()=>retry(v=>v+1)}>{tr("重试")}</Button></div>
  if(!item)return <p role="status" className="ops-empty">{tr("正在加载…")}</p>
  const headers=kind==="checks"?[tr("服务商"),tr("检测型号"),tr("验真得分"),tr("可见范围"),tr("检测时间"),tr("操作")]:
    [tr("服务商"),tr("星级"),tr("评价内容"),tr("状态"),tr("更新时间")]
  return <Grid items={item.rows} remote={{info:item,change:(page,size)=>setQuery({page,size})}} headers={headers} render={row=>
    <tr key={row.id}>
      <td>{data.services.find(s=>s.id===row.service)?.name??row.service??tr("自定义接口")}</td>
      {"model" in row?<><td>{data.models.find(m=>m.id===row.model)?.name??(row.model||tr("自定义模型"))}</td>
        <td>{row.score??"—"}</td><td>{tr(row.published?"公开":"私密")}</td><td>{timestamp(row.testedAt)}</td>
        <td><a className="read-link" href={opsLocation("checks","report",row.id)}>{tr("查看证据")}</a></td></>:
        <><td>{row.stars} / 5</td><td className="ops-wrap">{row.body}</td><td><Flag on={row.stage==="approved"}>{tr(row.stage==="approved"?"已发布":"未通过")}</Flag></td><td>{timestamp(row.updatedAt)}</td></>}
    </tr>}/>
}

// Parse the decimal string directly so amounts such as 1.15 never lose a cent.
function units(value:string,credit:boolean){
  const entered=value.trim()
  if(!/^\d{1,10}(?:[.,]\d{1,2})?$/.test(entered)||!credit&&/[.,]/.test(entered))return 0
  const [whole,fraction=""]=entered.split(/[.,]/)
  return credit?Number(whole)*100+Number(fraction.padEnd(2,"0")):Number(whole)
}
function WalletForm({info,close}:{info:Details,close:()=>void}){
  const confirmAction=useConfirm()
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
    if(!await confirmAction(info.publicId+" · "+label+"\n"+format(expected)+" → "+format(next)+"\n"+reason.trim()))return
    if(await save("members/adjust",{id:info.id,asset,delta,expected,requestId,reason:reason.trim(),confirmed:true},tr(credit?"余额已调整":"积分已调整")))close()
  }
  return <form className={`user-wallet-fields grid-cols-2 ${accountFields}`} onSubmit={submit}>
    <div className="user-assets col-span-full grid min-w-0 grid-cols-2 gap-[22px] @max-[656px]/editor:gap-2 @max-[431px]/editor:grid-cols-1">
      {(["credit","points"] as const).map(key=>{
        const Icon=key==="credit"?Wallet:Coins
        return <Button key={key} type="button" variant="outline" aria-pressed={asset===key}
          className="h-auto! min-w-0 flex-wrap justify-start gap-2 whitespace-normal px-3 py-2 aria-pressed:border-primary! aria-pressed:bg-accent!" onClick={()=>{select(key);enter("")}}>
          <Icon/>{tr(key==="credit"?"余额":"积分")}<bdi className="ms-auto font-semibold tabular-nums">{key==="credit"?currency(info.credit):points(info.points)}</bdi>
        </Button>
      })}
    </div>
    <div className="user-adjustment grid min-w-0 grid-cols-1 gap-3"><div role="group" aria-label={label} className="flex flex-wrap gap-2">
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
    <label>{tr("调整理由")}<textarea className="min-h-[104px]" rows={2} required maxLength={180} value={reason} onChange={e=>write(e.target.value)}/></label>
    <footer><Button type="submit" disabled={busy||!valid||!reason.trim()}><Check/>{tr("确认修改")}</Button></footer>
  </form>
}

function PublicIdForm({user,close}:Props){
  const {save,busy}=useOps()
  const [suffix,change]=useState(user.publicId?.slice(4)??"")
  const publicId="Max_"+suffix
  return <form className={`user-id-fields grid-cols-2 ${accountFields}`} onSubmit={async e=>{
    e.preventDefault()
    if(await save("members/public-id",{id:user.id,previous:user.publicId,publicId},tr("公开 ID 已更新")))close()
  }}>
    <label>{tr("公开 ID")}
      <span dir="ltr" className="user-id-prefix flex min-w-0 max-w-[420px] items-center"><b className="flex h-[37px] items-center rounded-s-md border border-e-0 border-[#dde3eb] bg-[#f7f9fb] px-3 text-[#52657e]">Max_</b>
        <Input className="rounded-s-none!" value={suffix} onChange={e=>change(e.target.value.toUpperCase())} dir="ltr" autoComplete="off" minLength={5} maxLength={5}
          pattern="(?=.*[0-9])[a-zA-Z0-9]{5}" required placeholder="A3F72"/>
      </span>
    </label>
    <p className="self-center">{tr("保留 Max_ 前缀。后五位可用英文字母和数字组合，或仅用数字。登录账号不变。")}</p>
    <footer><Button type="submit" disabled={busy||publicId===user.publicId||!/^[A-Z0-9]{5}$/.test(suffix)||!/[0-9]/.test(suffix)}>{tr("修改公开 ID")}</Button></footer>
  </form>
}

function MemberEditor({user,close}:Props){
  const confirmAction=useConfirm()
  const {busy,save}=useOps()
  const {t}=useTranslation()
  const route=useOpsLocation()
  const availableTabs=tabs.filter(([key])=>key==="checks"||key==="reviews"?user[key]!==undefined:!user.self||key==="profile")
  const wanted=route.params.get("tab")
  const tab=availableTabs.find(([key])=>key===wanted&&(user.enabled||key==="status"||key==="reviews"||key==="checks"))?.[0]??(user.enabled?"profile":"status")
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
  return <div ref={header} tabIndex={-1} className="ops-user-editor @container/editor min-w-0 focus:outline-none" aria-labelledby="ops-user-name">
    <section className="ops-block user-overview">
      <div className="user-overview-line flex items-center gap-3.5 px-[22px] py-[19px] @max-[656px]/editor:flex-wrap @max-[656px]/editor:items-start @max-[656px]/editor:gap-[9px] @max-[656px]/editor:p-3.5 @max-[431px]/editor:grid @max-[431px]/editor:grid-cols-[minmax(0,1fr)_auto]">
        <span className="user-monogram grid size-[46px] flex-none place-items-center rounded-full bg-[#eaf1fb] text-[20px] leading-none font-[650] text-[#305785] @max-[656px]/editor:size-9 @max-[656px]/editor:text-[17px] @max-[431px]/editor:hidden" aria-hidden="true">{Array.from(name)[0]?.toLocaleUpperCase(language)}</span>
        <div className="user-card-id min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-[5px] @max-[656px]/editor:gap-x-[7px] @max-[431px]/editor:items-start"><h2 id="ops-user-name" className="text-[19px]! leading-[1.45] wrap-anywhere @max-[656px]/editor:text-base! @max-[431px]/editor:w-full"><bdi>{name}</bdi></h2><Flag on={user.enabled}>{tr(user.enabled?"正常":"已停用")}</Flag>
            <span className="user-role text-xs text-[#637188]">{roles(user)}</span></div>
          <p className="mt-1 flex flex-wrap items-center gap-x-[18px] gap-y-1 text-xs text-[#637188] @max-[656px]/editor:gap-x-[11px] [&_bdi]:ms-1 [&_bdi]:text-[#354762]"><span>{tr("登录账号")} <bdi>{user.handle}</bdi></span>
            {publicId&&publicId!==name&&<span>{tr("公开 ID")} <bdi dir="ltr">{publicId}</bdi></span>}
          </p>
        </div>
        <Button type="button" size="sm" variant="outline" className="@max-[431px]/editor:h-auto! @max-[431px]/editor:min-h-[34px] @max-[431px]/editor:max-w-[114px] @max-[431px]/editor:text-start @max-[431px]/editor:whitespace-normal" disabled={busy} onClick={close}><ArrowLeft className="rtl:rotate-180"/>{tr("返回列表")}</Button>
      </div>
      <dl className="user-facts grid grid-cols-[repeat(3,minmax(0,1fr))_minmax(180px,1fr)] border-t border-[#edf0f4] py-[15px] @max-[656px]/editor:grid-cols-2 @max-[656px]/editor:gap-y-3.5">
        <div><dt><Wallet/>{tr("余额")}</dt><dd><bdi>{currency(info?.credit??user.credit)}</bdi></dd></div>
        <div><dt><Coins/>{tr("积分")}</dt><dd><bdi>{points(info?.points??user.points)}</bdi></dd></div>
        {user.sites!==undefined&&<div><dt><Globe2/>{tr("已认证站点")}</dt><dd>{points(user.sites)}</dd></div>}
        <div><dt><CalendarDays/>{tr("注册时间")}</dt><dd><bdi>{timestamp(user.joinedAt)}</bdi></dd></div>
      </dl>
    </section>
    <section className="ops-block user-operations">
      <div role="group" aria-label={t("Manage account")} className="user-tools flex flex-wrap items-center gap-1 border-b border-[#e7ebf2] px-[15px] py-2.5 @max-[841px]/editor:px-3 @max-[841px]/editor:py-[9px] @max-[656px]/editor:px-[9px]">
        {availableTabs.map(([key,label,Icon])=><Button key={key} variant="ghost" type="button" aria-pressed={tab===key}
          className="h-auto! min-w-0 gap-[7px] px-[13px] py-[9px] text-start leading-normal! whitespace-normal text-[#425472] enabled:hover:bg-[#f4f6fa] enabled:hover:text-[#152943] aria-pressed:bg-accent aria-pressed:font-semibold! aria-pressed:text-[#ae3810] @max-[841px]/editor:px-2.5 @max-[841px]/editor:py-2 @max-[656px]/editor:min-h-9 @max-[656px]/editor:gap-[5px] @max-[656px]/editor:px-2 @max-[656px]/editor:text-[12.5px]!"
          disabled={busy||!user.enabled&&key!=="status"&&key!=="checks"&&key!=="reviews"||key==="publicId"&&!publicId} onClick={()=>{location.hash=opsLocation("members","edit",user.id)+"?tab="+key}}>
          <Icon size={16} aria-hidden="true"/>{tr(label)}{(key==="reviews"||key==="checks")&&<span className="tabular-nums">{user[key]}</span>}
        </Button>)}
      </div>
      {tab==="reviews"||tab==="checks"?<Activity user={user} kind={tab} key={tab}/>:<div className="govern-form grid-cols-1 px-[22px] py-5 @max-[656px]/editor:p-3.5">
        {tab==="status"?<div className="user-account-status flex flex-wrap items-center justify-between gap-3.5">
          <p className="flex-[1_1_320px]">{tr("停用后账号无法登录，公开评价暂时隐藏，站点活动和托管授权会被撤销。")}</p>
          <Button type="button" variant={user.enabled?"destructive":"outline"} disabled={busy} onClick={async()=>{
            if(!await confirmAction((user.enabled?tr("停用账号将撤销关联福利和探测授权，确认停用 "):tr("确认恢复 "))+user.handle+"？"))return
            if(await save("members",{id:user.id,enabled:!user.enabled},tr("用户状态已更新")))close()
          }}><Power/>{tr(user.enabled?"停用":"恢复")}</Button>
        </div>:issue?<div role="alert">{issue} <Button type="button" variant="outline" onClick={()=>again(n=>n+1)}>{tr("重试")}</Button></div>
          :!info?<div role="status">{tr("正在读取工作台…")}</div>
          :tab==="profile"?<ProfileForm info={info} close={close}/>
          :tab==="wallet"?<WalletForm info={info} close={close}/>
          :tab==="password"?<PasswordForm info={info} close={close}/>
          :<PublicIdForm user={{...user,publicId:info.publicId}} close={close}/>}
      </div>}
    </section>
  </div>
}

export function Members(){
  const {data,busy}=useOps()
  const route=useOpsLocation()
  const {t}=useTranslation()
  const [query,setQuery]=useState({q:"",status:"all",page:1,size:25})
  const [search,setSearch]=useState("")
  const [version,retry]=useState(0)
  const opener=useRef<{id:string,scroll:number}|null>(null)
  useEffect(()=>{
    if(query.q===search.trim())return
    const timer=setTimeout(()=>setQuery(old=>({...old,page:1,q:search.trim()})),250)
    return ()=>clearTimeout(timer)
  },[search,query.q])
  const editing=route.view==="edit"
  const params=new URLSearchParams(editing?{id:route.id}:{...query,page:String(query.page),size:String(query.size)})
  const {item,error}=useResource<MemberPage<User>>("ops/members?"+params,version)
  const locked=(m:User)=>!m.self&&!!m.access&&(data.access.role==="admin"||m.access.role==="superadmin"&&data.access.role!=="owner")
  const close=()=>{location.hash=opsLocation("members")}
  const open=(id:string,tab?:Tab)=>{
    opener.current={id,scroll:window.scrollY}
    location.hash=opsLocation("members","edit",id)+(tab?"?tab="+tab:"")
  }
  useEffect(()=>{
    const selected=opener.current
    if(editing||!item||!selected)return
    window.scrollTo({top:selected.scroll,behavior:"instant"})
    document.getElementById("manage-"+selected.id)?.focus({preventScroll:true})
    opener.current=null
  },[editing,item])
  const pending=error?<div className="ops-empty" role="alert">{error} <Button variant="outline" onClick={()=>retry(v=>v+1)}>{tr("重试")}</Button></div>:
    <div className="ops-empty" role="status">{tr("正在加载…")}</div>
  if(editing){
    const selected=item?.rows[0]
    if(selected&&!locked(selected))return <MemberEditor key={selected.id} user={selected} close={close}/>
    return <Block title={t("Manage account")} action={<Button type="button" variant="outline" onClick={close}><ArrowLeft/>{tr("返回列表")}</Button>}>
      {item?<div className="ops-empty">{selected?tr("你没有此版块的管理权限。"):tr("暂无记录")}</div>:pending}
    </Block>
  }
  const headers=[tr("用户"),tr("状态"),tr("余额"),tr("积分"),tr("用户评价"),tr("验真记录"),tr("注册时间"),tr("操作")]
  return <div className="ops-user-directory @container/directory min-w-0">
    <Block title={tr("平台账号")} action={data.access.role!=="admin"&&<a className="read-link" href="#access">{tr("管理权限")}</a>}>
      <div className="ops-filter @max-[431px]/directory:p-3!">
        <label className="ops-search min-w-0 @max-[431px]/directory:w-full!"><Search size={15}/><Input type="search" maxLength={100} value={search} onChange={e=>setSearch(e.target.value)}
          aria-label={tr("搜索公开 ID、昵称或登录账号")} placeholder={tr("搜索公开 ID、昵称或登录账号")}/></label>
        <NativeSelect aria-label={tr("状态")} value={query.status} onChange={e=>setQuery({...query,page:1,status:e.target.value})}>
          <option value="all">{tr("全部状态")}</option><option value="active">{tr("正常")}</option><option value="disabled">{tr("已停用")}</option>
        </NativeSelect>
      </div>
      {!item?pending:<Grid items={item.rows} remote={{info:item,change:(page,size)=>setQuery({...query,page,size})}}
        headers={headers} render={m=><tr key={m.id}>
          <td className="person" title={m.publicId}><bdi className="font-semibold text-[#22334f]">{m.nickname||m.publicId||m.handle}</bdi>
            <small>{m.nickname&&m.publicId&&<><bdi>{m.publicId}</bdi> · </>}<bdi>{m.handle}</bdi></small>
            {m.access&&<small>{roles(m)}</small>}</td>
          <td className="state"><Flag on={m.enabled}>{tr(m.enabled?"正常":"已停用")}</Flag></td>
          <td className="balance" data-label={headers[2]}><bdi>{currency(m.credit)}</bdi></td>
          <td className="points" data-label={headers[3]}>{points(m.points)}</td>
          {(["reviews","checks"] as const).map((key,index)=><td key={key} className={key==="reviews"?"@max-[431px]/directory:col-start-1":"@max-[431px]/directory:col-[2/4]"} data-label={headers[4+index]}>
            {m[key]===undefined||m[key]===0||locked(m)?<span className="@max-[841px]/directory:inline-flex @max-[841px]/directory:min-h-9 @max-[841px]/directory:items-center">{m[key]===undefined?"—":points(m[key])}</span>:<button type="button" className="@max-[841px]/directory:min-h-9" disabled={busy} onClick={()=>open(m.id,key)}
              aria-label={m.handle+" · "+headers[4+index]+" "+points(m[key])}>{points(m[key])}</button>}
          </td>)}
          <td className="joined" data-label={headers[6]}><bdi>{timestamp(m.joinedAt)}</bdi></td>
          <td className="manage"><Button id={"manage-"+m.id} className="h-auto! min-h-[34px] max-w-full text-start leading-[1.35]! whitespace-normal @max-[656px]/directory:min-h-9 @max-[431px]/directory:px-2 @max-[431px]/directory:text-xs!" type="button" size="sm" variant="outline" disabled={busy||locked(m)} onClick={()=>open(m.id)}>
            <UserRoundCog/>{t("Manage account")}</Button></td>
        </tr>}/>}
    </Block>
  </div>
}
