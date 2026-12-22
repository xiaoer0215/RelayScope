import {DrawingAssessmentPanel} from "./drawing-review"
import type {DrawingAssessment,DrawingReview} from "./pelican-review"
import {useState} from "react"
import {Bike,ArrowRight,BadgeCheck,BadgeAlert,BadgeHelp,History,RefreshCw} from "lucide-react"
import {Badge} from "./ui/badge"
import {Button} from "./ui/button"
import {DrawingPreview} from "./usage-report"
import {Duration} from "./verification-progress"
import {Link} from "./state"
import {language,tr} from "./i18n"
import {byId,models,sitePath} from "./data"
import {timestamp} from "./api"
import {useResource} from "./verify"

type Verdict=DrawingAssessment["verdict"]
type Example={service?:string,model:string,modelName?:string,groupId?:string,version:string,createdAt:number,verdict?:Verdict,animated?:boolean,durationMs?:number,outputTokens?:number}
const verdictLabels={clear:"未降智",suspect:"降智",unknown:"无法判断"} as const
const verdictIcons={clear:BadgeCheck,suspect:BadgeAlert,unknown:BadgeHelp} as const
function RideBadge({verdict="unknown"}:{verdict?:Verdict}){
  const Icon=verdictIcons[verdict]
  return <Badge className="ride-badge" variant="outline" data-verdict={verdict}>
    <Icon aria-hidden="true"/>{tr(verdict==="unknown"&&language!=="zh-CN"?"暂无法判断":verdictLabels[verdict])}
  </Badge>
}
function GalleryReview({version}:{version:string}){
  const {item,error}=useResource<{assessment:DrawingAssessment|null,review:DrawingReview|null}>("pelicans/"+version+"?review=1")
  if(!item)return <p role="status">{error||tr("读取中…")}</p>
  return <DrawingAssessmentPanel assessment={item.assessment} review={item.review}/>
}
function ReviewDetails({version}:{version:string}){
  const [open,toggle]=useState(false)
  return <details onToggle={event=>toggle(event.currentTarget.open)}><summary>{tr("查看降智判断与自评")}</summary>
    {open&&<GalleryReview version={version}/>}
  </details>
}

export function RecentPelicans({revision}:{revision:number}){
  const [refresh,setRefresh]=useState(0)
  const {item,error}=useResource<Example[]>("pelicans?recent=1",revision+"-"+refresh)
  return <section className="pelicans recent-rides">
    <header>
      <h2><History size={18}/>{tr("近期测试")}</h2>
      <Button type="button" variant="ghost" size="sm" onClick={()=>setRefresh(value=>value+1)}>
        <RefreshCw size={14}/>{tr("刷新")}
      </Button>
    </header>
    {!item||!item.length?<aside role="status">{error||tr(item?"暂无记录":"读取中…")}</aside>:
      <div>{item.map(row=>{
        const src="/api/v1/pelicans/"+encodeURIComponent(row.version)
        const model=row.modelName||models.find(m=>m.id===row.model)?.name||row.model||tr("自定义模型")
        return <article key={row.version}>
          <DrawingPreview src={src} still={row.animated===false?undefined:src+"?still=1"} caption={model} initialMoving={false} lazy/>
          <div className="ride-caption">
            <bdi>{model}</bdi>
            <RideBadge verdict={row.verdict}/>
          </div>
          <time dateTime={new Date(row.createdAt).toISOString()}>{timestamp(row.createdAt)}</time>
          {(row.durationMs!==undefined||row.outputTokens!==undefined)&&<p className="ride-usage-caption">
            {row.durationMs!==undefined&&<span>{tr("检测耗时")} <Duration ms={row.durationMs}/></span>}
            {row.outputTokens!==undefined&&<span>{tr("实际输出")} {row.outputTokens.toLocaleString(language)} Token</span>}
          </p>}
          <ReviewDetails version={row.version}/>
        </article>
      })}</div>}
  </section>
}

export function PelicanGallery({service}:{service?:string}){
  const {item,error}=useResource<Example[]>("pelicans"+(service?"?service="+encodeURIComponent(service):""))
  if(!item||error||service&&!item.length)return null
  return <section className="pelicans">
    <header><h2><Bike size={18}/>{tr("鹈鹕骑自行车")}</h2><small>{tr("同一道 SVG 绘图题，查看不同模型的表现")}</small></header>
    {item.length?<div>{item.slice(0,service?10:5).map(row=>{
      const site=row.service&&byId(row.service)
      if(!site)return null
      const group=site.groups.find(g=>g.id===row.groupId)
      const model=models.find(m=>m.id===row.model)
      const src="/api/v1/pelicans/"+encodeURIComponent(row.version)
      return <div key={row.version}>
        <article>
          <DrawingPreview src={src} still={row.animated===false?undefined:src+"?still=1"} caption={model?.name} initialMoving={false} lazy/>
          <footer>{service?<b>{group?.name}</b>:<Link className="read-link" to={sitePath(site,group,model)}>{site.name}<ArrowRight size={12}/></Link>}
            <span>{model?.name}</span>{service&&<span>{timestamp(row.createdAt)}</span>}
            {row.verdict&&<RideBadge verdict={row.verdict}/>}
          </footer>
        </article>
        <ReviewDetails version={row.version}/>
      </div>
    })}</div>:<aside>{tr("暂无作品，站点认领后可用专用令牌生成。")}<Link className="read-link" to="account/merchant">{tr("前往站长中心")}<ArrowRight size={14}/></Link></aside>}
  </section>
}
