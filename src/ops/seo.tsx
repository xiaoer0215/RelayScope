import {tr} from "../i18n"
import {useEffect,useState} from "react"
import {ArrowUpRight,Globe2,Search} from "lucide-react"
import {Block,EditActions,Flag,useOps} from "./context"
import {Input} from "../ui/input"
import type {Branding} from "../config"
import type {Target} from "../health"
import {hasPermission} from "../access"

export function MonitoringSource({value,onChange}:{value:Target,onChange?:(target:Target)=>void}){
  const {data}=useOps()
  const editable=!!onChange
  const title=tr("默认监测来源")
  const choices=[
    ["api",tr("API 调用"),tr("检测指定分组和模型的接口响应")],
    ["web",tr("官网在线"),tr("检测官网是否可访问和响应")]
  ] as const
  const Tag=editable?"label":"div"
  return <Block title={title} hint={tr("未指定监测来源时，首页、服务商库和可用性页面使用此设置。")}
    action={!editable&&hasPermission(data.access,"branding")&&<a href="#branding" className="read-link">{tr("设置默认来源")}<ArrowUpRight size={14}/></a>}>
    <div className="ops-source-grid" role={editable?"radiogroup":"group"} aria-label={title}>
      {choices.map(([target,label,description])=>{
        const selected=value===target
        return <Tag key={target} className={"ops-source-card"+(selected?" active":"")+(editable?" cursor-pointer":"")}>
          {editable?<input className="shrink-0 accent-emerald-700" type="radio" name="defaultTarget" aria-label={label} aria-describedby={"monitor-source-"+target} value={target} checked={selected} onChange={()=>onChange(target)}/>:<span className="ops-source-dot"/>}
          <span className="grid min-w-0 gap-1"><b>{label}</b><small id={"monitor-source-"+target}>{description}</small></span>
          {selected&&<em>{tr("默认")}</em>}
        </Tag>
      })}
    </div>
  </Block>
}

export function SeoSettings(){
  const {data,save}=useOps()
  const [draft,update]=useState(data.settings.branding)
  useEffect(()=>update(data.settings.branding),[data.settings.branding.revision])
  const set=(values:Partial<Branding>)=>update(prev=>({...prev,...values}))
  const publicSite=data.mode==="live"&&draft.indexable
  return <form className="ops-form seo-panel" onSubmit={async event=>{
    event.preventDefault()
    const result=await save<Branding>("branding",draft,tr("网站设置已保存"))
    if(result)update(result)
  }}>
    <MonitoringSource value={draft.defaultTarget??"api"} onChange={defaultTarget=>set({defaultTarget})}/>
    <Block title={tr("网站资料")} hint={tr("用于导航、首页和搜索结果。服务商详情会自动加入名称和域名。")}>
      <div className="form-grid">
        <label>{tr("网站名称")}<Input name="name" required maxLength={36} value={draft.name} onChange={e=>set({name:e.target.value})}/></label>
        <label>{tr("网站副标题")}<Input name="subtitle" required maxLength={96} value={draft.subtitle} onChange={e=>set({subtitle:e.target.value})}/></label>
        <label className="full">{tr("关键词")}<Input name="keywords" maxLength={250} value={draft.keywords} placeholder={tr("用逗号分隔")} onChange={e=>set({keywords:e.target.value})}/></label>
        <label className="full">{tr("网站描述")}<textarea required rows={3} name="description" maxLength={320} value={draft.description} onChange={e=>set({description:e.target.value})}/></label>
      </div>
      <section className="seo-preview mx-5 mb-5 rounded-md border p-4">
        <h3 className="mb-3 flex items-center gap-2"><Search size={15}/>{tr("搜索结果预览")}</h3>
        <small className="flex items-center gap-1.5"><Globe2 size={14}/>{location.origin}</small>
        <strong className="mt-1 block text-lg font-medium">{draft.subtitle} · {draft.name}</strong>
        <p>{draft.description}</p>
      </section>
    </Block>
    <Block title={tr("搜索引擎")} action={<Flag on={publicSite}>{publicSite?tr("允许收录"):tr("禁止收录")}</Flag>}>
      <div className="grid gap-4 p-5 text-sm">
        <label className="flex items-center gap-2"><input name="indexable" type="checkbox" checked={draft.indexable} onChange={e=>set({indexable:e.target.checked})}/>{tr("允许搜索引擎收录公开页面")}</label>
        <label className="flex items-center gap-2"><input name="sitemap" type="checkbox" checked={draft.sitemap} onChange={e=>set({sitemap:e.target.checked})}/>{tr("自动生成网站地图")}</label>
        <p className="ops-help">{tr("仅收录公开页面、已展示的真实服务商和模型。后台、个人资料与私人报告始终排除。")}</p>
        <div className="ops-links flex-wrap">
          <a className="read-link" href="/robots.txt" target="_blank" rel="noreferrer">robots.txt <ArrowUpRight size={14}/></a>
          {data.settings.branding.sitemap&&data.settings.branding.indexable&&data.mode==="live"&&<a href="/sitemap.xml" target="_blank" className="read-link" rel="noreferrer">sitemap.xml <ArrowUpRight size={14}/></a>}
        </div>
      </div>
    </Block>
    <EditActions text={tr("保存网站设置")}/>
  </form>
}
