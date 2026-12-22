import {tr} from "./i18n"
import {useId,useState} from "react"
import {Check,ChevronDown,Search} from "lucide-react"
import {Input} from "./ui/input"

type Entry={id:string,name:string,domain:string}
export function ProviderPicker<T extends Entry>({items,selected,onPick}:{items:T[],selected:T,onPick:(item:T)=>void}){
  const [open,change]=useState(false)
  const [term,search]=useState("")
  const [index,setIndex]=useState(0)
  const id=useId()
  const filtered=items.filter(p=>(p.name+" "+p.domain+" "+p.id).toLowerCase().includes(term.toLowerCase().trim())).slice(0,8)
  const close=()=>{change(false);search("");setIndex(0)}
  function pick(item:T){
    onPick(item)
    close()
  }
  return <div className="provider-picker" onBlur={event=>{if(!event.currentTarget.contains(event.relatedTarget))close()}}>
    <div className="provider-input"><Search size={14}/>
      <Input role="combobox" aria-label={tr("选择服务商")} autoComplete="off" value={open?term:selected.name+" · "+selected.domain}
        placeholder={tr("搜索服务商名称或域名")} aria-expanded={open} aria-controls={id}
        aria-activedescendant={open&&filtered.length?id+"-"+index:undefined}
        onFocus={()=>change(true)} onClick={()=>change(true)} onChange={e=>{change(true);search(e.target.value);setIndex(0)}}
        onKeyDown={e=>{
          if(e.key==="Escape"){e.preventDefault();close()}
          if(e.key==="ArrowDown"||e.key==="ArrowUp"){
            e.preventDefault()
            change(true)
            setIndex(Math.max(0,Math.min(filtered.length-1,index+(e.key==="ArrowDown"?1:-1))))
          }
          if(e.key==="Enter"&&open){e.preventDefault();if(filtered[index])pick(filtered[index])}
        }}/>
      <ChevronDown size={14}/>
    </div>
    {open&&<div className="provider-results" role="listbox" id={id}>
      {filtered.map((item,i)=><button type="button" key={item.id} role="option" aria-selected={selected.id===item.id} id={id+"-"+i}
        className={index===i?"focused":""} onPointerEnter={()=>setIndex(i)} onMouseDown={e=>e.preventDefault()} onClick={()=>pick(item)}>
        <b>{item.name}</b><small>{item.domain}</small>{selected.id===item.id&&<Check size={13}/>}
      </button>)}
      {!filtered.length&&<p>{tr("没有匹配的服务商")}</p>}
    </div>}
  </div>
}
