import {useEffect,useState} from "react"
import {createPortal} from "react-dom"
import {CircleAlert,X} from "lucide-react"
import {Button} from "./button"
import {tr} from "../i18n"

type Field=HTMLInputElement|HTMLSelectElement|HTMLTextAreaElement

// Keep the browser's constraints and block submission, but present the first
// invalid field in the same notification style as server validation errors.
export function ValidationNotice(){
  const [problem,show]=useState<{field:Field,message:string}>()
  useEffect(()=>{
    let pending:ReturnType<typeof setTimeout>|undefined
    function invalid(event:Event){
      const field=event.target
      if(!(field instanceof HTMLInputElement||field instanceof HTMLSelectElement||field instanceof HTMLTextAreaElement))return
      event.preventDefault()
      // Native form submission can run a microtask between two invalid fields.
      // Keep the first one until the entire validation pass has finished.
      if(pending!==undefined)return
      pending=setTimeout(()=>{
        pending=undefined
        if(!field.isConnected||field.validity.valid)return
        const hint=field.getAttribute("aria-describedby")
        const tip=field.validity.patternMismatch&&hint?document.getElementById(hint)?.textContent:null
        const message=field.validity.customError?field.validationMessage:
          field.type==="email"?tr("请输入有效的邮箱地址。"):
          field.validity.valueMissing?tr("请填写或选择此项。"):tip||field.validationMessage
        show({field,message})
        for(let parent=field.parentElement;parent;parent=parent.parentElement){
          if(parent instanceof HTMLDetailsElement)parent.open=true
        }
        field.focus()
      })
    }
    document.addEventListener("invalid",invalid,true)
    return ()=>{
      clearTimeout(pending)
      document.removeEventListener("invalid",invalid,true)
    }
  },[])
  useEffect(()=>{
    if(!problem)return
    const clear=()=>show(undefined)
    const timer=setTimeout(clear,5000)
    const {field}=problem
    field.addEventListener("input",clear)
    window.addEventListener("hashchange",clear)
    window.addEventListener("popstate",clear)
    return ()=>{
      clearTimeout(timer)
      field.removeEventListener("input",clear)
      window.removeEventListener("hashchange",clear)
      window.removeEventListener("popstate",clear)
    }
  },[problem])
  if(!problem||!problem.field.isConnected)return null
  return createPortal(<div className="notice error" role="alert">
    <CircleAlert size={18}/><span>{problem.message}</span>
    <Button type="button" variant="ghost" size="icon-sm" aria-label={tr("关闭提示")} onClick={()=>{show(undefined);problem.field.focus()}}><X size={14}/></Button>
  </div>,problem.field.closest("dialog[open],[role=dialog],[role=alertdialog]")??document.body)
}
