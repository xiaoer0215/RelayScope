import {useEffect,useState} from "react"
import {ChevronDown,ChevronUp,Flame,ListFilter,X} from "lucide-react"
import {get,messageFor} from "../api"
import {homeVerificationLimit} from "../config"
import {tr} from "../i18n"
import {newestModels} from "../market-prices"
import {Button} from "../ui/button"
import {Checkbox} from "../ui/checkbox"
import {Input} from "../ui/input"
import {ModelIcon} from "../visuals"
import {Block,useOps} from "./context"

export function HomeVerificationSettings({value,popular,update,updatePopular}:{value:string[],popular:string[],update:(ids:string[])=>void,updatePopular:(ids:string[])=>void}){
  const {data,busy}=useOps()
  const [query,search]=useState("")
  const [selectedOnly,filterSelected]=useState(false)
  const [available,setAvailable]=useState<string[]>()
  const [error,fail]=useState(""),[revision,reload]=useState(0)
  useEffect(()=>{
    const controller=new AbortController()
    fail("")
    get<string[]>("ops/branding/verification-models",controller.signal).then(setAvailable)
      .catch(cause=>{if(!controller.signal.aborted)fail(messageFor(cause))})
    return ()=>controller.abort()
  },[revision,data.revision])
  const term=query.trim().toLowerCase()
  const matches=data.models.filter(model=>available?.includes(model.id)&&
    [model.name,model.alias,model.vendor].some(text=>text.toLowerCase().includes(term)))
  const options=selectedOnly?value.flatMap(id=>matches.find(model=>model.id===id)??[]):newestModels(matches,model=>model)
  const stale=available?value.filter(id=>!available.includes(id)):[]
  function remove(id:string){
    if(value.length===1)filterSelected(false)
    update(value.filter(item=>item!==id))
    updatePopular(popular.filter(item=>item!==id))
  }
  function setModels(ids:string[]){
    update(ids)
    updatePopular(popular.filter(id=>ids.includes(id)))
  }
  function movePopular(id:string,direction:-1|1){
    const index=popular.indexOf(id),next=index+direction
    if(index<0||next<0||next>=popular.length)return
    const ordered=[...popular]
    ;[ordered[index],ordered[next]]=[ordered[next],ordered[index]]
    updatePopular(ordered)
  }
  const title=tr("首页快捷验真")
  return <Block title={title} help={tr("Only models selected here are shown for homepage verification. After an endpoint and API key are entered, available models are fetched and matched automatically. If fetching fails, you can manually choose a platform-configured model. Clear the selection to hide quick verification.")}
    action={<Button type="button" size="sm" variant="outline" aria-pressed={selectedOnly} disabled={!value.length||!available}
      className="max-w-full text-xs text-ops-muted tabular-nums aria-pressed:border-orange-200 aria-pressed:bg-orange-50 aria-pressed:text-orange-800"
      onClick={()=>filterSelected(!selectedOnly)}>
      <ListFilter aria-hidden="true"/>{tr("已选择")} <bdi aria-live="polite">{value.length} / {homeVerificationLimit}</bdi>
    </Button>}>
    <div className="grid min-w-0 gap-3 p-(--work-pad)">
      <div className="flex flex-wrap items-center gap-2">
        <Input type="search" className="min-w-36 flex-1 sm:max-w-xs" value={query} aria-label={tr("查找模型名称或厂商")}
          placeholder={tr("查找模型名称或厂商")} onKeyDown={e=>{if(e.key==="Enter")e.preventDefault()}} onChange={e=>search(e.target.value)}/>
        <Button type="button" variant="outline" disabled={busy||!value.length} onClick={()=>{filterSelected(false);update([])}}>{tr("清空选择")}</Button>
      </div>
      <section className="grid min-w-0 gap-2 rounded-md border border-orange-200/70 bg-orange-50/45 p-3" aria-labelledby="popular-home-models-title">
        <div className="grid gap-1">
          <h3 id="popular-home-models-title" className="flex items-center gap-1.5 text-sm font-semibold text-ops-body"><Flame size={15} className="text-orange-600"/>{tr("热门验真型号")}</h3>
          <p className="text-xs leading-5 text-ops-muted">{tr("这里只会置顶明确标记为热门的型号，可用上下按钮调整顺序。首页展示型号不自动视为热门。")}</p>
        </div>
        {popular.length?<ol className="grid min-w-0 gap-1.5">
          {popular.map((id,index)=>{
            const model=data.models.find(item=>item.id===id)
            if(!model)return null
            return <li key={id} className="flex min-w-0 items-center gap-2 rounded border border-orange-100 bg-white px-2 py-1.5">
              <span className="grid size-5 flex-none place-items-center rounded bg-orange-100 text-[11px] font-semibold tabular-nums text-orange-800">{index+1}</span>
              <ModelIcon model={model} size={16}/><bdi className="min-w-0 flex-1 text-sm text-ops-body">{model.name}</bdi>
              <Button type="button" size="icon-sm" variant="ghost" disabled={busy||index===0} aria-label={tr("Move up")} title={tr("Move up")} onClick={()=>movePopular(id,-1)}><ChevronUp/></Button>
              <Button type="button" size="icon-sm" variant="ghost" disabled={busy||index===popular.length-1} aria-label={tr("Move down")} title={tr("Move down")} onClick={()=>movePopular(id,1)}><ChevronDown/></Button>
              <Button type="button" size="icon-sm" variant="ghost" disabled={busy} aria-label={tr("Remove popular model")} title={tr("Remove popular model")} onClick={()=>updatePopular(popular.filter(item=>item!==id))}><Flame className="text-orange-600" fill="currentColor"/></Button>
            </li>
          })}
        </ol>:<p className="text-xs text-ops-muted">{tr("尚未设置热门验真型号")}</p>}
      </section>
      {error?<div role="alert" className="flex flex-wrap items-center gap-2 text-sm text-red-700">{error}
        <Button type="button" variant="outline" onClick={()=>reload(v=>v+1)}>{tr("重试")}</Button></div>:
        !available?<span role="status">{tr("正在加载…")}</span>:<>
          {!!stale.length&&<div className="flex flex-wrap items-center gap-2 text-xs text-amber-800">
            <span>{tr("以下型号当前无法验真，首页已隐藏。")}</span>
            {stale.map(id=><Button key={id} type="button" size="sm" variant="outline" disabled={busy} onClick={()=>remove(id)}>
              <bdi>{data.models.find(m=>m.id===id)?.name??id}</bdi><X size={14}/><span className="sr-only">{tr("移除")}</span>
            </Button>)}
          </div>}
          <fieldset aria-label={title} disabled={busy} className="grid max-h-72 min-w-0 grid-cols-1 gap-2 overflow-y-auto p-1 @min-[530px]/admin:grid-cols-2 @min-[840px]/admin:grid-cols-3 @min-[1140px]/admin:grid-cols-4">
            {options.map(model=>{
              const checked=value.includes(model.id)
              const isPopular=popular.includes(model.id)
              return <div key={model.id} className="flex min-w-0 items-center gap-1.5">
                <label data-selected={checked} className="flex min-w-0 flex-1 cursor-pointer items-center gap-2.5 rounded-md border border-ops-line px-3 py-2.5 hover:bg-slate-50 has-disabled:cursor-not-allowed has-disabled:opacity-60 data-[selected=true]:border-orange-200 data-[selected=true]:bg-orange-50/60">
                  <Checkbox checked={checked} name="homeVerificationModels" value={model.id} disabled={!checked&&value.length>=homeVerificationLimit}
                    onCheckedChange={next=>next?setModels([...value,model.id]):remove(model.id)}/>
                  <ModelIcon model={model} size={17}/>
                  <span className="grid min-w-0 gap-0.5 text-ops-body wrap-anywhere"><bdi>{model.name}</bdi>
                    <bdi className="text-xs text-ops-muted">{model.alias}</bdi></span>
                </label>
                {checked&&<Button type="button" size="icon-sm" variant="ghost" disabled={busy} aria-label={tr(isPopular?"Remove popular model":"Mark model as popular")}
                  aria-pressed={isPopular} title={tr(isPopular?"Remove popular model":"Mark model as popular")}
                  className={isPopular?"text-orange-600 aria-pressed:text-orange-700":"text-ops-muted"}
                  onClick={()=>updatePopular(isPopular?popular.filter(id=>id!==model.id):[...popular,model.id])}>
                  <Flame fill={isPopular?"currentColor":"none"}/>
                </Button>}
              </div>
            })}
            {!options.length&&<span className="col-span-full text-sm text-ops-muted">{tr("暂无匹配的型号")}</span>}
          </fieldset>
        </>}
    </div>
  </Block>
}
