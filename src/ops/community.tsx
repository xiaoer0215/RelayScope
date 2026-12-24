import {useConfirm} from "../ui/confirm"
import {newTabProps,href,tr} from "../i18n"
import {formatBalance as money} from "./currency"
import {siteRoute} from "../public-paths"
import {useState} from "react"
import {ArrowUpRight} from "lucide-react"
import {timestamp} from "../api"
import {offerTypes,stageNames,type Offer,type Claim} from "../community"
export {Members} from "./members"
import {Button} from "../ui/button"
import {Input} from "../ui/input"
import {NativeSelect} from "../ui/native-select"
import {Block,Flag,Grid,useOps} from "./context"
import {OpsDialog} from "./dialog"
import {useReviewDialog} from "./use-location"

export function Orders(){
  const {data}=useOps()
  const [status,setStatus]=useState("")
  const orders=data.community.orders
  return <Block title={tr("充值订单")} hint={tr("以支付通知完成入账，演示订单只在演示库可用。金额单位为元。")}>
    <Grid items={orders.filter(row=>!status||row.stage===status)} terms={o=>o.id+" "+o.handle} placeholder={tr("查找订单号或账号")}
      filters={<NativeSelect aria-label={tr("状态")} value={status} onChange={e=>setStatus(e.target.value)}>
        <option value="">{tr("全部状态")}</option>{[...new Set(orders.map(o=>o.stage))].map(stage=><option key={stage} value={stage}>{stage==="pending"?tr("待支付"):tr(stageNames[stage])}</option>)}
      </NativeSelect>}
      headers={[tr("用户 / 订单号"),tr("金额"),tr("渠道"),tr("状态"),tr("创建时间"),tr("到账时间")]} render={o=><tr key={o.id}>
        <td><b>{o.handle}</b><small>{o.id}</small></td><td>{money(o.cents)}</td><td>{o.channel==="demo"?tr("模拟支付"):tr("在线支付")}</td>
        <td><Flag on={o.stage==="paid"}>{o.stage==="pending"?tr("待支付"):tr(stageNames[o.stage])}</Flag></td><td>{timestamp(o.createdAt)}</td><td>{o.paidAt?timestamp(o.paidAt):"—"}</td>
      </tr>}/>
  </Block>
}
function StatusFilter({value,change,claim=false}:{value:string,change:(val:string)=>void,claim?:boolean}){
  return <NativeSelect aria-label={tr("审核状态")} value={value} onChange={e=>change(e.target.value)}>
    <option value="">{tr("全部状态")}</option>{claim&&<option value="proof">{tr("待验证")}</option>}
    <option value="pending">{tr("待审核")}</option><option value="approved">{tr("已通过")}</option>
    <option value="rejected">{tr("未通过")}</option><option value="revoked">{tr("已撤销")}</option>
  </NativeSelect>
}
function Decision({row,dismiss}:{row:Offer|Claim,dismiss:()=>void}){
  const confirmAction=useConfirm()
  const {busy,save}=useOps()
  const [note,write]=useState("")
  const claim="applicant" in row
  const approved=row.stage==="approved"
  const send=async(allow:boolean)=>{
    if(approved&&!allow&&!await confirmAction(!claim&&(row.kind!=="credit"||row.delivery==="voucher")?tr("撤回活动后停止新的领取和试用。已领取的卡密仍可由领取人查看。"):tr("确认撤销？关联托管内容将被清除，尚未领取的额度会退回。")))return
    const ok=await save(claim?"claims":"offer-review",{id:row.id,approved:allow,note},approved?tr("已撤销"):allow?tr("已审核通过"):tr("已驳回申请"))
    if(ok)dismiss()
  }
  return <div className="ops-decision min-w-0">
    <label>{tr("处理意见")}<Input value={note} maxLength={220} onChange={e=>write(e.target.value)} placeholder={tr("反馈给申请人，请勿填写隐私信息")}/></label>
    <div className="ops-links min-w-0"><Button variant="outline" disabled={busy} onClick={()=>send(false)}>{approved?tr("撤销"):tr("驳回")}</Button>
      {!approved&&<Button disabled={busy} onClick={()=>send(true)}>{claim?tr("确认归属"):tr("审核通过并上架")}</Button>}</div>
  </div>
}
export function Claims(){
  const {data}=useOps()
  const [active,open]=useReviewDialog("claims")
  const [stage,select]=useState("")
  const claim=data.community.claims.find(row=>row.id===active)
  return <>
    <OpsDialog open={!!active} onOpenChange={value=>{if(!value)open("")}}
      title={claim?tr("站长认证")+" · "+claim.domain:tr("站长认证")}
      description={tr("核实站点与申请人关系、域名验证时间后再授权。撤销会同时终止该站点的福利和主动探测。")}>
      {!claim?<p className="ops-inline" role="status">{tr("暂无记录")}</p>:<div className="govern-form">
        <dl className="case-fields">
          <div><dt>{tr("申请人")}</dt><dd>{claim.applicant}</dd></div>
          <div><dt>{tr("归属验证")}</dt><dd>{claim.verifiedAt?tr("已于 {{time}} 通过域名验证",{time:timestamp(claim.verifiedAt)}):tr("尚未验证")}</dd></div>
          <div><dt>{tr("状态")}</dt><dd><Flag on={claim.stage==="approved"}>{tr(stageNames[claim.stage])}</Flag></dd></div>
          {claim.note&&<div><dt>{tr("处置记录")}</dt><dd>{["已过期","域名已变更，需重新验证","域名验证通过，已自动认证"].includes(claim.note)?tr(claim.note):claim.note}</dd></div>}
        </dl>
        {["pending","approved"].includes(claim.stage)&&<Decision key={claim.id} row={claim} dismiss={()=>open("")}/>}
      </div>}
    </OpsDialog>
    <Block title={tr("站长认证")} hint={tr("收录申请和站点管理权限独立。只有通过域名核验的申请可以审批。")}>
      <Grid items={data.community.claims.filter(c=>!stage||c.stage===stage)} terms={c=>c.domain+" "+c.applicant} filters={<StatusFilter value={stage} change={select} claim/>}
        headers={[tr("网站"),tr("申请人"),tr("申请时间"),tr("归属验证"),tr("状态"),tr("操作")]} render={c=><tr key={c.id}>
          <td>{c.domain}</td><td>{c.applicant}</td><td>{timestamp(c.createdAt)}</td><td>{c.verifiedAt?timestamp(c.verifiedAt):tr("待验证")}</td>
          <td><Flag on={c.stage==="approved"}>{tr(stageNames[c.stage])}</Flag></td>
          <td><button onClick={()=>open(c.id)}>{c.stage==="pending"?tr("复核"):tr("查看")}</button></td>
        </tr>}/>
    </Block>
  </>
}
export function OfferReview(){
  const {data}=useOps()
  const [active,open]=useReviewDialog("offers")
  const [stage,select]=useState("")
  const offer=data.community.offers.find(row=>row.id===active)
  const name=(id:string)=>data.services.find(p=>p.id===id)?.name??id
  const site=data.services.find(p=>p.id===offer?.service)
  return <>
    <OpsDialog open={!!active} onOpenChange={value=>{if(!value)open("")}}
      title={offer?.title??tr("福利审核")}
      description={offer?[site?.name??name(offer.service),site?.domain,tr(offerTypes[offer.kind]),tr("剩余 {{remaining}} / {{total}} 份",{remaining:offer.remaining,total:offer.total})].filter(Boolean).join(" · "):undefined}>
      {!offer?<p className="ops-inline" role="status">{tr("暂无记录")}</p>:<div className="govern-form"><div className="review-body"><p>{offer.details}</p>
      {site&&<dl><dt>{tr("网站")}</dt><dd>
        <div className="flex min-w-0 flex-wrap gap-x-4 gap-y-1 wrap-anywhere">
          <a className="read-link" href={href(siteRoute(site))} {...newTabProps()}>{site.name}<ArrowUpRight size={14}/></a>
          <a className="read-link" href={"https://"+site.domain} {...newTabProps()}>{tr("官网")} · <bdi>{site.domain}</bdi><ArrowUpRight size={14}/></a>
        </div>
        <small className="block wrap-anywhere">{tr("接口地址")} <bdi dir="ltr">{site.access}</bdi></small></dd></dl>}
      <p>{tr("领取频率")} · {offer.claimPolicy==="monthly"?tr("每月一次（北京时间）"):tr("每人一次")}</p>
      {offer.model&&<p>{tr("授权目标")} · {[site?.groups.find(g=>g.id===offer.group)?.name??offer.group,data.models.find(m=>m.id===offer.model)?.name??offer.model].filter(Boolean).join(" · ")}</p>}
      {offer.calls&&<p>{tr("每个令牌可调用次数")} {offer.calls}{offer.expiresAt&&<> · {tr("到期时间")} {timestamp(offer.expiresAt)}</>}</p>}
      {offer.amount&&<p>{offer.delivery==="voucher"?tr("每张卡密额度（元）"):tr("每份")} {money(offer.amount)}
        {!offer.delivery&&<> {tr("· 剩余预留")} {money(offer.amount*offer.remaining)}</>}</p>}
      {offer.note&&<p>{["商家主动撤回","站长账号已停用","站长绑定已撤销","服务资料或授权目标已变更"].includes(offer.note)?tr(offer.note):offer.note}</p>}</div>
      {["pending","approved"].includes(offer.stage)&&<Decision key={offer.id} row={offer} dismiss={()=>open("")}/>}</div>}
    </OpsDialog>
    <Block title={tr("商家福利")} hint={tr("审核通过后用户才可参与。平台不展示托管令牌或卡密原文。")}>
      <Grid items={data.community.offers.filter(o=>!stage||o.stage===stage)} terms={o=>[name(o.service),o.title,tr(offerTypes[o.kind])].join(" ")}
        filters={<StatusFilter value={stage} change={select}/>} headers={[tr("标题 / 服务商"),tr("类型"),tr("剩余 / 总量"),tr("提交时间"),tr("状态"),tr("操作")]}
        render={o=><tr key={o.id}><td className="ops-wrap"><b>{o.title}</b><small>{name(o.service)}</small></td><td>{tr(offerTypes[o.kind])}</td>
          <td>{o.remaining} / {o.total}</td><td>{timestamp(o.createdAt)}</td><td><Flag on={o.stage==="approved"}>{tr(stageNames[o.stage])}</Flag></td>
          <td><button onClick={()=>open(o.id)}>{o.stage==="pending"?tr("审核活动"):tr("查看")}</button></td></tr>}/>
    </Block>
  </>
}
