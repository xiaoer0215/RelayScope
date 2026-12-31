import {useEffect,useImperativeHandle,useRef,useState,type Ref} from "react"
import {ChevronDown,Clock3,RefreshCw} from "lucide-react"
import {get,messageFor,post,RequestError,timestamp} from "../api"
import {addCatalogModels,catalogAddress,catalogIntervals,shouldGroupCatalogByVendor,validCatalogPath,type ApiCatalogSettings,type CatalogFeed,type CustomCatalogFeed,type CatalogStatus} from "../api-catalog"
import {formatCount,protocols,type Protocol} from "../data"
import {inferProtocol} from "../endpoint"
import {tr} from "../i18n"
import {modelListError} from "../model-list-error"
import {Button} from "../ui/button"
import {FieldHelp} from "../ui/field-help"
import {Input} from "../ui/input"
import {NativeSelect} from "../ui/native-select"
import {toggleItem,useOps} from "./context"
import {applyVendorGroupSuggestions,type ReviewGroup} from "./review-groups"

type ApiDiscovery={
  address:string,protocol:Protocol,modelEndpoint:string,models:string[],protocols:Record<string,Protocol[]>,
  knownModels:string[],unknownModels:string[],modelIds:string[],catalogFeed?:CatalogFeed,catalogMeta?:{
    source:"auto",method:"GET"|"POST",listPath:string,idPath:string,
    groups:{name:string,discount:number|null}[],models:{id:string,groups:string[],prices:Record<string,number>}[]
  },catalogGroups?:{name:string,protocol:Protocol,modelIds:string[]}[]
}
type Draft=Omit<ApiCatalogSettings,"protocol">&{protocol:Protocol|"auto",enabled:boolean}
type Submission=ApiCatalogSettings&{enabled:true,token?:string}|{enabled:false}
export type CatalogForm={prepare:()=>Submission|undefined|false}
type Props={
  ref:Ref<CatalogForm>,review?:boolean,service?:string,initialAddress:string,groups:ReviewGroup[],
  apply:(groups:ReviewGroup[])=>void,reading:boolean,setReading:(value:boolean)=>void,scopeChanged?:boolean
}
const customDefaults:CatalogFeed={method:"GET",listPath:"data",idPath:"id"}
const autoDefaults:CatalogFeed={kind:"auto",method:"auto",listPath:"",idPath:"",allowPublicSignature:true}
const isCustomFeed=(value:CatalogFeed):value is CustomCatalogFeed=>("kind" in value)===false
const isAutoFeed=(value:CatalogFeed):value is Extract<CatalogFeed,{kind:"auto"}>=>("kind" in value)&&value.kind==="auto"
const sameFeed=(a?:CatalogFeed,b?:CatalogFeed)=>JSON.stringify(a??null)===JSON.stringify(b??null)
const sameRequestFeed=(a?:CatalogFeed,b?:CatalogFeed)=>{
  const shape=(value?:CatalogFeed)=>value&&isAutoFeed(value)?{...value,groupByVendor:undefined,vendorGroups:undefined}:value
  return JSON.stringify(shape(a)??null)===JSON.stringify(shape(b)??null)
}
const sameGroups=(a:string[],b:string[])=>a.length===b.length&&a.every(id=>b.includes(id))
const looksLikeEndpoint=(address:string)=>{
  try{
    const path=new URL(address).pathname.replace(/\/+$/g,"")
    return !!path&&path!=="/"&&!/(?:\/v1|\/v1beta)$/i.test(path)
  }catch{return false}
}

function CatalogHistory({status}:{status:CatalogStatus}){
  const {lastRun,result,nextRun,running}=status
  return <div className="catalog-sync-history" role="status">
    <p className="flex flex-wrap items-center gap-x-4 gap-y-1 tabular-nums">
      {lastRun&&<span>{tr("Last synced")} · <bdi>{timestamp(lastRun)}</bdi></span>}
      <span>{running?tr("Loading…"):nextRun<=Date.now()?tr(lastRun?"The next time":"Waiting for the first sync"):tr("The next time")+" · "+timestamp(nextRun)}</span>
    </p>
    {result?.outcome==="ok"&&<p>{tr("Read {{total}} models, matched {{known}} and added {{added}} group entries.",{
      total:formatCount(result.models),known:formatCount(result.known),added:formatCount(result.added)})}
      {result.limited&&" "+tr("Some groups have reached the limit of 80 models.")}</p>}
    {result?.outcome==="failed"&&<p className="text-red-800">{tr("Could not fetch")} · {result.upstreamStatus?
      "HTTP "+result.upstreamStatus+" · "+modelListError(new RequestError(result.reason,502,result.upstreamStatus)):tr(result.reason)}</p>}
  </div>
}

export function ApiCatalogEditor({ref,review,service,initialAddress,groups,apply,reading,setReading,scopeChanged=false}:Props){
  const {busy}=useOps()
  const panel=useRef<HTMLDetailsElement>(null)
  const apiKey=useRef<HTMLInputElement>(null)
  const pending=useRef<AbortController|null>(null)
  const [expanded,setExpanded]=useState(!!review)
  const [draft,update]=useState<Draft>({enabled:false,address:initialAddress,protocol:"auto",groupIds:[],intervalHours:6})
  const [status,setStatus]=useState<CatalogStatus|null>()
  const [lookupError,setLookupError]=useState("")
  const [refresh,retry]=useState(0)
  const [publicApi,setPublicApi]=useState(false)
  const [discovery,show]=useState<ApiDiscovery>()
  const [problem,warn]=useState("")
  const [message,notify]=useState("")
  const [discovering,setDiscovering]=useState(false)
  const {enabled,protocol,feed,groupIds}=draft
  const loading=!!service&&status===undefined
  const vendorGrouping=!!feed&&isAutoFeed(feed)&&feed.groupByVendor===true
  const vendorGroupIds=new Set(vendorGrouping&&isAutoFeed(feed)?feed.vendorGroups?.map(group=>group.groupId)??[]:[])
  const available=protocol==="auto"?[]:groups.filter(group=>vendorGrouping?vendorGroupIds.has(group.id):
    group.protocol===protocol||!group.protocol&&!!discovery)
  const selected=available.filter(group=>groupIds.includes(group.id))
  const known=new Set(discovery?.knownModels)
  useEffect(()=>{
    if(!service)return
    const controller=new AbortController()
    setLookupError("")
    get<{source:CatalogStatus|null}>("ops/service/api-catalog?service="+encodeURIComponent(service),controller.signal)
      .then(({source})=>{
        if(controller.signal.aborted)return
        setStatus(source)
        if(source)update({enabled:true,address:source.address,protocol:source.protocol,feed:source.feed,
          intervalHours:source.intervalHours,groupIds:source.groupIds})
      }).catch(error=>{if(!controller.signal.aborted)setLookupError(messageFor(error))})
    return ()=>controller.abort()
  },[service,refresh])
  useEffect(()=>{
    const hide=()=>{
      pending.current?.abort()
      pending.current=null
      if(apiKey.current)apiKey.current.value=""
      setReading(false)
      setDiscovering(false)
      show(undefined)
      notify("")
    }
    window.addEventListener("pagehide",hide)
    return ()=>{
      if(pending.current){pending.current.abort();setReading(false)}
      window.removeEventListener("pagehide",hide)
    }
  },[setReading])
  function change(values:Partial<Draft>,destination=false){
    warn("")
    notify("")
    if(destination){
      if(apiKey.current)apiKey.current.value=""
      setPublicApi(false)
      show(undefined)
    }
    const next={...draft,...values}
    if(next.protocol!==protocol)next.groupIds=[]
    if(destination&&next.feed&&isAutoFeed(next.feed))next.feed={...next.feed,signature:undefined,groupByVendor:undefined,vendorGroups:undefined}
    update(next)
  }
  function invalid(reason:string){
    warn(tr(reason))
    setExpanded(true)
    requestAnimationFrame(()=>panel.current?.querySelector<HTMLElement>('[role="alert"]')?.focus())
    return false as const
  }
  function requestData(){
    const address=draft.address.trim()
    const token=publicApi?"":apiKey.current?.value.trim()??""
    if(!address)return invalid("Please enter an HTTPS API address to read.")
    const effectiveFeed=feed??(looksLikeEndpoint(address)?autoDefaults:undefined)
    if(effectiveFeed&&(!validCatalogPath(effectiveFeed.listPath)||!validCatalogPath(effectiveFeed.idPath)))return invalid("Check the JSON field paths.")
    const normalized=catalogAddress(address,protocol==="auto"?inferProtocol(address):protocol,!!effectiveFeed)
    if(!normalized)return invalid("请填写有效的 HTTPS API 根地址")
    const keep=!!status?.hasToken&&!publicApi&&!token
    if(keep&&(scopeChanged||normalized!==status.address||protocol!==status.protocol||!sameRequestFeed(effectiveFeed,status.feed)))
      return invalid("The endpoint changed. Enter the API key again or select a public API.")
    return {address:normalized,feed:effectiveFeed,token:keep?undefined:token}
  }
  useImperativeHandle(ref,()=>({prepare(){
    if(discovering)return false
    // Unavailable metadata must never be treated as a request to remove a source.
    // Unrelated service edits can still be saved without touching this setting.
    if(loading)return
    if(!enabled)return status?{enabled:false}:undefined
    if(protocol==="auto")return invalid("Select a protocol or read the model list first.")
    const request=requestData()
    if(!request)return false
    if(!selected.length||selected.length!==groupIds.length||selected.some(group=>group.protocol!==protocol)&&!vendorGrouping)
      return invalid("Select at least one group with the same protocol.")
    const unchanged=status&&!scopeChanged&&status.address===request.address&&status.protocol===protocol&&
      sameFeed(request.feed,status.feed)&&status.intervalHours===draft.intervalHours&&sameGroups(status.groupIds,groupIds)
    if(unchanged&&(request.token===undefined||!status.hasToken&&!request.token))return
    return {...request,enabled:true,protocol,groupIds,intervalHours:draft.intervalHours}
  }}))
  async function discover(){
    if(pending.current||busy||reading||loading)return
    const request=requestData()
    if(!request)return
    const controller=pending.current=new AbortController()
    setReading(true)
    setDiscovering(true)
    warn("")
    show(undefined)
    notify("")
    try{
      const response=await post<ApiDiscovery>(review?"ops/review/api-discovery":"ops/service/api-discovery",{
        ...request,protocol:protocol==="auto"?undefined:protocol,storedService:request.token===undefined?service:undefined
      },controller.signal)
      if(!controller.signal.aborted){
        show(response)
        const responseFeed=response.catalogFeed??draft.feed
        const autoResponseFeed=responseFeed&&isAutoFeed(responseFeed)?responseFeed:undefined
        const useVendorGrouping=shouldGroupCatalogByVendor(responseFeed)
        const generated=useVendorGrouping?applyVendorGroupSuggestions(groups,response.catalogGroups??[],
          autoResponseFeed?.vendorGroups):
          {groups,created:[] as ReviewGroup[],routes:[],added:0,limited:false}
        const unmatchedCatalogGroup=generated.routes.some(route=>generated.groups.some(group=>group.id===route.groupId&&group.catalogAutoGroup))
        if(useVendorGrouping&&(generated.created.length||generated.added))apply(generated.groups)
        const vendorRoutes=generated.routes.length?generated.routes:autoResponseFeed?.vendorGroups
        const nextFeed=useVendorGrouping&&autoResponseFeed?{...autoResponseFeed,groupByVendor:true,vendorGroups:vendorRoutes}:responseFeed
        if(useVendorGrouping&&generated.routes.length)notify(tr("Detected groups")+" · "+generated.routes.map(group=>
          group.name+" · "+tr(protocols[group.protocol].title)).join(" / ")+" · "+
          tr("Added {{count}} model entries. Existing models and rates were kept.",{count:formatCount(generated.added)})+
          (unmatchedCatalogGroup?" · "+tr("Models not yet in the catalog"):"")+
          (generated.limited?" "+tr("Some groups have reached the limit of 80 models."):""))
        const matches=generated.groups.filter(group=>group.protocol===response.protocol||!group.protocol)
        const chosen=groupIds.filter(id=>matches.some(group=>group.id===id))
        const generatedIds=generated.routes.map(group=>group.groupId)
        const previousVendorIds=autoResponseFeed?.vendorGroups?.map(group=>group.groupId)??[]
        const chosenVendorIds=groupIds.filter(id=>previousVendorIds.includes(id)&&generatedIds.includes(id))
        update({...draft,address:response.address,protocol:response.protocol,
          feed:nextFeed,
          groupIds:useVendorGrouping?previousVendorIds.length?chosenVendorIds:generatedIds:
            chosen.length?chosen:matches.length===1?[matches[0].id]:[]})
      }
    }catch(error){
      if(controller.signal.aborted)return
      const code=error instanceof RequestError?error.upstreamStatus:null
      warn((code?tr("Upstream response")+" HTTP "+code+" · ":"")+modelListError(error))
    }finally{
      if(pending.current===controller){
        pending.current=null
        setDiscovering(false)
        setReading(false)
      }
    }
  }
  function fillGroups(){
    if(!discovery||!selected.length)return
    let added=0,limited=false
    const next=groups.map(group=>{
      if(!selected.includes(group))return group
      const merged=addCatalogModels(group.modelIds,discovery.modelIds)
      limited||=merged.limited
      added+=merged.modelIds.length-group.modelIds.length
      return {...group,protocol:discovery.protocol,modelIds:merged.modelIds}
    })
    if(added||selected.some(group=>!group.protocol))apply(next)
    notify(tr("Added {{count}} model entries. Existing models and rates were kept.",{count:formatCount(added)})+
      (limited?" "+tr("Some groups have reached the limit of 80 models."):""))
    warn("")
  }
  return <details ref={panel} className="review-api-discovery group/catalog-source" open={expanded} onToggle={event=>setExpanded(event.currentTarget.open)}>
    <summary className="catalog-sync-heading">
      <RefreshCw size={15} aria-hidden="true"/><span>{tr("API model sync")}</span>
      {status&&<span className="catalog-sync-badge"><Clock3 size={12} aria-hidden="true"/>{tr("{{hours}} h",{hours:status.intervalHours})}</span>}
      <ChevronDown size={15} aria-hidden="true" className="ms-auto shrink-0 group-open/catalog-source:rotate-180"/>
    </summary>
    <div className="catalog-sync-content">
      <p className="ops-help">{tr("Read the model list once or schedule updates for selected groups.")}</p>
      {loading&&(lookupError?<div className="catalog-sync-error" role="alert">
        <p>{lookupError}</p><Button type="button" size="sm" variant="outline" onClick={()=>retry(refresh+1)}>{tr("Retry")}</Button>
      </div>:<p role="status" className="ops-help">{tr("Loading…")}</p>)}
      <fieldset className="catalog-api-fields" disabled={busy||reading||loading} onKeyDown={event=>{
        if(event.key==="Enter"&&!event.nativeEvent.isComposing&&event.target instanceof HTMLInputElement&&event.target.type!=="checkbox"){
          event.preventDefault()
          void discover()
        }
      }}>
        <label className="catalog-api-address">{tr("API address")}<Input type="url" dir="ltr" autoComplete="off" maxLength={280}
          value={draft.address} onChange={event=>change({address:event.target.value},true)} placeholder="https://api.example.com"/></label>
        <label>{tr("Protocol")}<NativeSelect aria-label={tr("Protocol")} value={protocol} onChange={event=>change({protocol:event.target.value as Draft["protocol"]},true)}>
          {!feed&&<option value="auto">{tr("Auto-detect")}</option>}
          {Object.entries(protocols).map(([id,item])=><option value={id} key={id}>{tr(item.title)}</option>)}
        </NativeSelect></label>
        <label>{tr("API format")}<NativeSelect aria-label={tr("API format")} value={feed?"kind" in feed?feed.kind:"custom":"standard"} onChange={event=>{
          const value=event.target.value
          change({feed:value==="custom"?{...customDefaults}:value==="auto"?{...autoDefaults}:undefined,
            protocol:(value==="custom"||value==="auto")&&protocol==="auto"?"openai":protocol},true)
        }}>
          <option value="standard">{tr("Standard model list")}</option>
          <option value="auto">{tr("Automatic API detection")}</option>
          <option value="custom">{tr("Custom JSON API")}</option>
        </NativeSelect></label>
        {feed&&isAutoFeed(feed)&&<p className="catalog-api-wide ops-help">
          {tr("Enter an API software endpoint and the system will detect the request method, model list, model ID, groups, and pricing fields automatically.")}
        </p>}
        {feed&&isAutoFeed(feed)&&<label className="catalog-api-check catalog-api-wide">
          <input type="checkbox" checked={feed.allowPublicSignature!==false} onChange={event=>change({feed:{...feed,
            allowPublicSignature:event.target.checked,signature:event.target.checked?feed.signature:undefined}})}/>
          <span className="flex items-center gap-1.5">{tr("Try the public website signature")}
            <FieldHelp label={tr("Try the public website signature")}
              text={tr("Use only for a public, read-only API. If its model endpoint returns HTTP 401 or 403, RelayScope can inspect the same HTTPS site's public homepage and retry the model-list request with its public browser signature.")}/>
          </span>
        </label>}
        {feed&&isAutoFeed(feed)&&feed.listPath&&<div className="catalog-api-auto-config catalog-api-wide ops-help">
          {tr("Detected API configuration")} · <bdi dir="ltr">{feed.method} · {feed.listPath||tr("Root array")} · {feed.idPath||tr("Model value")}</bdi>
        </div>}
        {feed&&isCustomFeed(feed)&&<>
          <label>{tr("Request method")}<NativeSelect aria-label={tr("Request method")} value={feed.method}
            onChange={event=>change({feed:{...feed,method:event.target.value as CustomCatalogFeed["method"]}},true)}>
            <option value="GET">GET</option><option value="POST">POST</option>
          </NativeSelect></label>
          <label><span className="flex items-center gap-1.5">{tr("Model list path")}<FieldHelp label={tr("Model list path")}
            text={tr("Leave the list path blank for a root array. For a list of strings, leave the model ID path blank.")}/></span>
            <Input dir="ltr" autoComplete="off" maxLength={120} value={feed.listPath} placeholder="data.models"
              onChange={event=>change({feed:{...feed,listPath:event.target.value}},true)}/></label>
          <label>{tr("Model ID path")}<Input dir="ltr" autoComplete="off" maxLength={120} value={feed.idPath} placeholder="id"
            onChange={event=>change({feed:{...feed,idPath:event.target.value}},true)}/></label>
        </>}
        <label className="catalog-api-key"><span className="flex items-center gap-1.5">{tr("API Key (optional)")}<FieldHelp label="API Key"
          text={tr("Use a dedicated read-only key authorized by the provider.")}/></span>
          <Input ref={apiKey} type="password" dir="ltr" autoComplete="new-password" maxLength={4096} disabled={publicApi}
            placeholder={status?.hasToken?tr("Saved. Leave blank to keep it."):tr("Fill this when authentication is required")} onChange={()=>{show(undefined);notify("");warn("")}}/></label>
        <div className="catalog-api-read"><Button type="button" variant="outline" onClick={()=>void discover()}><RefreshCw className={discovering?"animate-spin":undefined}/>
          {discovering?tr("Loading…"):tr("Read API and models")}</Button></div>
        {status?.hasToken&&<label className="catalog-api-check catalog-api-wide"><input type="checkbox" checked={publicApi}
          onChange={event=>{setPublicApi(event.target.checked);if(apiKey.current)apiKey.current.value="";show(undefined);notify("");warn("")}}/>{tr("Public API without a key")}</label>}
        <div className="catalog-api-schedule catalog-api-wide">
          <label className="catalog-api-check"><input type="checkbox" checked={enabled} onChange={event=>change({enabled:event.target.checked})}/>
            {tr(review?"Start scheduled sync after approval":"Sync models on a schedule")}</label>
          {enabled&&<label className="catalog-api-interval">{tr("Sync interval")}<NativeSelect aria-label={tr("Sync interval")} value={draft.intervalHours}
            onChange={event=>change({intervalHours:Number(event.target.value) as Draft["intervalHours"]})}>
            {catalogIntervals.map(hours=><option key={hours} value={hours}>{tr("{{hours}} h",{hours})}</option>)}
          </NativeSelect></label>}
        </div>
        {(enabled||discovery)&&<div className="catalog-api-targets catalog-api-wide">
          <b>{tr("Target groups")}</b>
          {protocol==="auto"?<p className="ops-help">{tr("Select a protocol or read the model list first.")}</p>:
            available.length?<div className="catalog-api-options">{available.map((group,index)=><label className="catalog-api-check" key={group.id}>
              <input type="checkbox" checked={groupIds.includes(group.id)} onChange={()=>change({groupIds:toggleItem(groupIds,group.id)})}/>
              <span>{group.name||tr("Groups of")+" "+(index+1)} <small>{group.id}</small></span>
            </label>)}</div>:<p className="ops-help">{tr("Add a group using this protocol below.")}</p>}
          {discovery&&!vendorGrouping&&<Button type="button" size="sm" variant="outline" disabled={!selected.length||!discovery.modelIds.length} onClick={fillGroups}>
            {tr("Add matched models to selected groups")}
          </Button>}
        </div>}
      </fieldset>
      {problem&&<p className="catalog-sync-error" role="alert" tabIndex={-1}>{problem}</p>}
      {message&&<p className="catalog-sync-message" role="status">{message}</p>}
      {discovery&&<section className="review-api-discovery-result" aria-label={tr("Read API and models")}>
        <p className="text-xs text-ops-muted"><bdi dir="ltr">{discovery.address}{discovery.modelEndpoint}</bdi></p>
        <p>{tr("Read {{count}} models",{count:formatCount(discovery.models.length)})} · {tr(protocols[discovery.protocol].title)}</p>
        <p className="text-xs text-ops-muted">{tr("Already listed")} {formatCount(discovery.knownModels.length)} · {tr("Models not yet in the catalog")} {formatCount(discovery.unknownModels.length)}</p>
        {discovery.catalogMeta?.source==="auto"&&<div className="catalog-api-auto-meta">
          <p><b>{tr("Detected API configuration")}</b> · <bdi dir="ltr">{discovery.catalogMeta.method} · {discovery.catalogMeta.listPath||tr("Root array")} · {discovery.catalogMeta.idPath||tr("Model value")}</bdi></p>
          <p>{tr("Detected groups")} · {discovery.catalogMeta.groups.map(group=>group.name+(group.discount===null?"":" × "+group.discount)).join(" · ")||tr("No groups returned")}</p>
          <p>{tr("Detected pricing fields")} · {discovery.catalogMeta.models.flatMap(model=>Object.keys(model.prices)).filter((key,index,all)=>all.indexOf(key)===index).join(" · ")||tr("No pricing fields found")}</p>
          <p className="text-xs text-ops-muted">{tr("Detected pricing fields are shown for review only. Existing model prices and group rates are unchanged.")}</p>
        </div>}
        {!!discovery.models.length&&<details>
          <summary>{tr("Model of support")}</summary>
          <ul tabIndex={0} aria-label={tr("Model of support")}>{discovery.models.map(model=><li key={model}>
            <bdi dir="ltr">{model}</bdi>{known.has(model)&&<span> · {tr("Already listed")}</span>}
            {Object.hasOwn(discovery.protocols,model)&&<small className="block text-ops-muted">
              {discovery.protocols[model].map(id=>tr(protocols[id].title)).join(" / ")}
            </small>}
          </li>)}</ul>
        </details>}
        {!discovery.models.length&&<p>{tr("The API responded, but no recognizable models were returned.")}</p>}
      </section>}
      {status&&<CatalogHistory status={status}/>}
      {status&&!enabled&&<p className="ops-help">{tr("Save to stop syncing and remove the stored API key.")}</p>}
      <p className="ops-help">{tr("One-time reads do not store the key. Scheduled sync stores it encrypted and only adds models already in the catalog.")}</p>
      {!review&&enabled&&<p className="ops-help">{tr("Save the service to apply changes to this schedule.")}</p>}
    </div>
  </details>
}
