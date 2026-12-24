import {useConfirm} from "../ui/confirm"
import {siteProbeHost} from "../ownership-host"
import {GrantPlanEditor,GrantPlanField,grantPlanLabel,useGrantPlan} from "../grant-plan"
import {grantSummary,grantAdvice,monitorPoint} from "../grant-summary"
import {newTabProps,tr} from "../i18n"
import {useEffect,useRef,useState} from "react"
import {Activity,ArrowUpRight,Eye,EyeOff,KeyRound,Timer} from "lucide-react"
import {href} from "../i18n"
import {messageFor,post,timestamp} from "../api"
import type {Detection} from "../community"
import {formatCount,protocols,ratioText} from "../data"
import type {GrantInfo,ServiceRecord} from "../contracts"
import {Button} from "../ui/button"
import {Input} from "../ui/input"
import {NativeSelect} from "../ui/native-select"
import {Block,Flag,useOps} from "./context"
import {SubmittedToken} from "./submitted-token"

export function ProbeFrequency(){
  const {data,busy,save}=useOps()
  const {hours,revision}=data.policy
  const [preset,select]=useState([1,6].includes(hours)?String(hours):"other")
  const [custom,change]=useState(String(hours))
  const next=preset==="other"?Number(custom):Number(preset)
  return <Block title={tr("全局探测频率")} hint={tr("所有已授权分组共用此间隔。各自从第一次探测起计时，错过的轮次不补发。")}
    action={<Flag on={data.worker}>{data.worker?tr("定时任务运行中"):tr("定时任务未启用")}</Flag>}>
    <form className="probe-frequency flex flex-wrap items-center gap-3 px-(--work-pad) py-4" onSubmit={async e=>{
      e.preventDefault()
      if(await save("probe-policy",{hours:next,revision},tr("已更新全局探测频率")))select([1,6].includes(next)?String(next):"other")
    }}>
      <div className="probe-options flex flex-wrap items-center gap-1 rounded-md border bg-slate-50 p-[3px]" role="group" aria-label={tr("全局间隔")}>
        {["1","6","other"].map(value=><button type="button" key={value} aria-pressed={preset===value} onClick={()=>select(value)}>{value==="other"?tr("自定义"):tr("{{hours}} 小时",{hours:formatCount(Number(value))})}</button>)}
      </div>
      {preset==="other"&&<label><Input type="number" min={1} max={168} required step={1} value={custom} aria-label={tr("自定义小时数")} onChange={e=>change(e.target.value)}/>{tr("小时")}</label>}
      <Button disabled={busy||next===hours} type="submit">{tr("保存频率")}</Button>
      <span className="ops-help"><Timer size={15}/>{tr("当前每 {{hours}} 小时一次",{hours:formatCount(hours)})}</span>
    </form>
    <p className="ops-inline ops-help">{data.worker?tr("启用自动验真的分组在连通后执行对应型号的验真方案。原有每日授权仍受每日次数限制。"):tr("可手动执行已授权的探测。开启部署环境的 PROBE_WORKER 后自动运行。")}</p>
  </Block>
}

export function GrantResult({grant}:{grant:GrantInfo}){
  return <div className="grant-result grid min-w-0 gap-[3px] text-[12.5px] leading-normal">
    <span>{grantSummary(grant.summary)}</span>
    {!grant.revokedAt&&grantAdvice(grant.summary)&&<small>{grantAdvice(grant.summary)}</small>}
    <small><bdi>{monitorPoint(grant.line)}</bdi> · UTC+8</small>
    {grant.lastRun&&<small>{tr("上次")} {timestamp(grant.lastRun)}</small>}
    {grant.nextRun&&!grant.revokedAt&&<small>{grant.firstRun?tr("下次 ")+timestamp(grant.nextRun):tr("首次探测待执行")}</small>}
    {grant.reportId&&!!grant.reportPublished&&<a className="read-link" {...newTabProps()} href={href("check/"+grant.reportId)}>{tr("最近报告")}{grant.reportScore!=null?" · "+grant.reportScore+tr(" 分"):""}<ArrowUpRight size={12}/></a>}
  </div>
}

type Site=Pick<ServiceRecord,"id"|"domain"|"access"|"groups"|"active"|"revision">
export function ServiceProbes({site,changed,dirty,onConnected,preview}:{site:Site,changed:boolean,dirty:boolean,onConnected:()=>void,preview:(p:Detection)=>void}){
  const confirmAction=useConfirm()
  const {data,busy,save}=useOps()
  const [gid,selectGroup]=useState("")
  const [mid,selectModel]=useState("")
  const [testing,setTesting]=useState(false)
  const [verified,showVerified]=useState("")
  const [stored,storage]=useState<{version:string,updatedAt:number}>()
  const [authorized,authorize]=useState(false)
  const {fail}=useOps()
  const [visible,reveal]=useState(false)
  const [confirmed,consent]=useState(false)
  const account=useRef<HTMLInputElement>(null)
  const password=useRef<HTMLInputElement>(null)
  const token=useRef<HTMLInputElement>(null)
  const group=site.groups.find(g=>g.id===gid)??site.groups[0]
  const model=group?.modelIds.includes(mid)?mid:group?.modelIds[0]
  const records=data.grants.filter(g=>g.service===site.id&&!g.revokedAt&&g.consentedAt)
  const existing=records.find(g=>g.group===group?.id&&g.model===model&&g.line===data.probeLine)
  const matched=data.applications.find(a=>a.stage==="approved"&&a.domain===site.domain&&a.detected?.accountRead)?.detected?.accountRead
  const real=data.services.find(s=>s.id===site.id)
  const available=!!(data.access.role==="owner"&&site.revision&&data.mode==="live"&&!real?.simulated&&data.operatorTargets&&data.vaultEnabled)
  const application=available&&data.applications.find(a=>a.stage==="approved"&&a.hasDedicatedToken&&a.domain===site.domain&&"s-"+a.id.slice(0,12)===site.id)
  useEffect(()=>{
    if(!available)return
    const controller=new AbortController()
    post<{version:string,updatedAt:number}>("ops/probe-account",{action:"status",service:site.id,domain:site.domain},controller.signal)
      .then(value=>{if(!controller.signal.aborted)storage(value)})
      .catch(e=>{if(!controller.signal.aborted)fail(messageFor(e))})
    const clear=()=>{if(account.current)account.current.value="";if(password.current)password.current.value="";reveal(false)}
    window.addEventListener("pagehide",clear)
    return ()=>{controller.abort();window.removeEventListener("pagehide",clear)}
  },[site.id,site.domain,available])
  async function manage(action:"save"|"view"|"remove"){
    if(!stored||!available||testing||busy||!account.current||!password.current)return
    if(action==="remove"&&!await confirmAction(tr("移除已保存的专用账号？")))return
    const details=action==="save"?{username:account.current.value.trim(),password:password.current.value,authorized}:undefined
    if(details&&(!details.username||!details.password||!authorized)){fail(tr("请填写专用账号和密码并确认授权。"));return}
    const result=await save<{version:string,updatedAt:number,username?:string,password?:string}>("probe-account",
      {action,version:stored.version,service:site.id,domain:site.domain,...details},
      action==="save"?tr("专用账号已保存"):action==="view"?tr("已读取专用账号"):tr("专用账号已移除"))
    if(!result)return
    storage({version:result.version,updatedAt:result.updatedAt})
    authorize(false)
    if(action!=="save"&&account.current&&password.current){
      account.current.value=result.username??""
      password.current.value=result.password??""
      reveal(action==="view")
    }
  }
  const name=(id:string)=>data.models.find(m=>m.id===id)?.name??id
  const origin=real?new URL(real.access):undefined
  const permitted=origin&&(data.probeOrigins.includes(origin.origin)||data.operatorTargets&&siteProbeHost(origin.hostname,site.domain))
  const blocked=!site.revision||changed?tr("请先保存官网、接入地址与分组，再为已保存的配置接入令牌。"):
    !site.active||real?.simulated?tr("仅已展示的真实服务商可接入探测。"):
    !group||!model?tr("请先在下方核实接入分组、协议和型号并保存。历史分组仅供核对。"):
    !data.vaultEnabled?tr("请先配置供应商托管密钥。"):!permitted?tr("该 API 来源需先加入部署环境的 PROBE_ORIGINS。"):""
  const selection=useGrantPlan("ops",!blocked&&!existing&&group&&model?{service:site.id,group:group.id,model,line:data.probeLine}:undefined,"model")
  const reset=()=>{
    consent(false)
    if(token.current)token.current.value=""
    fail("")
  }
  async function inspect(){
    const username=account.current?.value.trim(),secret=password.current?.value
    if(!username||!secret){fail(tr("请填写经授权的专用账号和密码。"));return}
    setTesting(true);fail("");showVerified("")
    try{
      const result=await post<Detection>("ops/service/account-groups",{domain:site.domain,username,password:secret})
      preview(result)
      showVerified(tr("账号已验证，识别到 {{count}} 个可关联分组。请在上方预览后应用。",{count:formatCount(result.groups.length)}))
    }catch(e){fail(messageFor(e))}finally{setTesting(false)}
  }
  async function connect(){
    if(!selection.ready||busy)return
    const value=token.current?.value.trim()
    if(!value||!confirmed||!model||!group){fail(tr("请填写专用探测令牌并确认授权。"));return}
    reset()
    const result=await save<{id:string}>("grants",{service:site.id,group:group.id,model,line:data.probeLine,destination:site.access,
      ...selection.scope,confirmed:true,token:value},data.worker?tr("已接入，正在安排首次探测"):tr("已接入专用令牌"))
    if(result&&!data.worker)await save("run",{id:result.id},tr("首次探测完成"))
  }
  return <Block title={tr("探测接入")} help={tr("专用账号可辅助识别倍率。持续探测使用单独授权的分组令牌。")}
    action={<a href="#grants" className="read-link">{tr("全局频率 ·")} {tr("{{hours}} 小时",{hours:formatCount(data.policy.hours)})}<ArrowUpRight size={14}/></a>}>
    <div className="probe-connect grid min-w-0 gap-3.5 px-(--work-pad) py-4 text-ops-body" onKeyDown={e=>{if(e.key==="Enter"&&e.target instanceof HTMLInputElement)e.preventDefault()}}>
      {application&&<SubmittedToken item={application} changed={dirty} onConnected={onConnected}/>}
      <div className="probe-title"><KeyRound size={15}/>{tr("专用账号识别")}<span>{matched?tr("提交时已验证 · {{time}} · {{groups}} 个账号分组，{{rates}} 个倍率",{time:timestamp(matched.at),groups:formatCount(matched.groups),rates:formatCount(matched.rates)}):stored?.version?tr("上次保存 · ")+timestamp(stored.updatedAt):tr("选填")}</span></div>
      <div className="probe-fields grid grid-cols-1 items-end gap-3 @min-[761px]/admin:grid-cols-[repeat(2,minmax(0,1fr))_minmax(135px,auto)]">
        <label>{tr("账号或邮箱")}<Input ref={account} maxLength={160} autoComplete="off" placeholder={tr("服务商授权的低权限账号")}/></label>
        <label>{tr("专用账号密码")}<span className="probe-password"><Input ref={password} type={visible?"text":"password"} maxLength={160} autoComplete="new-password" placeholder={tr("填写专用账号密码")}/>
          <button type="button" aria-label={visible?tr("隐藏密码"):tr("显示密码")} onClick={()=>reveal(!visible)}>{visible?<EyeOff size={16}/>:<Eye size={16}/>}</button></span></label>
        <Button type="button" variant="outline" disabled={busy||testing||!site.domain||changed||data.mode!=="live"} onClick={inspect}>{testing?tr("正在读取…"):tr("验证并读取分组")}</Button>
      </div>
      {available&&stored&&<div className="account-tools flex flex-wrap items-center gap-3 text-ops-body text-slate-600 [&_.danger]:ms-auto [&_input]:flex-none [&_label]:flex [&_label]:items-center [&_label]:gap-[7px] max-[501px]:[&_label]:w-full">
        <label><input type="checkbox" checked={authorized} onChange={e=>authorize(e.target.checked)}/>{tr("我已获授权保存该站点的专用探测账号")}</label>
        <Button disabled={busy||testing||changed||!authorized} type="button" variant="outline" onClick={()=>manage("save")}>{stored.version?tr("更新专用账号"):tr("保存专用账号")}</Button>
        {stored.version&&<>
          <Button disabled={busy||testing||changed} type="button" variant="outline" onClick={()=>manage("view")}><Eye size={14}/>{tr("查看已存账号")}</Button>
          <button type="button" className="danger" disabled={busy||testing} onClick={()=>manage("remove")}>{tr("移除")}</button>
        </>}
      </div>}
      {verified&&<p className="ops-help" role="status">{verified}</p>}
      <div className="probe-title"><Activity size={15}/>{tr("分组令牌")}<span>{records.length?tr("已授权")+" · "+records.length:tr("尚未接入")}</span></div>
      {records.map(row=><div key={row.id} className="probe-row flex flex-wrap items-center justify-between gap-2.5 rounded-md border bg-slate-50 px-3.5 py-3">
        <div><b>{site.groups.find(g=>g.id===row.group)?.name??row.group} · {name(row.model)}</b><small>{grantPlanLabel(row)}{row.firstRun?tr(" · 首次 ")+timestamp(row.firstRun):""}</small></div>
        <GrantResult grant={row}/>
        <div className="ops-links">
          <GrantPlanEditor row={row} area="ops" title={site.domain+" · "+(site.groups.find(g=>g.id===row.group)?.name??row.group)+" · "+name(row.model)}
            busy={busy||changed} save={input=>save("grants/preset",input,tr("探测方案已更新"))}/>
          {row.consentedAt&&row.source==="operator"&&<Button type="button" variant="outline" disabled={busy||changed} onClick={async()=>{
            if(await confirmAction(tr("调用该授权模型一次生成鹈鹕骑行图，按上游实际用量计费，结果公开展示。")))void save("pelican",{id:row.id,confirmed:true},tr("已生成并展示"))
          }}>{tr("生成鹈鹕")}</Button>}
          {row.consentedAt&&<Button type="button" variant="outline" disabled={busy||!!row.nextRun&&row.nextRun>Date.now()} onClick={()=>save("run",{id:row.id},tr("本次探测已完成"))}>{tr("立即探测")}</Button>}
          <button type="button" disabled={busy} className="danger" onClick={async()=>{if(await confirmAction(tr("确定撤销这份授权并清除托管令牌？")))void save("revoke",{id:row.id},tr("已撤销探测授权"))}}>{tr("撤销")}</button>
        </div>
      </div>)}
      {blocked?(!group&&site.revision&&!changed&&site.active&&!real?.simulated?<div className="ops-links setup-group">
        <Button type="button" variant="outline" disabled={busy||testing} onClick={()=>document.querySelector<HTMLButtonElement>(".ops-profile button")?.click()}>{tr("读取公开分组")}</Button>
        <button type="button" className="read-link" onClick={()=>document.getElementById("service-groups")?.scrollIntoView({block:"center"})}>{tr("手动添加分组")}<ArrowUpRight size={14}/></button>
      </div>:<p className="ops-help">{blocked}</p>):group&&<>
        <div className="probe-fields grid grid-cols-1 items-end gap-3 @min-[761px]/admin:grid-cols-[repeat(2,minmax(0,1fr))_minmax(135px,auto)]">
          <label>{tr("接入分组")}<NativeSelect value={group.id} onChange={e=>{selectGroup(e.target.value);selectModel("");reset()}}>{site.groups.map(g=><option key={g.id} value={g.id}>{g.name} · {tr(ratioText(g.ratio))}</option>)}</NativeSelect></label>
          <label>{tr("探测型号")}<NativeSelect value={model} onChange={e=>{selectModel(e.target.value);reset()}}>{group.modelIds.map(id=><option key={id} value={id}>{name(id)}</option>)}</NativeSelect></label>
          <span>{tr(protocols[group.protocol].title)}</span>
        </div>
        {existing?<p className="ops-help">{tr("已授权")} · {grantPlanLabel(existing)}</p>:<>
          {selection.plans&&<label>{tr("专用探测令牌")}<Input type="password" ref={token} autoComplete="new-password" maxLength={4096} placeholder={tr("粘贴站方授权、已限额的 API Key")}/></label>}
          <GrantPlanField state={selection} disabled={busy} onChange={()=>consent(false)}/>
          <label className="probe-check"><input type="checkbox" disabled={busy||!selection.ready} checked={confirmed} onChange={e=>consent(e.target.checked)}/>{tr("已获站方授权，对 {{site}} 按全局频率持续探测并公开结果，调用会消耗额度。",{site:site.access})}</label>
          <div><Button type="button" disabled={busy||!confirmed||!selection.ready} onClick={connect}><Activity size={15}/>{tr("接入并开始探测")}</Button></div>
        </>}
      </>}
    </div>
  </Block>
}
