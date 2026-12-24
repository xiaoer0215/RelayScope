import {useState,type ReactNode} from "react"
import {Activity,ArrowUpRight,ChevronDown,KeyRound,Layers3,Plus,Search,ShieldCheck} from "lucide-react"
import {Link} from "./state"
import {tr} from "./i18n"
import {timestamp} from "./api"
import {activeLine} from "./config"
import {models,protocols,ratioText,type Protocol,type Provider} from "./data"
import type {GrantInfo} from "./contracts"
import {useResource} from "./verify"
import {grantAdvice,grantSummary,monitorPoint} from "./grant-summary"
import {EmptyList,MemberBlock,ProbeAdvice,useMemberAction} from "./member-forms"
import {ownerPlans,VisibilityEditor,type GroupOptions} from "./owner-groups"
import {Button} from "./ui/button"
import {Input} from "./ui/input"
import {NativeSelect} from "./ui/native-select"

type Grant=GrantInfo&{baseUrl:string,alias:string,protocol:Protocol,tokenRevision:number}
type Plan=ReturnType<typeof ownerPlans>[number]

function NewGrant({provider,plans,website,grants,close}:{provider:Provider,plans:Plan[],website:boolean,grants:Grant[],close:(saved?:boolean)=>void}){
  const [planId,choose]=useState("")
  const [modelId,select]=useState("")
  const {busy,send}=useMemberAction()
  const plan=plans.find(p=>p.id===planId)??plans[0]
  if(!plan)return <p className="empty-line">{tr("站点的接口协议和可用分组确认后即可授权探测。")}</p>
  const {model,group}=plan.entries.find(entry=>entry.model.id===modelId)??plan.entries[0]
  const exists=grants.some(row=>row.group===group.id&&row.model===model.id&&row.line===activeLine&&!row.revokedAt)
  return <form className="member-form probe-new" autoComplete="off" onSubmit={async e=>{
    e.preventDefault()
    if(busy||exists)return
    const form=e.currentTarget
    const token=form.elements.namedItem("token") as HTMLInputElement
    const tokenValue=token.value.trim()
    const fields=new FormData(form)
    token.value=""
    fields.delete("token")
    const suiteEnabled=fields.has("suite")
    const saved=await send("account/grants",{service:provider.id,group:group.id,model:model.id,line:activeLine,destination:provider.access,
      website:fields.has("website")?provider.domain:undefined,token:tokenValue,suiteEnabled,repeatSuite:suiteEnabled,confirmed:fields.has("confirm")},tr("授权已保存"),false)
    if(saved)close(true)
  }}>
    <div className="panel-pair">
      <label>{tr("接入分组")}<NativeSelect disabled={busy} value={plan.id} onChange={e=>{choose(e.target.value);select("")}}>
        {plans.map(p=><option key={p.id} value={p.id}>{p.name} · {tr(ratioText(p.ratio))}</option>)}
      </NativeSelect></label>
      <label>{tr("探测型号")}<NativeSelect disabled={busy} value={model.id} onChange={e=>select(e.target.value)}>
        {plan.entries.map(({model})=><option key={model.id} value={model.id}>{model.name}</option>)}
      </NativeSelect></label>
    </div>
    <div className="probe-destination"><span>{tr("授权目标")}</span><code dir="ltr">{provider.access}</code><bdi>{tr(protocols[group.protocol].title)}</bdi><bdi>{monitorPoint(activeLine)}</bdi></div>
    {exists?<p role="status">{tr("此型号已授权，可在下方记录中更换令牌。")}</p>:<fieldset key={[provider.access,group.id,model.id,activeLine].join("/")} disabled={busy}>
      <ProbeAdvice/>
      <label>{tr("专用探测令牌")}<Input name="token" type="password" dir="ltr" required maxLength={4096} autoComplete="new-password"/></label>
      {website&&<label className="member-check"><input type="checkbox" name="website"/><span>{tr("允许采样时访问官网 https://")}<bdi>{provider.domain}</bdi>{tr("/，不携带令牌")}</span></label>}
      <label className="member-check"><input type="checkbox" name="suite"/>{tr("同时允许每次采样时执行该型号的验真方案，每次最多 63 个请求")}</label>
      <label className="member-check"><input type="checkbox" name="confirm" required/>{tr("我有权授权此站，明确同意托管专用令牌并公开探测结果，知晓可随时撤销。")}</label>
    </fieldset>}
    <footer><Button type="button" variant="outline" disabled={busy} onClick={()=>close()}>{tr("取消")}</Button>
      {!exists&&<Button type="submit" disabled={busy}><ShieldCheck/>{tr("确认授权")}</Button>}</footer>
  </form>
}

function GrantRecord({row,refresh}:{row:Grant,refresh:()=>void}){
  const {busy,send}=useMemberAction()
  const [editing,edit]=useState(false)
  const active=!!row.consentedAt&&!row.revokedAt
  const advice=active&&grantAdvice(row.summary)
  const model=models.find(model=>model.id===row.model)
  return <article className="probe-record">
    <div className="probe-record-line">
      <div className="probe-record-model"><strong><bdi>{model?.name??row.alias}</bdi></strong>
        <small><bdi>{tr(protocols[row.protocol]?.title??row.protocol)}</bdi> · {monitorPoint(row.line)}</small></div>
      <div className="probe-record-summary">
        <span data-state={!active?"off":row.summary.startsWith("API 异常")?"failed":"active"}>
          {row.revokedAt?tr("已撤销"):grantSummary(row.summary)}
        </span>
        <small>{row.revokedAt?timestamp(row.revokedAt):row.nextRun?tr("下次 ")+timestamp(row.nextRun):tr("首次探测待执行")}</small>
      </div>
      <div className="probe-record-actions">
        {active&&<Button type="button" size="sm" variant="outline" aria-expanded={editing} disabled={busy} onClick={()=>edit(!editing)}><KeyRound/>{tr("更换令牌")}</Button>}
        {active&&<Button type="button" size="sm" variant="ghost" className="probe-revoke" disabled={busy} onClick={async()=>{
          if(confirm(tr("立即停止探测并清除托管内容？"))&&await send("account/revoke-grant",{id:row.id},tr("授权已撤销"),false))refresh()
        }}>{tr("撤销授权")}</Button>}
      </div>
    </div>
    {advice&&<p className="probe-advice">{advice}</p>}
    {editing&&active&&<form className="member-form probe-rotate" autoComplete="off" onSubmit={async e=>{
      e.preventDefault()
      const form=e.currentTarget
      const field=form.elements.namedItem("token") as HTMLInputElement
      const token=field.value.trim()
      field.value=""
      const saved=await send("account/rotate-grant",{id:row.id,service:row.service,group:row.group,model:row.model,line:row.line,destination:row.baseUrl,
        token,tokenRevision:row.tokenRevision,confirmed:(form.elements.namedItem("confirm") as HTMLInputElement).checked},tr("已更换专用令牌"),false)
      if(saved){edit(false);refresh()}
    }}>
      <div className="probe-destination"><span>{tr("授权目标")}</span><code dir="ltr">{row.baseUrl}</code><bdi>{row.alias}</bdi></div>
      <label>{tr("专用探测令牌")}<Input name="token" type="password" dir="ltr" required maxLength={4096} disabled={busy} autoComplete="new-password"/></label>
      <label className="member-check"><input name="confirm" type="checkbox" required disabled={busy}/>{tr("仅更换此授权的令牌，保留探测范围、计划和历史记录。")}</label>
      <footer><Button variant="outline" disabled={busy} onClick={()=>edit(false)} type="button">{tr("取消")}</Button>
        <Button type="submit" disabled={busy}>{tr("更换令牌")}</Button></footer>
    </form>}
    <details className="probe-record-detail">
      <summary>{tr("授权范围")} · API{row.website?tr(" + 官网"):""}{row.suiteEnabled?tr(" + 验真"):""}<ChevronDown size={13}/></summary>
      <div><bdi>{row.baseUrl}</bdi>{row.website&&<bdi>{row.website}</bdi>}
        <span>{tr("授权时间")} <time>{timestamp(row.consentedAt??row.createdAt)}</time> UTC+8</span>
        {row.lastRun&&<span>{tr("上次")} <time>{timestamp(row.lastRun)}</time> UTC+8</span>}
        {row.suiteEnabled&&<span>{row.repeatSuite?tr("自动验真"):tr("每日最多验真一次")}</span>}
        {row.revokedAt&&<span>{grantSummary(row.summary)}</span>}
        {row.reportId&&!!row.reportPublished&&<Link className="read-link" to={"check/"+row.reportId}>{tr("最近报告")}{row.reportScore!=null?" · "+row.reportScore+tr(" 分"):""}<ArrowUpRight size={13}/></Link>}
        {active&&<Button type="button" size="sm" variant="outline" disabled={busy} onClick={()=>{
          if(confirm(tr("调用该授权模型一次生成鹈鹕骑行图，按上游实际用量计费，结果公开展示。")))void send("account/pelican",{id:row.id,confirmed:true},tr("已生成并展示"),false)
        }}>{tr("生成鹈鹕")}</Button>}
      </div>
    </details>
  </article>
}

function GrantHistory({rows,options,refresh}:{rows:Grant[],options:GroupOptions,refresh:()=>void}){
  const [filter,select]=useState("active")
  const [query,search]=useState("")
  const [limit,more]=useState(12)
  const active=rows.filter(row=>!row.revokedAt)
  const keyword=query.trim().toLowerCase()
  const filtered=rows.filter(row=>{
    if((filter==="active")!==!row.revokedAt)return false
    if(!keyword)return true
    const name=options.groups.find(g=>g.id===row.group)?.name??row.group
    const model=models.find(m=>m.id===row.model)
    return [name,row.alias,model?.name,grantSummary(row.summary)].join(" ").toLowerCase().includes(keyword)
  })
  const sections=new Map<string,{name:string,hidden:boolean,grants:Grant[]}>()
  for(const row of filtered.slice(0,limit)){
    const group=options.groups.find(g=>g.id===row.group)
    const id=group?.planId??row.group
    const section=sections.get(id)??{name:group?.name??row.group,hidden:!!group?.hidden,grants:[]}
    section.grants.push(row)
    sections.set(id,section)
  }
  return <MemberBlock title={tr("授权记录")} action={<Button variant="ghost" size="sm" onClick={refresh}>{tr("刷新")}</Button>}>
    <div className="probe-toolbar">
      <div role="group" aria-label={tr("授权记录")}>
        {(["active","revoked"] as const).map(mode=><button type="button" key={mode} aria-pressed={filter===mode} onClick={()=>{select(mode);more(12)}}>
          {mode==="active"?tr("授权中"):tr("已撤销")} <span>{mode==="active"?active.length:rows.length-active.length}</span>
        </button>)}
      </div>
      <label><Search aria-hidden="true" size={15}/><Input type="search" placeholder={tr("搜索分组或模型")} aria-label={tr("搜索分组或模型")} value={query} onChange={e=>{search(e.target.value);more(12)}}/></label>
    </div>
    {!sections.size&&<EmptyList>{keyword?tr("没有匹配的分组或模型"):tr("暂无授权记录")}</EmptyList>}
    {[...sections].map(([id,group])=><section key={id} className="probe-section">
      <h3><Layers3 size={15}/><bdi>{group.name}</bdi>{group.hidden&&<small>{tr("已隐藏")}</small>}</h3>
      {group.grants.map(row=><GrantRecord key={row.id+"-"+row.tokenRevision} row={row} refresh={refresh}/>)}
    </section>)}
    {filtered.length>limit&&<Button className="probe-more" variant="outline" onClick={()=>more(limit+12)}>{tr("加载更多")}<ChevronDown/></Button>}
  </MemberBlock>
}

export function ProbeWorkspace({provider,picker}:{provider:Provider,picker:ReactNode}){
  const [version,update]=useState(0)
  const [view,open]=useState<"groups"|"new"|"closed">()
  const refresh=()=>update(n=>n+1)
  const grants=useResource<Grant[]>("account/grants",version)
  const websites=useResource<string[]>("account/probe-options",version)
  const options=useResource<GroupOptions>("account/site-groups?service="+provider.id,version)
  const records=grants.item?.filter(row=>row.service===provider.id)
  const groups=options.item?ownerPlans(options.item):[]
  const active=records?.filter(row=>!row.revokedAt)
  const section=view??(active&&!active.length?"new":"closed")
  const error=options.error||grants.error
  function close(saved?:boolean){open("closed");if(saved)refresh()}
  return <div className="merchant-probe">
    <MemberBlock title={tr("主动探测授权")} note={tr("指定一个分组与型号。按平台全局频率采样，最多每小时一次，可另行允许自动验真，实际调用可能消耗站点余额。")}>
      <div className="probe-owner-bar">
        {picker}
        <Button type="button" variant="outline" disabled={!options.item} aria-expanded={section==="groups"} onClick={()=>open(section==="groups"?"closed":"groups")}><Layers3/>{tr("分组展示")}{options.item&&<span>{groups.filter(g=>!g.hidden).length}/{groups.length}</span>}</Button>
        <Button type="button" disabled={!options.item||!records} aria-expanded={section==="new"} onClick={()=>open(section==="new"?"closed":"new")}>{section==="new"?<Activity/>:<Plus/>}{tr("新增授权")}</Button>
      </div>
      {error?<p className="member-error" role="alert">{error} <Button size="sm" variant="outline" onClick={refresh}>{tr("刷新")}</Button></p>:!options.item||!records?<p className="empty-line" role="status">{tr("正在加载分组…")}</p>:<>
        {section==="groups"&&<VisibilityEditor item={options.item} key={options.item.revision} site={provider} close={revision=>close(!!revision)}/>}
        {section==="new"&&<NewGrant provider={provider} grants={records} plans={groups.filter(g=>!g.hidden)} website={!!websites.item?.includes(provider.domain)} close={close}/>}
        {websites.error&&<p className="member-error">{websites.error}</p>}
      </>}
    </MemberBlock>
    {records&&options.item&&<GrantHistory rows={records} options={options.item} refresh={refresh}/>}
  </div>
}
