import {tr} from "./i18n"
import {useEffect,useState} from "react"
import {ArrowRight,Gift,Ticket,MessagesSquare,Coins} from "lucide-react"
import {byId,formatCount,models} from "./data"
import {Link} from "./state"
import {money,offerTypes,stageNames,type AccountData,type Offer} from "./community"
import {useCommunity,authPath} from "./community-context"
import {ClaimFirst,useOwnedTarget} from "./merchant"
import {EmptyList,MemberBlock,stringField,useMemberAction} from "./member-forms"
import {SiteMark} from "./visuals"
import {useResource} from "./verify"
import {timestamp} from "./api"
import {Button} from "./ui/button"
import {NativeSelect} from "./ui/native-select"
import {Input} from "./ui/input"
import {CopyButton} from "./shared"

export function OfferPublisher({data}:{data:AccountData}){
  const {picker,target,provider,group}=useOwnedTarget(data)
  const {busy,send,fail}=useMemberAction()
  const [kind,choose]=useState<Offer["kind"]>("trial")
  const [total,quantity]=useState(3)
  const [amount,value]=useState(1)
  if(!provider)return <ClaimFirst/>
  return <>
    <MemberBlock title={tr("发布用户福利")} note={tr("平台审核通过后才会上架。每个账号限领一次，站长不能领取自己的福利。")}>
      <form className="member-form" autoComplete="off" onSubmit={async e=>{
        e.preventDefault()
        const form=e.currentTarget,fields=new FormData(form)
        const cards=kind==="voucher"||kind==="credit"?stringField(fields,"cards").split(/\r?\n/).map(v=>v.trim()).filter(Boolean):undefined
        if(cards&&cards.length!==total){fail(tr("卡密数量需要与名额一致。"));return}
        const info={kind,service:provider.id,title:stringField(fields,"title"),details:stringField(fields,"details"),total,consent:fields.has("consent")}
        const extra=kind==="credit"?{amount:Math.round(amount*100),cards}:kind==="voucher"?{cards}:{group:stringField(fields,"group"),model:stringField(fields,"model"),token:stringField(fields,"token"),calls:Number(fields.get("calls")||1),expiresAt:fields.get("expiresAt")?new Date(String(fields.get("expiresAt"))).getTime():undefined}
        for(const key of ["cards","token"]){
          fields.delete(key)
          const input=form.elements.namedItem(key) as HTMLInputElement|null
          if(input)input.value=""
        }
        if(await send("account/offers",{...info,...extra},tr("已提交，请等待平台审核"))){form.reset();quantity(3);value(1)}
      }}>
        <Link className="read-link" to="offer-rules">{tr("福利条款")}<ArrowRight size={14}/></Link>
        <div className="panel-pair">{picker}
          <label>{tr("福利类型")}<NativeSelect value={kind} name="kind" onChange={e=>choose(e.target.value as Offer["kind"])}>
            {Object.entries(offerTypes).map(([k,name])=><option key={k} value={k}>{tr(name)}</option>)}
          </NativeSelect></label>
        </div>
        <label>{tr("活动标题")}<Input name="title" required maxLength={60} placeholder={tr("说明可领取的内容")}/></label>
        <label>{tr("使用说明")}<textarea name="details" required maxLength={280} rows={3} placeholder={tr("描述使用条件、适用范围和兑换方式，切勿填写令牌或卡密。")}/></label>
        <div className="panel-pair">
          <label>{tr("领取名额")}<Input name="total" type="number" required min={1} max={100} value={total||""} onChange={e=>quantity(Number(e.target.value))}/></label>
          {kind==="credit"&&<label>{tr("每张卡密额度（元）")}<Input name="amount" type="number" min={.01} step=".01" max={100} required value={amount||""} onChange={e=>value(Number(e.target.value))}/></label>}
        </div>
        {kind==="trial"&&!group&&<p>{tr("该站点暂无可试用的分组，可改为发放卡密。")}</p>}
        {kind==="trial"&&group&&<>{target}<p>{tr("试用目标")} <code>{provider.access}</code></p>
          <p>{tr("每位用户领取独立令牌，可按次数使用，令牌由平台加密保存。")}</p>
          <label>{tr("站长专用试用令牌")}<Input type="password" name="token" required maxLength={4096} placeholder={tr("仅授权上述分组和型号，请设置消费上限")} autoComplete="new-password"/></label>
          <div className="panel-pair"><label>{tr("每个令牌可调用次数")}<Input name="calls" type="number" min={1} max={1000} defaultValue={3} required/></label><label>{tr("截止时间（可选）")}<Input name="expiresAt" type="datetime-local"/></label></div>
        </>}
        {(kind==="voucher"||kind==="credit")&&<label>{tr("兑换卡密，每行一份")}<textarea rows={5} name="cards" required maxLength={18200} spellCheck={false} autoComplete="off" placeholder={tr("填写可独立兑换的卡密，不能使用 API Key")}/></label>}
        {kind==="credit"&&<p className="note-text">{tr("每行卡密会独立发放给一位领取者，平台不会把卡密内容公开。")}</p>}
        <label className="member-check"><input type="checkbox" name="consent" required/>{tr("我确认有权提供这些资源，授权平台加密托管并按上述范围发放。")}</label>
        <footer><Button type="submit" disabled={busy||kind==="trial"&&!group}>{tr("提交审核")}</Button></footer>
      </form>
    </MemberBlock>
    <MemberBlock title={tr("发布记录")} note={tr("撤回活动后停止新的领取和试用。已领取的卡密仍可由领取人查看。")}>
      {!data.offers.length&&<EmptyList>{tr("暂无发布记录")}</EmptyList>}
      {data.offers.map(o=><div key={o.id} id={"offer-"+o.id} className="member-item">
        <header><b>{o.title}</b><span>{byId(o.service)?.name} · {tr(offerTypes[o.kind])}</span><span>{tr(stageNames[o.stage])}</span><time>{timestamp(o.createdAt)}</time>
        {(o.stage==="pending"||o.stage==="approved")&&<Button disabled={busy} variant="outline" onClick={()=>{
          if(confirm(tr("确认撤回「")+o.title+"」？"))void send("account/withdraw",{id:o.id},tr("已撤回活动"))
        }}>{tr("撤回")}</Button>}</header>
        <p>{tr("剩余 {{remaining}} / {{total}} 份",{remaining:formatCount(o.remaining),total:formatCount(o.total)})}{o.note&&" · "+o.note}</p>
        <TrialTerms offer={o}/>
      </div>)}
    </MemberBlock>
  </>
}
type OfferAction={offer:Offer,refresh:()=>void}
function TrialTerms({offer:o}:{offer:Offer}){
  if(o.kind!=="trial"||!o.calls)return null
  return <p className="text-sm text-muted-foreground">{tr("每个令牌可调用次数")} {formatCount(o.calls)}
    {o.expiresAt&&<> · {tr("到期时间")} <time dateTime={new Date(o.expiresAt).toISOString()}>{timestamp(o.expiresAt)}</time></>}
  </p>
}

function TrialParticipation({offer:o,refresh}:OfferAction){
  const {busy,send}=useMemberAction()
  const [active,open]=useState(false)
  const [response,show]=useState("")
  const [remaining,setRemaining]=useState(o.callsLeft)
  const [token,showToken]=useState("")
  const [claimed,setClaimed]=useState(false)
  const [now,tick]=useState(Date.now)
  useEffect(()=>setRemaining(o.callsLeft),[o.callsLeft])
  useEffect(()=>{
    if(!o.expiresAt||now>=o.expiresAt)return
    const timer=setTimeout(()=>tick(Date.now()),Math.max(1,Math.min(o.expiresAt-Date.now(),2147483647)))
    return ()=>clearTimeout(timer)
  },[o.expiresAt,now])
  const used=o.used||claimed
  const ended=o.stage!=="approved"||!!o.expiresAt&&now>=o.expiresAt
  const exhausted=o.calls?remaining===0:used
  return <div className="participation grid min-w-0 gap-3">
    {response&&<div className="trial-answer" aria-live="polite"><b>{tr("模型回复")}</b><p>{response}</p></div>}
    {ended?<p>{tr("试用已截止")}</p>:exhausted?<p>{o.calls?tr("试用次数已用完"):tr("已试用")}</p>:o.calls&&!used?
      <Button className="w-fit max-w-full" disabled={busy} onClick={async()=>{
        const result=await send<{callsLeft:number}>("account/redeem",{id:o.id},tr("已领取试用令牌"))
        if(result){setRemaining(result.callsLeft);setClaimed(true);refresh()}
      }}>{tr("领取试用令牌")}</Button>:<>
      {remaining!==undefined&&<p>{tr("剩余次数")} {formatCount(remaining)} / {formatCount(o.calls!)}</p>}
      {active?<form className="member-form" autoComplete="off" onSubmit={async e=>{
        e.preventDefault()
        const fields=new FormData(e.currentTarget)
        const input=e.currentTarget.elements.namedItem("prompt") as HTMLTextAreaElement
        input.value=""
        const result=await send<{text:string,callsLeft?:number}>("account/trial",{id:o.id,prompt:stringField(fields,"prompt"),confirmed:fields.has("confirmed")},tr("已完成试用"))
        if(result){show(result.text);setRemaining(result.callsLeft);setClaimed(true);open(false);refresh()}
      }}>
        <label>{tr("试用消息")}<textarea name="prompt" placeholder={tr("输入一条简短的消息，不要包含密钥或隐私内容")} maxLength={600} required rows={3}/></label>
        <label className="member-check"><input type="checkbox" name="confirmed" required/>{tr("我同意将这条消息发送给服务商。每次成功调用消耗一次试用次数。")}</label>
        <footer className="flex-wrap"><Button type="button" variant="outline" disabled={busy} onClick={()=>open(false)}>{tr("取消")}</Button><Button type="submit" disabled={busy}>{busy?tr("正在请求…"):tr("发送消息")}</Button></footer>
      </form>:<div className="flex min-w-0 flex-wrap items-center gap-2">
        <Button disabled={busy} onClick={()=>{showToken("");open(true)}}>{response?tr("再次试用"):tr("在线试用")}</Button>
        {o.calls&&<Button variant="outline" className="h-auto min-h-8 max-w-full whitespace-normal" aria-expanded={!!token} disabled={busy} onClick={async()=>{
          if(token){showToken("");return}
          const result=await send<{token:string,callsLeft:number}>("account/trial-token",{id:o.id},"",false)
          if(result){showToken(result.token);setRemaining(result.callsLeft)}
        }}>{token?tr("隐藏令牌"):tr("查看试用令牌")}</Button>}
        {token&&<div className="voucher-code min-w-0 basis-full">
          <code dir="ltr">{token}</code><CopyButton text={token} compact label={tr("复制令牌")}/>
          <p className="basis-full">{tr("此令牌仅用于本站试用接口，与在线试用共用次数。")}</p>
          <code dir="ltr">POST /api/v1/trial</code>
        </div>}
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
  if(!account?.member)return <Link to={authPath()} className="read-link">{tr("登录后参与")}<ArrowRight size={14}/></Link>
  if(account.owned.includes(o.service))return <Link className="read-link" to="account/publish">{tr("管理活动")}<ArrowRight size={14}/></Link>
  if(o.kind==="trial")return <TrialParticipation offer={o} refresh={refresh}/>
  const balance=o.kind==="credit"&&!o.delivery
  return <div className="participation">
    {used?balance?<Link className="read-link" to="account/wallet">{tr("已到账，查看余额")}<ArrowRight size={14}/></Link>:code?
      <div className="voucher-code"><code dir="ltr">{code}</code><CopyButton text={code} compact label={tr("复制卡密")}/><Button size="sm" variant="ghost" onClick={()=>showCode("")}>{tr("隐藏")}</Button></div>:
      <Button variant="outline" disabled={busy} onClick={async()=>{
        const result=await send<{code:string}>("account/voucher",{id:o.id},"",false)
        if(result)showCode(result.code)
      }}>{tr("查看卡密")}</Button>:<Button disabled={busy} onClick={async()=>{
        const result=await send("account/redeem",{id:o.id},tr("领取成功"))
        if(result){setRedeemed(true);refresh()}
      }}>{balance?tr("领取 ")+money(o.amount!):tr("领取卡密")}</Button>}
  </div>
}
export function Redemptions({data}:{data:AccountData}){
  return <MemberBlock title={tr("我的福利")} action={<Link className="read-link" to="offers">{tr("浏览更多")}<ArrowRight size={14}/></Link>}>
    {!data.usage.length&&<EmptyList>{tr("暂无领取记录")}</EmptyList>}
    {data.usage.map(o=><div className="member-item" key={o.id}>
      <header><b>{o.title}</b><span>{byId(o.service)?.name} · {tr(offerTypes[o.kind])}</span></header>
      <p>{o.details}</p><TrialTerms offer={o}/><Participation key={data.member?.id} offer={o} refresh={()=>{}}/>
    </div>)}
  </MemberBlock>
}
export function OfferList({service}:{service?:string}){
  const [revision,reload]=useState(0)
  const [kind,filter]=useState("")
  const {account}=useCommunity()
  const {item,error}=useResource<Offer[]>("offers"+(service?"?service="+service:""),revision+"-"+(account?.member?.id??"guest"))
  if(service&&!item?.length&&!error)return null
  const list=item?.filter(o=>!kind||o.kind===kind)
  return <section className={service?"station-offers":"wrap page offers-page"}>
    {service?<header className="station-heading"><h2>{tr("站长福利")}</h2><Link className="read-link" to="offers">{tr("全部福利")}<ArrowRight size={14}/></Link>
        <Link className="read-link" to="offer-rules">{tr("福利条款")}<ArrowRight size={14}/></Link></header>:
        <><div className="simple-head"><div><h1>{tr("免费福利")}</h1><p>{tr("认证站长提供，平台审核后开放。每人每项限领一次。")}</p>
          <Link className="read-link" to="offer-rules">{tr("福利条款")}<ArrowRight size={14}/></Link></div>
        <Link className="read-link" to="account/benefits"><Gift size={16}/>{tr("领取记录")}</Link></div>
      <nav className="lab-tabs" aria-label={tr("福利分类")}>{Object.entries({"":tr("全部福利"),...offerTypes}).map(([k,name])=>
        <button key={k} aria-current={k===kind?"page":undefined} onClick={()=>filter(k)}>{tr(name)}</button>)}</nav></>}
    {error&&<p className="member-error" role="alert">{error}</p>}
    {!item&&!error&&<p>{tr("正在获取可领取福利…")}</p>}
    {list&&!list.length&&<div className="benefits-empty"><Gift size={32}/><h2>{tr("暂无可领取的福利")}</h2>
      <p>{tr("新活动审核通过后会在此显示，也可在服务商详情中查看。")}</p><Link className="read-link" to="account/publish">{tr("我是站长，发布福利")}<ArrowRight size={15}/></Link></div>}
    <div className="offer-grid">{list?.map(o=>{
      const p=byId(o.service)
      const Icon=o.kind==="voucher"?Ticket:o.kind==="trial"?MessagesSquare:Coins
      return <article key={o.id} className="offer-card">
        <header className="flex-wrap"><Link to={"site/"+o.service}>{p&&<SiteMark p={p} size={23}/>}{p?.name??o.service}</Link><span><Icon size={15}/>{tr(offerTypes[o.kind])}</span></header>
        <h3>{o.title}</h3><p>{o.details}</p>
        <small>{o.model&&(models.find(m=>m.id===o.model)?.name??o.model)+" · "}{o.amount&&money(o.amount)+" · "}{tr("剩余 {{remaining}} / {{total}} 份",{remaining:formatCount(o.remaining),total:formatCount(o.total)})}</small>
        <TrialTerms offer={o}/>
        <Participation key={account?.member?.id} offer={o} refresh={()=>reload(n=>n+1)}/>
      </article>
    })}</div>
  </section>
}
