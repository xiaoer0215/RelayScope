import {useState} from "react"
import {ChevronDown,Eye,EyeOff,Search} from "lucide-react"
import {tr} from "./i18n"
import {models,protocols,publishedGroups,ratioText,type Group,type Protocol,type Provider} from "./data"
import {planModels} from "./market-prices"
import {bootCatalog,timestamp} from "./api"
import type {DeclaredModels} from "./community"
import {useMemberAction} from "./member-forms"
import {useResource} from "./verify"
import {Button} from "./ui/button"
import {Input} from "./ui/input"

export type GroupOptions={revision:number,probeLine?:string,checkedAt?:number,declarations?:DeclaredModels[],groups:{
  id:string,planId?:string,name:string,count:number,modelIds:string[],protocol:Protocol,ratio:number|null,hidden:boolean
}[]}

export function ownerPlans(item:GroupOptions){
  const catalog=new Map(models.map(model=>[model.id,model]))
  const routes:Group[]=item.groups.map(g=>({...g,use:"",concurrency:null,rpm:null,
    models:g.modelIds.map(id=>catalog.get(id)??{id,name:id,alias:id,brand:"",family:"",type:"",vendor:""})}))
  // Public listings and authorization use the native route for each model.
  // Visibility is saved by plan, including compatible routes with no extra models.
  return publishedGroups(routes).map(routes=>{
    const id=routes[0].planId??routes[0].id
    const group=item.groups.find(g=>g.id===id)??routes[0]
    const all=item.groups.filter(g=>(g.planId??g.id)===id)
    return {id,name:group.name,ratio:group.ratio,hidden:all.every(g=>g.hidden),entries:planModels(routes),
      protocols:[...new Set(routes.map(row=>protocols[row.protocol].name))]}
  })
}
type VisibilityProps={site:Provider,close:(revision?:number)=>void}
export function GroupVisibility({site,close}:VisibilityProps){
  const {item,error}=useResource<GroupOptions>("account/site-groups?service="+site.id)
  if(error)return <div className="visibility-options"><p role="alert">{error}</p><Button onClick={()=>close()}>{tr("关闭")}</Button></div>
  if(!item)return <p role="status">{tr("正在加载分组…")}</p>
  return <VisibilityEditor site={site} close={close} item={item}/>
}
export function VisibilityEditor({site,item,close}:VisibilityProps&{item:GroupOptions}){
  const {send,busy,fail}=useMemberAction()
  const [selected,change]=useState<string[]>()
  const [query,search]=useState("")
  const [expanded,expand]=useState("")
  const groups=ownerPlans(item)
  const hidden=new Set(selected??groups.filter(g=>g.hidden).map(g=>g.id))
  const changed=groups.some(g=>g.hidden!==hidden.has(g.id))
  const keyword=query.trim().toLowerCase()
  const match=(value:string)=>value.toLowerCase().includes(keyword)
  const total=new Set(groups.flatMap(g=>g.entries.map(m=>m.model.id))).size
  const results=groups.filter(g=>match(g.name)||g.protocols.some(match)||g.entries.some(({model})=>match(model.alias)||match(model.name)))
  const other=(item.declarations??[]).filter(g=>match(g.name)||g.aliases.some(match))
  function setVisible(ids:string[],show:boolean){
    const next=new Set(hidden)
    for(const id of ids)if(show)next.delete(id);else next.add(id)
    change([...next])
  }
  return <form className="visibility-options" onSubmit={async e=>{
    e.preventDefault()
    if(!changed||busy)return
    const saved=await send<{revision:number}>("account/site-groups",{service:site.id,revision:item.revision,hidden:[...hidden]},tr("已更新分组展示"),false)
    if(!saved)return
    close(saved.revision)
    try{await bootCatalog()}catch{fail(tr("刷新后查看最新资料"))}
  }}>
    <header><b>{tr("对外展示的分组")}</b><span>{groups.length-hidden.size} / {groups.length} {tr("个分组")}{total>0&&<> · {total} {tr("款模型")}</>}</span></header>
    <p>{tr("取消勾选后，公开页面将隐藏该分组，已有探测配置和历史记录会保留。")}</p>
    <div className="visibility-filter">
      <div><Search size={15} aria-hidden="true"/><Input type="search" placeholder={tr("搜索分组或模型")} aria-label={tr("搜索分组或模型")} value={query}
        onKeyDown={e=>{if(e.key==="Enter")e.preventDefault()}} onChange={e=>search(e.target.value)}/></div>
      {item.checkedAt&&<small>{tr("上次同步")} <bdi>{timestamp(item.checkedAt)}</bdi></small>}
    </div>
    {!!results.length&&<div className="visibility-bulk">
      <Button size="sm" type="button" variant="outline" disabled={busy||results.every(g=>hidden.has(g.id))} onClick={()=>setVisible(results.map(g=>g.id),false)}><EyeOff/>{tr("隐藏所列分组")}</Button>
      <Button size="sm" type="button" variant="outline" disabled={busy||results.every(g=>!hidden.has(g.id))} onClick={()=>setVisible(results.map(g=>g.id),true)}><Eye/>{tr("恢复所列分组")}</Button>
      <small role="status">{results.length} {tr("个分组")}</small>
    </div>}
    <fieldset disabled={busy} aria-label={tr("分组与型号")}>
      {results.map(g=>{
        const open=expanded===g.id
        const region="group-"+site.id+"-"+g.id
        return <div key={g.id} className="visibility-row" data-expanded={open}>
          <div>
            <label>
              <input type="checkbox" checked={!hidden.has(g.id)} onChange={e=>setVisible([g.id],e.target.checked)}/>
              <span><bdi>{g.name}</bdi><small>{g.protocols.join(" / ")} · <bdi>{tr(ratioText(g.ratio))}</bdi></small></span>
            </label>
            <button type="button" aria-expanded={open} aria-controls={region} title={tr(open?"收起型号":"查看型号")}
              aria-label={g.name+" · "+tr(open?"收起型号":"查看型号")} onClick={()=>expand(open?"":g.id)}>
              {g.entries.length} {tr("款模型")}<ChevronDown size={14}/></button>
          </div>
          <ul hidden={!open} id={region}>
            {open&&g.entries.map(({model:m})=><li key={m.id} data-match={!!keyword&&(match(m.name)||match(m.alias))}><bdi>{m.name}</bdi>{m.name!==m.alias&&<code dir="ltr">{m.alias}</code>}</li>)}
          </ul>
        </div>
      })}
      {other.length>0&&<div className="declared-models">
        <b>{tr("官网声明")}</b><small>{tr("以下型号尚未关联平台目录，暂不参与探测。")}</small>
        {other.map(g=><div key={g.name}><strong><bdi>{g.name}</bdi> · {g.aliases.length} {tr("款模型")}</strong><ul>
          {g.aliases.map(alias=><li key={alias} data-match={!!keyword&&match(alias)}><code dir="ltr">{alias}</code></li>)}
        </ul></div>)}
      </div>}
      {!results.length&&!other.length&&<p role="status">{tr(keyword?"没有匹配的分组或模型":"尚未公布分组及倍率。")}</p>}
    </fieldset>
    <footer><Button variant="outline" type="button" disabled={busy} onClick={()=>close()}>{tr("取消")}</Button>
      <Button disabled={busy||!changed} type="submit">{tr("保存")}</Button></footer>
  </form>
}
