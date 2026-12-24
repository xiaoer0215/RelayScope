import {useState} from "react"
import {opsLocation} from "./location"
import {useOpsLocation} from "./use-location"
import {BadgeCheck,Scale} from "lucide-react"
import {tr} from "../i18n"
import {timestamp} from "../api"
import {actionLabels,type ReviewAction} from "../access"
import {appealLabels,type Appeal,type AppealDetail,type Review} from "../community"
import {ReviewPhotos} from "../member-media"
import {ReplyHeading} from "../review-actions"
import {Author,nameFor} from "../profile-card"
import {StarRow} from "../reviews"
import {hasReviewContent,replyContentMessage} from "../review-policy"
import {useResource} from "../verify"
import {Button} from "../ui/button"
import {NativeSelect} from "../ui/native-select"
import {Block,Grid,useOps} from "./context"

export function WeightOptions({keep=false,allowNormal=true,allowReduced=true}:{keep?:boolean,allowNormal?:boolean,allowReduced?:boolean}){
  return <>
    {keep&&<option value="">{tr("维持当前计分")}</option>}
    {allowNormal&&<option value="normal">{tr(actionLabels.normal)}</option>}
    {allowReduced&&<option value="reduced">{tr(actionLabels.reduced)}</option>}
    <option value="excluded">{tr(actionLabels.excluded)}</option>
  </>
}
function ReviewEditor({row,close}:{row:Review,close:()=>void}){
  const {busy,save,data,fail}=useOps()
  const [reply,write]=useState("")
  const [parent,respondTo]=useState("")
  const [note,reason]=useState("")
  const [action,select]=useState<ReviewAction>(row.action??"normal")
  const ref={review:row.id,version:row.updatedAt}
  const domain=data.services.find(p=>p.id===row.service)?.domain
  return <Block title={data.services.find(p=>p.id===row.service)?.name??row.service} hint={timestamp(row.updatedAt)}
    action={<Button variant="outline" onClick={close}>{tr("关闭")}</Button>}>
    <div className="govern-form">
      <div className="moderated-review flex flex-wrap items-center gap-3"><Author card={row.card??{nickname:row.author}} domain={domain}/><StarRow value={row.stars}/><b>{tr(actionLabels[row.action??"normal"])}</b></div>
      <p dir="auto">{row.body}</p>
      <ReviewPhotos images={row.images}/>
      {row.replies?.map(item=><div key={item.id} className="review-thread min-w-0 wrap-anywhere"><ReplyHeading row={row} reply={item} domain={domain}/><p>{item.body}</p></div>)}
      {row.stage==="approved"&&<div className="govern-columns grid min-w-0 gap-[18px] border-t pt-[15px] min-[781px]:grid-cols-2 max-[781px]:[&>form+form]:border-t max-[781px]:[&>form+form]:pt-4">
        <form className="grid min-w-0 gap-3" onSubmit={async e=>{
          e.preventDefault()
          if(!hasReviewContent(reply,"reply"))return fail(tr(replyContentMessage))
          if(await save("review-reply",{...ref,body:reply,parent:parent||undefined},tr("官方回复已发布"))){write("");respondTo("")}
        }}>
          {!!row.replies?.length&&<label>{tr("回复对象")}<NativeSelect value={parent} onChange={e=>respondTo(e.target.value)}>
            <option value="">{nameFor(row.author)} · {tr("原评价")}</option>
            {row.replies.map(item=><option key={item.id} value={item.id}>{nameFor(item.card.nickname)} · {item.body.slice(0,36)}</option>)}
          </NativeSelect></label>}
          <label>{tr("官方回复")}<textarea rows={4} name="reply" required maxLength={800} value={reply} onChange={e=>write(e.target.value)} placeholder={tr("公开显示官方认证标识，请勿包含个人信息。")}/></label>
          <footer><Button type="submit" disabled={busy||!reply.trim()}><BadgeCheck/>{tr("发布回复")}</Button></footer>
        </form>
        {row.conflict?<p>{tr("同行和本站站长的评价不参与计分。")}</p>:<form className="grid min-w-0 gap-3" onSubmit={async e=>{
          e.preventDefault()
          if(await save("review-weight",{...ref,action,previous:row.action,note},tr("计分方式已更新")))close()
        }}>
          <label>{tr("计分方式")}<NativeSelect value={action} onChange={e=>select(e.target.value as ReviewAction)}><WeightOptions/></NativeSelect></label>
          <label>{tr("调整理由")}<textarea rows={2} required maxLength={450} value={note} onChange={e=>reason(e.target.value)}/></label>
          <footer><Button variant="outline" type="submit" disabled={busy||!note.trim()||action===row.action}><Scale/>{tr("更新计分")}</Button></footer>
        </form>}
      </div>}
    </div>
  </Block>
}
function AppealDecision({id,close,finish}:{id:string,close:()=>void,finish:()=>void}){
  const {save,busy}=useOps()
  const {item,error}=useResource<AppealDetail>("ops/appeals/"+id)
  const [note,write]=useState("")
  const [action,select]=useState("")
  return <Block title={tr("申诉详情")} action={<Button variant="outline" onClick={close}>{tr("关闭")}</Button>}>
    {error?<p role="alert" className="ops-inline">{error}</p>:item?<div className="govern-form">
      <div className="moderated-review flex flex-wrap items-center gap-3"><bdi>{item.author}</bdi><StarRow value={item.stars}/><time>{timestamp(item.version)}</time></div>
      <p>{item.body}</p>
      <dl className="case-fields">
        {[[tr("站长"),item.merchant],[tr("申诉理由"),item.issue],[tr("处理经过"),item.handling],[tr("脱敏记录或其他证据"),item.usageLog],[tr("处理意见"),item.decision]].map(([label,text])=>text&&<div key={label}><dt>{label}</dt><dd>{text}</dd></div>)}
      </dl>
      {item.stage==="open"&&<form className="grid min-w-0 max-w-[620px] gap-3" onSubmit={async e=>{
        e.preventDefault()
        if(await save("appeals",{id,upheld:!!action,action:action||undefined,decision:note},tr("申诉已处理")))finish()
      }}>
        <label>{tr("复核结论")}<NativeSelect value={action} onChange={e=>select(e.target.value)}><WeightOptions keep allowNormal={false} allowReduced={!item.conflict}/></NativeSelect></label>
        <label>{tr("处理意见")}<textarea rows={3} maxLength={450} required value={note} onChange={e=>write(e.target.value)} placeholder={tr("意见对申诉双方可见，请移除敏感信息。")}/></label>
        <footer><Button disabled={busy||!note.trim()} type="submit">{tr("提交复核结论")}</Button></footer>
      </form>}
    </div>:<p className="ops-inline">{tr("正在加载…")}</p>}
  </Block>
}
export function Reviews(){
  const {data}=useOps()
  const route=useOpsLocation()
  const selected=route.view==="edit"?route.id:""
  const appeal=route.view==="appeal"?route.id:""
  const [revision,refresh]=useState(0)
  const {item:appeals,error}=useResource<Appeal[]>("ops/appeals",revision)
  const row=data.community.reviews.find(r=>r.id===selected)
  const name=(id:string)=>data.services.find(p=>p.id===id)?.name??id
  const close=()=>{location.hash=opsLocation("reviews")}
  if(row)return <ReviewEditor row={row} key={row.id+"/"+row.updatedAt} close={close}/>
  if(appeal)return <AppealDecision key={appeal} id={appeal} close={close} finish={()=>{close();refresh(n=>n+1)}}/>
  return <>
    <Block title={tr("评价申诉")} hint={tr("按提交时的评价版本复核。降权或不计分均保留原文和星级。")}>
      {error?<p className="ops-inline" role="alert">{error}</p>:
        <Grid items={appeals??[]} empty={appeals?tr("暂无申诉记录"):tr("正在加载…")} headers={[tr("服务商"),tr("提交时间"),tr("状态"),tr("操作")]} render={r=><tr key={r.id}>
          <td>{name(r.service)}</td><td>{timestamp(r.createdAt)}</td><td>{tr(appealLabels[r.stage])}</td>
          <td><button onClick={()=>{location.hash=opsLocation("reviews","appeal",r.id)}}>{r.stage==="open"?tr("复核"):tr("查看")}</button></td>
        </tr>}/>}
    </Block>
    <Block title={tr("评价记录")} hint={tr("站长和商家可参与评价，公开展示身份。可用官方身份回复，调整计分需要填写理由。")}>
      <Grid items={data.community.reviews} terms={r=>[name(r.service),r.author,r.card?.id,r.body].join(" ")} placeholder={tr("搜索站点、作者或评价内容")}
        headers={[tr("服务商"),tr("作者"),tr("星级"),tr("评价内容"),tr("更新时间"),tr("计分方式"),tr("操作")]} render={r=><tr key={r.id}>
          <td>{name(r.service)}</td><td>{r.author}</td><td><StarRow value={r.stars}/></td>
          <td className="ops-wrap">{r.body}</td><td>{timestamp(r.updatedAt)}</td><td>{r.stage==="approved"?tr(actionLabels[r.action??"normal"]):tr("已隐藏")}</td>
          <td><button onClick={()=>{location.hash=opsLocation("reviews","edit",r.id)}}>{tr("回复与复核")}</button></td>
        </tr>}/>
    </Block>
  </>
}
