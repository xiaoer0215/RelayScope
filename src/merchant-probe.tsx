import {useEffect,useState,type ReactNode} from "react"
import {ArrowRight,ArrowUpRight,ChevronDown,KeyRound,Layers3,Play,PlugZap,Plus,RefreshCw,Search,ShieldCheck,X} from "lucide-react"
import {Link} from "./state"
import {useAccountQuery} from "./inbox"
import {tr} from "./i18n"
import {timestamp} from "./api"
import {activeLine,settings} from "./config"
import {isPageHidden} from "./page-visibility"
import {formatCount,models,protocols,ratioText,type Protocol,type Provider} from "./data"
import type {GrantInfo} from "./contracts"
import type {ScheduledPreset} from "./verification-plan"
import {GrantPlanEditor,GrantPlanField,grantPlanLabel,useGrantPlan} from "./grant-plan"
import {useResource} from "./verify"
import {grantAdvice,grantSummary,monitorPoint} from "./grant-summary"
import {MemberBlock,ProbeAdvice,useMemberAction} from "./member-forms"
import {OwnerEmpty,useOwnerList} from "./merchant"
import {ownerPlans,VisibilityEditor,type GroupOptions} from "./owner-groups"
import {Button} from "./ui/button"
import {Input} from "./ui/input"
import {NativeSelect} from "./ui/native-select"
import {useConfirm} from "./ui/confirm"

type Grant=GrantInfo&{baseUrl:string,alias:string,protocol:Protocol,tokenRevision:number}
type Plan=ReturnType<typeof ownerPlans>[number]

type TestTarget=Pick<Grant,"service"|"group"|"model"|"line">&{destination:string}|Pick<Grant,"id"|"tokenRevision">
type ConnectionResult={ok:true,elapsedMs:number}|{ok:false,reason:string}
function useConnectionTest({send,pendingPath}:ReturnType<typeof useMemberAction>){
  const confirm=useConfirm()
  const [result,setResult]=useState<ConnectionResult>()
  const testing=pendingPath==="account/grants/test"
  return {
    reset:()=>setResult(undefined),
    button:(target:TestTarget,name:string,disabled:boolean)=><Button type="button" size="sm" variant="outline" disabled={disabled} onClick={async e=>{
      const field=e.currentTarget.form?.elements.namedItem("token") as HTMLInputElement|null
      if("destination" in target&&(!field||!field.reportValidity()))return
      if(!await confirm(tr("向 {{model}} 发送一次 hi，可能消耗少量额度。测试不会保存令牌或生成报告。",{model:name})))return
      setResult(undefined)
      setResult(await send<ConnectionResult>("account/grants/test",{...target,confirmed:true,...("destination" in target?{token:field!.value.trim()}:{})},"",false))
    }}><PlugZap/>{testing?tr("测试中…"):tr("测试连接")}</Button>,
    feedback:result&&<p className="probe-test-result" data-ok={result.ok} role={result.ok?"status":"alert"}>
      {result.ok?tr("连接正常，已收到回复 · {{elapsed}} ms",{elapsed:result.elapsedMs}):grantSummary("API 异常 · "+result.reason)}
    </p>
  }
}

function probing(row:Grant){
  return row.summary==="检测中"&&Number(row.lastRun)>Date.now()-11*60000
}

function NewGrant({provider,line,plans,website,grants,close,refresh}:{provider:Provider,line:string,plans:Plan[],website:boolean,grants:Grant[],close:(saved?:boolean)=>void,refresh:()=>void}){
  const [planId,choose]=useState("")
  const [modelId,select]=useState("")
  const [preset,setPreset]=useState<ScheduledPreset>("model")
  const action=useMemberAction()
  const {busy,send}=action
  const test=useConnectionTest(action)
  const plan=plans.find(p=>p.id===planId)??plans[0]
  const entry=plan?.entries.find(entry=>entry.model.id===modelId)??plan?.entries[0]
  const exists=entry&&grants.find(row=>row.group===entry.group.id&&row.model===entry.model.id&&row.line===line&&!row.revokedAt)
  const selection=useGrantPlan("account",entry&&!exists?{service:provider.id,group:entry.group.id,model:entry.model.id,line}:undefined,preset)
  if(!entry)return <OwnerEmpty>{tr("站点的接口协议和可用分组确认后即可授权探测。")}</OwnerEmpty>
  const {model,group}=entry
  const target={service:provider.id,group:group.id,model:model.id,line,destination:provider.access}
  return <form className="member-form probe-new" autoComplete="off" onSubmit={async e=>{
    e.preventDefault()
    if(busy||exists||!selection.ready)return
    const form=e.currentTarget
    const token=form.elements.namedItem("token") as HTMLInputElement
    const tokenValue=token.value.trim()
    const fields=new FormData(form)
    fields.delete("token")
    const saved=await send<{id:string,worker:boolean}>("account/grants",{...target,
      website:fields.has("website")?provider.domain:undefined,token:tokenValue,...selection.scope,repeatSuite:true,confirmed:fields.has("confirm")},tr("已接入，正在安排首次探测"),false)
    if(!saved)return
    token.value=""
    close(true)
    if(!saved.worker){
      await send("account/grants/run-now",{id:saved.id,tokenRevision:1,lastRun:null,confirmed:true},tr("检测已发起"),false)
      refresh()
    }
  }}>
    <p className="owner-probe-note">{tr("保存后发起首次探测，后续按平台频率执行所选方案。每次调用可能消耗站点额度。")}</p>
    <div className="panel-pair">
      <label>{tr("接入分组")}<NativeSelect disabled={busy} value={plan.id} onChange={e=>{choose(e.target.value);select("");setPreset("model");test.reset()}}>
        {plans.map(p=><option key={p.id} value={p.id}>{p.name} · {tr(ratioText(p.ratio))}</option>)}
      </NativeSelect></label>
      <label>{tr("探测型号")}<NativeSelect disabled={busy} value={model.id} onChange={e=>{select(e.target.value);test.reset()}}>
        {plan.entries.map(({model})=><option key={model.id} value={model.id}>{model.name}</option>)}
      </NativeSelect></label>
    </div>
    <div className="probe-destination"><span>{tr("授权目标")}</span><code dir="ltr">{provider.access}</code><bdi>{tr(protocols[group.protocol].title)}</bdi><bdi>{monitorPoint(line)}</bdi></div>
    {exists&&<p role="status">{tr("此型号已授权，可在下方记录中更换令牌。")} · {grantPlanLabel(exists)}</p>}
    <fieldset key={[provider.access,plan.id,line].join("/")} hidden={!!exists} disabled={busy||!!exists}>
      <details className="probe-guidance"><summary>{tr("授权须知")}</summary><ProbeAdvice/></details>
      <div className="probe-token-row">
        <label>{tr("专用探测令牌")}<Input name="token" type="password" dir="ltr" required maxLength={4096} autoComplete="new-password" onInput={test.reset}/></label>
        {test.button(target,model.name,busy)}
      </div>
      {test.feedback}
      {website&&<label className="member-check"><input type="checkbox" name="website"/><span>{tr("允许采样时访问官网 https://")}<bdi>{provider.domain}</bdi>{tr("/，不携带令牌")}</span></label>}
      <GrantPlanField state={{...selection,choose:setPreset}}/>
      {selection.error&&!isPageHidden("account/support",settings.branding.hiddenPages)&&<Link className="read-link" to="account/support">{tr("联系我们")}</Link>}
      <label className="member-check"><input type="checkbox" name="confirm" required disabled={!selection.ready}/>{tr("我有权授权此站，明确同意托管专用令牌并公开探测结果，知晓可随时撤销。")}</label>
    </fieldset>
    <footer><Button type="button" variant="outline" disabled={busy} onClick={()=>close()}>{tr("取消")}</Button>
      {!exists&&<Button type="submit" disabled={busy||!selection.ready}><ShieldCheck/>{tr("保存并发起探测")}</Button>}</footer>
  </form>
}

function GrantRecord({row,group,refresh}:{row:Grant,group:string,refresh:()=>void}){
  const action=useMemberAction()
  const {busy,send}=action
  const test=useConnectionTest(action)
  const confirmAction=useConfirm()
  const [editing,edit]=useState(false)
  const active=!!row.consentedAt&&!row.revokedAt
  const advice=active&&grantAdvice(row.summary)
  const model=models.find(model=>model.id===row.model)
  const name=model?.name??row.alias
  const checking=probing(row)||action.pendingPath==="account/grants/run-now"
  const status=!active?"off":checking?"running":row.summary.startsWith("API 异常")?"failed":
    /未完成|已停用|异常|超时|未获准|已取消/.test(row.summary)?"warning":"active"
  return <article className="probe-record" data-active={active}>
    <div className="probe-record-line">
      <div className="probe-record-model"><strong><bdi>{model?.name??row.alias}</bdi></strong>
        <small><bdi>{tr(protocols[row.protocol]?.title??row.protocol)}</bdi> · {monitorPoint(row.line)}</small>
        <small>{grantPlanLabel(row)}</small></div>
      <div className="probe-record-summary">
        <span role="status" data-state={status}>
          {row.revokedAt?tr("已撤销"):checking?tr("检测中"):row.summary==="检测中"?tr("检测已取消或超时"):grantSummary(row.summary)}
        </span>
        <small>{row.revokedAt?timestamp(row.revokedAt):row.nextRun?tr("下次 ")+timestamp(row.nextRun):tr("首次探测待执行")}</small>
      </div>
      {active&&<div className="probe-record-actions">
        <Button type="button" size="sm" variant="outline" disabled={busy||editing||checking} onClick={async()=>{
          if(!await confirmAction(tr("立即按「{{plan}}」探测 {{model}}，可能消耗站点额度。下次定时探测时间不变。",{plan:grantPlanLabel(row),model:name})))return
          test.reset()
          await send("account/grants/run-now",{id:row.id,tokenRevision:row.tokenRevision,lastRun:row.lastRun??null,confirmed:true},tr("检测已发起"),false)
          refresh()
        }}><Play/>{checking?tr("检测中"):tr("立即探测")}</Button>
        {test.button({id:row.id,tokenRevision:row.tokenRevision},name,busy||editing||checking)}
        <GrantPlanEditor row={row} area="account" title={[row.baseUrl,group,name].join(" · ")} busy={busy||editing||checking} save={async input=>{
          const saved=await send("account/grants/preset",input,tr("探测方案已更新"),false)
          if(saved)refresh()
          return saved
        }}/>
        <Button type="button" size="sm" variant="outline" aria-expanded={editing} disabled={busy||checking} onClick={()=>{test.reset();edit(!editing)}}><KeyRound/>{tr("更换令牌")}</Button>
        <Button type="button" size="sm" variant="ghost" className="probe-revoke" disabled={busy} onClick={async()=>{
          if(await confirmAction(tr("立即停止探测并清除托管内容？"))&&await send("account/revoke-grant",{id:row.id},tr("授权已撤销"),false))refresh()
        }}>{tr("撤销授权")}</Button>
      </div>}
    </div>
    {active&&!editing&&test.feedback}
    {advice&&!checking&&<p className="probe-advice">{advice}</p>}
    {editing&&active&&<form key={row.tokenRevision} className="member-form probe-rotate" autoComplete="off" onSubmit={async e=>{
      e.preventDefault()
      const form=e.currentTarget
      if(busy)return
      const field=form.elements.namedItem("token") as HTMLInputElement
      const token=field.value.trim()
      const saved=await send("account/rotate-grant",{id:row.id,service:row.service,group:row.group,model:row.model,line:row.line,destination:row.baseUrl,
        token,tokenRevision:row.tokenRevision,confirmed:(form.elements.namedItem("confirm") as HTMLInputElement).checked},tr("已更换专用令牌"),false)
      if(saved){field.value="";test.reset();edit(false);refresh()}
    }}>
      <div className="probe-destination"><span>{tr("授权目标")}</span><code dir="ltr">{row.baseUrl}</code><bdi>{row.alias}</bdi></div>
      <div className="probe-token-row">
        <label>{tr("专用探测令牌")}<Input name="token" type="password" dir="ltr" required maxLength={4096} disabled={busy} autoComplete="new-password" onInput={test.reset}/></label>
        {test.button({service:row.service,group:row.group,model:row.model,line:row.line,destination:row.baseUrl},name,busy||checking)}
      </div>
      {test.feedback}
      <label className="member-check"><input name="confirm" type="checkbox" required disabled={busy}/>{tr("仅更换此授权的令牌，保留探测范围、计划和历史记录。")}</label>
      <footer><Button variant="outline" disabled={busy} onClick={()=>{test.reset();edit(false)}} type="button">{tr("取消")}</Button>
        <Button type="submit" disabled={busy||checking}>{tr("更换令牌")}</Button></footer>
    </form>}
    <details className="probe-record-detail">
      <summary>{tr("授权范围")} · API{row.website?tr(" + 官网"):""}{row.suiteEnabled?" · "+tr("自动验真"):""}<ChevronDown size={13}/></summary>
      <div><bdi>{row.baseUrl}</bdi>{row.website&&<bdi>{row.website}</bdi>}
        <span>{tr("授权时间")} <time>{timestamp(row.consentedAt??row.createdAt)}</time> UTC+8</span>
        {row.lastRun&&<span>{tr("上次")} <time>{timestamp(row.lastRun)}</time> UTC+8</span>}
        {row.suiteEnabled&&<span>{row.repeatSuite?tr("自动验真"):tr("每日最多验真一次")}</span>}
        {row.revokedAt&&<span>{grantSummary(row.summary)}</span>}
        {row.reportId&&!!row.reportPublished&&<Link newTab className="read-link" to={"check/"+row.reportId}>{tr("最近报告")}{row.reportScore!=null?" · "+row.reportScore+tr(" 分"):""}<ArrowUpRight size={13}/></Link>}
        {active&&<Button type="button" size="sm" variant="outline" disabled={busy} onClick={async()=>{
          if(await confirmAction(tr("调用该授权模型一次生成鹈鹕骑行图，按上游实际用量计费，结果公开展示。")))void send("account/pelican",{id:row.id,confirmed:true},tr("已生成并展示"),false)
        }}>{tr("生成鹈鹕")}</Button>}
      </div>
    </details>
  </article>
}

function GrantHistory({rows,options,refresh}:{rows:Grant[],options:GroupOptions,refresh:()=>void}){
  const {params,navigate,paginate}=useOwnerList()
  const filter=params.get("status")==="revoked"?"revoked":"active"
  const query=(params.get("q")??"").slice(0,70)
  const active=rows.filter(row=>!row.revokedAt)
  const keyword=query.trim().toLowerCase()
  const filtered=rows.filter(row=>{
    if((filter==="active")!==!row.revokedAt)return false
    if(!keyword)return true
    const name=options.groups.find(g=>g.id===row.group)?.name??row.group
    const model=models.find(m=>m.id===row.model)
    return [name,row.alias,model?.name,grantSummary(row.summary)].join(" ").toLowerCase().includes(keyword)
  })
  const {visible,pager}=paginate(filtered)
  const sections=new Map<string,{name:string,hidden:boolean,grants:Grant[]}>()
  for(const row of visible){
    const group=options.groups.find(g=>g.id===row.group)
    const id=group?.planId??row.group
    const section=sections.get(id)??{name:group?.name??row.group,hidden:!!group?.hidden,grants:[]}
    section.grants.push(row)
    sections.set(id,section)
  }
  return <MemberBlock title={tr("授权记录")} action={<Button type="button" variant="ghost" size="sm" onClick={refresh}><RefreshCw/>{tr("刷新")}</Button>}>
    <div className="probe-toolbar">
      <div role="group" aria-label={tr("授权记录")}>
        {(["active","revoked"] as const).map(mode=><Button type="button" size="sm" variant="ghost" key={mode} aria-pressed={filter===mode} onClick={()=>navigate({status:mode==="active"?"":"revoked"})}>
          {mode==="active"?tr("授权中"):tr("已撤销")} <span>{formatCount(mode==="active"?active.length:rows.length-active.length)}</span>
        </Button>)}
      </div>
      <label><Search aria-hidden="true" size={15}/><Input type="search" placeholder={tr("搜索分组或模型")} aria-label={tr("搜索分组或模型")} maxLength={70} value={query} onChange={e=>navigate({q:e.target.value},true)}/></label>
    </div>
    {!sections.size&&<OwnerEmpty action={keyword&&<Button type="button" size="sm" variant="outline" onClick={()=>navigate({q:""})}>{tr("清空筛选")}</Button>}>{keyword?tr("没有匹配的分组或模型"):tr("暂无授权记录")}</OwnerEmpty>}
    {[...sections].map(([id,group])=><section key={id} className="probe-section">
      <h3><Layers3 size={15}/><bdi>{group.name}</bdi>{group.hidden&&<small>{tr("已隐藏")}</small>}</h3>
      {group.grants.map(row=><GrantRecord key={row.id} row={row} group={group.name} refresh={refresh}/>)}
    </section>)}
    {pager}
  </MemberBlock>
}

export function ProbeWorkspace({provider,picker}:{provider:Provider,picker:ReactNode}){
  const [version,update]=useState(0)
  const {params,navigate}=useAccountQuery()
  const view=params.get("view")
  const open=(view:"groups"|"new"|"closed")=>navigate({view,group:provider.id})
  const refresh=()=>update(n=>n+1)
  const [poll,tick]=useState(0)
  const grants=useResource<Grant[]>("account/grants",version+"-"+poll)
  useEffect(()=>{
    const waiting=grants.item?.some(row=>row.service===provider.id&&!row.revokedAt&&
      (probing(row)||!row.lastRun&&Date.now()-row.createdAt<60000))
    if(!waiting)return
    const timer=window.setTimeout(()=>tick(n=>n+1),3500)
    return ()=>window.clearTimeout(timer)
  },[grants.item,provider.id])
  const websites=useResource<string[]>("account/probe-options",version)
  const options=useResource<GroupOptions>("account/site-groups?service="+provider.id,version)
  const records=grants.item?.filter(row=>row.service===provider.id)
  const groups=options.item?ownerPlans(options.item):[]
  const section=view==="groups"||view==="new"||view==="closed"?view:records?.length===0?"new":"closed"
  const error=options.error||grants.error
  function close(saved?:boolean){open("closed");if(saved)refresh()}
  return <div className="merchant-probe owner-workspace">
    <section className="member-panel owner-target" aria-label={tr("主动探测授权")}>
      <div className="probe-owner-bar">
        {picker}
        <Link newTab className="read-link" to="verification-rules?section=probe">{tr("检测须知")}<ArrowRight size={14}/></Link>
        <Button type="button" variant="outline" disabled={!options.item} aria-expanded={section==="groups"} onClick={()=>open(section==="groups"?"closed":"groups")}><Layers3/>{tr("分组展示")}{options.item&&<span>{formatCount(groups.filter(g=>!g.hidden).length)}/{formatCount(groups.length)}</span>}</Button>
        <Button type="button" variant={section==="new"?"outline":"default"} disabled={!options.item||!records} aria-expanded={section==="new"} onClick={()=>open(section==="new"?"closed":"new")}>{section==="new"?<X/>:<Plus/>}{section==="new"?tr("收起"):tr("新增授权")}</Button>
      </div>
      {error?<p className="member-error" role="alert">{error} <Button size="sm" variant="outline" onClick={refresh}>{tr("刷新")}</Button></p>:!options.item||!records?<p className="empty-line" role="status">{tr("正在加载分组…")}</p>:<>
        {section==="groups"&&<VisibilityEditor item={options.item} key={options.item.revision} site={provider} close={revision=>close(!!revision)}/>}
        {section==="new"&&<NewGrant key={provider.id} provider={provider} line={options.item.probeLine??activeLine} refresh={refresh} grants={records} plans={groups.filter(g=>!g.hidden&&g.entries.length)} website={!!websites.item?.includes(provider.domain)} close={close}/>}
        {websites.error&&<p className="member-error">{websites.error}</p>}
      </>}
    </section>
    {records&&options.item&&(!!records.length||section==="closed")&&<GrantHistory rows={records} options={options.item} refresh={refresh}/>}
  </div>
}
