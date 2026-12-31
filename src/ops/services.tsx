import {useConfirm} from "../ui/confirm"
import {opsLocation} from "./location"
import {useOpsLocation} from "./use-location"
import {ContactFields} from "../contact-ui"
import {CommerceFields,CommerceSummary} from "../commerce-ui"
import {emptyCommerce} from "../commerce"
import {newTabProps,tr} from "../i18n"
import {siteRoute} from "../public-paths"
import {href} from "../i18n"
import {useEffect,useMemo,useRef,useState} from "react"
import {ArrowLeft,ArrowUp,ChevronDown,ExternalLink,Plus,Trash2} from "lucide-react"
import {formatCount,planCount,protocols,ratioText,topics,type Protocol} from "../data"
import {DirectoryOverview,JobSummary,useDirectoryRefresh} from "./directory"
import {ServiceProbes} from "./probing"
import {SubmittedToken} from "./submitted-token"
import {ReviewLookup} from "./review-lookup"
import {ApiCatalogEditor,type CatalogForm} from "./api-catalog"
import {manualGroup,mergeGroupEdits,reviewGroups,nextGroupId,type ReviewGroup} from "./review-groups"
import {GroupModelFields} from "../group-model-fields"
import {hasPermission} from "../access"
import {DetectedProfile} from "../submit"
import type {Detection} from "../community"
import {timestamp,post,messageFor} from "../api"
import {Input} from "../ui/input"
import {Button} from "../ui/button"
import {NativeSelect} from "../ui/native-select"
import type {GroupRecord,ServiceRecord,Submission} from "../contracts"
import {Block,Grid,useOps,EditActions,Flag,toggleItem} from "./context"

type Editable=Omit<ServiceRecord,"index"|"simulated"|"updated"|"listing"|"publicNoticeCount"|"publicPaymentMethods">
const accountState=(state?:string|null)=>state==="expired"?tr("已标记过期"):state==="ok"?tr("原记录可用"):state?tr("待核实"):tr("未提供")
const freshGroup=(id:string):GroupRecord=>({id,name:"",modelIds:[],protocol:"openai",ratio:null,use:"",concurrency:null,rpm:null})
const fresh=():Editable=>({id:"",name:"",area:"未提供",registration:"",domain:"",access:"",summary:"",intro:"",notice:"",active:true,color:"#3c76db",topics:["综合接入"],revision:0,groups:[freshGroup("g1")]})
const optionalNumber=(s:string)=>s===""?null:Number(s)

type GroupEditorProps={value:GroupRecord[],update:(groups:GroupRecord[])=>void,locked?:GroupRecord[],review?:false}|
 {value:ReviewGroup[],update:(groups:ReviewGroup[])=>void,locked?:never,review:true}
function GroupEditor(props:GroupEditorProps){
 const {data}=useOps()
 const {value,locked}=props
 const [expanded,setExpanded]=useState<Set<number>>(()=>new Set([0]))
 function toggle(index:number,open:boolean){
   setExpanded(previous=>{
     if(previous.has(index)===open)return previous
     const next=new Set(previous)
     if(open)next.add(index)
     else next.delete(index)
     return next
   })
 }
 function remove(index:number){
   setExpanded(previous=>new Set([...previous].filter(n=>n!==index).map(n=>n>index?n-1:n)))
   update(value.filter((_,k)=>k!==index))
 }
 function update(groups:ReviewGroup[]){
   if(props.review)props.update(groups)
   else if(groups.every((group):group is GroupRecord=>!!group.protocol))props.update(groups)
 }
 function change(index:number,values:Partial<ReviewGroup>){
   update(value.map((group,k)=>index===k?{...group,...values}:group))
 }
 return <>
    <div className="catalog-groups mx-(--catalog-pad) mt-4 grid min-w-0 gap-[9px]" onInvalid={event=>{
      const parent=(event.target as HTMLElement).closest<HTMLDetailsElement>("details.group-edit")
      if(parent)parent.open=true
    }}>
    {value.map((group,i)=><details className="group-edit group/section scroll-mt-[90px]" key={i} open={expanded.has(i)}
      onToggle={e=>toggle(i,e.currentTarget.open)}>
      <summary className="grid min-h-[46px] cursor-pointer list-none grid-cols-[15px_minmax(0,1fr)_auto] items-center gap-x-2 gap-y-1 rounded-t-md p-[11px] text-[13px] leading-normal hover:bg-[#f7f9fc] group-open/section:border-b group-open/section:border-(--stroke) group-open/section:bg-[#f7f9fc] @min-[641px]/catalog:grid-cols-[16px_minmax(0,1.15fr)_minmax(0,1fr)_minmax(65px,.5fr)_minmax(92px,.55fr)] @min-[641px]/catalog:gap-x-3 @min-[641px]/catalog:gap-y-2 @min-[641px]/catalog:px-3.5 @min-[641px]/catalog:py-3 [&::-webkit-details-marker]:hidden">
        <ChevronDown className="-rotate-90 text-(--catalog-muted) group-open/section:rotate-0 group-open/section:text-(--accent) @max-[641px]/catalog:row-span-2" size={16} aria-hidden="true"/>
        <b className="min-w-0 font-semibold wrap-anywhere text-(--ink) @max-[641px]/catalog:col-start-2 @max-[641px]/catalog:row-start-1">{group.name||tr("分组")+" "+(i+1)}{group.hidden&&" · "+tr("已隐藏")}</b>
        <span className="min-w-0 wrap-anywhere @max-[641px]/catalog:col-start-2 @max-[641px]/catalog:row-start-2">{group.protocol?tr(protocols[group.protocol].title):tr("请选择接口协议")}</span>
        <span className="@max-[641px]/catalog:col-start-3 @max-[641px]/catalog:row-start-1 @max-[641px]/catalog:text-end">{tr(ratioText(group.ratio))}</span>
        <span className="text-end @max-[641px]/catalog:col-start-3 @max-[641px]/catalog:row-start-2">{tr("支持型号")} · {group.modelIds.length}{group.catalogAutoGroup&&!group.modelIds.length&&" · "+tr("Models not yet in the catalog")}</span>
      </summary>
      <div className="group-edit-actions">
       {i>0&&<Button type="button" variant="ghost" onClick={()=>{
          const groups=value.slice()
          groups.splice(i-1,0,...groups.splice(i,1))
          setExpanded(previous=>new Set([...previous].map(n=>n===i?i-1:n===i-1?i:n)))
          update(groups)
        }}><ArrowUp/>{tr("上移")}</Button>}
       <Button type="button" variant="ghost" disabled={value.length===1} onClick={()=>remove(i)}><Trash2/>{tr("移除")}</Button>
      </div>
      <div className="form-grid three">
       <label>{tr("分组标识")}<Input required disabled={!!locked&&locked.some(g=>g.id===group.id)} maxLength={32} value={group.id} onChange={e=>change(i,{id:e.target.value})}/></label>
       <label>{tr("分组名称")}<Input required maxLength={32} value={group.name} onChange={e=>change(i,{name:e.target.value,...props.review&&(!group.use||group.use===group.name)&&{use:e.target.value}})}/></label>
       <label>{tr("接口协议")}<NativeSelect required value={group.protocol} onChange={e=>change(i,{protocol:e.target.value as Protocol})}>
        {!group.protocol&&<option value="" disabled>{tr("请选择接口协议")}</option>}
        {Object.entries(protocols).map(([id,v])=><option key={id} value={id}>{tr(v.title)}</option>)}
       </NativeSelect></label>
       <label>{tr("分组倍率")}<Input type="number" placeholder={tr("未公布")} min={0} step="any" max={999} value={group.ratio??""} onChange={e=>change(i,{ratio:optionalNumber(e.target.value)})}/></label>
       <label>{tr("并发上限")}<Input type="number" placeholder={tr("未公布")} min={1} max={1000000} value={group.concurrency??""} onChange={e=>change(i,{concurrency:optionalNumber(e.target.value)})}/></label>
       <label>{tr("每分钟请求数")}<Input type="number" placeholder={tr("未公布")} min={1} max={10000000} value={group.rpm??""} onChange={e=>change(i,{rpm:optionalNumber(e.target.value)})}/></label>
       <label className="full">{tr("适用场景")}<Input required value={group.use} maxLength={120} onChange={e=>change(i,{use:e.target.value})}/></label>
       <GroupModelFields key={group.id} catalog={data.models} value={group} change={patch=>change(i,patch)} collapsible/>
       {group.modelIds.length>1&&<label>{tr("默认型号")}<NativeSelect value={group.modelIds[0]} onChange={e=>change(i,{modelIds:[e.target.value,...group.modelIds.filter(m=>m!==e.target.value)]})}>
        {group.modelIds.map(id=><option key={id} value={id}>{data.models.find(m=>m.id===id)?.name}</option>)}</NativeSelect></label>}
      </div>
    </details>)}
    </div>
    <div className="ops-inline"><Button variant="outline" type="button" disabled={value.length>=40} onClick={()=>{
      toggle(value.length,true)
      update([...value,props.review?manualGroup(nextGroupId(value)):freshGroup(nextGroupId(value))])
      requestAnimationFrame(()=>document.querySelector<HTMLInputElement>(".catalog-groups>.group-edit:last-child input")?.focus())
    }}><Plus/>{tr("添加分组")}</Button></div>
 </>
}

function Editor({item,finish}:{item:Editable,finish:()=>void}){
 const confirmAction=useConfirm()
 // Saving an authorization refreshes the dashboard, including unchanged service
 // objects. Compare edits to the form's original groups, not the refreshed array.
 const [original]=useState(item)
 const [draft,update]=useState(original)
 const stale=draft.revision!==item.revision
 const targetChanged=stale||draft.domain!==item.domain||draft.active!==item.active||draft.access!==item.access||draft.groups!==original.groups
 const [preview,setPreview]=useState<Detection>()
 const [loading,pending]=useState(false)
 const [reading,setReading]=useState(false)
 const catalogForm=useRef<CatalogForm>(null)
 const {data,busy,save,fail}=useOps()
 const archived=data.archive.links.find(l=>l.service===item.id&&l.state)
 const source=data.services.find(s=>s.id===item.id)?.listing
 function amend(values:Partial<Editable>){update({...draft,...values})}
 async function detect(){
   setPreview(undefined);pending(true);fail("")
   try{setPreview(await post<Detection>("ops/refresh-profile",{domain:draft.domain.trim().toLowerCase()}))}
   catch(e){fail(messageFor(e))}
   finally{pending(false)}
 }
 const textFields=[["id",tr("服务商标识"),tr("小写英文、数字、短横线或下划线"),50],["name",tr("展示名称"),tr("例如 云帆 API"),80],["domain",tr("官网域名"),"service.example",180],
   ["access",tr("API 接入根地址"),"https://api.service.example",280],["registration",tr("注册方式"),tr("例如 邮箱注册"),32]] as const
 return <form className="ops-form catalog-workspace @container/catalog min-w-0 service-editor" onSubmit={async e=>{
    e.preventDefault()
    if(busy||reading||loading)return
    const apiCatalog=catalogForm.current?.prepare()
    if(apiCatalog===false)return
    const selectedTopics=draft.topics.filter(topic=>topics.includes(topic))
    if(await save("service",{...draft,topics:selectedTopics,apiCatalog},tr("已保存服务商和分组")))finish()
  }}>
   <Block title={draft.revision?tr("编辑服务商"):tr("新增服务商")} hint={tr("公开资料和模型分组将同步至前台。地址、协议或授权范围发生变化时，原托管授权会自动撤销。")}
     action={<Button variant="outline" type="button" onClick={finish}><ArrowLeft/>{tr("返回列表")}</Button>}>
     <div className="ops-profile min-w-0 flex-wrap">
       {draft.logoId&&<img width="31" height="31" alt={tr("服务商标志")} src={"/api/v1/logo/"+draft.logoId}/>}
       <b>{draft.platform?tr(draft.platform):tr("未识别平台")}</b><span className="ops-help">{tr("从官网读取公开分组、倍率、站标和模型。预览后选择要应用的内容。")}</span>
       <Button type="button" variant="outline" disabled={loading||!draft.domain.trim()} onClick={detect}>{loading?tr("识别中…"):tr("重新识别")}</Button>
     </div>
     {source&&<div className="ops-inline"><span>{tr("旧站收录 ·")} {source.plans.length} {tr("个历史分组")}</span><span>{tr("加密账号 ·")} {accountState(archived?.state)}</span><span className="ops-help">{tr("历史账号只作归档。核实接口和分组后可申请独立探测授权。")}</span></div>}
     {preview&&preview.domain===draft.domain.trim().toLowerCase()&&<div className="ops-inline ops-detect min-w-0 flex-wrap">
       <DetectedProfile data={preview} catalog={data.models}/>
       <div className="ops-links">
         <Button type="button" variant="outline" onClick={()=>setPreview(undefined)}>{tr("关闭预览")}</Button>
         {!!preview.paymentMethods?.length&&<Button type="button" variant="outline" onClick={()=>amend({commerce:{...(draft.commerce??emptyCommerce),methods:preview.paymentMethods!}})}>{tr("应用支付方式")}</Button>}
         {preview.rechargeRatio!==undefined&&<Button type="button" variant="outline" onClick={()=>amend({commerce:{...(draft.commerce??emptyCommerce),rechargeRatio:preview.rechargeRatio}})}>{tr("应用充值比例")} <bdi dir="ltr">1 : {preview.rechargeRatio}</bdi></Button>}
         <Button type="button" variant="outline" onClick={()=>{amend({logoId:preview.logoId??draft.logoId,platform:preview.platform});setPreview(undefined)}}>{tr("仅应用站标与平台")}</Button>
         <Button type="button" disabled={!preview.groups.length} onClick={async()=>{
           if(draft.groups.some(g=>g.name)&&!await confirmAction(tr("将替换当前表单的分组和型号，保存服务商后才会生效。继续？")))return
           amend({groups:preview.groups,platform:preview.platform,logoId:preview.logoId??draft.logoId})
           setPreview(undefined)
         }}>{tr("应用站标、平台与分组")}</Button>
       </div>
     </div>}
     <div className="form-grid">
       {textFields.map(([key,label,placeholder,n])=><label key={key}>{label}<Input required value={draft[key]} disabled={key==="id"&&!!draft.revision}
         type={key==="access"?"url":"text"} pattern={key==="id"?"[a-z0-9][a-z0-9_\\-]*":undefined} maxLength={n} placeholder={placeholder} onChange={e=>key==="domain"?amend({domain:e.target.value,platform:undefined,logoId:undefined}):amend({[key]:e.target.value})}/></label>)}
       <label>{tr("管理员置顶顺序")}<Input type="number" min={0} max={999} step={1} placeholder={tr("0 不置顶，数字越小越靠前")} value={draft.pinOrder||""} onChange={e=>amend({pinOrder:Number(e.target.value)})}/></label>
     </div>
   </Block>
   <Block title={tr("站点资料")}>
     <div className="form-grid catalog-description min-w-0">
       <label className="full">{tr("一句话介绍")}<Input required maxLength={250} value={draft.summary} onChange={e=>amend({summary:e.target.value})}/></label>
       <label>{tr("详细介绍")}<textarea rows={3} required maxLength={1200} value={draft.intro} onChange={e=>amend({intro:e.target.value})}/></label>
       <label>{tr("接入须知")}<textarea rows={3} required maxLength={500} value={draft.notice} onChange={e=>amend({notice:e.target.value})}/></label>
       <fieldset className="full option-set"><legend className="mb-1.5 text-[13px] font-[550]">{tr("使用场景")}</legend>{topics.map((t,i)=><label key={t}><input type="checkbox" checked={draft.topics.includes(t)}
         required={i===0&&!topics.some(topic=>draft.topics.includes(topic))}
         onChange={()=>amend({topics:toggleItem(draft.topics,t)})}/>{tr(t)}</label>)}</fieldset>
       <label>{tr("品牌颜色")}<Input type="color" value={draft.color} onChange={e=>amend({color:e.target.value})}/></label>
       <label className="check-label"><input type="checkbox" checked={draft.active} onChange={e=>amend({active:e.target.checked})}/>{tr("在前台展示")}</label>
     </div>
   </Block>
   <div className="catalog-commerce mb-[18px] grid grid-cols-[repeat(auto-fit,minmax(min(100%,465px),1fr))] items-stretch gap-4">
       <ContactFields value={draft.contacts} domain={draft.domain} change={contacts=>amend({contacts})}/>
       <CommerceFields value={draft.commerce??emptyCommerce} change={commerce=>amend({commerce})}/>
   </div>
   {hasPermission(data.access,"grants")&&<ServiceProbes site={item} dirty={stale||draft!==original} onConnected={finish} changed={targetChanged}
     preview={profile=>{setPreview(profile);fail("");requestAnimationFrame(()=>document.querySelector(".ops-detect")?.scrollIntoView({block:"center"}))}}/>}
   <Block title={tr("接入分组")} action={<span className="catalog-count text-[13px] text-(--catalog-muted) tabular-nums">{draft.groups.length} / 40</span>} hint={tr("第一组及其首个型号用于默认展示。倍率留空表示未公布。")}>
     {data.mode==="live"&&draft.active&&<div className="ops-inline">
       <ApiCatalogEditor ref={catalogForm} service={original.revision?original.id:undefined} initialAddress={draft.access||"https://"+draft.domain}
         scopeChanged={draft.domain!==original.domain||draft.access!==original.access}
         groups={draft.groups} apply={groups=>{if(groups.every((group):group is GroupRecord=>!!group.protocol))amend({groups})}}
         reading={reading} setReading={setReading}/>
     </div>}
     <div id="service-groups"><GroupEditor value={draft.groups} update={groups=>amend({groups})} locked={item.revision?item.groups:undefined}/></div>
   </Block>
   <EditActions text={tr("保存服务商")} onCancel={finish} disabled={reading||loading}/>
 </form>
}
function editable({index,updated,simulated,listing,publicNoticeCount,publicPaymentMethods,...value}:ServiceRecord):Editable{return value}
export function Services(){
 const confirmAction=useConfirm()
 const {data,busy,save}=useOps()
 const route=useOpsLocation()
 const source=route.view==="edit"?data.services.find(p=>p.id===route.id):undefined
 const item=useMemo(()=>source?editable(source):route.view==="new"?fresh():undefined,[source,route.view])
 const [filter,select]=useState(data.archive.records?"real":"all")
 const live=data.mode==="live"
 const directory=useDirectoryRefresh(live&&!item)
 const archived=new Map(data.archive.links.filter(l=>l.service&&l.state).map(l=>[l.service,l.state]))
 const open=(view="",id="")=>{location.hash=opsLocation("services",view,id);window.scrollTo(0,0)}
 if(item)return <Editor key={route.hash} item={item} finish={()=>open()}/>
 if(route.view==="edit")return <Block title={tr("站点不存在")}><div className="ops-inline"><Button type="button" variant="outline" onClick={()=>open()}><ArrowLeft/>{tr("返回列表")}</Button></div></Block>
 return <div className="catalog-workspace @container/catalog min-w-0 catalog-list service-directory">
  {live&&<DirectoryOverview state={directory} total={data.services.filter(p=>!p.simulated&&p.active).length}/>}
  <Block title={tr("服务商资料")} hint={data.archive.records?tr("旧站已归档 {{records}} 条记录，含 {{accounts}} 份加密账号（包括待审核申请）。",{records:formatCount(data.archive.records),accounts:formatCount(data.archive.accounts)}):tr("管理公开资料、模型分组、接入协议和展示状态。")}
   action={<Button onClick={()=>open("new")}><Plus/>{tr("新增服务商")}</Button>}>
   <Grid items={data.services.filter(p=>filter==="failed"?directory.index.get(p.id)?.result?.outcome==="failed":filter==="real"?!p.simulated:filter==="accounts"?archived.has(p.id):filter==="archive"?!!p.listing:filter==="all"||p.active===(filter==="visible"))}
    filters={<NativeSelect aria-label={tr("展示状态")} value={filter} onChange={e=>select(e.target.value)}>{data.archive.records>0&&<><option value="real">{tr("真实站点")}</option><option value="archive">{tr("旧站收录")}</option><option value="accounts">{tr("已归档账号")}</option></>}<option value="all">{tr("全部状态")}</option><option value="visible">{tr("展示中")}</option><option value="hidden">{tr("已隐藏")}</option>{live&&<option value="failed">{tr("读取失败")}</option>}</NativeSelect>}
    terms={p=>[p.name,p.domain,p.id].join(" ")} placeholder={tr("搜索名称、域名或标识")}
    headers={[tr("服务商"),tr("平台"),tr("分组"),tr("型号"),live?tr("公开资料识别"):tr("更新日期"),tr("状态"),tr("操作")]} render={p=>
      <tr key={p.id}><td><b>{p.name}</b><small>{p.domain}</small>{archived.has(p.id)&&<small>{tr("加密账号 ·")} {accountState(archived.get(p.id))}</small>}</td><td data-label={tr("平台")}>{p.platform?tr(p.platform):"—"}</td><td data-label={tr("分组")}>{planCount(p)}{p.listing&&p.groups.length>0&&p.listing.plans.length>0&&<small>{p.listing.plans.length} {tr("个历史分组")}</small>}</td>
       <td data-label={tr("型号")}>{new Set([...p.groups.flatMap(g=>g.modelIds),...p.listing?.modelIds??[]]).size}</td><td data-label={live?tr("公开资料识别"):tr("更新日期")}>{live?<JobSummary profile={directory.index.get(p.id)} web={directory.readings.get(p.id)}/>:p.updated}</td><td><Flag on={p.active}>{p.active?tr("展示中"):tr("已隐藏")}</Flag></td>
       <td><div className="ops-links"><button onClick={()=>open("edit",p.id)}>{tr("编辑")}</button>
         {live&&p.active&&!p.simulated&&<button disabled={busy||!!directory.index.get(p.id)?.next} onClick={()=>void directory.start(p.id)}>{tr("重新识别")}</button>}
         <button disabled={busy} onClick={async()=>{
           if(p.active&&!await confirmAction(tr("确认隐藏 {{name}}？该服务商关联的托管授权将被撤销。",{name:p.name})))return
           void save("service",{...editable(p),active:!p.active},p.active?tr("已隐藏服务商"):tr("已恢复展示"))
         }}>{p.active?tr("隐藏"):tr("展示")}</button>
         {p.active&&<a href={href(siteRoute(p))} aria-label={tr("查看前台")+" "+p.name} {...newTabProps(tr("查看前台"))}><ExternalLink size={14}/></a>}
       </div></td></tr>}/>
 </Block></div>
}

const phases={pending:tr("待审核"),approved:tr("已通过"),rejected:tr("已驳回")}
function submissionProfile(a:Submission):Detection{
 return a.detected??{domain:a.domain,name:a.name,summary:a.summary,access:"https://"+a.domain,platform:"未识别",info:[],unmatched:[],
  groups:a.modelIds.length?[{...freshGroup("g1"),name:a.group,protocol:a.protocol,ratio:a.ratio,modelIds:a.modelIds,use:a.group}]:[]}
}
function SubmittedAccount({item}:{item:Submission}){
 const {fail,data}=useOps()
 const [value,show]=useState<{username:string,password:string}>()
 const [loading,setLoading]=useState(false)
 useEffect(()=>{
   if(!value)return
   const hide=()=>show(undefined)
   const timer=setTimeout(hide,30000)
   document.addEventListener("visibilitychange",hide)
   return ()=>{clearTimeout(timer);document.removeEventListener("visibilitychange",hide)}
 },[value])
 if(!item.hasDedicated)return <p>{tr("专用账号")} · {item.stage==="approved"?tr("请在服务商管理中查看托管状态"):item.detected?.accountRead?tr("仅验证过分组，未授权保存"):tr("未提供")}</p>
 async function view(){
   if(value){show(undefined);return}
   setLoading(true)
   try{
     const result=await post<{username:string,password:string}>("ops/application-account",{id:item.id,domain:item.domain})
     if(!document.hidden)show(result)
   }
   catch(error){fail(messageFor(error))}
   finally{setLoading(false)}
 }
 return <section className="review-account">
   <b>{tr("专用账号")}</b> · {tr("已授权托管")}
   {data.access.role==="owner"&&<Button type="button" size="sm" variant="outline" disabled={loading} onClick={()=>void view()}>{value?tr("收起"):tr("查看账号密码")}</Button>}
   {value&&<dl><dt>{tr("用户名或邮箱")}</dt><dd dir="ltr">{value.username}</dd><dt>{tr("专用账号密码")}</dt><dd dir="ltr">{value.password}</dd></dl>}
 </section>
}

function ApplicationReview({item,close}:{item:Submission,close:()=>void}){
 const {data,busy,save,fail}=useOps()
 const original=useMemo(()=>submissionProfile(item),[item])
 const [adopted,adopt]=useState<Detection>()
 const [reading,setReading]=useState(false)
 const profile=adopted??original
 const archive=data.archive.links.find(l=>l.application===item.id)
 const [note,reply]=useState(item.note)
 const [terms,setTerms]=useState(item.commerce??emptyCommerce)
 const [contacts,setContacts]=useState(item.stage==="pending"?{}:item.contacts??{})
 const catalogForm=useRef<CatalogForm>(null)
 const [draft,amend]=useState<ReviewGroup[]>()
 const initial=useMemo(()=>reviewGroups(profile,data.models,data.suites,item.suggestedGroups,item.tokenGroup),
   [profile,data.models,data.suites,item.suggestedGroups,item.tokenGroup])
 const groups=draft??initial
 async function result(approved:boolean){
   if(item.stage!=="pending"||busy||reading)return
   const apiCatalog=approved?catalogForm.current?.prepare():undefined
   if(apiCatalog===false)return
   if(approved&&groups.length>40){fail(tr("最多可提交 40 个分组"));return}
   if(approved&&groups.some(group=>!group.protocol||!group.modelIds.length&&!group.catalogAutoGroup)){
     fail(tr("请核实公开分组与型号后再发布"))
     const empty=groups.findIndex(group=>!group.protocol||!group.modelIds.length&&!group.catalogAutoGroup)
     const chooser=document.querySelectorAll<HTMLDetailsElement>(".group-edit .model-chooser")[empty]
     if(chooser){
       const parent=chooser.closest<HTMLDetailsElement>(".group-edit")
       if(parent)parent.open=true
       chooser.open=true
       chooser.querySelector("summary")?.focus()
     }
     return
   }
   const saved=await save("review",{id:item.id,approved,note,previewId:approved?adopted?.previewId:undefined,contacts:approved?contacts:undefined,commerce:approved?terms:undefined,groups:approved?groups:undefined,apiCatalog:approved&&apiCatalog?.enabled?apiCatalog:undefined},approved?tr("已发布到服务商库"):tr("已驳回申请"))
   if(!saved)return
   if(approved&&item.hasDedicatedToken&&data.access.role==="owner")requestAnimationFrame(()=>document.querySelector(".submitted-token")?.scrollIntoView({block:"center"}))
   else close()
 }
 return <form onSubmit={e=>{e.preventDefault();void result(true)}} className="ops-form catalog-workspace @container/catalog min-w-0 application-review">
  <Block title={item.name+" · "+item.domain} hint={tr("提交人 ")+(item.submittedBy??(archive?tr("旧站申请"):tr("游客")))+" · "+timestamp(item.createdAt)+tr(" · 提交收录不授予管理权限")}
   action={<Button type="button" variant="outline" onClick={close}><ArrowLeft/>{tr("返回列表")}</Button>}>
   <div className="ops-inline review-body min-w-0 text-[13px] leading-[1.65]">
    <p>{item.summary}</p>
    {item.stage!=="pending"&&<CommerceSummary value={item.commerce}/>}
    {archive&&<p>{tr("旧站账号 ·")} {accountState(archive.state)} {archive.service&&<a className="read-link" href={href("site/"+archive.service)} {...newTabProps()}>{tr("查看关联站点")}<ExternalLink size={14}/></a>}</p>}
     <p>{tr("提交身份 ·")} {item.applicantRole==="owner"?tr("服务商站长"):tr("普通用户")}{item.contactEmail?tr(" · 联系邮箱（仅后台） ")+item.contactEmail:tr(" · 未留联系邮箱")}</p>
     {item.message&&<p>{tr("推荐留言 ·")} {item.message}</p>}
    {item.hasDedicatedToken?<SubmittedToken key={item.id} item={item} onConnected={close}/>:<SubmittedAccount key={item.id} item={item}/>}
    {item.stage!=="pending"&&<p>{phases[item.stage]} · {item.note||tr("无备注")}</p>}
   </div>
  </Block>
  <Block title={tr("接入分组")} action={<span className="catalog-count text-[13px] text-(--catalog-muted) tabular-nums">{tr("分组")} · {item.stage==="pending"?groups.length:profile.groups.length}</span>}>
   <div className="ops-inline review-body min-w-0 text-[13px] leading-[1.65]">
    <p>{tr("API 地址 ·")} <bdi dir="ltr">{profile.access}</bdi></p>
    <ReviewLookup item={item} adopted={adopted} reading={reading} setReading={setReading} adopt={next=>{
      const updated=next&&{...next,access:original.access||next.access,groups:next.groups.length||next.accountRead?.unlinked?.length?next.groups:original.groups}
      if(draft)amend(mergeGroupEdits(initial,draft,reviewGroups(updated??original,data.models,data.suites,item.suggestedGroups,item.tokenGroup)))
      adopt(updated)
    }}/>
    {item.stage==="pending"&&data.mode==="live"&&<ApiCatalogEditor ref={catalogForm} review initialAddress={original.access||"https://"+item.domain}
      groups={groups} apply={amend} reading={reading} setReading={setReading}/>}
    {item.stage==="pending"?<details className="min-w-0 text-sm">
      <summary className="cursor-pointer">{tr("查看识别详情")}</summary>
      <DetectedProfile data={profile} catalog={data.models}/>
    </details>:<DetectedProfile data={profile} catalog={data.models}/>}
    {!!item.suggestedGroups?.length&&<details className="min-w-0 text-sm">
      <summary className="cursor-pointer">{tr("申请人补充的分组")} · {item.suggestedGroups.length}</summary>
      {item.suggestedGroups.map(g=><p className="mt-1 break-words" key={g.name}><b>{g.name}</b> · {tr(protocols[g.protocol].title)} · {tr(ratioText(g.ratio))} · {g.modelIds.map(id=>data.models.find(m=>m.id===id)?.name??id).join("、")}</p>)}
    </details>}
    {item.stage==="pending"&&draft&&<div><Button type="button" variant="outline" onClick={()=>amend(undefined)}>{tr("恢复分组初始值")}</Button></div>}
   </div>
   {item.stage==="pending"&&<GroupEditor review value={groups} update={amend}/>}
  </Block>
  {item.stage==="pending"&&<>
    <div className="catalog-commerce mb-[18px] grid grid-cols-[repeat(auto-fit,minmax(min(100%,465px),1fr))] items-stretch gap-4">
      <ContactFields value={contacts} domain={item.domain} change={setContacts}/>
      <CommerceFields value={terms} change={setTerms} detected={profile}/>
    </div>
      <div className="ops-decision min-w-0">
       <label>{tr("审核反馈")}<Input maxLength={240} value={note} onChange={e=>reply(e.target.value)} placeholder={tr("申请人可见，请勿填写敏感信息")}/></label>
       <div className="ops-links @max-[641px]/catalog:w-full @max-[641px]/catalog:justify-end @max-[641px]/catalog:[&>button]:flex-[1_1_110px]"><Button type="button" disabled={busy||reading} variant="outline" onClick={()=>result(false)}>{tr("驳回申请")}</Button>
       <Button type="submit" disabled={busy||reading}>{tr("审核通过并发布")}</Button></div>
      </div>
   </>}
 </form>
}
export function Applications(){
 const {data}=useOps()
 const route=useOpsLocation()
 const id=route.view==="review"?route.id:""
 const [stage,filter]=useState("")
 const origins=new Map(data.archive.links.filter(l=>l.application).map(l=>[l.application,l]))
 const active=data.applications.find(item=>item.id===id)
 if(active)return <ApplicationReview key={active.id} item={active} close={()=>{location.hash=opsLocation("applications");window.scrollTo(0,0)}}/>
 if(route.view==="review")return <Block title={tr("暂无记录")}><Button type="button" variant="outline" onClick={()=>location.hash=opsLocation("applications")}><ArrowLeft/>{tr("返回列表")}</Button></Block>
 return <div className="catalog-workspace @container/catalog min-w-0 catalog-list application-directory"><Block title={tr("收录审核")} help={tr("先核对官网、模型和分组资料。公开信息不全时，可补充核实过的分组后发布。")}>
   <Grid items={data.applications.filter(item=>!stage||item.stage===stage)}
    filters={<NativeSelect aria-label={tr("审核状态")} value={stage} onChange={e=>filter(e.target.value)}><option value="">{tr("全部状态")}</option>
      {Object.entries(phases).map(([id,label])=><option key={id} value={id}>{label}</option>)}</NativeSelect>}
    terms={row=>[row.name,row.domain,row.submittedBy].join(" ")} placeholder={tr("搜索申请名称、域名或提交人")}
    headers={[tr("服务商"),tr("提交人"),tr("平台"),tr("分组"),tr("提交时间"),tr("状态"),tr("操作")]} render={row=><tr key={row.id}>
     <td><b>{row.name}</b><small>{row.domain}</small></td><td data-label={tr("提交人")}>{row.submittedBy||(origins.has(row.id)?tr("旧站申请"):tr("游客"))}{origins.get(row.id)?.state&&<small>{tr("已归档账号")}</small>}</td><td data-label={tr("平台")}>{row.detected?.platform?tr(row.detected.platform):tr("未识别")}</td>
     <td data-label={tr("分组")}>{row.detected?.accountRead?.groups||submissionProfile(row).groups.length||"—"}</td>
     <td data-label={tr("提交时间")}>{timestamp(row.createdAt)}</td><td><Flag on={row.stage==="approved"}>{phases[row.stage]}</Flag></td>
     <td><button onClick={()=>{location.hash=opsLocation("applications","review",row.id);window.scrollTo(0,0)}}>{row.stage==="pending"?tr("审核资料"):tr("查看资料")}</button></td></tr>}/>
  </Block></div>
}
