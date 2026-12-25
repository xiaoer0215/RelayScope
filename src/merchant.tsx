import {SiteHeatLog} from "./site-heat-log"
import {ownershipBadge} from "./ownership-badge"
import {GroupVisibility} from "./owner-groups"
import {ProbeWorkspace} from "./merchant-probe"
import {ContactFields} from "./contact-ui"
import {CommerceFields,CommerceSummary} from "./commerce-ui"
import {emptyCommerce} from "./commerce"
import {tr} from "./i18n"
import {useEffect,useState,type ReactNode} from "react"
import {ArrowRight,Flame,Globe2,ShieldCheck,Settings2,Gift,Layers3,MessageSquareReply,Activity,Inbox} from "lucide-react"
import {byId,isCatalogSummary,providers,ratioText,formatCount,type Provider} from "./data"
import {Link,useApp} from "./state"
import {useAccountQuery} from "./inbox"
import {mode,settings} from "./config"
import {isPageHidden} from "./page-visibility"
import {proofHosts,siteLogoUrl} from "./ownership-host"
import {bootCatalog,loadCatalogService,messageFor,timestamp} from "./api"
import {stageNames,type AccountData,type Claim} from "./community"
import {SiteMark} from "./visuals"
import {Official} from "./community-context"
import {EmptyList,MemberBlock,stringField,useMemberAction} from "./member-forms"
import {merchantDomain} from "./merchant-profile"
import {ProviderPicker} from "./provider-picker"
import {Button} from "./ui/button"
import {NativeSelect} from "./ui/native-select"
import {CopyButton} from "./shared"
import {Input} from "./ui/input"
import {Empty,EmptyMedia,EmptyTitle} from "./ui/empty"

export function OwnerEmpty({children,action}:{children:ReactNode,action?:ReactNode}){
  return <Empty className="owner-empty" role="status">
    <EmptyMedia><Inbox size={26}/></EmptyMedia>
    <EmptyTitle>{children}</EmptyTitle>{action}
  </Empty>
}

export function useOwnerList(){
  const {params,navigate,page:requested}=useAccountQuery()
  function paginate<T extends {id:string}>(rows:T[],focus?:"offer"|"review"){
    const size=8
    const target=focus&&params.get(focus)
    const index=target?rows.findIndex(item=>item.id===target):-1
    const pages=Math.max(1,Math.ceil(rows.length/size))
    const page=index>=0?Math.floor(index/size)+1:Math.min(requested,pages)
    const pager=pages>1&&<nav className="member-list-pager" aria-label={tr("结果分页")}>
      <Button type="button" variant="outline" size="sm" disabled={page===1} onClick={()=>navigate({page:page===2?"":String(page-1)})}>{tr("上一页")}</Button>
      <bdi>{formatCount(page)} / {formatCount(pages)}</bdi>
      <Button type="button" variant="outline" size="sm" disabled={page===pages} onClick={()=>navigate({page:String(page+1)})}>{tr("下一页")}</Button>
    </nav>
    return {visible:rows.slice((page-1)*size,page*size),pager}
  }
  return {params,navigate,paginate}
}

function SiteBrand({site}:{site:Provider}){
  const {params,navigate}=useAccountQuery()
  const view=params.get("site")===site.id?params.get("view"):""
  const editing=view==="edit",groups=view==="groups",heat=view==="heat"
  const open=(value:string)=>navigate({site:site.id,view:value})
  const shortcuts=["account/publish","account/probe","account/replies"].some(path=>!isPageHidden(path,settings.branding.hiddenPages))
  const [current,update]=useState(site)
  const [contacts,editContacts]=useState(site.contacts??{})
  const [commerce,change]=useState(site.commerce??emptyCommerce)
  const [detailReady,setDetailReady]=useState(!isCatalogSummary(site.id))
  const [detailError,setDetailError]=useState("")
  const [attempt,retry]=useState(0)
  const {busy,send,fail}=useMemberAction()
  // Deep links and back/forward navigation must load the same complete
  // profile as the Edit button. Never submit empty defaults after a failure.
  useEffect(()=>{
    if(!editing||detailReady)return
    const controller=new AbortController()
    const timeout=window.setTimeout(()=>{
      controller.abort()
      setDetailError(tr("评测目录加载超时。请检查服务进程和数据库状态后重试。"))
    },15000)
    setDetailError("")
    loadCatalogService(site.id,controller.signal).then(detail=>{
      if(controller.signal.aborted)return
      if(!detail){setDetailError(tr("刷新后查看最新资料"));return}
      update(detail)
      editContacts(detail.contacts??{})
      change(detail.commerce??emptyCommerce)
      setDetailReady(true)
    }).catch(error=>{if(!controller.signal.aborted)setDetailError(messageFor(error))})
      .finally(()=>window.clearTimeout(timeout))
    return ()=>{window.clearTimeout(timeout);controller.abort()}
  },[editing,detailReady,site.id,site.domain,site.profileRevision,attempt])
  const toggle=()=>{
    editContacts(current.contacts??{})
    change(current.commerce??emptyCommerce)
    open(editing?"":"edit")
  }
  return <article id={"site-"+current.id} className="brand-manager" aria-label={current.name}>
    <header className="owned-site-head">
      <div className="owned-title">
        <SiteMark p={current} size={40}/>
        <div>
          <Link className="owned-name" to={"site/"+current.id}><bdi>{current.name}</bdi></Link>
          <div className="owned-domain"><bdi dir="ltr">{current.domain}</bdi><Official p={current}/></div>
        </div>
      </div>
      <div className="owned-actions">
      <Button type="button" size="sm" variant="outline" aria-expanded={editing} disabled={busy||groups} onClick={toggle}><Settings2/>{editing?tr("取消"):tr("编辑站点资料")}</Button>
        <Button type="button" size="sm" variant="outline" aria-expanded={groups} disabled={busy||editing} onClick={()=>open(groups?"":"groups")}><Layers3/>{tr("分组展示")}</Button>
        <Button type="button" size="sm" variant="outline" aria-expanded={heat} disabled={busy||editing||groups} aria-controls={"heat-"+current.id} onClick={()=>open(heat?"":"heat")}><Flame/>{tr("热度明细")}</Button>
      </div>
    </header>
    {groups&&<GroupVisibility site={current} close={revision=>{if(revision)update({...current,profileRevision:revision});open("")}}/>}
    {editing&&!detailReady&&(detailError?<div role="alert" className="flex items-center gap-2">
      {detailError}<Button type="button" variant="outline" size="sm" onClick={()=>retry(value=>value+1)}>{tr("重试")}</Button>
    </div>:<div role="status">{tr("正在加载…")}</div>)}
    {editing&&detailReady?<form className="member-form site-profile-form" onSubmit={async e=>{
      e.preventDefault()
      const fields=new FormData(e.currentTarget)
      const url=stringField(fields,"url")
      if(url&&!siteLogoUrl(url,current.domain))return fail(tr("请填写本站域名下的 HTTPS 图标链接，不含参数或片段。"))
      const {methods,refunds,invoices,rechargeRatio}=commerce
      const saved=await send<Pick<Provider,"name"|"contacts"|"commerce"|"logoId"|"profileRevision">>("account/site-profile",{
        service:current.id,revision:current.profileRevision,name:stringField(fields,"name"),contacts,terms:{methods,refunds,invoices,rechargeRatio},url:url||undefined
      },tr("已更新站点资料"),false)
      if(!saved)return
      update({...current,...saved});open("")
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
    </form>:!editing&&!groups&&<CommerceSummary value={current.commerce} site={current}/>}
    <div id={"heat-"+current.id} hidden={!heat} className="mt-4 border-t border-slate-200 pt-4">
      {heat&&<SiteHeatLog service={current.id}/>}
    </div>
    {!editing&&!groups&&shortcuts&&<nav className="owned-links" aria-label={current.name}>
      <Link to={"account/publish?group="+current.id}><Gift size={15}/>{tr("发布福利")}</Link>
      <Link to={"account/probe?group="+current.id}><Activity size={15}/>{tr("探测授权")}</Link>
      <Link to={"account/replies?group="+current.id}><MessageSquareReply size={15}/>{tr("评论回复")}</Link>
    </nav>}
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
      <div className="claim-tabs" role="group" aria-label={tr("添加验证凭据")}>
        <Button variant="ghost" type="button" aria-pressed={dns} onClick={()=>choose("dns")}>DNS TXT</Button>
        <Button variant="ghost" type="button" aria-pressed={method==="file"} onClick={()=>choose("file")}>{tr("网站文件")}</Button>
        <Button variant="ghost" type="button" aria-pressed={method==="badge"} onClick={()=>choose("badge")}>{tr("网页徽章")}</Button>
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
  const {send,busy}=useMemberAction()
  const options=providers.filter(p=>!p.verifiedOwner&&!data.owned.includes(p.id)&&(!p.simulated||mode==="demo"))
  const main=data.business.mainDomain
  const recent=data.listings.find(row=>row.service&&options.some(p=>p.id===row.service))?.service
  const requested=r.group&&!data.owned.includes(r.group)?r.group:""
  const selected=requested?options.find(p=>p.id===requested):
    options.find(p=>p.domain===main)??options.find(p=>main&&merchantDomain(p.domain)===main)??
    options.find(p=>p.id===recent)??options[0]
  const claims=data.claims.filter(c=>c.service===selected?.id&&c.domain===selected.domain)
  const pending=claims.find(c=>c.stage==="pending"||c.stage==="proof"&&c.proof)
  const owned=data.owned.flatMap(id=>byId(id)??[]).sort((a,b)=>Number(b.id===r.group)-Number(a.id===r.group))
  return <div className="owner-workspace owner-sites">
    {!!owned.length&&<MemberBlock title={tr("已认证站点")+" · "+formatCount(owned.length)} action={<Link className="read-link" to="submit">{tr("提交收录")}<ArrowRight size={14}/></Link>}>
      {owned.map(site=><SiteBrand key={site.id+"/"+site.domain} site={site}/>)}
    </MemberBlock>}
    <details className="member-panel claim-more" open={!data.owned.length||!!requested}>
      <summary><Globe2 size={17}/><h2>{data.owned.length?tr("认领其他站点"):tr("认领站点")}</h2><ArrowRight size={15}/></summary>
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
      </div>:<EmptyList>{requested?<>{tr("该站点已入驻或当前不可认领。")}<Link className="read-link" to="account/merchant">{tr("选择其他站点")}</Link></>:tr("没有可申请的网站")}</EmptyList>}
      <Link newTab className="read-link owner-terms" to="owner-terms">{tr("站长协议")}<ArrowRight size={14}/></Link>
    </details>
    {claims.some(row=>row!==pending)&&<MemberBlock title={tr("认证进度")}>
      {claims.filter(row=>row!==pending).map(row=><div className="member-item" key={row.id}>
        <header><b>{row.domain}</b><time>{timestamp(row.createdAt)}</time><span>{tr(stageNames[row.stage])}</span></header>
        {row.note&&<p>{row.note}</p>}
      </div>)}
    </MemberBlock>}
  </div>
}
export function useOwnedTarget(data:AccountData){
  const {r}=useApp()
  const {navigate}=useOwnerList()
  const [gid,switchGroup]=useState("")
  const owned=data.owned.flatMap(id=>byId(id)??[])
  const provider=owned.find(p=>p.id===r.group)??owned[0]
  const available=provider?.groups.filter(g=>g.models.length)??[]
  const group=available.find(g=>g.id===gid)??available[0]
  const picker=provider&&<label className="owner-picker">{tr("认证站点")}<NativeSelect className="w-full min-w-0" name="service" value={provider.id} onChange={e=>{navigate({group:e.target.value,q:"",status:""});switchGroup("")}}>
    {owned.map(p=><option key={p.id} value={p.id}>{p.name} · {p.domain}</option>)}
  </NativeSelect></label>
  const target=group&&<div className="panel-pair">
    <label>{tr("接入分组")}<NativeSelect name="group" value={group.id} onChange={e=>switchGroup(e.target.value)}>
      {available.map(g=><option key={g.id} value={g.id}>{g.name} · {tr(ratioText(g.ratio))}</option>)}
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
  const {provider,picker}=useOwnedTarget(data)
  if(!provider)return <ClaimFirst/>
  return <ProbeWorkspace key={provider.id} provider={provider} picker={picker}/>
}
