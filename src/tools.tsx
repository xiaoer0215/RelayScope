import {ArrowUpRight,BookOpen,Braces,CodeXml,Download,Globe,MessageSquare,Search,Terminal,X} from "lucide-react"
import {tr} from "./i18n"
import {Crumbs,NoResults} from "./shared"
import {Link,urlFor,useApp} from "./state"
import {toolCategories,tools,toolsDescription,type ToolEntry,type ToolCategory} from "./tool-catalog"
import {Button} from "./ui/button"
import {Input} from "./ui/input"
import {NativeSelect} from "./ui/native-select"
import {ModelIcon} from "./visuals"

const categoryIcons={cli:Terminal,editor:CodeXml,client:MessageSquare,api:Braces}
const categories=Object.keys(toolCategories) as ToolCategory[]
const destinations={
  download:{Icon:Download,label:"官方下载"},
  guide:{Icon:BookOpen,label:"安装指南"},
  website:{Icon:Globe,label:"访问官网"}
} as const

function ToolLink({tool}:{tool:ToolEntry}){
  const {Icon:Action,label}=destinations[tool.destination]
  return <a className="group flex min-w-0 items-start gap-3 rounded-md border border-border bg-white p-4 hover:border-orange-300 hover:bg-orange-50/30 focus-visible:border-orange-400"
    href={tool.url} rel="noopener noreferrer" target="_blank">
    <span aria-hidden="true" className="grid size-10 shrink-0 place-items-center rounded-md border border-border bg-white text-slate-600">
      <ModelIcon model={{brand:tool.icon}} size={25}/>
    </span>
    <span className="flex min-w-0 flex-1 flex-col gap-1 self-stretch [overflow-wrap:anywhere]">
      <span className="flex items-center justify-between gap-2"><bdi className="text-[15px] font-semibold text-slate-900">{tr(tool.name)}</bdi>
        <ArrowUpRight size={16} aria-hidden="true" className="text-slate-400 group-hover:text-orange-700"/></span>
      <span className="grow text-[13px] leading-relaxed text-slate-600">{tr(tool.description)}</span>
      <span className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
        <span className="inline-flex items-center gap-1 font-medium text-orange-700"><Action size={13} aria-hidden="true"/>{tr(label)}</span>
        <bdi dir="ltr" className="text-slate-500">{new URL(tool.url).hostname.replace(/^www\./,"")}</bdi>
      </span>
    </span>
  </a>
}

export function Tools(){
  const {r,patch,go}=useApp()
  const filters=(["",...categories] as const).map(category=>({
    category,label:tr(category?toolCategories[category]:"全部"),
    path:urlFor({...r,toolCategory:category,num:1})
  }))
  const query=r.q.trim().toLowerCase()
  const visible=tools.filter(tool=>!query||[tool.name,tr(tool.name),tool.keywords,tr(tool.description),tr(toolCategories[tool.category]),new URL(tool.url).hostname]
    .some(text=>text?.toLowerCase().includes(query)))
  const sections=categories.filter(category=>!r.toolCategory||category===r.toolCategory)
    .map(category=>({category,items:visible.filter(tool=>tool.category===category)}))
    .filter(section=>section.items.length>0)
  return <section className="wrap page tools-directory">
    <Crumbs label={tr("工具导航")}/>
    <header className="mb-5 flex flex-wrap items-center justify-between gap-4">
      <div className="min-w-0"><h1>{tr("工具导航")}</h1><p className="mt-1 text-[13px] text-pretty text-slate-600">{tr(toolsDescription)}</p></div>
      <div role="search" className="flex w-full min-w-0 items-center gap-2 sm:w-[345px]">
        <div className="search-box min-w-0 flex-1">
          <Search size={16} aria-hidden="true"/>
          <Input type="search" maxLength={70} aria-label={tr("搜索工具")} placeholder={tr("搜索工具")} value={r.q} onChange={event=>patch({q:event.target.value})}/>
          {r.q&&<Button type="button" variant="ghost" size="icon-sm" aria-label={tr("清空搜索")} onClick={()=>patch({q:""})}><X/></Button>}
        </div>
        <NativeSelect className="w-[42%] min-w-0 max-w-48 sm:hidden [&>select]:h-[39px] [&>select]:text-ellipsis"
          aria-label={tr("工具分类")} value={r.toolCategory} onChange={event=>{
            const filter=filters.find(item=>item.category===event.target.value)
            if(filter)go(filter.path)
          }}>
          {filters.map(({category,label})=><option key={category} value={category}>{label}</option>)}
        </NativeSelect>
      </div>
    </header>
    <nav aria-label={tr("工具分类")} className="mb-6 hidden flex-wrap gap-1 border-b border-border pb-3 sm:flex">
      {filters.map(({category,label,path})=><Link key={category} to={path} aria-current={r.toolCategory===category?"page":undefined}
        className="inline-flex min-h-9 items-center rounded-md px-3 text-[13px] font-medium text-slate-600 hover:bg-slate-50 aria-[current=page]:bg-orange-50 aria-[current=page]:text-orange-800">
        {label}</Link>)}
    </nav>
    {sections.map(({category,items})=>{
      const Icon=categoryIcons[category]
      return <section key={category} className="mb-7" aria-labelledby={"tools-"+category}>
        <h2 id={"tools-"+category} className="mb-3 flex items-center gap-2 text-[17px]"><Icon size={18} aria-hidden="true"/>{tr(toolCategories[category])}</h2>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">{items.map(tool=><ToolLink key={tool.name} tool={tool}/>)}</div>
      </section>
    })}
    {!sections.length&&<NoResults title={tr("没有匹配的工具")} reset={()=>patch({q:"",toolCategory:""})}/>}
  </section>
}
