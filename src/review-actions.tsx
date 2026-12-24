import {useId,useState,type ReactNode} from "react"
import {Flag,MessageSquareReply,Scale} from "lucide-react"
import {tr} from "./i18n"
import {settings} from "./config"
import {isPageHidden} from "./page-visibility"
import {actionLabels,type ReviewReply,type ReviewAction,type ReviewViewer} from "./access"
import {appealLabels,type Appeal,type Review} from "./community"
import {byId} from "./data"
import {timestamp} from "./api"
import {Author,nameFor} from "./profile-card"
import {Link} from "./state"
import {useResource} from "./verify"
import {MemberBlock,stringField,useMemberAction} from "./member-forms"
import {authPath,useCommunity} from "./community-context"
import {hasReviewContent,replyContentMessage} from "./review-policy"
import {Button} from "./ui/button"

export function CountingLabel({action,conflict}:{action?:ReviewAction,conflict?:Review["conflict"]}){
  if(conflict)return <Link newTab to="account-rules?section=reviews" className="peer-policy">{conflict==="peer"?tr("同行评价 · 不计分"):tr("本站站长 · 不计分")}</Link>
  return action&&action!=="normal"?<span className="counting-label" title={tr("平台已复核，保留原评价与星级。")}><Scale size={13}/>{tr(actionLabels[action])}</span>:null
}
export function ReplyHeading({row,reply,domain}:{row:Review,reply:ReviewReply,domain?:string}){
  const recipient=reply.parent?row.replies?.find(r=>r.id===reply.parent)?.card.nickname:row.author
  return <header className="reply-head">
    <div className="review-attribution">
      <Author card={reply.card} official={reply.official} domain={domain}/>
      <time dateTime={new Date(reply.at).toISOString()}>{timestamp(reply.at)}</time>
    </div>
    <span>{tr("回复")} <bdi>{nameFor(recipient??"用户")}</bdi></span>
  </header>
}
export type ViewerActions=ReviewViewer
type ReviewActionsProps={row:Review,done:(reply:ReviewReply)=>void,target?:ReviewReply,heading:ReactNode,children:ReactNode,viewer?:ViewerActions,ownerReply?:boolean}
export function ReviewActions({row,done,target,heading,children,viewer,ownerReply=false}:ReviewActionsProps){
  const {account}=useCommunity()
  const {send,busy,fail}=useMemberAction()
  const [mode,change]=useState<"reply"|"appeal"|"report">()
  const [reported,markReported]=useState(false)
  const [appeal,markAppealed]=useState("")
  const formId=useId()
  const expectedMember=account?.member?.id
  const permissions=target?target.viewer:viewer
  const mine=permissions?.mine??(target?!!target.card.id&&target.card.id===account?.profile?.id:account?.reviews.some(r=>r.id===row.id))
  const owner=account?.owned.includes(row.service)
  const replyLabel=mine?tr("补充说明"):owner?tr("站长回复"):tr("回复")
  const recipient=nameFor(target?.card.nickname??row.author)
  const login=authPath("site/"+row.service+"?section=reviews&review="+row.id+(target?"&reply="+target.id:""))
  const appealId=appeal||viewer?.appeal
  const actions=[
    {key:"reply",title:replyLabel,icon:MessageSquareReply},
    {key:"report",title:tr("举报"),icon:Flag},
    {key:"appeal",title:tr("站长申诉"),icon:Scale}
  ] as const
  return <>
    <div className="review-head">
      {heading}
      <div className="review-tools">{actions.map(a=>{
        if(a.key==="report"&&mine||a.key==="appeal"&&(target||mine||!owner||isPageHidden("account/merchant",settings.branding.hiddenPages)))return null
        if(!expectedMember)return <Link key={a.key} to={login} title={tr("登录")}><a.icon aria-hidden="true"/>{a.title}</Link>
        if(a.key==="appeal"&&appealId)return <Link key={a.key} to={"account/merchant?appeal="+appealId}><Scale aria-hidden="true"/>{tr("申诉详情")}</Link>
        const submitted=a.key==="report"&&(reported||permissions?.reported)
        return <Button key={a.key} variant="ghost" size="xs" type="button" disabled={busy||submitted} aria-expanded={mode===a.key}
          aria-controls={mode===a.key?formId:undefined} aria-label={a.key==="reply"&&!mine?replyLabel+" "+recipient:undefined}
          onClick={()=>change(mode===a.key?undefined:a.key)}>
          <a.icon aria-hidden="true"/>{submitted?tr("已举报"):a.title}
        </Button>
      })}</div>
    </div>
    {children}
    {mode&&expectedMember&&<form className="member-form review-response" id={formId} key={mode} onSubmit={async e=>{
      e.preventDefault()
      const data=new FormData(e.currentTarget)
      const ref={review:row.id,version:row.updatedAt,expectedMember}
      if(mode==="reply"){
        const body=stringField(data,"body")
        if(!hasReviewContent(body,"reply"))return fail(tr(replyContentMessage))
        const saved=await send<{reply:ReviewReply}>(ownerReply?"account/site-reply":"account/review-reply",{...ref,body,parent:target?.id,...(ownerReply?{service:row.service}:{})},tr("回复已发布"),false)
        if(saved){done({...saved.reply,viewer:{mine:true,reported:false}});change(undefined)}
        return
      }
      const saved=mode==="report"?await send<{id:string}>("account/review-flags",{...ref,reply:target?.id,reason:stringField(data,"reason")},tr("举报已提交至风控中心"),false):
          await send<{id:string}>("account/appeals",{...ref,issue:stringField(data,"issue"),handling:stringField(data,"handling"),usageLog:stringField(data,"usageLog")},tr("申诉已提交，可在站长中心查看进度。"),false)
      if(!saved)return
      if(mode==="report")markReported(true)
      else markAppealed(saved.id)
      change(undefined)
    }}>
      {mode==="appeal"?<>
        <p>{tr("申诉材料仅用于复核。请删除密钥、联系方式和其他个人信息。")}</p>
        <label>{tr("申诉理由")}<textarea autoFocus required name="issue" rows={2} maxLength={480}/></label>
        <label>{tr("处理经过")}<textarea required name="handling" rows={2} maxLength={2000}/></label>
        <label>{tr("脱敏记录或其他证据")}<textarea required name="usageLog" rows={3} maxLength={4000}/></label>
      </>:mode==="report"?<label><span>{tr("举报原因")} · <bdi>{recipient}</bdi></span><textarea autoFocus name="reason" rows={3} maxLength={480} required placeholder={tr("说明需要复核的问题，举报人信息不会公开。")}/></label>:
        <label><span>{replyLabel} {!mine&&<bdi>{recipient}</bdi>}</span><textarea autoFocus required name="body" rows={3} maxLength={800} placeholder={tr("回复将公开展示，请勿包含个人隐私、密钥或广告。")}/></label>}
      <footer>
        <Button type="button" variant="outline" disabled={busy} onClick={()=>change(undefined)}>{tr("取消")}</Button>
        <Button type="submit" disabled={busy}>{mode==="reply"?tr("发布回复"):mode==="report"?tr("提交举报"):tr("提交申诉")}</Button>
      </footer>
    </form>}
  </>
}

export function AppealRecords({scope}:{scope:"submitted"|"received"}){
  const {item,error}=useResource<{submitted:Appeal[],received:Appeal[]}>("account/appeals")
  const rows=item?.[scope]
  if(!error&&!rows?.length)return null
  return <MemberBlock title={scope==="submitted"?tr("评价申诉"):tr("评价复核进度")}>
    {error&&<p role="alert">{error}</p>}
    {rows?.map(row=><article key={row.id} id={"appeal-"+row.id} className="member-item"><header>
      <Link className="read-link" to={"site/"+row.service+"?section=reviews"}>{byId(row.service)?.name??row.service}</Link>
      <time>{timestamp(row.updatedAt)}</time><span>{tr(appealLabels[row.stage])}</span>
    </header>
      {row.decision&&<p>{row.decision}</p>}
    </article>)}
  </MemberBlock>
}
