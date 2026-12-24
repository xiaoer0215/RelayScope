import {useState,type ReactNode} from "react"
import {ArrowRight,Bookmark,MessageSquareText,Search,SearchX} from "lucide-react"
import {byId,formatCount} from "./data"
import {timestamp} from "./api"
import {Link} from "./state"
import {useAccountQuery} from "./inbox"
import {useCommunity} from "./community-context"
import {money,stageNames,type AccountData} from "./community"
import {tr} from "./i18n"
import {EmptyList,MemberBlock,useMemberAction} from "./member-forms"
import {AppealRecords,CountingLabel} from "./review-actions"
import {ReviewPhotos} from "./member-media"
import {StarRow} from "./reviews"
import {SiteMark} from "./visuals"
import {StarButton,CopyButton} from "./shared"
import {Button} from "./ui/button"
import {Input} from "./ui/input"
import {NativeSelect} from "./ui/native-select"
import {useConfirm} from "./ui/confirm"
import {Table,TableBody,TableCell,TableHead,TableHeader,TableRow} from "./ui/table"

type RecordFilter={search:string,stage:string,page?:number}
function useRecords<T extends object>(items:T[],terms?:(item:T)=>string,stages:string[]=[],matches?:(item:T,stage:string)=>boolean,focus?:"review"|"listing"){
  const {params,page:requested,navigate}=useAccountQuery()
  const target=focus?params.get(focus):null
  // Keep private order references and review text out of shared URLs.
  const [search,setSearch]=useState("")
  const stage=stages.find(key=>key===params.get("status"))??""
  const filter={search,stage}
  const query=filter.search.trim().toLowerCase()
  const filtered=items.filter(row=>(!filter.stage||!matches||matches(row,filter.stage))&&(!query||!terms||terms(row).toLowerCase().includes(query)))
  const pageSize=10
  const pages=Math.max(1,Math.ceil(filtered.length/pageSize))
  const locate=target?filtered.findIndex(row=>"id" in row&&row.id===target):-1
  const page=locate>=0?Math.floor(locate/pageSize)+1:Math.min(requested,pages)
  function patch(next:Partial<RecordFilter>){
    if(next.search!==undefined)setSearch(next.search)
    navigate({status:next.stage??stage,page:next.page&&next.page>1?String(next.page):""},next.search!==undefined&&next.stage===undefined)
  }
  const rows=filtered.slice((page-1)*pageSize,page*pageSize)
  return {rows,count:filtered.length,pages,page,filter,patch}
}
type RecordControls=Pick<ReturnType<typeof useRecords>,"count"|"pages"|"page"|"filter"|"patch">
function RecordFilterBar({records,placeholder,options,children}:{records:RecordControls,placeholder?:string,options?:Record<string,string>,children?:ReactNode}){
  const {filter,patch,count}=records
  return <div className="records-toolbar">
    {children}
    {placeholder&&<label className="records-search"><Search size={15}/><Input type="search" maxLength={100} aria-label={placeholder}
      value={filter.search} placeholder={placeholder} onChange={event=>patch({search:event.target.value})}/></label>}
    {options&&<NativeSelect aria-label={tr("状态")} value={filter.stage} onChange={event=>patch({stage:event.target.value})}>
      {Object.entries(options).map(([key,label])=><option key={key} value={key}>{label}</option>)}
    </NativeSelect>}
    <span role="status">{tr("共 {{count}} 条记录",{count:formatCount(count)})}</span>
  </div>
}
function RecordsFooter({records}:{records:RecordControls}){
  const {count,pages,page,patch}=records
  if(!count)return <div className="records-empty"><SearchX size={24}/>{tr("暂无记录")}<Button type="button" size="sm" variant="outline" onClick={()=>patch({stage:"",search:""})}>{tr("重置")}</Button></div>
  if(pages<2)return null
  return <nav className="member-list-pager" aria-label={tr("结果分页")}>
    <Button variant="outline" size="sm" disabled={page===1} onClick={()=>patch({page:page-1})}>{tr("上一页")}</Button>
    <bdi dir="ltr">{page} / {pages}</bdi>
    <Button variant="outline" size="sm" disabled={page===pages} onClick={()=>patch({page:page+1})}>{tr("下一页")}</Button>
  </nav>
}
export function SavedProviders(){
  const {favorites}=useCommunity()
  const records=useRecords(favorites,p=>[p.name,p.domain].join(" "))
  return <MemberBlock title={tr("已收藏")} action={<Link className="read-link" to="providers">{tr("浏览服务商")}<ArrowRight size={14}/></Link>}>
    {!favorites.length?<div className="records-empty"><Bookmark size={24}/><b>{tr("还没有收藏服务商")}</b>
      <span>{tr("在服务商详情页点击收藏，即可在登录同一账号的设备上查看。")}</span></div>:<>
      <RecordFilterBar records={records} placeholder={tr("查找服务商或域名")}/>
      <div className="saved-sites">{records.rows.map(p=><div key={p.id}>
        <Link to={"site/"+p.id}><SiteMark p={p} size={36}/>
          <span><bdi>{p.name}</bdi><small><bdi>{p.domain}</bdi></small></span>
        </Link>
        <StarButton p={p} remove/>
        <footer>{!!p.models.length&&<span>{tr("支持 {{n}} 款模型",{n:p.models.length})}</span>}
          <Link className="read-link" to={"site/"+p.id}>{tr("查看服务商")}<ArrowRight size={13}/></Link>
        </footer>
      </div>)}</div>
      <RecordsFooter records={records}/>
    </>}
  </MemberBlock>
}
export function LedgerAmount({entry}:{entry:AccountData["ledger"][number]}){
  return <div className="wallet-change">
    {entry.points!==0&&<bdi data-income={entry.points>0}>{entry.points>0?"+":"−"}{Math.abs(entry.points)}{tr(" 积分")}</bdi>}
    {entry.credit!==0&&<bdi data-income={entry.credit>0}>{entry.credit>0?"+":"−"}{money(Math.abs(entry.credit))}</bdi>}
  </div>
}
function Ledger({data}:{data:AccountData}){
  const records=useRecords(data.ledger,undefined,["points","credit"],(row,kind)=>kind==="points"?row.points!==0:row.credit!==0)
  if(!data.ledger.length)return <EmptyList>{tr("暂无积分或余额变动。每日签到可领取 10 积分。")}</EmptyList>
  return <>
    <RecordFilterBar records={records}>
      <div className="record-switch" role="group" aria-label={tr("收支明细")}>
        {Object.entries({"":tr("全部"),credit:tr("余额"),points:tr("积分")}).map(([key,label])=>
          <button key={key} type="button" aria-pressed={records.filter.stage===key} onClick={()=>records.patch({stage:key})}>{label}</button>)}
      </div>
    </RecordFilterBar>
    <ul className="wallet-list">{records.rows.map(entry=><li key={entry.entryId}>
      <div><b>{tr(entry.event)}</b><time>{timestamp(entry.createdAt)}</time></div>
      <LedgerAmount entry={entry}/>
    </li>)}</ul>
    <RecordsFooter records={records}/>
  </>
}
function Orders({data}:{data:AccountData}){
  const records=useRecords(data.orders,row=>row.id,["pending","paid","cancelled"],(row,stage)=>row.stage===stage)
  if(!data.orders.length)return <EmptyList>{tr("暂无充值订单")}</EmptyList>
  return <>
    <RecordFilterBar records={records} placeholder={tr("单号")} options={{"":tr("全部状态"),pending:tr("待支付"),paid:tr("已到账"),cancelled:tr("已取消")}}/>
    <ul className="wallet-list">{records.rows.map(o=><li key={o.id}>
      <div><div className="wallet-order">{tr("单号")} <bdi dir="ltr">{o.id}</bdi><CopyButton text={o.id} label={tr("复制单号")} compact/></div>
        <span>{o.channel==="demo"?tr("模拟支付"):tr("在线支付")} · <time>{timestamp(o.createdAt)}</time></span>
      </div>
      <div className="wallet-change"><bdi>{money(o.cents)}</bdi>
        <span className="member-record-state" data-stage={o.stage}>{o.stage==="pending"?tr("待支付"):tr(stageNames[o.stage])}</span></div>
    </li>)}</ul>
    <RecordsFooter records={records}/>
  </>
}
export function Balance({data}:{data:AccountData}){
  const {send,busy}=useMemberAction()
  const confirmAction=useConfirm()
  const [amount,setAmount]=useState("10")
  const [units,setUnits]=useState("1")
  const user=data.member!
  const {params,navigate}=useAccountQuery()
  const view=params.get("tab")==="orders"?"orders":"ledger"
  return <div className="wallet-main">
    <div className="wallet-actions">
      <MemberBlock title={tr("可用余额")} action={<strong><bdi>{money(user.credit)}</bdi></strong>} note={!data.payments?tr("在线支付暂未开通"):tr("单笔充值 1～1,000 元，支付成功后自动到账。")}>
        <form className="inline-member" onSubmit={async e=>{
          e.preventDefault()
          const result=await send<{id:string,checkout?:string}>("account/orders",{cents:Math.round(Number(amount)*100)},tr("订单已创建"))
          if(result?.checkout)location.assign(result.checkout)
        }}>
          <label><span>{tr("充值金额（元）")}</span><Input disabled={!data.payments} name="amount" aria-label={tr("充值金额（元）")} type="number" required min={1} max={1000} step=".01" value={amount} onChange={e=>setAmount(e.target.value)}/></label>
          <Button type="submit" disabled={!data.payments||busy}>{tr("在线充值")}</Button>
        </form>
      </MemberBlock>
      <MemberBlock title={tr("我的积分")} action={<strong><bdi>{user.points.toLocaleString(document.documentElement.lang)}</bdi></strong>} note={tr("每 1 元可兑换 100 积分，兑换后不可退回。")}>
        <form className="inline-member" onSubmit={async e=>{
          e.preventDefault()
          if(await confirmAction(tr("确认使用 {{amount}} 元兑换 {{points}} 积分吗？",{amount:units,points:formatCount(Number(units)*100)})))await send("account/convert",{units:Number(units)},tr("兑换成功"))
        }}>
          <label><span>{tr("兑换金额（元）")}</span><Input name="units" aria-label={tr("兑换金额（元）")} type="number" min={1} max={1000} required value={units} onChange={e=>setUnits(e.target.value)}/></label>
          <Button type="submit" disabled={busy||user.credit<Number(units)*100} variant="outline">{tr("兑换积分")}</Button>
        </form>
      </MemberBlock>
    </div>
    <MemberBlock title={tr("交易记录")} help={view==="orders"?tr("展示最近 50 笔订单。"):undefined}
      action={<div className="record-switch" role="group" aria-label={tr("余额与积分")}>
        <button type="button" aria-pressed={view==="ledger"} onClick={()=>navigate({tab:"",status:""})}>{tr("收支明细")}</button>
        <button type="button" aria-pressed={view==="orders"} onClick={()=>navigate({tab:"orders",status:""})}>{tr("充值订单")}</button>
      </div>}>
      {view==="ledger"?<Ledger data={data}/>:<Orders data={data}/>}
    </MemberBlock>
  </div>
}
export function PersonalReviews({data}:{data:AccountData}){
  const records=useRecords(data.reviews,row=>{const site=byId(row.service);return [site?.name,site?.domain,row.body].join(" ")},["approved","rejected"],(row,stage)=>row.stage===stage,"review")
  return <><MemberBlock title={tr("评价记录")} action={<Link className="read-link" to="providers">{tr("浏览服务商")}<ArrowRight size={14}/></Link>}>
    {!data.reviews.length?<EmptyList>{tr("尚未发布评价")}</EmptyList>:<>
      <RecordFilterBar records={records} placeholder={tr("搜索站点或评价内容")} options={{"":tr("全部状态"),approved:tr("已公开"),rejected:tr("已隐藏")}}/>
    <div className="personal-review-list account-review-list">{records.rows.map(row=>{const site=byId(row.service);return <article key={row.id} id={"review-"+row.id} className="personal-review-record">
      <header><Link className="personal-review-site" to={"site/"+row.service+"?section=reviews&review="+row.id}>{site&&<SiteMark p={site} size={30}/>}<span><bdi>{site?.name??row.service}</bdi>{site&&<small>{site.domain}</small>}</span></Link>
        <span className="member-record-state" data-stage={row.stage}>{row.stage==="approved"?tr("已公开"):tr("已隐藏")}</span></header>
      <div className="personal-review-meta"><StarRow value={row.stars}/><time dateTime={new Date(row.updatedAt).toISOString()}>{timestamp(row.updatedAt)}</time><CountingLabel action={row.action} conflict={row.conflict}/></div>
      <p dir="auto">{row.body}</p><ReviewPhotos images={row.images}/>
      <footer><Link className="read-link" to={"site/"+row.service+"?section=reviews&review="+row.id}>{tr("查看评价")}<ArrowRight size={13}/></Link>{!!row.replies?.length&&<span><MessageSquareText size={13}/>{row.replies.length}</span>}</footer>
    </article>})}</div>
      <RecordsFooter records={records}/>
    </>}
  </MemberBlock><AppealRecords scope="received"/></>
}
export function Applications({data}:{data:AccountData}){
  const records=useRecords(data.listings,row=>[row.name,row.domain,row.note].join(" "),["pending","approved","rejected"],(row,stage)=>row.stage===stage,"listing")
  return <MemberBlock title={tr("我的收录申请")} help={tr("申请归当前账号，管理站点需验证域名。")} action={<Link className="primary-link" to="submit">{tr("提交收录")}</Link>}>
    {!data.listings.length&&<EmptyList>{tr("尚未提交收录申请")}</EmptyList>}
    {!!data.listings.length&&<RecordFilterBar records={records} placeholder={tr("查找服务商或域名")}
      options={{"":tr("全部状态"),pending:tr("待审核"),approved:tr("已通过"),rejected:tr("未通过")}}/>}
    {!!records.count&&<Table className="member-record-table application-list"><TableHeader><TableRow><TableHead>{tr("服务商")}</TableHead><TableHead>{tr("提交时间")}</TableHead><TableHead>{tr("状态")}</TableHead><TableHead>{tr("操作")}</TableHead></TableRow></TableHeader><TableBody>
      {records.rows.map(item=><TableRow key={item.id} id={"listing-"+item.id}>
        <TableCell data-label={tr("服务商")}><div className="member-record-identity"><b>{item.name}</b><bdi>{item.domain}</bdi>{item.note&&<p>{tr("平台反馈 ·")} {item.note}</p>}</div></TableCell>
        <TableCell data-label={tr("提交时间")}><time dateTime={new Date(item.createdAt).toISOString()}>{timestamp(item.createdAt)}</time></TableCell>
        <TableCell data-label={tr("状态")}><span className="member-record-state" data-stage={item.stage}>{tr(stageNames[item.stage])}</span></TableCell>
        <TableCell data-label={tr("操作")}><div className="member-record-actions">{item.service?<><Link to={"site/"+item.service}>{tr("查看服务商")}</Link><Link to={"account/merchant?group="+item.service}>{data.owned.includes(item.service)?tr("管理站点"):tr("验证归属")}</Link></>:null}</div></TableCell>
      </TableRow>)}
    </TableBody></Table>}
    {!!data.listings.length&&<RecordsFooter records={records}/>}
  </MemberBlock>
}
