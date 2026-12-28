import {newTabProps,tr} from "../i18n"
import {useEffect,useState} from "react"
import {ArrowUpRight,Globe2,PanelLeft,Search} from "lucide-react"
import {cn} from "../ui/utils"
import {Block,EditActions,Flag,useOps} from "./context"
import {Input} from "../ui/input"
import {FieldHelp} from "../ui/field-help"
import {Checkbox} from "../ui/checkbox"
import {accountPageOptions,publicPageOptions} from "../page-visibility"
import {defaultBranding,type Branding} from "../config"
import type {Target} from "../health"
import {hasPermission} from "../access"
import {HomeVerificationSettings} from "./home-verification-settings"

export function MonitoringSource({value,onChange}:{value:Target,onChange?:(target:Target)=>void}){
  const {data}=useOps()
  const editable=!!onChange
  const title=tr("默认监测来源")
  const choices=[
    ["api",tr("API 调用"),tr("检测指定分组和模型的接口响应")],
    ["web",tr("在线率"),tr("检测官网是否可访问和响应")]
  ] as const
  const Tag=editable?"label":"div"
  return <Block title={title} help={tr("未指定监测来源时，首页、服务商库和可用性页面使用此设置。")}
    action={!editable&&hasPermission(data.access,"branding")&&<a href="#branding" className="read-link">{tr("设置默认来源")}<ArrowUpRight size={14}/></a>}>
    <div className={cn("ops-source-grid grid grid-cols-1 px-(--work-pad)",editable?"gap-3 py-4 @min-[761px]/admin:grid-cols-2":"gap-2 py-3")} role={editable?"radiogroup":"group"} aria-label={title}>
      {choices.map(([target,label,description])=>{
        const selected=value===target
        return <Tag key={target} className={cn("ops-source-card flex min-w-0 items-center gap-2.5 rounded-md border has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-emerald-700",
          editable?"cursor-pointer px-3.5 py-3":"px-3 py-2.5",
          selected?"active border-emerald-200 bg-emerald-50/60":"border-ops-line bg-slate-50/70")}>
          {editable?<input className="shrink-0 accent-emerald-700" type="radio" name="defaultTarget" aria-label={label} aria-describedby={"monitor-source-"+target} value={target} checked={selected} onChange={()=>onChange(target)}/>:<span className={cn("ops-source-dot size-[9px] flex-none rounded-full",selected?"bg-emerald-600 ring-3 ring-emerald-100":"bg-slate-400")}/>}
          <span className="grid min-w-0 gap-1"><b className="text-ops-body text-slate-800">{label}</b><small className="text-[12px] wrap-anywhere text-ops-muted" id={"monitor-source-"+target}>{description}</small></span>
          {selected&&<em className="ms-auto flex-none rounded bg-emerald-100 px-1.5 py-0.5 text-[11px] text-emerald-800 not-italic">{tr("默认")}</em>}
        </Tag>
      })}
    </div>
  </Block>
}

export function NavigationShortcut(){
  return <a className="ops-navigation-shortcut flex flex-wrap items-center gap-3 rounded-md border border-slate-200 bg-white px-4 py-3 hover:border-orange-200" href="#navigation">
      <PanelLeft size={18} className="text-orange-600"/><strong className="text-sm">{tr("导航与侧栏")}</strong>
      <span className="text-xs text-slate-500">{tr("公开导航")} · {tr("用户中心侧栏")}</span><ArrowUpRight size={15} className="ms-auto"/>
    </a>
}

export function NavigationSettings(){
  const {data,save,busy}=useOps()
  const saved=data.settings.branding
  const [draft,update]=useState(saved)
  useEffect(()=>update(saved),[saved.revision])
  const hidden=draft.hiddenPages??[]
  const groups=[
    {title:tr("公开导航"),icon:Globe2,options:publicPageOptions},
    {title:tr("用户中心侧栏"),icon:PanelLeft,options:accountPageOptions}
  ]
  return <form className="ops-form navigation-settings grid min-w-0 items-start gap-(--work-gap)" onSubmit={async event=>{
    event.preventDefault()
    const result=await save<Branding>("branding",draft,tr("网站设置已保存"))
    if(result)update(result)
  }}>
    <p className="text-sm leading-6 text-slate-600">{tr("取消勾选并保存后，相关入口将隐藏，页面和专属接口将返回 404。已有数据将保留。")}</p>
    {groups.map(({title,icon:Icon,options})=>{
      const rows=Object.entries(options)
      const selected=rows.filter(([path])=>!hidden.includes(path)).length
      return <Block key={title} title={title} action={<span className="flex items-center gap-2 text-xs tabular-nums text-slate-500"><Icon size={16}/>{selected} / {rows.length}</span>}>
        <fieldset disabled={busy} className="grid min-w-0 grid-cols-1 gap-2 p-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          <legend className="sr-only">{title}</legend>
          {rows.map(([path,label])=>{
            const shown=!hidden.includes(path)
            return <label key={path} data-visible={shown} className="data-[visible=false]:border-dashed data-[visible=false]:bg-slate-50 data-[visible=false]:text-slate-600 data-[visible=true]:hover:bg-orange-50/60 flex min-w-0 cursor-pointer items-center gap-3 rounded-md border border-slate-200 px-3 py-2.5 text-sm hover:border-orange-200">
              <Checkbox name="visiblePage" value={path} checked={shown} onCheckedChange={visible=>update(prev=>{
                const pages=prev.hiddenPages??[]
                return {...prev,hiddenPages:visible?pages.filter(item=>item!==path):[...pages,path]}
              })}/>
              <span className="min-w-0 break-words">{tr(label)}</span>
              {!shown&&<span className="ms-auto text-xs text-slate-500">{tr("已隐藏")}</span>}
            </label>
          })}
        </fieldset>
      </Block>
    })}
    <EditActions text={tr("保存网站设置")}/>
  </form>
}

export function SeoSettings(){
  const {data,save}=useOps()
  const [draft,update]=useState(data.settings.branding)
  useEffect(()=>update(data.settings.branding),[data.settings.branding.revision])
  const set=(values:Partial<Branding>)=>update(prev=>({...prev,...values}))
  const publicSite=data.mode==="live"&&draft.indexable
  // Localize built-in copy for display only. Saving an unrelated setting must preserve the stored source.
  const display=(key:"subtitle"|"keywords"|"description")=>draft[key]===defaultBranding[key]?tr(draft[key]):draft[key]
  return <form className="ops-form seo-panel grid min-w-0 items-start gap-(--work-gap)" onSubmit={async event=>{
    event.preventDefault()
    const result=await save<Branding>("branding",draft,tr("网站设置已保存"))
    if(result)update(result)
  }}>
    <NavigationShortcut/>
    <MonitoringSource value={draft.defaultTarget??"api"} onChange={defaultTarget=>set({defaultTarget})}/>
    <HomeVerificationSettings value={draft.homeVerificationModels} popular={draft.homeVerificationPopularModels}
      update={homeVerificationModels=>set({homeVerificationModels})}
      updatePopular={homeVerificationPopularModels=>set({homeVerificationPopularModels})}/>
    <Block title={tr("网站资料")} help={tr("用于导航、首页和搜索结果。服务商详情会自动加入名称和域名。")}>
      <div className="form-grid">
        <label>{tr("网站名称")}<Input name="name" required maxLength={36} value={draft.name} onChange={e=>set({name:e.target.value})}/></label>
        <label>{tr("网站副标题")}<Input name="subtitle" required maxLength={96} value={display("subtitle")} onChange={e=>set({subtitle:e.target.value})}/></label>
        <label className="full">{tr("关键词")}<Input name="keywords" maxLength={250} value={display("keywords")} placeholder={tr("用逗号分隔")} onChange={e=>set({keywords:e.target.value})}/></label>
        <label className="full">{tr("网站描述")}<textarea required rows={3} name="description" maxLength={320} value={display("description")} onChange={e=>set({description:e.target.value})}/></label>
        <div className="full grid min-w-0 gap-1.5 text-ops-body font-[550] text-slate-700">
          <div className="flex items-center gap-1.5">
            <label htmlFor="footer-note">{tr("页脚说明")}</label>
            <FieldHelp label={tr("页脚说明")} text={tr("显示在全站页脚的网站副标题下方。留空并保存可恢复各语言的默认说明。")}/>
            <small className="ms-auto text-xs font-normal text-ops-muted tabular-nums" dir="ltr">{draft.footerNote.length} / 160</small>
          </div>
          <textarea id="footer-note" rows={2} name="footerNote" maxLength={160} dir="auto" placeholder={tr("评测结果仅代表指定型号、分组与时段。")}
            value={draft.footerNote} onChange={e=>set({footerNote:e.target.value})}/>
        </div>
      </div>
      <section className="seo-preview mx-5 mb-5 rounded-md border border-border bg-slate-50 p-4 wrap-anywhere">
        <h3 className="mb-3 flex items-center gap-2"><Search size={15}/>{tr("搜索结果预览")}</h3>
        <small className="flex items-center gap-1.5 text-[#3b655d]"><Globe2 size={14}/>{location.origin}</small>
        <strong className="mt-1 block text-lg font-medium text-[#2548a7]">{display("subtitle")} · {draft.name}</strong>
        <p className="my-[3px] text-ops-body leading-[1.65] text-ops-muted">{display("description")}</p>
      </section>
    </Block>
    <Block title={tr("搜索引擎")} action={<Flag on={publicSite}>{publicSite?tr("允许收录"):tr("禁止收录")}</Flag>}>
      <div className="grid gap-4 p-5 text-sm">
        <label className="flex items-center gap-2"><input name="indexable" type="checkbox" checked={draft.indexable} onChange={e=>set({indexable:e.target.checked})}/>{tr("允许搜索引擎收录公开页面")}</label>
        <label className="flex items-center gap-2"><input name="sitemap" type="checkbox" checked={draft.sitemap} onChange={e=>set({sitemap:e.target.checked})}/>{tr("自动生成网站地图")}</label>
        <p className="ops-help">{tr("网站地图包含公开报告、已收录的服务商和模型，排除私密、已撤回或过期的报告。")}</p>
        <div className="ops-links flex-wrap">
          <a className="read-link" href="/robots.txt" {...newTabProps()}>robots.txt <ArrowUpRight size={14}/></a>
          {data.settings.branding.sitemap&&data.settings.branding.indexable&&data.mode==="live"&&<a href="/sitemap.xml" {...newTabProps()} className="read-link">sitemap.xml <ArrowUpRight size={14}/></a>}
        </div>
      </div>
    </Block>
    <EditActions text={tr("保存网站设置")}/>
  </form>
}
