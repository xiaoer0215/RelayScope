import {Popover} from "@base-ui/react/popover"
import {CircleHelp,X} from "lucide-react"
import {useEffect,useId,useRef,useState} from "react"
import {tr} from "../i18n"

// A hover can reach the next trigger before the previous popover's close delay.
let activeHelp:((open:boolean)=>void)|undefined

export function FieldHelp({label,text}:{label:string,text:string}){
  const [open,setOpen]=useState(false)
  const trigger=useRef<HTMLButtonElement>(null)
  const description=useId()
  useEffect(()=>()=>{if(activeHelp===setOpen)activeHelp=undefined},[])
  function show(){
    if(activeHelp!==setOpen)activeHelp?.(false)
    activeHelp=setOpen
    setOpen(true)
  }
  return <Popover.Root open={open} onOpenChange={(next,{reason})=>{
    if(next){show();return}
    if(activeHelp===setOpen)activeHelp=undefined
    if(reason==="close-press"||(reason==="escape-key"&&document.activeElement?.closest(".field-help-popup"))){
      trigger.current?.focus({preventScroll:true})
    }
    setOpen(false)
  }}>
    <Popover.Trigger ref={trigger} type="button" data-slot="field-help-trigger" className="field-help-trigger" openOnHover delay={230} closeDelay={120}
      aria-label={tr("查看说明")+" · "+label} aria-describedby={open?description:undefined}
      onFocus={event=>{if(!open&&event.currentTarget.matches(":focus-visible"))show()}}>
      <CircleHelp size={15} aria-hidden="true"/>
    </Popover.Trigger>
    <Popover.Portal>
      <Popover.Positioner className="field-help-position" side="top" sideOffset={5} collisionPadding={12}>
        <Popover.Popup className="field-help-popup" initialFocus={false} finalFocus={false}>
          <div className="field-help-head">
            <Popover.Title>{label}</Popover.Title>
            <Popover.Close type="button" aria-label={tr("关闭提示")}><X size={15} aria-hidden="true"/></Popover.Close>
          </div>
          <Popover.Description id={description}>{text}</Popover.Description>
        </Popover.Popup>
      </Popover.Positioner>
    </Popover.Portal>
  </Popover.Root>
}
