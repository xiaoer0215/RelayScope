import {CommerceFields} from "./commerce-ui"
import {emptyCommerce} from "./commerce"
import {paymentLabel} from "./payment-icon"
import {tr} from "./i18n"
import {useEffect,useRef,useState} from "react"
import {messageFor,post} from "./api"
import {ArrowRight,CheckCircle2,Globe2,KeyRound,ScanSearch,ShieldCheck,Eye,EyeOff,UserRound,Plus,Trash2} from "lucide-react"
import {models,protocols,providers,ratioText,sitePath,type Model,type Protocol} from "./data"
import {GroupModelFields} from "./group-model-fields"
import {manualGroup,nextGroupId,reviewCandidates,type ReviewGroup} from "./ops/review-groups"
import type {SuggestedGroup} from "./contracts"
import {Link} from "./state"
import {useCommunity} from "./community-context"
import type {Detection,ModelReadStatus} from "./community"
import {mode} from "./config"
import {MemberBlock,ProbeAdvice,stringField,useMemberAction} from "./member-forms"
import {Button} from "./ui/button"
import {Input} from "./ui/input"
import {NativeSelect} from "./ui/native-select"
import {Crumbs} from "./shared"

const modelReadLabel:Record<ModelReadStatus,string>={
  available:"已返回型号",empty:"未返回型号",denied:"访问被拒绝",
  unavailable:"读取失败",disabled:"未启用",oversized:"目标站点响应过大"
}
type ModelSupplement={
  review?:boolean
  busy:boolean
  setReading:(reading:boolean)=>void
  update:(next:Detection&{previewId:string})=>void
  fail:(message:string)=>void
}
function GroupModels({data,actions}:{data:Detection,actions:ModelSupplement}){
  const all=data.accountRead?.unlinked??[]
  const groups=all.filter(item=>!item.models.length&&all.filter(other=>other.name===item.name).length===1)
  const [selected,select]=useState("")
  const [protocol,choose]=useState("")
  const group=groups.find(item=>item.name===selected)??groups[0]
  const key=useRef<HTMLInputElement>(null)
  const request=useRef<AbortController|null>(null)
  const [authorized,allow]=useState(false)
  useEffect(()=>{
    const input=key.current
    const parent=input?.closest("details.review-lookup")
    const clear=()=>{if(input)input.value="";allow(false)}
    const close=()=>{if(!parent?.hasAttribute("open"))clear()}
    window.addEventListener("pagehide",clear)
    parent?.addEventListener("toggle",close)
    return ()=>{
      window.removeEventListener("pagehide",clear)
      parent?.removeEventListener("toggle",close)
      if(request.current){request.current.abort();actions.setReading(false)}
      if(input)input.value=""
    }
  },[actions.setReading])
  if(!group||!data.previewId)return null
  function reset(){
    if(key.current)key.current.value=""
    allow(false)
  }
  async function read(){
    if(!key.current||!authorized||actions.busy||request.current||!group.protocol&&!protocol)return
    if(!key.current.value.trim()){actions.fail(tr("请填写本次 API Key"));key.current.focus();return}
    const controller=request.current=new AbortController()
    const input={domain:data.domain,previewId:data.previewId,group:group.name,protocol:group.protocol||protocol,token:key.current.value.trim(),authorized}
    reset()
    actions.fail("")
    actions.setReading(true)
    try{
      const next=await post<Detection&{previewId:string}>(actions.review?"ops/review/models":"detect/account-models",input,controller.signal)
      if(!controller.signal.aborted)actions.update(next)
    }catch(error){
      if(!controller.signal.aborted)actions.fail(messageFor(error))
    }finally{
      input.token=""
      request.current=null
      if(!controller.signal.aborted)actions.setReading(false)
    }
  }
  return <details className="mt-3 min-w-0 rounded-md border bg-white p-3 text-xs" onToggle={event=>{if(!event.currentTarget.open)reset()}}>
    <summary className="cursor-pointer font-medium">{tr("用分组令牌补读型号")}</summary>
    <fieldset className="mt-3 grid min-w-0 gap-2.5" disabled={actions.busy}>
      <div className="grid min-w-0 gap-3 sm:grid-cols-2">
        <label className="grid! min-w-0 items-stretch! gap-1.5!">{tr("令牌分组")}
          <NativeSelect className="w-full min-w-0 max-w-full" value={group.name} onChange={e=>{reset();select(e.target.value);choose("")}}>
            {groups.map(g=><option key={g.name} value={g.name}>{g.name}</option>)}
          </NativeSelect>
        </label>
        <label className="grid! min-w-0 items-stretch! gap-1.5!">{tr("接口协议")}
          <NativeSelect className="w-full min-w-0 max-w-full" disabled={!!group.protocol} value={group.protocol||protocol} onChange={e=>{reset();choose(e.target.value)}}>
            <option value="" disabled>{tr("请选择接口协议")}</option>
            {Object.entries(protocols).map(([id,entry])=><option key={id} value={id}>{tr(entry.title)}</option>)}
          </NativeSelect>
        </label>
      </div>
      <label className="grid! min-w-0 items-stretch! gap-1.5!">{tr("令牌密钥")}
        <Input ref={key} type="password" maxLength={4096} autoComplete="new-password"
          onChange={()=>allow(false)} onKeyDown={e=>{if(e.key==="Enter"){e.preventDefault();void read()}}}/>
      </label>
      <label className="member-check flex items-start gap-2 leading-5"><input className="mt-1 shrink-0" type="checkbox" checked={authorized} onChange={e=>allow(e.target.checked)}/>
        <span>{tr("我确认令牌属于所选分组，授权向 {{domain}} 查询型号列表。令牌仅用一次，不保存。",{domain:data.domain})}</span>
      </label>
      <Button type="button" size="sm" className="justify-self-start" disabled={!authorized||!(group.protocol||protocol)||actions.busy} onClick={()=>void read()}>{actions.busy?tr("正在读取…"):tr("读取可用型号")}</Button>
    </fieldset>
  </details>
}

export function DetectedProfile({data,catalog=models,supplement}:{data:Detection,catalog?:Model[],supplement?:ModelSupplement}){
  const hasGroups=!!(data.groups.length||data.accountRead?.groups||data.accountRead?.unlinked?.length)
  const showEmpty=!hasGroups&&!data.unmatched.length
  const missingModels=data.accountRead?.unlinked?.filter(g=>!g.models.length).length??0
  const sources=data.accountRead?.sources
  const modelSource=data.accountRead?.modelSource
  // Some upstream deployments return a review placeholder as a public group.
  // It is not a usable route and should never be presented as a detected group.
  const detectedGroups=data.groups.filter(group=>!/^待核对$|^未命名分组$/.test(group.name.trim()))
  return <section className="detected-profile">
    <header>{data.logoId?<img width="32" height="32" src={"/api/v1/logo/"+data.logoId} alt={tr("识别到的站标")}/>:<Globe2 size={25}/>}
      <div><bdi className="font-semibold">{data.name}</bdi><p dir="ltr">{data.domain}</p></div>
      <span>{tr(data.platform==="未识别"?"未识别平台":data.platform)}</span></header>
    {!!data.summary&&<p className="wrap-anywhere" dir="auto">{data.summary}</p>}
    {!!data.paymentMethods?.length&&<p>{tr("支付方式")} · {data.paymentMethods.map(paymentLabel).join(" / ")}</p>}
    {data.rechargeRatio!==undefined&&<p>{tr("充值比例")} <bdi dir="ltr">1 : {data.rechargeRatio}</bdi> · {tr("官网公开配置")}</p>}
    {data.accountRead&&<p className="account-detect-result"><ShieldCheck size={15}/>{tr("账号分组")} · {tr("共 {{count}} 个分组，{{rates}} 个有倍率。",{count:data.accountRead.groups,rates:data.accountRead.rates})}</p>}
    {sources&&data.accountRead&&<p className="flex flex-wrap gap-x-3 gap-y-1">
      <b>{tr("已读取型号的分组 {{count}} / {{total}}",{count:data.accountRead.groups-missingModels,total:data.accountRead.groups})}</b>
      {missingModels>0&&<><span>{tr("模型广场")} · {tr(modelReadLabel[sources.plaza])}</span>
        {sources.channels&&<span>{tr("可用渠道")} · {tr(modelReadLabel[sources.channels])}</span>}</>}
    </p>}
    {missingModels>0&&data.platform==="Sub2API"&&<>
      {!sources&&<p>{tr("此结果缺少型号来源，请重新读取分组和型号。")}</p>}
      {sources&&<p>{tr("部分分组缺少型号。可请站方开放模型广场或可用渠道，也可用对应分组的 API Key 补读。")}</p>}
      {supplement&&sources&&<GroupModels key={data.previewId} data={data} actions={supplement}/>}
    </>}
    {detectedGroups.map(g=><div key={g.id}><b>{g.name}</b><strong>{tr(ratioText(g.ratio))}</strong><small>{tr(protocols[g.protocol].title)}</small>
      <p>{g.modelIds.map(id=>catalog.find(m=>m.id===id)?.name??id).join("、")}</p></div>)}
    {missingModels>0&&data.platform!=="Sub2API"&&!sources&&<p>{tr("分组名称与倍率已读取，站方未返回的型号列表保留为空。")}</p>}
    {data.accountRead?.unlinked?.map((g,i)=><div key={"unlinked"+i}><b>{g.name}</b><strong>{tr(ratioText(g.ratio))}</strong>
      <small>{tr(!g.models.length?(sources||data.platform==="Sub2API"?"未返回型号":"分组已读取"):g.reason==="protocol-unavailable"?"协议未提供":"型号未关联")}</small>
      {!!g.models.length&&<p>{g.models.join("、")}{g.reason==="protocol-unavailable"&&<> · {tr("该分组未声明调用协议，暂未建立可调用路由。")}</>}</p>}</div>)}
    {data.unmatched.length>0&&<p>{tr("尚未收录的型号")} · {data.unmatched.join("、")}</p>}
    {!!data.announcements?.length&&<details className="mt-3 text-xs"><summary className="cursor-pointer">{tr("公告")} · {data.announcements.length}</summary>
      {data.announcements.map((announcement,i)=><p key={i}>{announcement}</p>)}</details>}
    {data.info.filter(info=>info!=="未读取到可关联的公开分组，提交后由管理人员核对。"&&
      !((sources||missingModels&&modelSource)&&["站方未开放模型广场。","站方要求登录后查看模型广场，未读取非公开内容。"].includes(info))&&
      (data.platform!=="未识别"||!info.includes("自研"))).map((info,i)=><p key={i}>{tr(info)}</p>)}
    {showEmpty&&<p>{tr("请补充接入分组和支持的型号，提交后由平台核对。")}</p>}
  </section>
}

function missingGroups(data:Detection){
  const missing:ReviewGroup[]=reviewCandidates(data,models,[]).map((group,i)=>({...group,id:"g"+(i+1)}))
  if(!missing.length&&!data.groups.length)missing.push(manualGroup("g1"))
  return missing
}

type SupplementProps={data:Detection,groups:ReviewGroup[],update:(groups:ReviewGroup[])=>void,index:number,select:(index:number)=>void,busy:boolean}
function SupplementGroups({data,groups,update,index,select,busy}:SupplementProps){
  const group=groups[index]
  const source=data.accountRead?.unlinked?.find(g=>g.name===group?.use)
  const change=(patch:Partial<ReviewGroup>)=>update(groups.map(g=>g===group?{...g,...patch}:g))
  if(!group)return null
  return <fieldset id="submission-groups" className="account-detect scroll-mt-20" disabled={busy}>
    <legend>{tr("补充分组与型号")}</legend>
    <div className="flex min-w-0 flex-wrap items-center gap-2">
      {groups.length>1&&<NativeSelect className="min-w-0 flex-[1_1_180px]" aria-label={tr("选择分组")} value={index} onChange={e=>select(Number(e.target.value))}>
        {groups.map((g,i)=><option value={i} key={g.id}>{g.name||tr("分组")+" "+(i+1)} · {tr("支持型号")} {g.modelIds.length}</option>)}
      </NativeSelect>}
      <Button type="button" size="sm" variant="outline" disabled={groups.length+data.groups.length>=40} onClick={()=>{
        update([...groups,manualGroup(nextGroupId(groups))]);select(groups.length)
      }}><Plus/>{tr("添加分组")}</Button>
      {!source&&groups.length>1&&<Button type="button" size="sm" variant="ghost" onClick={()=>{
        update(groups.filter(g=>g!==group));select(Math.max(0,index-1))
      }}><Trash2/>{tr("移除")}</Button>}
    </div>
    <div className="grid min-w-0 gap-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,1.35fr)_minmax(0,.7fr)]">
      <label>{tr("分组名称")}<Input value={group.name} readOnly={!!source} maxLength={32} onChange={e=>change({name:e.target.value})}/></label>
      <label>{tr("接口协议")}<NativeSelect value={group.protocol} disabled={!!source?.protocol} onChange={e=>change({protocol:e.target.value as Protocol})}>
        <option value="" disabled>{tr("请选择接口协议")}</option>
        {Object.entries(protocols).map(([id,p])=><option key={id} value={id}>{tr(p.title)}</option>)}
      </NativeSelect></label>
      <label>{tr("分组倍率")}<Input type="number" min={0} max={999} step="any" readOnly={source?.ratio!=null} placeholder={tr("未公布")} value={group.ratio??""} onChange={e=>change({ratio:e.target.value===""?null:Number(e.target.value)})}/></label>
    </div>
    <GroupModelFields key={group.id} catalog={models} value={group} change={change} publicModelIds={data.publicModelIds} protocolLocked={!!source?.protocol}/>
    {groups.length>1&&<p>{tr("只需勾选已确认支持的型号，其余已读取的分组将交由平台核对。")}</p>}
  </fieldset>
}

export function Submit(){
  const {account}=useCommunity()
  const {send,busy:sending,fail}=useMemberAction()
  const [readingModels,setReadingModels]=useState(false)
  const busy=sending||readingModels
  const [commerce,setCommerce]=useState(emptyCommerce)
  const [site,change]=useState("")
  const [detected,displayProfile]=useState<Detection>()
  const [groups,editGroups]=useState<ReviewGroup[]>([])
  const [groupIndex,selectGroup]=useState(0)
  function setProfile(next?:Detection){
    displayProfile(next)
    editGroups(next?missingGroups(next):[])
    selectGroup(0)
  }
  function supplementModels(next:Detection){
    const completed=new Set(next.groups.map(g=>g.name))
    const unlinked=missingGroups(next)
    const updated=groups.filter(g=>!completed.has(g.name)).map(g=>{
      const fresh=unlinked.find(row=>row.use===g.use)
      return fresh?{...g,protocol:fresh.protocol||g.protocol,modelIds:g.modelIds.length?g.modelIds:fresh.modelIds}:g
    })
    displayProfile(next)
    editGroups(updated)
    selectGroup(0)
  }
  const [publicProfile,setPublicProfile]=useState<Detection>()
  const [submitted,finish]=useState("")
  const [applicationId,setApplicationId]=useState("")
  const [bound,setBound]=useState(false)
  const [credential,setCredential]=useState<"account"|"token">("account")
  const [tokenAuthorized,authorizeToken]=useState(false)
  const [entrusted,entrust]=useState(false)
  const [upstreamUser,setUpstreamUser]=useState("")
  const [upstreamPassword,setUpstreamPassword]=useState("")
  const [accountResult,setAccountResult]=useState("")
  const [tokenGroup,setTokenGroup]=useState("")
  const [probeToken,setProbeToken]=useState("")
  const [tokenVisible,setTokenVisible]=useState(false)
  const [fallback,setFallback]=useState("")
  const [manual,setManual]=useState(false)
  const [existing,setExisting]=useState("")
  const listed=providers.find(p=>!p.simulated&&p.domain===existing)
  const [visible,reveal]=useState(false)
  const preview=useRef<HTMLDivElement>(null)
  function clearCredentials(){
    entrust(false)
    authorizeToken(false)
    reveal(false)
    setUpstreamUser("")
    setUpstreamPassword("")
    setAccountResult("")
    setTokenGroup("")
    setProbeToken("")
    setTokenVisible(false)
    fail("")
  }
  function clearDetection(){
    setProfile(undefined)
    setPublicProfile(undefined)
    setCommerce(emptyCommerce)
    setExisting("")
    setManual(false)
    setFallback("")
    clearCredentials()
  }
  function switchCredential(next:"account"|"token"){
    if(next===credential||busy)return
    clearCredentials()
    setCredential(next)
    if(detected?.accountRead)setProfile(publicProfile)
  }
  function clearAccountPreview(){
    if(detected?.accountRead)setProfile(publicProfile)
    setAccountResult("")
    entrust(false)
  }
  async function verifyAccount(domain:string){
    const username=upstreamUser.trim(),password=upstreamPassword
    setAccountResult("")
    reveal(false)
    const profile=await send<Detection>("detect/account-groups",{domain,username,password},"",false)
    if(!profile)return
    if(!entrusted){setUpstreamUser("");setUpstreamPassword("")}
    setProfile(profile)
    setAccountResult(tr("已验证，请在 15 分钟内提交。"))
    requestAnimationFrame(()=>preview.current?.scrollIntoView({block:"nearest"}))
  }
  return <section className="wrap page member-narrow">
    <Crumbs label={tr("提交收录")}/>
    {submitted?<div className="submission-received"><CheckCircle2 size={38}/><h1>{tr("已提交收录申请")}</h1><p>{submitted}{bound?tr(" 已关联到你的账号，可在用户中心查看进度。"):tr(" 申请已进入审核队列，未登录提交也会正常处理。")}</p>
      {applicationId&&<p>{tr("申请编号")} <code>{applicationId}</code></p>}
      <div className="panel-actions">{bound&&<Link to="account/listings" className="primary-link">{tr("查看申请进度")}<ArrowRight/></Link>}
      <Button variant="outline" onClick={()=>{clearDetection();change("");finish("");setBound(false);setApplicationId("")}}>{tr("继续提交")}</Button></div>
    </div>:<>
      <h1>{tr("提交服务商收录")}</h1>
      <p>{tr("填写官网即可读取公开资料。游客也能提交，登录只用于查看申请进度。")}</p>
      <MemberBlock title={tr("官网资料")} note={account?.member?tr("申请记录将保存在 {{id}}。仅完成归属认证的站长可管理站点。未通过认证或由他人取得管理权时，站点不再显示在你的管理列表中。",{id:account.profile?.id??tr("用户")}):tr("无需登录即可提交，审核结果可通过选填的联系邮箱沟通。")}>
        <form className="member-form" autoComplete="off" onSubmit={async e=>{
          e.preventDefault()
          if(busy)return
          const fields=new FormData(e.currentTarget)
          if(!detected){
            let url:URL
            try{
              url=new URL(site.includes("://")?site.trim():"https://"+site.trim())
              if(url.protocol!=="https:"||url.username||url.password||url.port||!url.hostname.includes(".")||url.pathname!=="/"||url.search||url.hash)throw Error()
            }catch{fail(tr("请填写官网域名或 HTTPS 根地址，勿添加路径、账号或查询参数。"));return}
            if(providers.some(p=>!p.simulated&&p.domain===url.hostname)){
              setExisting(url.hostname)
              fail(tr("该域名已收录"))
              return
            }
            setFallback("")
            const profile=await send<Detection>("detect",{domain:url.hostname},"",false)
            if(profile){
              setProfile(profile)
              setPublicProfile(profile)
              setCommerce(emptyCommerce)
              if(credential==="account"&&upstreamUser.trim()&&upstreamPassword)await verifyAccount(profile.domain)
            }
            else{
              setFallback(url.hostname)
              clearCredentials()
            }
          }else{
            if(entrusted&&(!upstreamUser.trim()||!upstreamPassword)){
              fail(tr("请填写专用账号和密码，或取消托管。"));return
            }
            if(!!tokenGroup.trim()!==!!probeToken){
              fail(tr("请同时填写令牌分组和令牌密钥，或全部留空。"));return
            }
            if(probeToken&&!tokenAuthorized){
              fail(tr("请先确认已获站方授权。"));return
            }
            if(!entrusted&&(upstreamUser||upstreamPassword)){
              fail(tr("请先点击“验证账号并读取分组”，或清空账号密码后提交。"))
              return
            }
            const name=stringField(fields,"name")
            const suggestedGroups:SuggestedGroup[]=[]
            const names=new Set(detected.groups.map(g=>g.name))
            const invalid=(i:number,message:string)=>{
              selectGroup(i)
              fail(message)
              requestAnimationFrame(()=>document.getElementById("submission-groups")?.scrollIntoView({block:"center"}))
            }
            for(const [index,g] of groups.entries()){
              if(!g.modelIds.length&&g.use)continue
              if(!g.name.trim()||!g.protocol||!g.modelIds.length){
                invalid(index,tr("请填写分组名称、选择协议并勾选至少一个支持的型号。"))
                return
              }
              if(names.has(g.name.trim())){invalid(index,tr("分组名称与标识不能重复"));return}
              names.add(g.name.trim())
              suggestedGroups.push({name:g.name.trim(),protocol:g.protocol,ratio:g.ratio,modelIds:g.modelIds,autoAddModels:g.autoAddModels})
            }
            if(!names.size){
              invalid(0,tr("请填写分组名称、选择协议并勾选至少一个支持的型号。"))
              return
            }
            const result=await send<{id:string}>("applications",{
              suggestedGroups:suggestedGroups.length?suggestedGroups:undefined,
              dedicated:credential==="account"&&entrusted?{username:upstreamUser.trim(),password:upstreamPassword,authorized:true}:undefined,
              dedicatedToken:credential==="token"&&probeToken?{group:tokenGroup.trim(),token:probeToken,authorized:tokenAuthorized}:undefined,
              commerce,domain:detected.domain,manual:manual&&!detected.previewId||undefined,previewId:detected.previewId,name,summary:stringField(fields,"summary"),applicantRole:stringField(fields,"applicantRole"),
              contactEmail:stringField(fields,"contactEmail"),message:stringField(fields,"message")
            })
            if(result){clearDetection();finish(name);setApplicationId(result.id);setBound(!!account?.member)}
          }
        }}>
          <label>{tr("官网地址")}<Input required name="domain" maxLength={190} placeholder="https://service.example" value={site} readOnly={!!detected||busy} onChange={e=>{change(e.target.value);clearDetection()}}/></label>
          {listed&&<aside className="submit-fallback"><b>{listed.name}</b><Link to={sitePath(listed)} className="read-link">{tr("查看服务商详情")}<ArrowRight size={14}/></Link></aside>}
          {manual&&<p className="probe-advice">{tr("手动填写公开资料即可送审。平台会核对官网、模型和分组。")}</p>}
          {mode==="live"&&!fallback&&!listed&&<fieldset className="account-detect" disabled={busy}>
            <legend>{tr("探测接入")} <span>{tr("选填")}</span></legend>
            <div className="credential-choice" role="group" aria-label={tr("探测接入")}>
              <Button type="button" variant="ghost" aria-pressed={credential==="account"} onClick={()=>switchCredential("account")}><UserRound/>{tr("专用账号")}</Button>
              <Button type="button" variant="ghost" aria-pressed={credential==="token"} onClick={()=>switchCredential("token")}><KeyRound/>{tr("专用探测令牌")}</Button>
            </div>
            <ProbeAdvice/>
            {credential==="account"?<>
              <div className="account-detect-fields">
                <label>{tr("用户名或邮箱")}<Input name="upstreamUser" value={upstreamUser} maxLength={160} autoComplete="off" onChange={e=>{clearAccountPreview();setUpstreamUser(e.target.value)}} placeholder={tr("目标网站账号")}/></label>
                <label>{tr("专用账号密码")}<span className="probe-password"><Input name="upstreamPassword" type={visible?"text":"password"} value={upstreamPassword} maxLength={160} autoComplete="new-password" onChange={e=>{clearAccountPreview();setUpstreamPassword(e.target.value)}} placeholder={tr("专用账号密码")}/>
                  <button type="button" aria-label={visible?tr("隐藏密码"):tr("显示密码")} onClick={()=>reveal(!visible)}>{visible?<EyeOff size={16}/>:<Eye size={16}/>}</button></span></label>
              </div>
              <p>{tr("本次读取分组、倍率和型号，勾选授权后才会保存账号。")}</p>
              <label className="member-check"><input type="checkbox" checked={entrusted} disabled={!upstreamUser.trim()||!upstreamPassword} onChange={e=>{
                entrust(e.target.checked)
                if(!e.target.checked&&detected?.accountRead){setUpstreamUser("");setUpstreamPassword("");reveal(false)}
              }}/>{tr("授权平台保存专用账号和密码，供管理员审核及配置探测。")}</label>
              {detected&&(!accountResult||!!upstreamPassword)&&<Button type="button" variant="outline" disabled={busy||!upstreamUser.trim()||!upstreamPassword}
                onClick={()=>verifyAccount(detected.domain)}>
                <KeyRound size={15}/>{busy?tr("正在读取…"):tr("验证账号并读取分组")}
              </Button>}
              {accountResult&&<p className="account-detect-result" role="status"><ShieldCheck size={15}/>{accountResult}</p>}
            </>:<>
              <div className="account-detect-fields">
                <label>{tr("令牌分组")}<Input name="tokenGroup" list="available-token-groups" value={tokenGroup} maxLength={32} autoComplete="off" onChange={e=>{authorizeToken(false);setTokenGroup(e.target.value)}} placeholder={tr("例如标准组")}/>
                  <datalist id="available-token-groups">{detected?.groups.map(g=><option key={g.id} value={g.name}/>)}</datalist>
                </label>
                <label>{tr("令牌密钥")}<span className="probe-password"><Input type={tokenVisible?"text":"password"} value={probeToken} maxLength={4096} autoComplete="new-password" onChange={e=>{authorizeToken(false);setProbeToken(e.target.value.trim())}} placeholder={tr("仅填写获准的探测令牌")}/>
                  <button type="button" aria-label={tokenVisible?tr("隐藏密码"):tr("显示密码")} onClick={()=>setTokenVisible(!tokenVisible)}>{tokenVisible?<EyeOff size={16}/>:<Eye size={16}/>}</button></span></label>
              </div>
              <label className="member-check"><input type="checkbox" checked={tokenAuthorized} disabled={!tokenGroup.trim()||!probeToken} onChange={e=>authorizeToken(e.target.checked)}/>{tr("我已获站方授权，允许平台加密保存该分组令牌，审核通过后读取模型并持续探测。调用会消耗额度，结果将公开。")}</label>
            </>}
          </fieldset>}
          {detected&&(!manual||detected.accountRead)&&<div ref={preview} className="min-w-0 scroll-mt-20"><DetectedProfile data={detected} supplement={{busy,setReading:setReadingModels,update:supplementModels,fail}}/></div>}
          {mode==="demo"&&<p className="note-text">{tr("样例环境不接收目标网站账号密码。")}</p>}
          {detected&&<>
            <label>{tr("展示名称")}<Input required name="name" maxLength={36} defaultValue={detected.name}/></label>
            <SupplementGroups data={detected} groups={groups} update={editGroups} index={groupIndex} select={selectGroup} busy={busy}/>
            <CommerceFields value={commerce} change={setCommerce} detected={detected}/>
            <p className="note-text">{tr("为避免他人冒用客服身份，公开联系方式仅限完成站长认证后在站长中心填写。提交收录无需认证。")}</p>
            <label>{tr("服务介绍")}<textarea name="summary" required maxLength={250} rows={3} defaultValue={detected.summary}/></label>
            <div className="panel-pair listing-contact-fields">
              <label>{tr("你的身份")}<NativeSelect name="applicantRole" defaultValue="user"><option value="user">{tr("普通用户推荐")}</option><option value="owner">{tr("服务商站长")}</option></NativeSelect></label>
              <label>{tr("联系邮箱（选填）")}<Input name="contactEmail" type="email" maxLength={254} autoComplete="email" placeholder={tr("仅用于必要联系，不会公开")}/></label>
            </div>
            <label>{tr("推荐留言（选填）")}<textarea name="message" maxLength={1000} rows={3} placeholder={tr("补充推荐理由或需要核对的信息。请勿填写密码、令牌等敏感内容。")}/></label>
            <p className="note-text">{tr("提交后由平台核对公开资料和分组。提交收录不会自动获得站点管理权限，站长可在登录后另行开通站长中心并验证域名。")}</p>
            <Link className="read-link" to="account-rules?section=submission">{tr("社区守则")}<ArrowRight size={14}/></Link>
          </>}
          {fallback&&<aside className="submit-fallback"><p>{tr("未能读取")} {fallback}{tr("。你可以重试，或先提交网站名称和介绍。")}</p>
            <Button type="button" variant="outline" disabled={busy} onClick={()=>{
              setManual(true)
              const manualProfile:Detection={domain:fallback,access:"https://"+fallback,name:"",summary:"",platform:"未识别",info:[],unmatched:[],groups:[]}
              setPublicProfile(manualProfile)
              setProfile(manualProfile)
              setFallback("")
              fail("")
            }}>{tr("手动填写资料")}</Button></aside>}
          <footer>
            {detected&&<Button type="button" variant="outline" disabled={busy} onClick={clearDetection}>{tr("更换网址")}</Button>}
            {!listed&&<Button type="submit" disabled={busy}>{detected?<ArrowRight/>:<ScanSearch/>}{busy?tr("正在读取…"):detected?tr("提交收录申请"):upstreamUser.trim()&&upstreamPassword?tr("验证账号并读取分组"):tr("读取网站信息")}</Button>}
          </footer>
        </form>
      </MemberBlock>
      <MemberBlock title={tr("如何开通持续探测？")} note={tr("站点收录后，站方可认领网站并授权探测，也可以联系运营人员接入专用令牌。")}>
        {mode==="demo"&&<ProbeAdvice/>}<Link className="read-link panel-actions" to="account/merchant">{tr("前往站长中心")}<ArrowRight size={14}/></Link>
      </MemberBlock>
    </>}
  </section>
}
