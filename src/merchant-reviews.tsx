import {useState} from "react"
import {ArrowUpRight,ChevronDown,MessageSquareReply,RefreshCw} from "lucide-react"
import {tr} from "./i18n"
import {timestamp} from "./api"
import {byId,formatCount} from "./data"
import type {AccountData,Review} from "./community"
import type {ReviewViewer} from "./access"
import {Link} from "./state"
import {useResource} from "./verify"
import {OwnerEmpty,useOwnerList} from "./merchant"
import {SiteMark} from "./visuals"
import {Author} from "./profile-card"
import {ReviewPhotos} from "./member-media"
import {ReviewActions,ReplyHeading} from "./review-actions"
import {StarRow} from "./reviews"
import {Button} from "./ui/button"
import {NativeSelect} from "./ui/native-select"

export function MerchantReviews({data}:{data:AccountData}){
  const [revision,refresh]=useState(0)
  const {params,navigate,paginate}=useOwnerList()
  const {item,error}=useResource<(Review&{viewer?:ReviewViewer})[]>("account/site-reviews",data.member?.id+"/"+revision)
  const owned=data.owned.flatMap(id=>byId(id)??[])
  const service=owned.find(site=>site.id===params.get("group"))?.id??""
  const filter=["pending","replied"].find(state=>state===params.get("status"))??"all"
  const replied=(row:Review)=>row.replies?.some(reply=>reply.viewer?.mine??(!!reply.card.id&&reply.card.id===data.profile?.id))??false
  const rows=item?.filter(row=>(!service||row.service===service)&&(filter==="all"||replied(row)===(filter==="replied")))??[]
  const {visible,pager}=paginate(rows,"review")
  const reload=()=>refresh(value=>value+1)
  return <section className="member-panel owner-workspace owner-reviews" aria-label={tr("评论回复")}>
    <div className="owner-review-toolbar" role="group" aria-label={tr("筛选")}>
      <NativeSelect className="w-full min-w-0" aria-label={tr("认证站点")} value={service} onChange={event=>navigate({group:event.target.value})}>
        <option value="">{tr("全部站点")}</option>
        {owned.map(site=><option key={site.id} value={site.id}>{site.name} · {site.domain}</option>)}
      </NativeSelect>
      <NativeSelect className="w-full min-w-0" aria-label={tr("状态")} value={filter} onChange={event=>navigate({status:event.target.value==="all"?"":event.target.value})}>
        <option value="all">{tr("全部状态")}</option><option value="pending">{tr("待回复")}</option><option value="replied">{tr("已回复")}</option>
      </NativeSelect>
      <span role="status">{item&&tr("共 {{count}} 条",{count:formatCount(rows.length)})}</span>
      <Button type="button" variant="outline" size="sm" aria-label={tr("刷新")} title={tr("刷新")} onClick={reload}><RefreshCw size={15}/><span>{tr("刷新")}</span></Button>
    </div>
    {error?<div className="member-error flex flex-wrap items-center gap-2" role="alert">{error}<Button type="button" variant="outline" size="sm" onClick={reload}>{tr("重试")}</Button></div>:!item?<p className="empty-line" role="status">{tr("正在读取评价…")}</p>:
      !rows.length?<OwnerEmpty action={!!item.length&&<Button type="button" variant="outline" size="sm" onClick={()=>navigate({group:"",status:""})}>{tr("清空筛选")}</Button>}>
        {item.length?tr("暂无符合条件的评价"):tr("还没有用户评价")}
      </OwnerEmpty>:<div className="owner-review-list">
        {visible.map(row=>{
          const site=byId(row.service)
          const answered=replied(row)
          return <article key={row.id+"/"+row.updatedAt} className="owner-review-item" id={"review-"+row.id}>
            <div className="owner-review-site">
              <Link to={"site/"+row.service+"?section=reviews&review="+row.id}>
                {site?<SiteMark p={site} size={23}/>:<MessageSquareReply size={16}/>}
                <bdi>{site?.name??row.service}</bdi><ArrowUpRight size={13}/>
              </Link>
              <bdi>{site?.domain}</bdi>
              <span data-answered={answered}>{answered?tr("已回复"):tr("待回复")}</span>
            </div>
            <ReviewActions row={row} viewer={row.viewer} ownerReply done={reload} heading={<header className="owner-review-heading">
              <Author card={row.card??{nickname:row.author}} domain={site?.domain}/><StarRow value={row.stars}/><time dateTime={new Date(row.updatedAt).toISOString()}>{timestamp(row.updatedAt)}</time>
            </header>}>
              <p className="owner-review-body" dir="auto">{row.body}</p><ReviewPhotos images={row.images}/>
            </ReviewActions>
            {!!row.replies?.length&&<details className="owner-review-thread"><summary><MessageSquareReply size={14}/>{tr("回复")} · {formatCount(row.replies.length)}<ChevronDown size={14}/></summary>
              {row.replies.map(reply=><div key={reply.id}>
                <ReviewActions row={row} target={reply} ownerReply done={reload} heading={<ReplyHeading row={row} reply={reply} domain={site?.domain}/>}>
                  <p dir="auto">{reply.body}</p>
                </ReviewActions>
              </div>)}
            </details>}
          </article>
        })}
      </div>}
    {pager}
  </section>
}
