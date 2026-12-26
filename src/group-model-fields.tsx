import {useState} from "react"
import type {GroupRecord} from "./contracts"
import {preferredProtocol,type Model} from "./data"
import {language,tr} from "./i18n"
import {newestModelFirst,protocolForVendor} from "./model-picker"
import {Input} from "./ui/input"
import {NativeSelect} from "./ui/native-select"

type Selection=Pick<GroupRecord,"modelIds"|"autoAddModels">&{protocol:GroupRecord["protocol"]|""}
type Props={catalog:Model[],value:Selection,change:(patch:Partial<Selection>)=>void,collapsible?:boolean,publicModelIds?:string[],protocolLocked?:boolean}

export function GroupModelFields({catalog,value,change,collapsible,publicModelIds,protocolLocked}:Props){
  const [query,search]=useState("")
  const [vendor,chooseVendor]=useState("")
  const [listedOnly,limitToListed]=useState(false)
  const [expanded,show]=useState(false)
  const ids=value.modelIds
  const title=tr("支持型号")+" · "+ids.length+" / "+catalog.length
  const filter=query.trim().toLowerCase()
  const orderedCatalog=newestModelFirst(catalog)
  const vendors=[...new Set(orderedCatalog.map(model=>model.vendor).filter(Boolean))].sort((a,b)=>tr(a).localeCompare(tr(b),language))
  const activeVendor=vendors.includes(vendor)?vendor:""
  const listed=new Set(publicModelIds)
  const visible=orderedCatalog.filter(m=>(!activeVendor||m.vendor===activeVendor)&&(!listedOnly||!listed.size||listed.has(m.id))&&
    (!filter||[m.name,m.alias,m.vendor,tr(m.vendor)].join(" ").toLowerCase().includes(filter)))
  function selectVendor(next:string){
    chooseVendor(next)
    if(!next||protocolLocked)return
    const protocol=protocolForVendor(orderedCatalog,next,ids,preferredProtocol)
    if(protocol&&protocol!==value.protocol)change({protocol})
  }
  const choices=(!collapsible||expanded)&&<>
    <div className="grid min-w-0 grid-cols-[repeat(auto-fit,minmax(min(100%,190px),1fr))] items-end gap-2.5">
      {vendors.length>0&&<label className="grid! min-w-0 gap-1.5!">{tr("模型厂商")}
        <NativeSelect className="w-full min-w-0" aria-label={tr("模型厂商")} value={activeVendor} onChange={e=>selectVendor(e.target.value)}>
          <option value="">{tr("全部厂商")}</option>
          {vendors.map(name=><option key={name} value={name}>{tr(name)}</option>)}
        </NativeSelect>
      </label>}
      <label className="grid! min-w-0 gap-1.5!">{tr("搜索型号")}
        <Input type="search" value={query} onKeyDown={e=>{if(e.key==="Enter")e.preventDefault()}} onChange={e=>search(e.target.value)} placeholder={tr("搜索型号、厂商或验真方案")}/>
      </label>
    </div>
    {listed.size>0&&<label className="member-check cursor-pointer text-xs leading-5">
      <input type="checkbox" checked={listedOnly} onChange={e=>limitToListed(e.target.checked)}/>
      {tr("仅显示官网列出的型号")} · {listed.size}
    </label>}
    <div className={collapsible?"option-set":"grid max-h-60 min-w-0 grid-cols-1 gap-1.5 overflow-y-auto sm:grid-cols-2"}>
      {visible.map(model=>{
        const selected=ids.includes(model.id)
        return <label key={model.id} className={collapsible?undefined:"member-check cursor-pointer rounded-[.3rem] bg-slate-50 px-2.5 py-2 has-checked:bg-orange-50"}>
          <input className="shrink-0" type="checkbox" checked={selected} disabled={ids.length>=80&&!selected}
            onChange={()=>change({modelIds:selected?ids.filter(id=>id!==model.id):[...ids,model.id]})}/>{model.name}
        </label>
      })}
      {!visible.length&&<span role="status" className="col-span-full text-sm text-(--soft)">{tr("没有匹配的模型")}</span>}
    </div>
  </>
  return <div className="full grid min-w-0 gap-2.5">
    {collapsible?<details className="model-chooser" open={expanded} onToggle={e=>show(e.currentTarget.open)}>
      <summary>{title}</summary>{choices}
    </details>:<><b>{title}</b>{choices}</>}
    <label className="member-check flex! cursor-pointer items-start! gap-2! text-xs! leading-5">
      <input className="mt-1 shrink-0" type="checkbox" checked={!!value.autoAddModels} onChange={e=>change({autoAddModels:e.target.checked})}/>
      <span>{tr("自动加入今后收录的同协议型号（每组最多 80 个）")}</span>
    </label>
  </div>
}
