import {tr} from "./i18n"
import {useEffect,useState} from "react"
import {ArrowRight,Gift,Ticket,MessagesSquare,CalendarDays,ExternalLink,Plus,X} from "lucide-react"
import {byId,formatCount,models} from "./data"
import {Link} from "./state"
import {settings} from "./config"
import {isPageHidden} from "./page-visibility"
import {money,offerTypes,stageNames,type AccountData,type Offer} from "./community"
import {useCommunity,authPath} from "./community-context"
import {ClaimFirst,OwnerEmpty,useOwnedTarget,useOwnerList} from "./merchant"
import {MemberBlock,stringField,useMemberAction} from "./member-forms"
import {SiteMark} from "./visuals"
import {useResource} from "./verify"
import {timestamp} from "./api"
import {Button} from "./ui/button"
import {NativeSelect} from "./ui/native-select"
import {Input} from "./ui/input"
import {CopyButton} from "./shared"
import {Table,TableHeader,TableBody,TableRow,TableHead,TableCell} from "./ui/table"
import {useConfirm} from "./ui/confirm"

export function OfferPublisher({data}:{data:AccountData}){
  const {picker,target,provider,group}=useOwnedTarget(data)
  const {params,navigate,paginate}=useOwnerList()
  const {busy,send,fail}=useMemberAction()
  const confirmAction=useConfirm()
  const [kind,choose]=useState<"voucher"|"trial">("voucher")
  const [total,quantity]=useState(3)
  const [amount,value]=useState(1)
  const [cardCount,countCards]=useState(0)
  useEffect(()=>countCards(0),[provider?.id])
  const status=["pending","approved","rejected","revoked"].find(stage=>stage===params.get("status"))??""
  const filtered=data.offers.filter(o=>!status||status===o.stage)
  const {visible,pager}=paginate(filtered,"offer")
  if(!provider)return <ClaimFirst/>
  const creating=!params.has("offer")&&(params.get("new")==="1"||params.get("group")===provider.id)
  function closeEditor(){
    quantity(3);value(1);choose("voucher");countCards(0)
    navigate({new:"",group:"",status:""})
  }
  return <div className="owner-workspace owner-publish">
    {creating&&<MemberBlock title={tr("新建活动")} action={<div className="owner-form-actions">
      <Link newTab className="read-link" to="offer-rules">{tr("福利条款")}<ArrowRight size={14}/></Link>
      <Button type="button" variant="ghost" size="icon-sm" aria-label={tr("取消")} title={tr("取消")} disabled={busy} onClick={closeEditor}><X/></Button>
    </div>}>
      <form className="member-form owner-offer-form" id="new-offer" autoComplete="off" onSubmit={async e=>{
        e.preventDefault()
        const form=e.currentTarget,fields=new FormData(form)
        const cards=kind==="voucher"?stringField(fields,"cards").split(/\r?\n/).map(v=>v.trim()).filter(Boolean):undefined
        if(cards&&cards.length!==total){fail(tr("卡密数量需要与名额一致。"));return}
        const info={kind,service:provider.id,title:stringField(fields,"title"),details:stringField(fields,"details"),total,consent:fields.has("consent"),claimPolicy:stringField(fields,"claimPolicy")}
        const extra=kind==="voucher"?{amount:Math.round(amount*100),cards}:{group:stringField(fields,"group"),model:stringField(fields,"model"),token:stringField(fields,"token"),calls:Number(fields.get("calls")||1),expiresAt:fields.get("expiresAt")?new Date(String(fields.get("expiresAt"))).getTime():undefined}
        for(const key of ["cards","token"]){
          fields.delete(key)
          const input=form.elements.namedItem(key) as HTMLInputElement|null
          if(input)input.value=""
        }
        countCards(0)
        if(await send("account/offers",{...info,...extra},tr("已提交，请等待平台审核"))){
          form.reset();closeEditor()
        }
      }}>
        <fieldset disabled={busy}>
        <div className="panel-pair">{picker}
          <label>{tr("福利类型")}<NativeSelect value={kind} name="kind" onChange={e=>{choose(e.target.value as "voucher"|"trial");countCards(0)}}>
            <option value="voucher">{tr("额度卡密")}</option><option value="trial">{tr("在线试用")}</option>
          </NativeSelect></label>
        </div>
        <label>{tr("活动标题")}<Input name="title" required maxLength={60} placeholder={tr("说明可领取的内容")}/></label>
        <label>{tr("使用说明")}<textarea name="details" required maxLength={280} rows={2} placeholder={tr("描述使用条件、适用范围和兑换方式，切勿填写令牌或卡密。")}/></label>
        </fieldset>
        <fieldset disabled={busy} key={provider.id}>
        <legend>{tr("领取设置")}</legend>
        <div className="owner-limits">
          <label>{tr("领取名额")}<Input name="total" type="number" required min={1} max={100} value={total||""} onChange={e=>quantity(Number(e.target.value))}/></label>
          <label>{tr("领取频率")}<NativeSelect name="claimPolicy" defaultValue="once"><option value="once">{tr("每人一次")}</option><option value="monthly">{tr("每月一次（北京时间）")}</option></NativeSelect></label>
        {kind==="voucher"&&<label>{tr("每张卡密额度（元）")}<Input name="amount" type="number" min={.01} step=".01" max={100} required value={amount||""} onChange={e=>value(Number(e.target.value))}/></label>}
        </div>
        {kind==="trial"&&!group&&<p>{tr("该站点暂无可试用的分组，可改为发放卡密。")}</p>}
        {kind==="trial"&&group&&<>{target}
          <div className="panel-pair"><label>{tr("每次领取可用次数")}<Input name="calls" type="number" min={1} max={1000} defaultValue={3} required/></label><label>{tr("截止时间（可选）")}<Input name="expiresAt" type="datetime-local"/></label></div>
          <label key={group.id}>{tr("站长专用试用令牌")}<Input type="password" name="token" dir="ltr" required maxLength={4096} placeholder={tr("仅授权上述分组和型号，请设置消费上限")} autoComplete="new-password"/></label>
          <p className="owner-offer-note">{tr("试用目标")} <code dir="ltr">{provider.access}</code><br/>{tr("本站使用站长提供的限额令牌调用该站点。上游令牌加密托管，不向领取用户公开，额度耗尽后停止试用。")}</p>
        </>}
        {kind==="voucher"&&<label htmlFor="offer-vouchers"><span className="flex flex-wrap items-baseline justify-between gap-1">{tr("兑换卡密，每行一份")}
          <output className="owner-code-count" data-valid={cardCount===total&&total>0}>{formatCount(cardCount)} / {formatCount(total)}</output></span>
          <textarea rows={4} id="offer-vouchers" name="cards" dir="ltr" required maxLength={18200} spellCheck={false} autoComplete="off" placeholder={tr("填写可独立兑换的卡密，不能使用 API Key")}
            onChange={event=>countCards(event.target.value.split(/\r?\n/).filter(line=>line.trim()).length)}/>
          <small>{tr("每行卡密会独立发放给一位领取者，平台不会把卡密内容公开。")}</small>
        </label>}
        <p className="owner-offer-note">{tr("福利仅限登录用户领取，审核通过后上架。领取频率由你设置，站长不能领取自己的活动。")}</p>
        <footer><label className="member-check"><input type="checkbox" name="consent" required/>{tr("我确认有权提供这些资源，授权平台加密托管并按上述范围发放。")}</label>
          <Button type="submit" disabled={busy||kind==="trial"&&!group}>{tr("提交审核")}</Button></footer>
        </fieldset>
      </form>
    </MemberBlock>}
    {!creating&&<MemberBlock title={tr("发布记录")+" · "+formatCount(filtered.length)} action={<div className="owner-form-actions">
      {!!data.offers.length&&<NativeSelect aria-label={tr("状态")} value={status} onChange={event=>navigate({status:event.target.value})}>
        <option value="">{tr("全部状态")}</option>
        {(["pending","approved","rejected","revoked"] as const).map(stage=><option key={stage} value={stage}>{tr(stageNames[stage])}</option>)}
      </NativeSelect>}
      <Button type="button" disabled={busy} onClick={()=>navigate({new:"1"})}><Plus/>{tr("新建活动")}</Button>
    </div>}>
      {!data.offers.length?<OwnerEmpty>{tr("未找到发布记录")}</OwnerEmpty>:!visible.length?<OwnerEmpty action={<Button type="button" variant="outline" onClick={()=>navigate({status:""})}>{tr("清空筛选")}</Button>}>{tr("未找到发布记录")}</OwnerEmpty>:<div className="publisher-history-wrap"><Table className="publisher-history"><TableHeader><TableRow>
        {["活动","状态","剩余名额","领取频率","发布时间","操作"].map(label=><TableHead key={label}>{tr(label)}</TableHead>)}
      </TableRow></TableHeader><TableBody>{visible.map(o=><TableRow key={o.id} id={"offer-"+o.id}>
        <TableCell className="max-w-72 whitespace-normal"><bdi><b>{o.title}</b></bdi><span className="mt-1 block text-xs text-muted-foreground"><bdi>{byId(o.service)?.name??o.service}</bdi> · {tr(offerTypes[o.kind])}{o.amount?" · "+money(o.amount):""}</span>{o.note&&<p className="mt-1 text-xs text-muted-foreground">{o.stage==="revoked"?tr(o.note):o.note}</p>}</TableCell>
        <TableCell><span className={"offer-stage "+o.stage}>{tr(stageNames[o.stage])}</span></TableCell>
        <TableCell data-label={tr("剩余名额")}><bdi className="tabular-nums">{formatCount(o.remaining)} / {formatCount(o.total)}</bdi></TableCell>
        <TableCell>{o.claimPolicy==="monthly"?tr("每月一次"):tr("每人一次")}</TableCell>
        <TableCell><time dateTime={new Date(o.createdAt).toISOString()}>{timestamp(o.createdAt)}</time></TableCell>
        <TableCell>{(o.stage==="pending"||o.stage==="approved")&&<Button size="sm" disabled={busy} variant="outline" onClick={async()=>{
          if(await confirmAction(tr("确认撤回「{{title}}」？",{title:o.title})))void send("account/withdraw",{id:o.id},tr("已撤回活动"))
        }}>{tr("撤回")}</Button>}</TableCell>
      </TableRow>)}</TableBody></Table></div>}
      {pager}
      {visible.some(o=>o.stage==="pending"||o.stage==="approved")&&<p className="owner-history-note">{tr("撤回活动后停止新的领取和试用。已领取的卡密仍可由领取人查看。")}</p>}
    </MemberBlock>}
  </div>
}
type OfferAction={offer:Offer,refresh:()=>void}
function TrialTerms({offer:o}:{offer:Offer}){
  if(o.kind!=="trial"||!o.calls)return null
  return <p className="text-sm text-muted-foreground">{tr("每次领取可用次数")} {formatCount(o.calls)}
    {o.expiresAt&&<> · {tr("到期时间")} <time dateTime={new Date(o.expiresAt).toISOString()}>{timestamp(o.expiresAt)}</time></>}
  </p>
}

function TrialParticipation({offer:o,refresh}:OfferAction){
  const {busy,send}=useMemberAction()
  const [active,open]=useState(false)
  const [response,show]=useState("")
  const [remaining,setRemaining]=useState(o.callsLeft)
  const [claimId,setClaimId]=useState(o.claimId)
  const [claimed,setClaimed]=useState(false)
  const [now,tick]=useState(Date.now)
  useEffect(()=>setRemaining(o.callsLeft),[o.callsLeft])
  useEffect(()=>{
    if(!o.expiresAt||now>=o.expiresAt)return
    const timer=setTimeout(()=>tick(Date.now()),Math.max(1,Math.min(o.expiresAt-Date.now(),2147483647)))
    return ()=>clearTimeout(timer)
  },[o.expiresAt,now])
  const used=o.used||claimed,claimable=!claimed&&(o.claimable??!used)
  const ended=o.stage!=="approved"||!!o.expiresAt&&now>=o.expiresAt
  const exhausted=o.calls?remaining===0:used
  return <div className="participation grid min-w-0 gap-3">
    {response&&<div className="trial-answer" aria-live="polite"><b>{tr("模型回复")}</b><p>{response}</p></div>}
    {ended?<p>{tr("试用已截止")}</p>:o.calls&&claimable?
      <Button className="w-fit max-w-full" disabled={busy} onClick={async()=>{
        const result=await send<{callsLeft:number}>("account/redeem",{id:o.id},tr("领取成功"))
        if(result){setClaimId(undefined);setRemaining(result.callsLeft);setClaimed(true);open(true);refresh()}
      }}>{tr("领取试用")}</Button>:exhausted?<p>{o.calls?tr("试用次数已用完"):tr("已试用")}</p>:<>
      {remaining!==undefined&&<p>{tr("剩余次数")} {formatCount(remaining)} / {formatCount(o.calls!)}</p>}
      {active?<form className="member-form" autoComplete="off" onSubmit={async e=>{
        e.preventDefault()
        const fields=new FormData(e.currentTarget)
        const input=e.currentTarget.elements.namedItem("prompt") as HTMLTextAreaElement
        input.value=""
        const result=await send<{text:string,callsLeft?:number}>("account/trial",{id:o.id,claimId,prompt:stringField(fields,"prompt"),confirmed:fields.has("confirmed")},tr("已完成试用"))
        if(result){show(result.text);setRemaining(result.callsLeft);setClaimed(true);open(false);refresh()}
      }}>
        <label>{tr("试用消息")}<textarea name="prompt" placeholder={tr("输入一条简短的消息，不要包含密钥或隐私内容")} maxLength={600} required rows={3}/></label>
        <label className="member-check"><input type="checkbox" name="confirmed" required/>{tr("我同意将这条消息发送给服务商。每次成功调用消耗一次试用次数。")}</label>
        <footer className="flex-wrap"><Button type="button" variant="outline" disabled={busy} onClick={()=>open(false)}>{tr("取消")}</Button><Button type="submit" disabled={busy}>{busy?tr("正在请求…"):tr("发送消息")}</Button></footer>
      </form>:<div className="flex min-w-0 flex-wrap items-center gap-2">
        <Button disabled={busy} onClick={()=>open(true)}>{response?tr("再次试用"):tr("在线试用")}</Button>
      </div>}
    </>}
  </div>
}

function Participation({offer:o,refresh}:OfferAction){
  const {account}=useCommunity()
  const {busy,send}=useMemberAction()
  const [code,showCode]=useState("")
  const [redeemed,setRedeemed]=useState(false)
  const used=o.used||redeemed
  const claimable=!redeemed&&(o.claimable??!used)
  if(!account?.member)return <Link to={authPath()} className="read-link">{tr("登录后参与")}<ArrowRight size={14}/></Link>
  if(account.owned.includes(o.service))return isPageHidden("account/publish",settings.branding.hiddenPages)?null:<Link className="read-link" to="account/publish">{tr("管理活动")}<ArrowRight size={14}/></Link>
  if(o.kind==="trial")return <TrialParticipation offer={o} refresh={refresh}/>
  const balance=o.kind==="credit"&&!o.delivery
  return <div className="participation">
    {used&&!claimable?balance?isPageHidden("account/wallet",settings.branding.hiddenPages)?null:<Link className="read-link" to="account/wallet">{tr("已到账，查看余额")}<ArrowRight size={14}/></Link>:code?
      <div className="voucher-code"><code dir="ltr">{code}</code><CopyButton text={code} compact label={tr("复制卡密")}/><Button size="sm" variant="ghost" onClick={()=>showCode("")}>{tr("隐藏")}</Button></div>:
      <Button variant="outline" disabled={busy} onClick={async()=>{
        const result=await send<{code:string}>("account/voucher",{id:o.id,claimId:o.claimId},"",false)
        if(result)showCode(result.code)
      }}>{tr("查看卡密")}</Button>:<Button disabled={busy} onClick={async()=>{
        const result=await send("account/redeem",{id:o.id},tr("领取成功"))
        if(result){setRedeemed(true);refresh()}
      }}>{balance?tr("领取 ")+money(o.amount!):tr("领取卡密")}</Button>}
  </div>
}
export function Redemptions({data}:{data:AccountData}){
  const {params,navigate,paginate}=useOwnerList()
  const kind=["trial","voucher"].find(value=>value===params.get("kind"))??""
  const rows=data.usage.filter(o=>!kind||o.kind===kind||kind==="voucher"&&o.kind==="credit")
  const {visible,pager}=paginate(rows)
  return <section className="member-panel owner-workspace owner-redemptions" aria-label={tr("已领取福利")}>
    <div className="owner-redemption-toolbar">
      <NativeSelect aria-label={tr("福利分类")} value={kind} onChange={event=>navigate({kind:event.target.value})}>
        <option value="">{tr("全部福利")}</option>
        <option value="voucher">{tr("额度卡密")}</option>
        <option value="trial">{tr("在线试用")}</option>
      </NativeSelect>
      <span role="status">{tr("共 {{count}} 条记录",{count:formatCount(rows.length)})}</span>
      <Link className="read-link" to="offers">{tr("浏览更多")}<ArrowRight size={14}/></Link>
    </div>
    {!visible.length&&<OwnerEmpty action={kind&&<Button type="button" variant="outline" onClick={()=>navigate({kind:""})}>{tr("清空筛选")}</Button>}>{tr("暂无领取记录")}</OwnerEmpty>}
    <div className="redemption-list">{visible.map(o=>{
      const p=byId(o.service)
      return <article className="redemption-row" key={o.claimId??o.id}>
        <div className="redemption-summary">{p&&<SiteMark p={p} size={36}/>}<div><h3 dir="auto">{o.title}</h3><p>{p?<Link newTab to={"site/"+p.id}><bdi>{p.name}</bdi><ExternalLink size={12}/></Link>:o.service}<span>{tr(offerTypes[o.kind])}</span>{!!o.amount&&<strong>{money(o.amount)}</strong>}</p></div>
          {o.claimedAt&&<time dateTime={new Date(o.claimedAt).toISOString()}><CalendarDays size={13}/>{timestamp(o.claimedAt)}</time>}
        </div>
        <div className="owner-usage"><p className="redemption-description" dir="auto">{o.details}</p><TrialTerms offer={o}/></div>
        <Participation key={data.member?.id} offer={{...o,claimable:false}} refresh={()=>{}}/>
      </article>
    })}</div>
    {pager}
  </section>
}
export function OfferList({service,onAvailable}:{service?:string,onAvailable?:(state:{service:string,count:number})=>void}){
  const [revision,reload]=useState(0)
  const [kind,filter]=useState("")
  const {account}=useCommunity()
  const {item,error}=useResource<Offer[]>("offers"+(service?"?service="+service:""),revision+"-"+(account?.member?.id??"guest"))
  const count=item?.filter(offer=>offer.claimable&&!account?.owned.includes(offer.service)).length??0
  useEffect(()=>{if(service&&onAvailable)onAvailable({service,count})},[service,onAvailable,count])
  if(service&&!item?.length&&!error)return null
  const list=item?.filter(o=>!kind||o.kind===kind||kind==="voucher"&&o.kind==="credit")
  return <section id={service?"station-benefits":undefined} tabIndex={service?-1:undefined} className={service?"station-offers":"wrap page offers-page"}>
    {service?<header className="station-heading"><h2>{tr("站长福利")}</h2><Link className="read-link" to="offers">{tr("全部福利")}<ArrowRight size={14}/></Link>
        <Link newTab className="read-link" to="offer-rules">{tr("福利条款")}<ArrowRight size={14}/></Link></header>:
        <><div className="simple-head"><div><h1>{tr("免费羊毛")}</h1><p>{tr("认证站长提供，登录后按活动规则领取。卡密用于对应站点兑换，在线试用直接调用该站点。")}</p>
          <Link newTab className="read-link" to="offer-rules">{tr("福利条款")}<ArrowRight size={14}/></Link></div>
        {!isPageHidden("account/benefits",settings.branding.hiddenPages)&&<Link className="read-link" to="account/benefits"><Gift size={16}/>{tr("领取记录")}</Link>}</div>
      <nav className="lab-tabs" aria-label={tr("福利分类")}>{Object.entries({"":tr("全部福利"),voucher:tr("额度卡密"),trial:tr("在线试用")}).map(([k,name])=>
        <button key={k} aria-current={k===kind?"page":undefined} onClick={()=>filter(k)}>{tr(name)}</button>)}</nav></>}
    {error&&<p className="member-error" role="alert">{error}</p>}
    {!item&&!error&&<p>{tr("正在获取可领取福利…")}</p>}
    {list&&!list.length&&<div className="benefits-empty"><Gift size={32}/><h2>{tr("暂无可领取的福利")}</h2>
      <p>{tr("新活动审核通过后会在此显示，也可在服务商详情中查看。")}</p>{!isPageHidden("account/publish",settings.branding.hiddenPages)&&<Link className="read-link" to="account/publish">{tr("我是站长，发布福利")}<ArrowRight size={15}/></Link>}</div>}
    <div className="offer-grid">{list?.map(o=>{
      const p=byId(o.service)
      const Icon=o.kind==="trial"?MessagesSquare:Ticket
      return <article key={o.id} className="offer-card">
        <header className="flex-wrap"><Link to={"site/"+o.service}>{p&&<SiteMark p={p} size={34}/>}<bdi>{p?.name??o.service}</bdi></Link><span><Icon size={15}/>{tr(offerTypes[o.kind])}</span></header>
        <h3>{o.title}</h3><p>{o.details}</p>
        <small>{o.model&&(models.find(m=>m.id===o.model)?.name??o.model)+" · "}{o.amount&&money(o.amount)+" · "}{tr("剩余 {{remaining}} / {{total}} 份",{remaining:formatCount(o.remaining),total:formatCount(o.total)})}</small>
        <TrialTerms offer={o}/>
        <p className="offer-eligibility"><CalendarDays size={13}/>{o.claimPolicy==="monthly"?tr("每月一次（北京时间）"):tr("每人一次")} · {tr("需登录领取")}</p>
        <Participation key={account?.member?.id} offer={o} refresh={()=>reload(n=>n+1)}/>
      </article>
    })}</div>
  </section>
}

export function StationOfferLink({count}:{count:number}){
  if(!count)return null
  return <Button variant="outline" className="station-benefit-link" aria-controls="station-benefits" onClick={()=>{
    const section=document.getElementById("station-benefits")
    section?.focus({preventScroll:true})
    section?.scrollIntoView({block:"start"})
  }}>
    <Gift size={15}/>{tr("领取福利")}<span>{formatCount(count)}</span><ArrowRight size={14}/>
  </Button>
}
