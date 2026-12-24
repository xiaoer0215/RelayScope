import {HeatSanctions} from "./heat-sanctions"
import {opsLocation} from "./location"
import {useOpsLocation} from "./use-location"
import {useState} from "react"
import {newTabProps,href,tr} from "../i18n"
import {timestamp} from "../api"
import {actionLabels,type ReviewAction,type RiskItem,type ReviewFlag} from "../access"
import {StarRow} from "../reviews"
import {ReviewPhotos} from "../member-media"
import {useResource} from "../verify"
import {NativeSelect} from "../ui/native-select"
import {Button} from "../ui/button"
import {Block,Flag,Grid,useOps} from "./context"
import {WeightOptions} from "./reviews"

type RiskReview={id:string,firstLow:number,stars:number,body:string,service:string,updatedAt:number,action:ReviewAction}
function LowHistory({item}:{item:RiskItem}){
  const {data}=useOps()
  const {item:history,error}=useResource<RiskReview[]>("ops/risk/"+item.id,item.updatedAt)
  if(error)return <p role="alert">{error}</p>
  return <Grid items={history??[]} empty={tr("正在加载…")} headers={[tr("服务商"),tr("首次低星"),tr("当前星级"),tr("评价内容"),tr("计分方式")]}
    render={row=><tr key={row.id}>
      <td>{data.services.find(p=>p.id===row.service)?.name??row.service}</td>
      <td>{timestamp(row.firstLow)}</td><td><StarRow value={row.stars}/></td><td className="ops-wrap">{row.body}</td><td>{tr(actionLabels[row.action])}</td>
    </tr>}/>
}
function RiskDecision({item,close,finish}:{item:ReviewFlag|RiskItem,close:()=>void,finish:()=>void}){
  const {data,save,busy}=useOps()
  const [note,write]=useState("")
  const [action,choose]=useState("")
  const reported="review" in item
  const current=reported?data.community.reviews.find(row=>row.id===item.review&&row.updatedAt===item.version):null
  return <Block title={reported?tr("举报详情"):tr("低星评价记录")+" · "+item.member} action={<Button variant="outline" onClick={close}>{tr("关闭")}</Button>}>
    <div className="govern-form">
      {reported?<><div className="moderated-review flex flex-wrap items-center gap-3"><b>{item.author??tr("平台官方")}</b>{item.reply===null&&<StarRow value={item.stars}/>}<time>{timestamp(item.version)}</time>
        <a className="read-link" {...newTabProps()} href={href("site/"+item.service+"?section=reviews&review="+item.review+(item.reply?"&reply="+item.reply:""))}>{item.reply?tr("查看回复"):tr("查看评价")}</a></div>
        <p dir="auto">{item.body}</p>{item.reply===null&&<ReviewPhotos images={current?.images}/>}
        <dl className="case-fields">
          <div><dt>{tr("举报人")}</dt><dd>{item.member}</dd></div>
          <div><dt>{tr("举报原因")}</dt><dd>{item.reason}</dd></div>
          {item.reply===null&&<div><dt>{tr("计分方式")}</dt><dd>{tr(actionLabels[item.action])}</dd></div>}
        </dl></>:<LowHistory item={item}/>}
      {item.status==="open"?<form className="grid min-w-0 max-w-[620px] gap-3" onSubmit={async e=>{
        e.preventDefault()
        const saved=reported?await save("review-flags",{id:item.id,note,action:action||undefined},tr("举报已处理")):
          await save("risk",{id:item.id,updatedAt:item.updatedAt,note},tr("预警已处理"))
        if(saved)finish()
      }}>
        {reported&&item.reply===null&&<label>{tr("复核结论")}<NativeSelect value={action} onChange={e=>choose(e.target.value)}><WeightOptions keep allowNormal={false} allowReduced={item.action!=="excluded"||!!current&&!current.conflict}/></NativeSelect></label>}
        <label>{tr("处理意见")}<textarea required maxLength={450} rows={3} value={note} onChange={e=>write(e.target.value)}/></label>
        <footer><Button disabled={busy||!note.trim()} type="submit">{tr("完成处理")}</Button></footer>
      </form>:<p>{item.note}</p>}
    </div>
  </Block>
}
export function RiskCenter(){
  const {data}=useOps()
  const [revision,refresh]=useState(0)
  const route=useOpsLocation()
  const selected=route.view==="review"?route.id:""
  const heat=route.view==="heat"&&(route.id==="normal"||route.id==="sanctions")?route.id:"alerts"
  const show=(id:string)=>{location.hash=opsLocation("risk",id?"review":"",id)}
  const low=useResource<RiskItem[]>("ops/risk",revision)
  const reports=useResource<ReviewFlag[]>("ops/review-flags",revision)
  const active=reports.item?.find(r=>r.id===selected)??low.item?.find(r=>r.id===selected)
  const [openOnly,limit]=useState(false)
  const action=(row:ReviewFlag|RiskItem)=><button onClick={()=>{show(row.id);window.scrollTo(0,0)}}>{row.status==="open"?tr("处理"):tr("查看")}</button>
  const status=(row:ReviewFlag|RiskItem)=><Flag on={row.status==="closed"}>{row.status==="open"?tr("待处理"):tr("已处理")}</Flag>
  const filter=(row:ReviewFlag|RiskItem)=>!openOnly||row.status==="open"
  if(active)return <RiskDecision key={active.id} item={active} close={()=>show("")} finish={()=>{show("");refresh(n=>n+1)}}/>
  return <>
    <Block title={tr("评价与回复举报")} help={tr("举报仅供人工复核，处理时保留原文和星级。")} action={
      <label className="govern-toggle"><input type="checkbox" checked={openOnly} onChange={e=>limit(e.target.checked)}/>{tr("仅待处理")}</label>
    }>
      {reports.error?<p role="alert" className="ops-inline">{reports.error}</p>:
        <Grid items={reports.item?.filter(filter)??[]} empty={reports.item?tr("暂无举报记录"):tr("正在加载…")}
          headers={[tr("服务商"),tr("作者"),tr("举报原因"),tr("提交时间"),tr("状态"),tr("操作")]} render={r=><tr key={r.id}>
            <td>{data.services.find(s=>s.id===r.service)?.name??r.service}</td><td>{r.author??tr("平台官方")}</td><td className="ops-wrap">{r.reply?tr("回复"):tr("原评价")} · {r.reason}</td>
            <td>{timestamp(r.createdAt)}</td><td>{status(r)}</td><td>{action(r)}</td>
          </tr>}/>}
    </Block>
    <HeatSanctions key={heat} view={heat}/>
    <Block title={tr("低星评价预警")} help={tr("连续或累计 10 条低于 3 星的评价会触发预警。每条评价只累计一次，由管理员复核。")}>
      {low.error?<p role="alert" className="ops-inline">{low.error}</p>:
        <Grid items={low.item?.filter(filter)??[]} empty={low.item?tr("暂无低星预警"):tr("正在加载…")}
          headers={[tr("公开 ID"),tr("累计低星"),tr("触发时连续低星"),tr("更新时间"),tr("状态"),tr("操作")]} render={r=><tr key={r.id}>
            <td>{r.member}</td><td>{r.total}</td><td>{r.streak}</td><td>{timestamp(r.updatedAt)}</td><td>{status(r)}</td><td>{action(r)}</td>
          </tr>}/>}
    </Block>
  </>
}
