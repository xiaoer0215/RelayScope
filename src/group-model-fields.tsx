import {useState} from "react"
import type {GroupRecord} from "./contracts"
import type {Model} from "./data"
import {tr} from "./i18n"
import {Input} from "./ui/input"

type Selection=Pick<GroupRecord,"modelIds"|"autoAddModels">
type Props={catalog:Model[],value:Selection,change:(patch:Partial<Selection>)=>void,collapsible?:boolean}

export function GroupModelFields({catalog,value,change,collapsible}:Props){
  const [query,search]=useState("")
  const [expanded,show]=useState(false)
  const ids=value.modelIds
  const title=tr("支持型号")+" · "+ids.length+" / "+catalog.length
  const filter=query.trim().toLowerCase()
  const visible=catalog.filter(m=>!filter||[m.name,m.alias,m.vendor].join(" ").toLowerCase().includes(filter))
  const choices=(!collapsible||expanded)&&<>
    <Input type="search" value={query} onKeyDown={e=>{if(e.key==="Enter")e.preventDefault()}} onChange={e=>search(e.target.value)} placeholder={tr("搜索型号、厂商或验真方案")} aria-label={tr("搜索型号")}/>
    <div className={collapsible?"option-set":"grid max-h-60 min-w-0 grid-cols-1 gap-1.5 overflow-y-auto sm:grid-cols-2"}>
      {visible.map(model=>{
        const selected=ids.includes(model.id)
        return <label key={model.id} className={collapsible?undefined:"member-check cursor-pointer rounded-[.3rem] bg-slate-50 px-2.5 py-2 has-checked:bg-orange-50"}>
          <input className="shrink-0" type="checkbox" checked={selected} disabled={ids.length>=80&&!selected}
            onChange={()=>change({modelIds:selected?ids.filter(id=>id!==model.id):[...ids,model.id]})}/>{model.name}
        </label>
      })}
      {!visible.length&&<span>{tr("暂无记录")}</span>}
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
