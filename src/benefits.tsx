import {tr} from "./i18n"
import {useState} from "react"
import {ArrowRight,Gift,Ticket,MessagesSquare,Coins} from "lucide-react"
import {byId,models} from "./data"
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
  const {alert,busy,send,fail}=useMemberAction()
  const [kind,choose]=useState<Offer["kind"]>("trial")
  const [total,quantity]=useState(3)
  const [amount,value]=useState(1)
  if(!provider)return <ClaimFirst/>
  const reserved=Math.round(amount*100)*total
  return <>
    <MemberBlock title={tr("发布用户福利")} note={tr("平台审核通过后才会上架。每个账号限领一次，站长不能领取自己的福利。")}>
      <form className="member-form" autoComplete="off" onSubmit={async e=>{
        e.preventDefault()
        const form=e.currentTarget,fields=new FormData(form)
        const cards=kind==="voucher"?stringField(fields,"cards").split(/\r?\n/).map(v=>v.trim()).filter(Boolean):undefined
        if(cards&&cards.length!==total){fail(tr("卡密数量需要与名额一致。"));return}
        const info={kind,service:provider.id,title:stringField(fields,"title"),details:stringField(fields,"details"),total,consent:fields.has("consent")}
        const extra=kind==="credit"?{amount:Math.round(amount*100)}:kind==="voucher"?{cards}:{group:stringField(fields,"group"),model:stringField(fields,"model"),token:stringField(fields,"token")}
        for(const key of ["cards","token"]){
          fields.delete(key)
          const input=form.elements.namedItem(key) as HTMLInputElement|null
          if(input)input.value=""
        }
        if(await send("account/offers",{...info,...extra},tr("已提交，请等待平台审核"))){form.reset();quantity(3);value(1)}
      }}>
        <div className="panel-pair">{picker}
          <label>{tr("福利类型")}<NativeSelect value={kind} name="kind" onChange={e=>choose(e.target.value as Offer["kind"])}>
            {Object.entries(offerTypes).map(([k,name])=><option key={k} value={k}>{name}</option>)}
          </NativeSelect></label>
        </div>
        <label>{tr("活动标题")}<Input name="title" required maxLength={60} placeholder={tr("说明可领取的内容")}/></label>
        <label>{tr("使用说明")}<textarea name="details" required maxLength={280} rows={3} placeholder={tr("描述使用条件、适用范围和兑换方式，切勿填写令牌或卡密。")}/></label>
        <div className="panel-pair">
          <label>{tr("领取名额")}<Input name="total" type="number" required min={1} max={100} value={total||""} onChange={e=>quantity(Number(e.target.value))}/></label>
          {kind==="credit"&&<label>{tr("每份平台余额（元）")}<Input name="amount" type="number" min={.01} step=".01" max={100} required value={amount||""} onChange={e=>value(Number(e.target.value))}/></label>}
        </div>
        {kind==="trial"&&!group&&<p>{tr("该站点暂无可试用的接入分组，可选择卡密或余额福利。")}</p>}
        {kind==="trial"&&group&&<>{target}<p>{tr("试用目标")} <code>{provider.access}</code>{tr("。每位用户可在线发送一次短请求，令牌不会提供给领取者。")}</p>
          <label>{tr("站长专用试用令牌")}<Input type="password" name="token" required maxLength={4096} placeholder={tr("仅授权上述分组和型号，请设置消费上限")} autoComplete="new-password"/></label>
        </>}
        {kind==="voucher"&&<label>{tr("兑换卡密，每行一份")}<textarea rows={5} name="cards" required maxLength={18200} spellCheck={false} autoComplete="off" placeholder={tr("填写可独立兑换的卡密，不能使用 API Key")}/></label>}
        {kind==="credit"&&<p className="note-text">{tr("可用余额")} {money(data.member!.credit)}{tr("，本次将预留")} {money(reserved)}{tr("。驳回或撤销后，未领取部分原路退回。")}</p>}
        <label className="member-check"><input type="checkbox" name="consent" required/>{kind==="credit"?tr("我同意预留本次活动额度，并将已领取部分划入领取人余额。"):tr("我确认有权提供这些资源，授权平台加密托管并按上述范围发放。")}</label>
        {alert}
        <footer>{kind==="credit"&&reserved>data.member!.credit&&<Link className="read-link" to="account/wallet">{tr("余额不足，前往充值")}</Link>}
          <Button type="submit" disabled={busy||kind==="trial"&&!group||kind==="credit"&&reserved>data.member!.credit}>{tr("提交审核")}</Button></footer>
      </form>
    </MemberBlock>
    <MemberBlock title={tr("发布记录")} note={tr("撤回活动后停止新的领取和试用。已领取的卡密仍可由领取人查看。")}>
      {!data.offers.length&&<EmptyList>{tr("暂无发布记录")}</EmptyList>}
      {data.offers.map(o=><div key={o.id} id={"offer-"+o.id} className="member-item">
        <header><b>{o.title}</b><span>{byId(o.service)?.name} · {offerTypes[o.kind]}</span><span>{stageNames[o.stage]}</span><time>{timestamp(o.createdAt)}</time>
        {(o.stage==="pending"||o.stage==="approved")&&<Button disabled={busy} variant="outline" onClick={()=>{
          if(confirm(tr("确认撤回「")+o.title+"」？"))void send("account/withdraw",{id:o.id},tr("已撤回活动"))
        }}>{tr("撤回")}</Button>}</header>
        <p>{tr("剩余")} {o.remaining} / {o.total} {tr("份")}{o.note&&" · "+o.note}</p>
      </div>)}
    </MemberBlock>
  </>
}
function Participation({offer:o,refresh}:{offer:Offer,refresh:()=>void}){
  const {account}=useCommunity()
  const {alert,busy,send}=useMemberAction()
  const [active,open]=useState(false)
  const [code,showCode]=useState("")
  const [response,show]=useState("")
  const [redeemed,setRedeemed]=useState(false)
  const used=o.used||redeemed
  if(!account?.member)return <Link to={authPath()} className="read-link">{tr("登录后参与")}<ArrowRight size={14}/></Link>
  if(account.owned.includes(o.service))return <Link className="read-link" to="account/publish">{tr("管理活动")}<ArrowRight size={14}/></Link>
  if(o.kind==="trial")return <div className="participation">
    {response?<div className="trial-answer"><b>{tr("模型回复")}</b><p>{response}</p></div>:used?<span>{tr("已试用")}</span>:active?
    <form className="member-form" autoComplete="off" onSubmit={async e=>{
      e.preventDefault()
      const form=e.currentTarget,fields=new FormData(form)
      const input=form.elements.namedItem("prompt") as HTMLTextAreaElement
      input.value=""
      const result=await send<{text:string}>("account/trial",{id:o.id,prompt:stringField(fields,"prompt"),confirmed:fields.has("confirmed")},tr("已完成试用"))
      if(result){show(result.text);setRedeemed(true);open(false)}
    }}>
      <label>{tr("试用消息")}<textarea name="prompt" placeholder={tr("输入一条简短的消息，不要包含密钥或隐私内容")} maxLength={600} required rows={3}/></label>
      <label className="member-check"><input type="checkbox" name="confirmed" required/>{tr("我同意将本条消息发送给该服务商，知晓每人限试一次。")}</label>
      <footer><Button type="button" variant="outline" disabled={busy} onClick={()=>open(false)}>{tr("取消")}</Button><Button type="submit" disabled={busy}>{busy?tr("正在请求…"):tr("发送消息")}</Button></footer>
    </form>:<Button onClick={()=>open(true)}>{tr("在线试用")}</Button>}{alert}
  </div>
  return <div className="participation">
    {used?o.kind==="credit"?<Link className="read-link" to="account/wallet">{tr("已到账，查看余额")}<ArrowRight size={14}/></Link>:code?
      <div className="voucher-code"><code>{code}</code><CopyButton text={code} compact label={tr("复制卡密")}/><button onClick={()=>showCode("")}>{tr("隐藏")}</button></div>:
      <Button variant="outline" disabled={busy} onClick={async()=>{
        const result=await send<{code:string}>("account/voucher",{id:o.id},"",false)
        if(result)showCode(result.code)
      }}>{tr("查看卡密")}</Button>:<Button disabled={busy} onClick={async()=>{
        const result=await send("account/redeem",{id:o.id},tr("领取成功"))
        if(result){setRedeemed(true);refresh()}
      }}>{o.kind==="voucher"?tr("领取卡密"):tr("领取 ")+money(o.amount!)}</Button>}
    {alert}
  </div>
}
export function Redemptions({data}:{data:AccountData}){
  return <MemberBlock title={tr("我的福利")} action={<Link className="read-link" to="offers">{tr("浏览更多")}<ArrowRight size={14}/></Link>}>
    {!data.usage.length&&<EmptyList>{tr("暂无领取记录")}</EmptyList>}
    {data.usage.map(o=><div className="member-item" key={o.id}>
      <header><b>{o.title}</b><span>{byId(o.service)?.name} · {offerTypes[o.kind]}</span></header>
      <p>{o.details}</p><Participation key={data.member?.id} offer={o} refresh={()=>{}}/>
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
    {service?<header className="station-heading"><h2>{tr("站长福利")}</h2><Link className="read-link" to="offers">{tr("全部福利")}<ArrowRight size={14}/></Link></header>:
      <><div className="simple-head"><div><h1>{tr("免费福利")}</h1><p>{tr("认证站长提供，平台审核后开放。每人每项限参与一次。")}</p></div>
        <Link className="read-link" to="account/benefits"><Gift size={16}/>{tr("领取记录")}</Link></div>
      <nav className="lab-tabs" aria-label={tr("福利分类")}>{Object.entries({"":tr("全部福利"),...offerTypes}).map(([k,name])=>
        <button key={k} aria-current={k===kind?"page":undefined} onClick={()=>filter(k)}>{name}</button>)}</nav></>}
    {error&&<p className="member-error" role="alert">{error}</p>}
    {!item&&!error&&<p>{tr("正在获取可领取福利…")}</p>}
    {list&&!list.length&&<div className="benefits-empty"><Gift size={32}/><h2>{tr("暂时没有可领取的")}{kind?offerTypes[kind as Offer["kind"]]:tr("福利")}</h2>
      <p>{tr("新活动审核通过后会在此显示，也可在服务商详情中查看。")}</p><Link className="read-link" to="account/publish">{tr("我是站长，发布福利")}<ArrowRight size={15}/></Link></div>}
    <div className="offer-grid">{list?.map(o=>{
      const p=byId(o.service)
      const Icon=o.kind==="voucher"?Ticket:o.kind==="trial"?MessagesSquare:Coins
      return <article key={o.id} className="offer-card">
        <header><Link to={"site/"+o.service}>{p&&<SiteMark p={p} size={23}/>}{p?.name??o.service}</Link><span><Icon size={15}/>{offerTypes[o.kind]}</span></header>
        <h3>{o.title}</h3><p>{o.details}</p>
        <small>{o.model&&models.find(m=>m.id===o.model)?.name+" · "}{o.amount&&money(o.amount)+tr(" / 份 · ")}{tr("剩余")} {o.remaining} / {o.total} {tr("份")}</small>
        <Participation key={account?.member?.id} offer={o} refresh={()=>reload(n=>n+1)}/>
      </article>
    })}</div>
  </section>
}
