import {ContactFields} from "../contact-ui"
import {CommerceFields,CommerceSummary} from "../commerce-ui"
import {emptyCommerce} from "../commerce"
import {tr} from "../i18n"
import {siteRoute} from "../public-paths"
import {href} from "../i18n"
import {useEffect,useState} from "react"
import {ArrowLeft,ArrowUp,ExternalLink,Plus,Trash2} from "lucide-react"
import {planCount,protocols,topics,type Protocol} from "../data"
import {DirectoryOverview,JobSummary,useDirectoryRefresh} from "./directory"
import {ServiceProbes} from "./probing"
import {SubmittedToken} from "./submitted-token"
import {ReviewLookup} from "./review-lookup"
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

function ModelChooser({ids,update}:{ids:string[],update:(ids:string[])=>void}){
 const {data}=useOps()
 const [query,search]=useState("")
 const [expanded,show]=useState(false)
 const visible=data.models.filter(m=>!query||[m.name,m.alias,m.vendor].join(" ").toLowerCase().includes(query.toLowerCase().trim()))
 return <details className="model-chooser full" open={expanded} onToggle={e=>show(e.currentTarget.open)}>
   <summary>{tr("支持型号")} · {ids.length} / {data.models.length}</summary>
   {expanded&&<>
    <Input type="search" value={query} onChange={e=>search(e.target.value)} placeholder={tr("搜索型号、厂商或验真方案")} aria-label={tr("搜索型号")}/>
    <div className="option-set">{visible.map(m=><label key={m.id}><input type="checkbox" checked={ids.includes(m.id)}
      disabled={ids.length>=80&&!ids.includes(m.id)} onChange={()=>update(toggleItem(ids,m.id))}/>{m.name}</label>)}
    {!visible.length&&<span>{tr("暂无记录")}</span>}</div>
   </>}
 </details>
}
function GroupEditor({value,update,locked}:{value:GroupRecord[],update:(groups:GroupRecord[])=>void,locked?:GroupRecord[]}){
 const {data}=useOps()
 function change(index:number,values:Partial<GroupRecord>){
   update(value.map((group,k)=>index===k?{...group,...values}:group))
 }
 return <>
    {value.map((group,i)=><fieldset className="group-edit" key={i}>
      <legend>{tr("分组")} {i+1}{group.hidden&&" · "+tr("已隐藏")}</legend>
      <div className="group-edit-actions">
       {i>0&&<Button type="button" variant="ghost" onClick={()=>{
          const groups=value.slice()
          groups.splice(i-1,0,...groups.splice(i,1))
          update(groups)
        }}><ArrowUp/>{tr("上移")}</Button>}
       <Button type="button" variant="ghost" disabled={value.length===1} onClick={()=>update(value.filter((_,k)=>k!==i))}><Trash2/>{tr("移除")}</Button>
      </div>
      <div className="form-grid three">
       <label>{tr("分组标识")}<Input required disabled={!!locked&&locked.some(g=>g.id===group.id)} maxLength={32} value={group.id} onChange={e=>change(i,{id:e.target.value})}/></label>
       <label>{tr("分组名称")}<Input required maxLength={32} value={group.name} onChange={e=>change(i,{name:e.target.value})}/></label>
       <label>{tr("接口协议")}<NativeSelect value={group.protocol} onChange={e=>change(i,{protocol:e.target.value as Protocol})}>
        {Object.entries(protocols).map(([id,v])=><option key={id} value={id}>{tr(v.title)}</option>)}
       </NativeSelect></label>
       <label>{tr("分组倍率")}<Input type="number" placeholder={tr("未公布")} min={0} step="any" max={999} value={group.ratio??""} onChange={e=>change(i,{ratio:optionalNumber(e.target.value)})}/></label>
       <label>{tr("并发上限")}<Input type="number" placeholder={tr("未公布")} min={1} max={1000000} value={group.concurrency??""} onChange={e=>change(i,{concurrency:optionalNumber(e.target.value)})}/></label>
       <label>{tr("每分钟请求数")}<Input type="number" placeholder={tr("未公布")} min={1} max={10000000} value={group.rpm??""} onChange={e=>change(i,{rpm:optionalNumber(e.target.value)})}/></label>
       <label className="full">{tr("适用场景")}<Input required value={group.use} maxLength={120} onChange={e=>change(i,{use:e.target.value})}/></label>
       <ModelChooser key={group.id} ids={group.modelIds} update={modelIds=>change(i,{modelIds})}/>
       {group.modelIds.length>1&&<label>{tr("默认型号")}<NativeSelect value={group.modelIds[0]} onChange={e=>change(i,{modelIds:[e.target.value,...group.modelIds.filter(m=>m!==e.target.value)]})}>
        {group.modelIds.map(id=><option key={id} value={id}>{data.models.find(m=>m.id===id)?.name}</option>)}</NativeSelect></label>}
      </div>
    </fieldset>)}
    <div className="ops-inline"><Button variant="outline" type="button" disabled={value.length>=40} onClick={()=>{
      let i=1
      while(value.some(g=>g.id==="g"+i))i++
      update([...value,freshGroup("g"+i)])
    }}><Plus/>{tr("添加分组")}</Button></div>
 </>
}

function Editor({item,finish}:{item:Editable,finish:()=>void}){
 const [draft,update]=useState(item)
 const [preview,setPreview]=useState<Detection>()
 const [loading,pending]=useState(false)
 const {data,save,fail}=useOps()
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
 return <form className="ops-form service-editor" onSubmit={async e=>{
    e.preventDefault()
    const selectedTopics=draft.topics.filter(topic=>topics.includes(topic))
    if(await save("service",{...draft,topics:selectedTopics},tr("已保存服务商和分组")))finish()
  }}>
   <Block title={draft.revision?tr("编辑服务商"):tr("新增服务商")} hint={tr("公开资料和模型分组将同步至前台。地址、协议或授权范围发生变化时，原托管授权会自动撤销。")}
     action={<Button variant="outline" type="button" onClick={finish}><ArrowLeft/>{tr("返回列表")}</Button>}>
     <div className="ops-profile">
       {draft.logoId&&<img width="31" height="31" alt={tr("服务商标志")} src={"/api/v1/logo/"+draft.logoId}/>}
       <b>{draft.platform||tr("未识别平台")}</b><span className="ops-help">{tr("从官网读取公开分组、倍率、站标和模型。预览后选择要应用的内容。")}</span>
       <Button type="button" variant="outline" disabled={loading||!draft.domain.trim()} onClick={detect}>{loading?tr("识别中…"):tr("重新识别")}</Button>
     </div>
     {source&&<div className="ops-inline"><span>{tr("旧站收录 ·")} {source.plans.length} {tr("个历史分组")}</span><span>{tr("加密账号 ·")} {accountState(archived?.state)}</span><span className="ops-help">{tr("历史账号只作归档。核实接口和分组后可申请独立探测授权。")}</span></div>}
     {preview&&preview.domain===draft.domain.trim().toLowerCase()&&<div className="ops-inline ops-detect">
       <DetectedProfile data={preview} catalog={data.models}/>
       <div className="ops-links">
         <Button type="button" variant="outline" onClick={()=>setPreview(undefined)}>{tr("关闭预览")}</Button>
         {!!preview.paymentMethods?.length&&<Button type="button" variant="outline" onClick={()=>amend({commerce:{...(draft.commerce??emptyCommerce),methods:preview.paymentMethods!}})}>{tr("应用支付方式")}</Button>}
         {preview.rechargeRatio!==undefined&&<Button type="button" variant="outline" onClick={()=>amend({commerce:{...(draft.commerce??emptyCommerce),rechargeRatio:preview.rechargeRatio}})}>{tr("应用充值比例")} <bdi dir="ltr">1 : {preview.rechargeRatio}</bdi></Button>}
         <Button type="button" variant="outline" onClick={()=>{amend({logoId:preview.logoId??draft.logoId,platform:preview.platform});setPreview(undefined)}}>{tr("仅应用站标与平台")}</Button>
         <Button type="button" disabled={!preview.groups.length} onClick={()=>{
           if(draft.groups.some(g=>g.name)&&!confirm(tr("将替换当前表单的分组和型号，保存服务商后才会生效。继续？")))return
           amend({groups:preview.groups,platform:preview.platform,logoId:preview.logoId??draft.logoId})
           setPreview(undefined)
         }}>{tr("应用站标、平台与分组")}</Button>
       </div>
     </div>}
     <div className="form-grid">
       {textFields.map(([key,label,placeholder,n])=><label key={key}>{label}<Input required value={draft[key]} disabled={key==="id"&&!!draft.revision}
         type={key==="access"?"url":"text"} pattern={key==="id"?"[a-z0-9][a-z0-9_\\-]*":undefined} maxLength={n} placeholder={placeholder} onChange={e=>key==="domain"?amend({domain:e.target.value,platform:undefined,logoId:undefined}):amend({[key]:e.target.value})}/></label>)}
       <label>{tr("管理员置顶顺序")}<Input type="number" min={0} max={999} step={1} placeholder={tr("0 不置顶，数字越小越靠前")} value={draft.pinOrder||""} onChange={e=>amend({pinOrder:Number(e.target.value)})}/></label>
       <ContactFields value={draft.contacts} domain={draft.domain} change={contacts=>amend({contacts})}/>
       <CommerceFields value={draft.commerce??emptyCommerce} change={commerce=>amend({commerce})}/>
       <label className="full">{tr("一句话介绍")}<Input required maxLength={250} value={draft.summary} onChange={e=>amend({summary:e.target.value})}/></label>
       <label className="full">{tr("详细介绍")}<textarea rows={3} required maxLength={1200} value={draft.intro} onChange={e=>amend({intro:e.target.value})}/></label>
       <label className="full">{tr("接入须知")}<textarea rows={2} required maxLength={500} value={draft.notice} onChange={e=>amend({notice:e.target.value})}/></label>
       <fieldset className="full option-set"><legend>{tr("使用场景")}</legend>{topics.map((t,i)=><label key={t}><input type="checkbox" checked={draft.topics.includes(t)}
         required={i===0&&!topics.some(topic=>draft.topics.includes(topic))}
         onChange={()=>amend({topics:toggleItem(draft.topics,t)})}/>{tr(t)}</label>)}</fieldset>
       <label>{tr("品牌颜色")}<Input type="color" value={draft.color} onChange={e=>amend({color:e.target.value})}/></label>
       <label className="check-label"><input type="checkbox" checked={draft.active} onChange={e=>amend({active:e.target.checked})}/>{tr("在前台展示")}</label>
     </div>
   </Block>
   {hasPermission(data.access,"grants")&&<ServiceProbes site={item} dirty={draft!==item} onConnected={finish} changed={draft.domain!==item.domain||draft.active!==item.active||draft.access!==item.access||draft.groups!==item.groups}
     preview={profile=>{setPreview(profile);fail("");requestAnimationFrame(()=>document.querySelector(".ops-detect")?.scrollIntoView({block:"center"}))}}/>}
   <Block title={tr("接入分组")} hint={tr("第一组及其首个型号用于默认展示。倍率留空表示未公布。")}>
     <div id="service-groups"><GroupEditor value={draft.groups} update={groups=>amend({groups})} locked={item.revision?item.groups:undefined}/></div>
   </Block>
   <EditActions text={tr("保存服务商")} onCancel={finish}/>
 </form>
}
function editable({index,updated,simulated,listing,publicNoticeCount,publicPaymentMethods,...value}:ServiceRecord):Editable{return value}
export function Services(){
 const {data,busy,save}=useOps()
 const [item,edit]=useState<Editable>()
 const [filter,select]=useState(data.archive.records?"real":"all")
 const live=data.mode==="live"
 const directory=useDirectoryRefresh(live&&!item)
 const archived=new Map(data.archive.links.filter(l=>l.service&&l.state).map(l=>[l.service,l.state]))
 const open=(value?:Editable)=>{edit(value);window.scrollTo(0,0)}
 if(item)return <Editor item={item} finish={()=>open()}/>
 return <>
  {live&&<DirectoryOverview state={directory} total={data.services.filter(p=>!p.simulated&&p.active).length}/>}
  <Block title={tr("服务商资料")} hint={data.archive.records?tr("旧站已归档 ")+data.archive.records.toLocaleString("zh-CN")+tr(" 条记录，含 ")+data.archive.accounts+tr(" 份加密账号（包括待审核申请）。"):tr("管理公开资料、模型分组、接入协议和展示状态。")}
   action={<Button onClick={()=>open(fresh())}><Plus/>{tr("新增服务商")}</Button>}>
   <Grid key={filter} items={data.services.filter(p=>filter==="failed"?directory.index.get(p.id)?.result?.outcome==="failed":filter==="real"?!p.simulated:filter==="accounts"?archived.has(p.id):filter==="archive"?!!p.listing:filter==="all"||p.active===(filter==="visible"))}
    filters={<NativeSelect aria-label={tr("展示状态")} value={filter} onChange={e=>select(e.target.value)}>{data.archive.records>0&&<><option value="real">{tr("真实站点")}</option><option value="archive">{tr("旧站收录")}</option><option value="accounts">{tr("已归档账号")}</option></>}<option value="all">{tr("全部状态")}</option><option value="visible">{tr("展示中")}</option><option value="hidden">{tr("已隐藏")}</option>{live&&<option value="failed">{tr("读取失败")}</option>}</NativeSelect>}
    terms={p=>[p.name,p.domain,p.id].join(" ")} placeholder={tr("搜索名称、域名或标识")}
    headers={[tr("服务商"),tr("平台"),tr("分组"),tr("型号"),live?tr("公开资料识别"):tr("更新日期"),tr("状态"),tr("操作")]} render={p=>
      <tr key={p.id}><td><b>{p.name}</b><small>{p.domain}</small>{archived.has(p.id)&&<small>{tr("加密账号 ·")} {accountState(archived.get(p.id))}</small>}</td><td>{p.platform||"—"}</td><td>{planCount(p)}{p.listing&&p.groups.length>0&&p.listing.plans.length>0&&<small>{p.listing.plans.length} {tr("个历史分组")}</small>}</td>
       <td>{new Set([...p.groups.flatMap(g=>g.modelIds),...p.listing?.modelIds??[]]).size}</td><td>{live?<JobSummary profile={directory.index.get(p.id)} web={directory.readings.get(p.id)}/>:p.updated}</td><td><Flag on={p.active}>{p.active?tr("展示中"):tr("已隐藏")}</Flag></td>
       <td><div className="ops-links"><button onClick={()=>open(editable(p))}>{tr("编辑")}</button>
         {live&&p.active&&!p.simulated&&<button disabled={busy||!!directory.index.get(p.id)?.next} onClick={()=>void directory.start(p.id)}>{tr("重新识别")}</button>}
         <button disabled={busy} onClick={()=>{
           if(p.active&&!confirm(tr("确认隐藏 ")+p.name+tr("？该服务商关联的托管授权将被撤销。")))return
           void save("service",{...editable(p),active:!p.active},p.active?tr("已隐藏服务商"):tr("已恢复展示"))
         }}>{p.active?tr("隐藏"):tr("展示")}</button>
         {p.active&&<a href={href(siteRoute(p))} title={tr("查看前台")} target="_blank" rel="noreferrer"><ExternalLink size={14}/></a>}
       </div></td></tr>}/>
 </Block></>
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
 const {data,busy,save}=useOps()
 const original=submissionProfile(item)
 const [adopted,adopt]=useState<Detection>()
 const [reading,setReading]=useState(false)
 const profile=adopted??original
 const archive=data.archive.links.find(l=>l.application===item.id)
 const [note,reply]=useState(item.note)
 const [terms,setTerms]=useState(item.commerce??emptyCommerce)
 const [contacts,setContacts]=useState(item.stage==="pending"?{}:item.contacts??{})
 const [draft,amend]=useState<GroupRecord[]>()
 const groups=draft??(profile.groups.length?undefined:[{...freshGroup("g1"),name:item.tokenGroup??""}])
 async function result(approved:boolean){
   if(item.stage!=="pending"||busy||reading)return
   const saved=await save("review",{id:item.id,approved,note,previewId:approved?adopted?.previewId:undefined,contacts:approved?contacts:undefined,commerce:approved?terms:undefined,groups:approved?groups:undefined},approved?tr("已发布到服务商库"):tr("已驳回申请"))
   if(!saved)return
   if(approved&&item.hasDedicatedToken&&data.access.role==="owner")requestAnimationFrame(()=>document.querySelector(".submitted-token")?.scrollIntoView({block:"center"}))
   else close()
 }
 return <form onSubmit={e=>{e.preventDefault();void result(true)}} className="ops-form">
  <Block title={item.name+" · "+item.domain} hint={tr("提交人 ")+(item.submittedBy??(archive?tr("旧站申请"):tr("游客")))+" · "+timestamp(item.createdAt)+tr(" · 提交收录不授予管理权限")}
   action={<Button type="button" variant="outline" onClick={close}>{tr("关闭")}</Button>}>
   <div className="ops-inline review-body">
    <p>{item.summary}</p>
    {item.stage!=="pending"&&<CommerceSummary value={item.commerce}/>}
    {archive&&<p>{tr("旧站账号 ·")} {accountState(archive.state)} {archive.service&&<a className="read-link" href={href("site/"+archive.service)}>{tr("查看关联站点")}</a>}</p>}
     <p>{tr("提交身份 ·")} {item.applicantRole==="owner"?tr("服务商站长"):tr("普通用户")}{item.contactEmail?tr(" · 联系邮箱（仅后台） ")+item.contactEmail:tr(" · 未留联系邮箱")}</p>
     {item.message&&<p>{tr("推荐留言 ·")} {item.message}</p>}
    {item.hasDedicatedToken?<SubmittedToken key={item.id} item={item} onConnected={close}/>:<SubmittedAccount key={item.id} item={item}/>}
    <ReviewLookup item={item} adopted={adopted} reading={reading} setReading={setReading} adopt={next=>{
      if(draft&&JSON.stringify(draft)===JSON.stringify(profile.groups))amend(undefined)
      adopt(next&&{...next,access:original.access||next.access,groups:next.groups.length?next.groups:original.groups})
    }}/>
    <DetectedProfile data={profile} catalog={data.models}/>
    <p>{tr("API 地址 ·")} {profile.access}</p>
    {item.stage==="pending"&&profile.groups.length>0&&<div><Button type="button" variant="outline" onClick={()=>amend(groups?undefined:profile.groups)}>{groups?tr("恢复自动识别结果"):tr("核对并调整分组")}</Button></div>}
    {item.stage!=="pending"&&<p>{phases[item.stage]} · {item.note||tr("无备注")}</p>}
   </div>
   {item.stage==="pending"&&<>
      <CommerceFields value={terms} change={setTerms} detected={profile}/>
      <ContactFields value={contacts} domain={item.domain} change={setContacts}/>
      {groups&&<GroupEditor value={groups} update={amend}/>}
      <div className="ops-decision">
       <label>{tr("审核反馈")}<Input maxLength={240} value={note} onChange={e=>reply(e.target.value)} placeholder={tr("申请人可见，请勿填写敏感信息")}/></label>
       <div className="ops-links"><Button type="button" disabled={busy||reading} variant="outline" onClick={()=>result(false)}>{tr("驳回申请")}</Button>
       <Button type="submit" disabled={busy||reading}>{tr("审核通过并发布")}</Button></div>
      </div>
   </>}
  </Block>
 </form>
}
export function Applications(){
 const {data}=useOps()
 const [id,review]=useState("")
 const [stage,filter]=useState("")
 const origins=new Map(data.archive.links.filter(l=>l.application).map(l=>[l.application,l]))
 const active=data.applications.find(item=>item.id===id)
 if(active)return <ApplicationReview key={active.id} item={active} close={()=>review("")}/>
 return <Block title={tr("收录审核")} hint={tr("先核对官网、模型和分组资料。公开信息不全时，可补充核实过的分组后发布。")}>
   <Grid items={data.applications.filter(item=>!stage||item.stage===stage)}
    filters={<NativeSelect aria-label={tr("审核状态")} value={stage} onChange={e=>filter(e.target.value)}><option value="">{tr("全部状态")}</option>
      {Object.entries(phases).map(([id,label])=><option key={id} value={id}>{label}</option>)}</NativeSelect>}
    terms={row=>[row.name,row.domain,row.submittedBy].join(" ")} placeholder={tr("搜索申请名称、域名或提交人")}
    headers={[tr("服务商"),tr("提交人"),tr("平台"),tr("分组"),tr("提交时间"),tr("状态"),tr("操作")]} render={row=><tr key={row.id}>
     <td><b>{row.name}</b><small>{row.domain}</small></td><td>{row.submittedBy||(origins.has(row.id)?tr("旧站申请"):tr("游客"))}{origins.get(row.id)?.state&&<small>{tr("已归档账号")}</small>}</td><td>{row.detected?.platform||tr("未识别")}</td>
     <td>{row.detected?.accountRead?.groups||submissionProfile(row).groups.length||"—"}</td>
     <td>{timestamp(row.createdAt)}</td><td><Flag on={row.stage==="approved"}>{phases[row.stage]}</Flag></td>
     <td><button onClick={()=>{review(row.id);window.scrollTo(0,0)}}>{row.stage==="pending"?tr("审核资料"):tr("查看资料")}</button></td></tr>}/>
  </Block>
}
