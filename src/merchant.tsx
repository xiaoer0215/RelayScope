import {Flame} from "lucide-react"
import {SiteHeatLog} from "./site-heat-log"
import {ownershipBadge} from "./ownership-badge"
import {grantSummary,grantAdvice,monitorPoint} from "./grant-summary"
import {ContactFields} from "./contact-ui"
import {CommerceFields,CommerceSummary} from "./commerce-ui"
import {emptyCommerce} from "./commerce"
import {tr} from "./i18n"
import {useState} from "react"
import {ArrowRight,Globe2,ShieldCheck,Settings2,Gift,Layers3,Search,ChevronDown} from "lucide-react"
import {byId,models,providers,protocols,ratioText,type Provider,type Protocol} from "./data"
import {Link,useApp} from "./state"
import {activeLine,mode} from "./config"
import {proofHosts,siteLogoUrl} from "./ownership-host"
import {bootCatalog,timestamp} from "./api"
import type {GrantInfo} from "./contracts"
import {stageNames,type AccountData,type Claim,type DeclaredModels} from "./community"
import {useResource} from "./verify"
import {SiteMark} from "./visuals"
import {Official} from "./community-context"
import {EmptyList,MemberBlock,ProbeAdvice,stringField,useMemberAction} from "./member-forms"
import {merchantDomain} from "./merchant-profile"
import {ProviderPicker} from "./provider-picker"
import {Button} from "./ui/button"
import {NativeSelect} from "./ui/native-select"
import {CopyButton} from "./shared"
import {Input} from "./ui/input"

type GroupOptions={revision:number,checkedAt?:number,declarations?:DeclaredModels[],groups:{id:string,name:string,count:number,modelIds?:string[],protocol:Protocol,hidden:boolean}[]}
function GroupVisibility({site,close}:{site:Provider,close:(revision?:number)=>void}){
  const {item,error}=useResource<GroupOptions>("account/site-groups?service="+site.id)
  const {send,busy,fail}=useMemberAction()
  const [selected,change]=useState<string[]>()
  const [query,search]=useState("")
  const [expanded,expand]=useState<string>("")
  if(error)return <div className="visibility-options"><p role="alert">{error}</p><Button onClick={()=>close()}>{tr("关闭")}</Button></div>
  if(!item)return <p role="status">{tr("正在加载分组…")}</p>
  const hidden=selected??item.groups.filter(g=>g.hidden).map(g=>g.id)
  const keyword=query.trim().toLowerCase()
  const match=(value:string)=>value.toLowerCase().includes(keyword)
  const catalog=new Map(models.map(model=>[model.id,model]))
  const groups=item.groups.map(g=>{
    const entries=g.modelIds?.map(id=>catalog.get(id)??{id,name:id,alias:id})??site.groups.find(row=>row.id===g.id)?.models??[]
    return {...g,entries}
  })
  const total=new Set(groups.flatMap(g=>g.entries.map(m=>m.id))).size
  const results=groups.filter(g=>match(g.name)||match(protocols[g.protocol].name)||g.entries.some(m=>match(m.alias)||match(m.name)))
  const other=(item.declarations??[]).filter(g=>match(g.name)||g.aliases.some(match))
  return <form className="visibility-options" onSubmit={async e=>{
    e.preventDefault()
    const saved=await send<{revision:number}>("account/site-groups",{service:site.id,revision:item.revision,hidden},tr("已更新分组展示"),false)
    if(!saved)return
    close(saved.revision)
    try{await bootCatalog()}catch{fail(tr("刷新后查看最新资料"))}
  }}>
    <header><b>{tr("对外展示的分组")}</b><span>{item.groups.length-hidden.length} / {item.groups.length} {tr("个分组")}{total>0&&<> · {total} {tr("款模型")}</>}</span></header>
    <p>{tr("取消勾选后，公开页面将隐藏该分组，已有探测配置和历史记录会保留。")}</p>
    <div className="visibility-filter">
      <div><Search size={15} aria-hidden="true"/><Input type="search" placeholder={tr("搜索分组或模型")} aria-label={tr("搜索分组或模型")} value={query}
        onKeyDown={e=>{if(e.key==="Enter")e.preventDefault()}} onChange={e=>search(e.target.value)}/></div>
      {item.checkedAt&&<small>{tr("上次同步")} <bdi>{timestamp(item.checkedAt)}</bdi></small>}
    </div>
    <fieldset disabled={busy} aria-label={tr("分组与型号")}>
      {results.map(g=>{
        const open=expanded===g.id
        const region="group-"+site.id+"-"+g.id
        return <div key={g.id} className="visibility-row" data-expanded={open}>
          <div>
            <label>
              <input type="checkbox" checked={!hidden.includes(g.id)} onChange={e=>change(e.target.checked?hidden.filter(id=>id!==g.id):[...hidden,g.id])}/>
              <span><bdi>{g.name}</bdi><small>{protocols[g.protocol].name}</small></span>
            </label>
            {g.entries.length?<button type="button" aria-expanded={open} aria-controls={region} title={tr(open?"收起型号":"查看型号")}
              aria-label={g.name+" · "+tr(open?"收起型号":"查看型号")} onClick={()=>expand(open?"":g.id)}>
              {g.count} {tr("款模型")}<ChevronDown size={14}/></button>:<small>{g.count} {tr("款模型")}</small>}
          </div>
          <ul hidden={!open} id={region}>
            {open&&g.entries.map(m=><li key={m.id} data-match={!!keyword&&(match(m.name)||match(m.alias))}><bdi>{m.name}</bdi>{m.name!==m.alias&&<code dir="ltr">{m.alias}</code>}</li>)}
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
      <Button disabled={busy||!selected} type="submit">{tr("保存")}</Button></footer>
  </form>
}

function SiteBrand({site}:{site:Provider}){
  const [editing,edit]=useState(false)
  const [groups,manage]=useState(false)
  const [heat,showHeat]=useState(false)
  const [current,update]=useState(site)
  const [contacts,editContacts]=useState(site.contacts??{})
  const [commerce,change]=useState(site.commerce??emptyCommerce)
  const {busy,send,fail}=useMemberAction()
  const toggle=()=>{editContacts(current.contacts??{});change(current.commerce??emptyCommerce);edit(!editing)}
  return <article id={"site-"+current.id} className="brand-manager" aria-label={current.name}>
    <header className="owned-site-head">
      <div className="owned-title">
        <SiteMark p={current} size={36}/>
        <div>
          <div className="flex flex-wrap items-center gap-2"><Link className="owned-name" to={"site/"+current.id}><bdi>{current.name}</bdi></Link>
            <span className="owned-status"><ShieldCheck size={14}/>{tr("已认证")}</span></div>
          <div className="owned-domain"><bdi dir="ltr">{current.domain}</bdi><Official p={current}/></div>
        </div>
      </div>
      <div className="owned-actions">
        <Button type="button" size="sm" variant="outline" aria-expanded={editing} disabled={busy||groups} onClick={toggle}><Settings2/>{editing?tr("取消"):tr("编辑站点资料")}</Button>
        <Button type="button" size="sm" variant="outline" aria-expanded={groups} disabled={busy||editing} onClick={()=>manage(!groups)}><Layers3/>{tr("分组展示")}</Button>
        <Button type="button" size="sm" variant="outline" aria-expanded={heat} aria-controls={"heat-"+current.id} onClick={()=>showHeat(!heat)}><Flame/>{tr("热度明细")}</Button>
        <Link className="read-link" to={"account/publish?group="+current.id}><Gift size={15}/>{tr("发布福利")}</Link>
      </div>
    </header>
    {groups&&<GroupVisibility site={current} close={revision=>{if(revision)update({...current,profileRevision:revision});manage(false)}}/>}
    {editing?<form className="member-form site-profile-form" onSubmit={async e=>{
      e.preventDefault()
      const fields=new FormData(e.currentTarget)
      const url=stringField(fields,"url")
      if(url&&!siteLogoUrl(url,current.domain))return fail(tr("请填写本站域名下的 HTTPS 图标链接，不含参数或片段。"))
      const {methods,refunds,invoices,rechargeRatio}=commerce
      const saved=await send<Pick<Provider,"name"|"contacts"|"commerce"|"logoId"|"profileRevision">>("account/site-profile",{
        service:current.id,revision:current.profileRevision,name:stringField(fields,"name"),contacts,terms:{methods,refunds,invoices,rechargeRatio},url:url||undefined
      },tr("已更新站点资料"),false)
      if(!saved)return
      update({...current,...saved});edit(false)
      try{await bootCatalog()}catch{fail(tr("刷新后查看最新资料"))}
    }}>
      <div className="panel-pair">
        <label>{tr("展示名称")}<Input name="name" required maxLength={80} defaultValue={current.name}/></label>
        <label>{tr("官网域名")}<Input readOnly dir="ltr" value={current.domain}/></label>
      </div>
      <label>{tr("站标链接")}<Input autoComplete="off" dir="ltr" name="url" type="url" maxLength={1600} placeholder={"https://"+current.domain+"/favicon.ico"}/>
        <small>{tr("仅支持官网下的 HTTPS 图片链接，留空保留原图标。")}</small>
      </label>
      <CommerceFields value={commerce} change={change} lockCurrency/>
      <ContactFields value={contacts} change={editContacts} domain={current.domain}/>
      <footer><Button type="button" variant="outline" disabled={busy} onClick={toggle}>{tr("取消")}</Button>
        <Button type="submit" disabled={busy}>{tr("保存")}</Button></footer>
    </form>:<CommerceSummary value={current.commerce} site={current}/>}
    <div id={"heat-"+current.id} hidden={!heat} className="mt-4 border-t border-slate-200 pt-4">
      {heat&&<SiteHeatLog service={current.id}/>}
    </div>
  </article>
}
function ProofForm({row}:{row:Claim}){
  const [method,choose]=useState<"dns"|"file"|"badge">("dns")
  const {busy,send}=useMemberAction()
  const dns=method==="dns"
  const badge=ownershipBadge(location.origin,{id:row.service,domain:row.domain},row.proof!)
  const host=proofHosts(row.domain)[0]
  const path="https://"+row.domain+"/.well-known/relayscope.txt"
  const fields=method==="badge"?[["HTML",badge.html],["Markdown",badge.markdown],[tr("图片链接"),badge.image]]:dns?[[tr("记录类型"),"TXT"],[tr("主机记录"),"_relayscope"],[tr("完整主机名"),host],[tr("记录值"),row.proof!]]:
    [[tr("文件地址"),path],[tr("文件内容"),row.proof!]]
  return <>
    <div className="claim-step">
      <h3><span>2</span>{tr("添加验证凭据")}</h3>
      <div className="claim-tabs">
        <button type="button" aria-pressed={dns} onClick={()=>choose("dns")}>DNS TXT</button>
        <button type="button" aria-pressed={method==="file"} onClick={()=>choose("file")}>{tr("网站文件")}</button>
        <button type="button" aria-pressed={method==="badge"} onClick={()=>choose("badge")}>{tr("网页徽章")}</button>
      </div>
      {method==="badge"?<div className="claim-badge"><img src={badge.image} width="166" height="30" alt="RelayScope"/>
        <p>{tr("将徽章放在官网首页或页脚，确保无需登录即可在首页 HTML 中看到图片标签。")}</p>
        {!location.origin.startsWith("https:")&&<small>{tr("本机预览地址无法用于外部站点，正式认领请使用公开 HTTPS 地址。")}</small>}
      </div>:<p>{dns?tr("在 DNS 控制台添加一条 TXT 记录。若自动补全域名，只填主机记录。"):tr("在网站创建纯文本文件，内容只填写验证值。")}</p>}
      <dl>{fields.map(([label,value])=><div key={label}>
        <dt>{label}</dt><dd><code dir="ltr">{value}</code><CopyButton compact label={tr("复制")+label} text={value}/></dd>
      </div>)}</dl>
    </div>
    <div className="claim-step">
      <h3><span>3</span>{tr("验证网站归属")}</h3>
      <p>{tr("凭据 7 天内有效。检查通过后，系统将自动认证并开通站点管理权限。")}</p>
      <Button disabled={busy} onClick={()=>send("account/check-domain",{id:row.id,method},tr("站长认证成功，已开通站点管理权限"))}>
        <ShieldCheck size={15}/>{busy?tr("正在验证…"):method==="badge"?tr("检查网页徽章"):dns?tr("检查 DNS 记录"):tr("检查网站文件")}
      </Button>
    </div>
  </>
}

export function ClaimPage({data}:{data:AccountData}){
  const {r,go}=useApp()
  const {send,busy,alert}=useMemberAction()
  const options=providers.filter(p=>!p.verifiedOwner&&!data.owned.includes(p.id)&&(!p.simulated||mode==="demo"))
  const main=data.business.mainDomain
  const recent=data.listings.find(row=>row.service&&options.some(p=>p.id===row.service))?.service
  const selected=r.group?options.find(p=>p.id===r.group):
    options.find(p=>p.domain===main)??options.find(p=>main&&merchantDomain(p.domain)===main)??
    options.find(p=>p.id===recent)??options[0]
  const claims=data.claims.filter(c=>c.service===selected?.id&&c.domain===selected.domain)
  const pending=claims.find(c=>c.stage==="pending"||c.stage==="proof"&&c.proof)
  return <>
    {!!data.owned.length&&<MemberBlock title={tr("已认证站点")+" · "+data.owned.length} action={<Link className="read-link" to="submit">{tr("提交收录")}<ArrowRight size={14}/></Link>}>
      {data.owned.map(id=>{const p=byId(id);return p&&<SiteBrand key={id} site={p}/>})}
    </MemberBlock>}
    <MemberBlock title={tr("认领站点")} action={!data.owned.length&&<Link className="read-link" to="submit">{tr("提交收录")}<ArrowRight size={14}/></Link>}>
      {selected?<div className="claim-flow">
        <div className="claim-step">
          <h3><span>1</span>{tr("选择站点")}</h3>
          <div className="inline-member">
            <ProviderPicker items={options} selected={selected} onPick={p=>go("#/account/merchant?group="+encodeURIComponent(p.id))}/>
            {!pending&&<Button disabled={busy} onClick={()=>send("account/claims",{service:selected.id},tr("已创建验证申请"))}>
              <Globe2 size={14}/>{tr("申请认领")}</Button>}
          </div>
        </div>
        {pending?.stage==="proof"?<ProofForm key={pending.id} row={pending}/>:pending?.stage==="pending"?
          <div className="proof-pending"><ShieldCheck size={17}/>{tr("验证完成，等待平台复核")} · {timestamp(pending.verifiedAt??pending.createdAt)}</div>:
          <><div className="claim-step waiting"><h3><span>2</span>{tr("添加验证凭据")}</h3><p>{tr("通过 DNS TXT、网站文件或网页徽章验证域名归属。提交收录不会授予管理权限。")}</p></div>
          <div className="claim-step waiting"><h3><span>3</span>{tr("验证网站归属")}</h3></div></>}
      </div>:<EmptyList>{r.group?<>{tr("该站点已入驻或当前不可认领。")}<Link className="read-link" to="account/merchant">{tr("选择其他站点")}</Link></>:tr("没有可申请的网站")}</EmptyList>}
      {alert}
    </MemberBlock>
    {claims.some(row=>row!==pending)&&<MemberBlock title={tr("认证进度")}>
      {claims.filter(row=>row!==pending).map(row=><div className="member-item" key={row.id}>
        <header><b>{row.domain}</b><time>{timestamp(row.createdAt)}</time><span>{tr(stageNames[row.stage])}</span></header>
        {row.note&&<p>{row.note}</p>}
      </div>)}
    </MemberBlock>}
  </>
}
export function useOwnedTarget(data:AccountData){
  const {r}=useApp()
  const [id,change]=useState(r.group)
  const [gid,switchGroup]=useState("")
  const owned=data.owned.flatMap(id=>byId(id)??[])
  const provider=owned.find(p=>p.id===id)??owned[0]
  const group=provider?.groups.find(g=>g.id===gid)??provider?.groups[0]
  const picker=provider&&<label>{tr("认证站点")}<NativeSelect name="service" value={provider.id} onChange={e=>{change(e.target.value);switchGroup("")}}>
    {owned.map(p=><option key={p.id} value={p.id}>{p.name} · {p.domain}</option>)}
  </NativeSelect></label>
  const target=group&&<div className="panel-pair">
    <label>{tr("接入分组")}<NativeSelect name="group" value={group.id} onChange={e=>switchGroup(e.target.value)}>
      {provider.groups.map(g=><option key={g.id} value={g.id}>{g.name} · {tr(ratioText(g.ratio))}</option>)}
    </NativeSelect></label>
    <label>{tr("模型")}<NativeSelect name="model" key={provider.id+group.id}>{group.models.map(m=><option key={m.id} value={m.id}>{m.name}</option>)}</NativeSelect></label>
  </div>
  return {provider,group,picker,target}
}
export function ClaimFirst(){
  return <MemberBlock title={tr("请先认证站长身份")} note={tr("通过域名验证后即可管理站点。")}>
    <Link className="read-link panel-actions" to="account/merchant">{tr("前往站长认证")}<ArrowRight size={15}/></Link>
  </MemberBlock>
}
export function MerchantProbe({data}:{data:AccountData}){
  const {provider,group,picker,target}=useOwnedTarget(data)
  const {alert,busy,send}=useMemberAction()
  const [version,update]=useState(0)
  const {item,error}=useResource<GrantInfo[]>("account/grants?v="+version)
  const options=useResource<string[]>("account/probe-options?v="+version)
  if(!provider)return <ClaimFirst/>
  return <>
    <MemberBlock title={tr("主动探测授权")} note={tr("指定一个分组与型号。按平台全局频率采样，最多每小时一次，可另行允许自动验真，实际调用可能消耗站点余额。")}>
      {!group?<div className="member-form">{picker}<p>{tr("站点的接口协议和可用分组确认后即可授权探测。")}</p></div>:<form key={provider.id+"/"+group.id+"/"+provider.access} className="member-form" autoComplete="off" onSubmit={async e=>{
        e.preventDefault()
        const form=e.currentTarget
        const fields=new FormData(form)
        const token=form.elements.namedItem("token") as HTMLInputElement|null
        if(token)token.value=""
        const result=await send("account/grants",{service:provider.id,group:group.id,model:stringField(fields,"model"),line:activeLine,destination:provider.access,website:fields.has("website")?provider.domain:undefined,token:stringField(fields,"token"),suiteEnabled:fields.has("suite"),repeatSuite:fields.has("suite"),confirmed:fields.has("confirm")},tr("授权已保存"))
        fields.delete("token")
        if(result){form.reset();update(n=>n+1)}
      }}>
        {picker}{target}
        <p>{tr("授权目标")} <code>{provider.access}</code> · <bdi>{monitorPoint(activeLine)}</bdi></p>
        <ProbeAdvice/>
        <label>{tr("专用探测令牌")}<Input name="token" type="password" required maxLength={4096} autoComplete="new-password"/></label>
        {options.item?.includes(provider.domain)&&<label className="member-check"><input type="checkbox" name="website"/>{tr("允许采样时访问官网 https://")}{provider.domain}{tr("/，不携带令牌")}</label>}
        {options.error&&<p className="member-error">{options.error}</p>}
        <label className="member-check"><input type="checkbox" name="suite"/>{tr("同时允许每次采样时执行该型号的验真方案，每次最多 63 个请求")}</label>
        <label className="member-check"><input type="checkbox" name="confirm" required/>{tr("我有权授权此站，明确同意托管专用令牌并公开探测结果，知晓可随时撤销。")}</label>
        {alert}<footer><a href="/supplier" className="read-link">{tr("使用平台邀请")}</a><Button type="submit" disabled={busy}>{tr("确认授权")}</Button></footer>
      </form>}
    </MemberBlock>
    <MemberBlock title={tr("授权记录")}>
      {error&&<p role="alert">{error}</p>}
      {item&&!item.length&&<EmptyList>{tr("暂无授权记录")}</EmptyList>}
      {item?.map(row=><div className="member-item" key={row.id}>
        <header><b>{byId(row.service)?.name} · {byId(row.service)?.groups.find(g=>g.id===row.group)?.name} · {models.find(m=>m.id===row.model)?.name}</b>
        <span>{row.revokedAt?tr("已撤销"):row.consentedAt?tr("授权中"):tr("待确认")}</span><time>{timestamp(row.createdAt)}</time>
        {!row.revokedAt&&row.consentedAt&&row.source==="merchant"&&<Button size="sm" disabled={busy} variant="outline" onClick={()=>{
          if(confirm(tr("调用该授权模型一次生成鹈鹕骑行图，按上游实际用量计费，结果公开展示。")))void send("account/pelican",{id:row.id,confirmed:true},tr("已生成并展示"),false)
        }}>{tr("生成鹈鹕")}</Button>}
        {!row.revokedAt&&<Button size="sm" disabled={busy} variant="outline" onClick={async()=>{
          if(confirm(tr("立即停止探测并清除托管内容？"))&&await send("account/revoke-grant",{id:row.id},tr("授权已撤销")))update(n=>n+1)
        }}>{tr("撤销授权")}</Button>}</header><p>{grantSummary(row.summary)}{row.website?tr(" · 官网 ")+row.website:""}</p>
        {!row.revokedAt&&grantAdvice(row.summary)&&<p className="probe-advice">{grantAdvice(row.summary)}</p>}
        {!row.revokedAt&&<small><bdi>{monitorPoint(row.line)}</bdi> · {row.lastRun&&<>{tr("上次")} {timestamp(row.lastRun)} · </>}{row.nextRun&&<>{tr("下次 ")}{timestamp(row.nextRun)} · </>}UTC+8{row.suiteEnabled?row.repeatSuite?tr(" · 自动验真"):tr(" · 每日最多验真一次"):""}</small>}
      </div>)}
    </MemberBlock>
  </>
}
