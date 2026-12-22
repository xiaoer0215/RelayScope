import {useState} from "react"
import {Flag,MessageSquareReply,Scale} from "lucide-react"
import {tr} from "./i18n"
import {actionLabels,type ReviewReply,type ReviewAction} from "./access"
import {appealLabels,type Appeal,type Review} from "./community"
import {byId} from "./data"
import {timestamp} from "./api"
import {Author,nameFor} from "./profile-card"
import {Link} from "./state"
import {useResource} from "./verify"
import {MemberBlock,stringField,useMemberAction} from "./member-forms"
import {useCommunity} from "./community-context"
import {hasReviewContent,replyContentMessage} from "./review-policy"
import {Button} from "./ui/button"

export function CountingLabel({action}:{action?:ReviewAction}){
  return action&&action!=="normal"?<span className="counting-label" title={tr("平台已复核，保留原评价与星级。")}><Scale size={13}/>{tr(actionLabels[action])}</span>:null
}
export function ReplyHeading({row,reply,domain}:{row:Review,reply:ReviewReply,domain?:string}){
  const recipient=reply.parent?row.replies?.find(r=>r.id===reply.parent)?.card.nickname:row.author
  return <header className="reply-head">
    <Author card={reply.card} official={reply.official} domain={domain} showBadge={reply.official}/>
    <span>{tr("回复")} <bdi>{nameFor(recipient??"用户")}</bdi></span><time dateTime={new Date(reply.at).toISOString()}>{timestamp(reply.at)}</time>
  </header>
}
export function ReviewActions({row,done,target}:{row:Review,done:(reply:ReviewReply)=>void,target?:ReviewReply}){
  const {account}=useCommunity()
  const {send,busy,fail}=useMemberAction()
  const [mode,change]=useState<"reply"|"appeal"|"report">()
  const [sent,mark]=useState<string[]>([])
  if(!account?.member)return null
  const expectedMember=account.member.id
  const mine=account.reviews.some(r=>r.id===row.id)
  const owner=account.owned.includes(row.service)
  const replyLabel=owner?tr("站长回复"):tr("回复")
  const recipient=nameFor(target?.card.nickname??row.author)
  const actions=[
    {key:"reply",title:replyLabel,icon:MessageSquareReply},
    {key:"appeal",title:tr("申诉"),icon:Scale},
    {key:"report",title:tr("举报"),icon:Flag}
  ] as const
  return <div className="review-tools">
    <div>{actions.filter(a=>a.key==="reply"||!target&&!mine&&(owner||a.key==="report")).map(a=>
      <button key={a.key} type="button" disabled={busy||sent.includes(a.key)} aria-expanded={mode===a.key}
        aria-label={a.key==="reply"?replyLabel+" "+recipient:undefined} onClick={()=>change(mode===a.key?undefined:a.key)}>
        <a.icon size={13}/>{sent.includes(a.key)?tr("已提交"):a.title}
      </button>)}
    </div>
    {mode&&<form className="member-form review-response" key={mode} onSubmit={async e=>{
      e.preventDefault()
      const data=new FormData(e.currentTarget)
      const ref={review:row.id,version:row.updatedAt,expectedMember}
      if(mode==="reply"){
        const body=stringField(data,"body")
        if(!hasReviewContent(body,"reply"))return fail(tr(replyContentMessage))
        const saved=await send<{reply:ReviewReply}>("account/review-reply",{...ref,body,parent:target?.id},tr("回复已发布"),false)
        if(saved){done(saved.reply);change(undefined)}
        return
      }
      const saved=mode==="report"?await send("account/review-flags",{...ref,reason:stringField(data,"reason")},tr("举报已提交至风控中心"),false):
          await send("account/appeals",{...ref,issue:stringField(data,"issue"),handling:stringField(data,"handling"),usageLog:stringField(data,"usageLog")},tr("申诉已提交，可在站长中心查看进度。"),false)
      if(!saved)return
      mark([...sent,mode])
      change(undefined)
    }}>
      {mode==="appeal"?<>
        <p>{tr("申诉材料仅用于复核。请删除密钥、联系方式和其他个人信息。")}</p>
        <label>{tr("申诉理由")}<textarea required name="issue" rows={2} maxLength={480}/></label>
        <label>{tr("处理经过")}<textarea required name="handling" rows={2} maxLength={2000}/></label>
        <label>{tr("脱敏记录或其他证据")}<textarea required name="usageLog" rows={3} maxLength={4000}/></label>
      </>:mode==="report"?<label>{tr("举报原因")}<textarea name="reason" rows={3} maxLength={480} required placeholder={tr("说明需要复核的问题，举报人信息不会公开。")}/></label>:
        <label>{replyLabel} <bdi>{recipient}</bdi><textarea autoFocus required name="body" rows={3} maxLength={800} placeholder={tr("回复将公开展示，请勿包含个人隐私、密钥或广告。")}/></label>}
      <footer>
        <Button type="button" variant="outline" disabled={busy} onClick={()=>change(undefined)}>{tr("取消")}</Button>
        <Button type="submit" disabled={busy}>{mode==="reply"?tr("发布回复"):mode==="report"?tr("提交举报"):tr("提交申诉")}</Button>
      </footer>
    </form>}
  </div>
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
