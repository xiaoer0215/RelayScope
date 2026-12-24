import {tr} from "./i18n"
import {useEffect,useRef,useState} from "react"
import {ArrowRight,ChevronRight,Search,X} from "lucide-react"
import {defaults,families,formatCount,groupsForModel,models,protocols,sitePath,type Model} from "./data"
import {Link,useApp} from "./state"
import {Button} from "./ui/button"
import {Input} from "./ui/input"
import {NoResults,Crumbs,CopyButton} from "./shared"
import {ModelIcon,SiteMark} from "./visuals"
import {StatusDot} from "./monitor"
import {latestFor} from "./health"
import {monitorPath,paginate} from "./catalog"
import {newestModels} from "./market-prices"
import {modelReleaseDate} from "./model-releases"
import {Pager} from "./pagination"

export function SearchBox({placeholder,large=false}:{placeholder:string,large?:boolean}){
  const {r,patch}=useApp()
  const [value,setValue]=useState(r.q)
  const ref=useRef<HTMLInputElement>(null)
  useEffect(()=>{setValue(r.q)},[r.q])
  function apply(next:string){
    patch({q:next.trim().slice(0,70)})
    setValue(next.trim())
  }
  return <form className={"search-box"+(large?" main-search":"")} role="search" onSubmit={e=>{
    e.preventDefault();apply(value)
    if(large)document.getElementById("catalog")?.scrollIntoView({block:"start"})
  }}>
    <Search size={large?20:17}/>
    <Input ref={ref} type="search" maxLength={70} value={value} placeholder={placeholder} aria-label={placeholder}
      onChange={event=>{
        const text=event.target.value
        setValue(text)
        patch({q:text})
      }} onKeyDown={e=>{if(e.key==="Escape")apply("")}}/>
    {value&&<button className="clear" type="button" aria-label={tr("清除搜索")} onClick={()=>{apply("");ref.current?.focus()}}><X size={16}/></button>}
    {large&&<Button type="submit">{tr("搜索")}</Button>}
  </form>
}
export function ModelCatalog(){
  const {r,patch}=useApp()
  const query=r.q.trim().toLowerCase()
  const found=newestModels(models.filter(m=>(!r.family||r.family===m.brand)&&(!query||[m.name,m.alias,m.type,m.family,m.vendor,tr(m.type),tr(m.vendor)].join(" ").toLowerCase().includes(query))),model=>model)
  return <section className="wrap page">
    <Crumbs label={tr("模型库")}/>
    <div className="simple-head"><div><h1>{tr("模型库")}</h1><p>{tr("选择型号，查看各服务商支持的分组、协议与调用状态。")}</p></div><SearchBox placeholder={tr("查找模型名称或厂商")}/></div>
    <div className="families"><button aria-pressed={!r.family} onClick={()=>patch({family:""})}>{tr("全部模型")}</button>
      {families.map(m=><button key={m.brand} aria-pressed={m.brand===r.family} onClick={()=>patch({family:m.brand})}><ModelIcon model={m} size={17}/>{m.family}</button>)}
    </div>
    {found.length?<div className="model-grid">{found.map(m=>{
      const date=modelReleaseDate(m)
      return <Link key={m.id} to={"model/"+m.id} className="model-card">
        <ModelIcon model={m} size={31}/>
        <div><h3>{m.name}</h3><p>{tr(m.vendor)} · {tr(m.type)}{date&&<> · <time dateTime={date} title={tr("型号发布日期")+(m.releasedOn?"":" · models.dev")}>{date}</time></>}</p></div>
        <span>{formatCount(groupsForModel(m).length)} {tr("家服务商")}<ChevronRight size={15}/></span>
      </Link>})}</div>:<NoResults title={tr("没有匹配的模型")} reset={()=>patch(defaults)}/>}
  </section>
}
export function ModelPage({model}:{model:Model}){
  const {r}=useApp()
  const collection=groupsForModel(model)
  const info=paginate(collection,r.num,r.size)
  return <div className="wrap page">
    <Crumbs label={model.name} models/>
    <div className="model-heading">
      <ModelIcon model={model} size={44}/>
      <div><h1>{model.name}</h1><p>{tr(model.vendor)} · {tr(model.type)}</p></div>
      <div className="code-line"><code>{model.alias}</code><CopyButton text={model.alias} label={tr("复制模型标识")} compact/></div>
    </div>
    <div className="model-cta"><h2 className="section-heading">{tr("支持该模型的服务商")}<span>{formatCount(collection.length)}</span></h2>
      <Link to={"providers?q="+encodeURIComponent(model.alias)} className="read-link">{tr("查看调用表现")}<ArrowRight size={15}/></Link>
    </div>
    <div className="model-directory">{info.rows.map(({p,groups})=>
      <div className="model-provider" key={p.id}>
        <Link className="provider-name" to={sitePath(p,groups[0],model)}><SiteMark p={p}/>{p.name}</Link>
        <div className="group-links">{!groups.length&&<span>{tr("已收录型号 · 接入分组待确认")}</span>}{groups.map(g=><Link key={g.id} to={sitePath(p,g,model)}>{g.name}<span>{protocols[g.protocol].name}</span></Link>)}</div>
        {groups.length?<Link className="read-link" aria-label={tr("查看 ")+p.name+" "+groups[0].name+" "+model.name+tr(" 调用记录")} to={monitorPath(p,groups[0],"api",undefined,-1,model)}>
          <StatusDot status={latestFor(p,groups[0],"api",model).status}/><ChevronRight size={15}/>
        </Link>:<Link className="read-link" to={"site/"+p.id}>{tr("查看资料")}<ChevronRight size={15}/></Link>}
      </div>)}</div>
    <Pager info={info}/>
  </div>
}
