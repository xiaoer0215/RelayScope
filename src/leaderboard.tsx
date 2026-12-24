import {RankNumber} from "./rank-number"
import {tr} from "./i18n"
import {useState} from "react"
import {ChartNoAxesColumn,ChevronDown,ChevronRight,Clock3,Info} from "lucide-react"
import {Link,useApp} from "./state"
import {formatCount,sitePath} from "./data"
import {rankings,boards,type RankedSite,type Board} from "./ranking"
import {percent} from "./health"
import {stampLabel,shortStamp} from "./api"
import {settings} from "./config"
import {isPageHidden} from "./page-visibility"
import {PeriodPicker} from "./monitor"
import {SiteMark} from "./visuals"
import {Pager} from "./pagination"
import {paginate} from "./catalog"
import {NoResults} from "./shared"
import {reportOutcome,outcomeTone} from "./report-rating"
import {displayVerdicts as verdicts} from "./verification"
import {CompactScore,VerificationEligibility} from "./score"
import {verifyLink} from "./verify"
import {DishonestMark,Heat} from "./community-context"

const factorNames={availability:"可用率下限",verification:"验真通过率下限"}
export function RankingMethod(){
  const w=settings.weights
  return <div className="method-explainer">
    <p>{tr("每个网站只排一次。合并该网站实际检测到的分组和模型，失败记录也会计入。推广位、用户星级与评论、热度、倍率和个人验真均不计分。")}</p>
    <p><VerificationEligibility minChecks={w.minChecks}/></p>
    <p>{tr("稳定性榜汇总有记录的 API 监测对象，要求有效采样覆盖至少")} {w.coverage}{tr("% 且有成功调用。托管探测按首次执行时间和各时段的全局频率计算计划次数。未到计划时间的空档不计缺测。")}</p>
    <p>{tr("综合榜需同时满足上述条件。综合分 =")} {w.verification} {tr("× 验真通过率下限 +")} {w.availability} {tr("× API 可用率下限。两项都使用 95% Wilson 置信区间下限，减少少量测试造成的偶然高分。同分优先看验真次数和最近验真得分。")}</p>
  </div>
}
function ScoreCell({row}:{row:RankedSite}){
  const {r}=useApp()
  if(row.reason){
    const minimum=row.reason.match(/^验真不足 (\d+) 次$/)
    return <span className="rank-reason">{minimum?tr("验真不足 {{count}} 次",{count:minimum[1]}):tr(row.reason)}</span>
  }
  const axes=Object.keys(factorNames) as (keyof typeof factorNames)[]
  const values=axes.map(key=>row[key]*settings.weights[key])
  const title=axes.map((key,i)=>tr(factorNames[key])+" "+values[i].toFixed(2)+tr(" 分")).join(" · ")
  if(r.board!=="total")return <b className="rank-value">{percent(row.score)}</b>
  return <div className="rank-value" title={title} aria-label={title}>
    <b>{row.score?.toFixed(2)}</b><span>{axes.map((key,i)=><i key={key} className={key} style={{width:values[i]+"%"}}/>)}</span>
  </div>
}
function Row({row}:{row:RankedSite}){
  const {r}=useApp()
  const {p,group,model,metrics,rank}=row
  const path=sitePath(p,group,model)+"&period="+r.period
  const entry=row.report
  return <div className="rank-row">
    <RankNumber rank={rank}/>
    <div className="list-provider"><Link to={path} aria-label={p.name+tr(" 详情")}><SiteMark p={p} size={31}/></Link>
      <div className="provider-heading"><Link to={path}><b>{p.name}</b></Link><DishonestMark p={p}/></div></div>
    <ScoreCell row={row}/>
    <span className="rank-passes"><small>{tr("验真通过")} </small>{row.count?row.passed+" / "+row.count:"—"}</span>
    {!entry&&isPageHidden("verify",settings.branding.hiddenPages)?<span className="rank-check">—</span>:
      <Link data-label={tr("验真")} title={entry?tr(verdicts[reportOutcome(entry)]):tr("发起验真")} className={"rank-check"+(entry?" scored "+outcomeTone(reportOutcome(entry)):"")} to={entry?"check/"+entry.id:group&&model?verifyLink(p.id,group.id,model.id):"verify?service="+p.id}>
      {entry?<CompactScore report={entry}/>:tr("去验真")}<ChevronRight size={13}/></Link>}
    <span className="rank-uptime"><small>{tr("可用率")} </small>{percent(metrics.uptime)}</span>
    <Link to={path+"&section=checks"} className="rank-count" title={tr("监测对象")+" "+formatCount(row.targets)+" · "+tr("有效 / 计划采样")+" "+formatCount(metrics.coverage)+" / "+formatCount(metrics.expected)}><small>{tr("采样")} </small>{formatCount(metrics.coverage)} <span> / {formatCount(metrics.expected)}</span></Link>
    <Heat p={p}/>
  </div>
}
export function Leaderboard(){
  const {r,patch,go}=useApp()
  const [expanded,toggle]=useState(false)
  const {list,eligible}=rankings(r.period,r.board)
  const subset=r.excluded?list.slice(eligible):list.slice(0,eligible)
  const info=paginate(subset,r.num,r.size)
  const showProviders=!isPageHidden("providers",settings.branding.hiddenPages)
  const w=settings.weights
  return <section className="wrap page leader-page">
    <div className="simple-head">
      <div><h1>{tr("服务商排行榜")}</h1><p>{tr("按网站汇总公开验真和 API 可用性，每家服务商只上榜一次。")}</p></div>
      <span className="as-of"><Clock3 size={14}/>{tr(stampLabel())} {shortStamp()}</span>
    </div>
    <div className="board-bar"><nav className="lab-tabs" aria-label={tr("榜单类型")}>
      {(Object.keys(boards) as Board[]).map(key=><button key={key} aria-current={r.board===key?"page":undefined}
        onClick={()=>patch({board:key,excluded:false})}>{tr(boards[key])}</button>)}
    </nav><PeriodPicker includeDay={false}/></div>
    <div className="rank-meta">
      <div className="rank-scope"><button aria-pressed={!r.excluded} onClick={()=>patch({excluded:false})}>{tr("已入榜")} <b>{eligible}</b></button>
        <button aria-pressed={r.excluded} onClick={()=>patch({excluded:true})}>{tr("未入榜")} <b>{list.length-eligible}</b></button></div>
      {r.board==="total"&&<div className="score-legend"><span>{tr("稳定性")} {w.availability}%</span><span>{tr("验真")} {w.verification}%</span></div>}
      <button className="rank-explain" onClick={()=>toggle(!expanded)} aria-expanded={expanded}><Info size={14}/>{tr("排名规则")}<ChevronDown size={13}/></button>
    </div>
    {expanded&&<RankingMethod/>}
    {info.total?<><div className="rank-list">
      <div className="rank-row list-head"><span>{tr("排名")}</span><span>{tr("服务商")}</span><span>{r.excluded?tr("未入榜原因"):({total:tr("综合得分"),availability:tr("可用率下限"),verification:tr("通过率下限")})[r.board]}</span>
        <span>{tr("验真通过 / 总数")}</span><span>{tr("最近验真")}</span><span>{tr("可用率")}</span><span>{tr("有效 / 计划采样")}</span><span>{tr("热度")}</span></div>
      {info.rows.map(row=><Row key={row.p.id} row={row}/>)}
    </div><Pager info={info}/></>:<NoResults title={r.excluded?tr("没有被排除的服务商"):tr("暂无符合条件的服务商")}
      description={tr("可切换榜单或时间范围。")}
      action={list.length?r.excluded?tr("查看已入榜"):tr("查看未入榜原因"):showProviders?tr("返回服务商库"):tr("返回首页")}
      reset={()=>list.length?patch({excluded:!r.excluded}):go(showProviders?"#/providers":"#/")}/>}
    <p className="lab-help rank-caption"><ChartNoAxesColumn size={15}/><span>{tr("热度由独立访问、主动探测、公开验真与星级评价共同计算。")} <Link newTab className="read-link" to="positions?section=heat">{tr("展示口径")}</Link></span></p>
  </section>
}
