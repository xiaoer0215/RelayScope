import {tr} from "./i18n"
import {useMemo} from "react"
import {ArrowRight,ChevronRight,Layers3} from "lucide-react"
import {planCount,sitePath,type Provider,type Model} from "./data"
import {relatedProviders} from "./recommendations"
import {Link} from "./state"
import {DishonestMark,Heat} from "./community-context"
import {SiteMark} from "./visuals"
import {Card} from "./ui/card"

export function RelatedProviders({p,model}:{p:Provider,model?:Model}){
  const items=useMemo(()=>relatedProviders(p,model).map(item=>item.model?item:{...item,reason:tr(item.reason)}),[p,model])
  if(!items.length)return null
  const topic=p.topics.find(t=>t!=="综合接入")
  const all=model?"providers?family="+model.brand+"&variant="+model.id:topic?"providers?topic="+encodeURIComponent(topic):"providers"
  return <section className="related-providers" aria-labelledby="related-title">
    <header className="station-heading">
      <h2 id="related-title">{tr("同类服务商")}</h2>
      <Link to={all} className="read-link">{tr("查看更多")}<ArrowRight size={14}/></Link>
    </header>
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
      {items.map(({provider,reason,group,model:shared})=><Card key={provider.id} size="sm" className="related-card relative min-w-0 h-full gap-3 rounded-md p-4">
          <div className="flex min-w-0 items-center gap-2.5">
            <SiteMark p={provider} size={32}/>
            <div className="min-w-0 grow"><h3 className="truncate" title={provider.name}><Link to={group?sitePath(provider,group,shared):"site/"+provider.id}
              aria-label={tr("查看 ")+provider.name+tr("，同样支持 ")+reason}>{provider.name}</Link></h3><DishonestMark p={provider}/>
              <div className="truncate text-xs" title={reason}>{tr("同样支持")} {reason}</div>
            </div>
            <ChevronRight size={15}/>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="flex items-center gap-1"><Layers3 size={13}/>{planCount(provider)?planCount(provider)+tr(" 个分组"):tr("分组待补充")}</span>
            <Heat p={provider}/>
          </div>
        </Card>)}
    </div>
  </section>
}
