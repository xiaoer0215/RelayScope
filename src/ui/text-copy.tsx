import {useLayoutEffect,useId,useRef,useState} from "react"
import {createPortal} from "react-dom"
import {Copy} from "lucide-react"
import {copyText} from "../clipboard"
import {tr} from "../i18n"
import {Button} from "./button"

export function useTextCopy(onCopied:()=>void){
  const [manual,setManual]=useState<string>()
  async function copy(value:string){
    if(!await copyText(value)){
      setManual(value)
      return
    }
    setManual(undefined)
    onCopied()
  }
  const fallback=manual===undefined?null:createPortal(
    <ManualCopy value={manual} close={()=>setManual(undefined)} retry={()=>copy(manual)}/>,document.body)
  return {copy,fallback}
}

function ManualCopy({value,close,retry}:{value:string,close:()=>void,retry:()=>Promise<void>}){
  const dialog=useRef<HTMLDialogElement>(null)
  const field=useRef<HTMLTextAreaElement>(null)
  const title=useId(),description=useId()
  useLayoutEffect(()=>{
    const modal=dialog.current!
    modal.showModal()
    field.current?.select()
    return ()=>modal.close()
  },[])
  return <dialog ref={dialog} aria-labelledby={title} aria-describedby={description} className="confirm-popup m-auto w-[min(420px,calc(100vw-28px))] max-h-[90dvh] overflow-auto rounded-md border bg-white p-5 backdrop:bg-slate-900/35"
    onCancel={close} onClick={event=>{if(event.target===event.currentTarget)close()}}>
    <div className="grid min-w-0 gap-3">
      <h2 id={title} className="text-base font-semibold">{tr("手动复制内容")}</h2>
      <p id={description} className="text-sm leading-6 text-slate-600">{tr("浏览器阻止了自动复制。请重试，或用快捷键、长按菜单复制所选内容。")}</p>
      <textarea ref={field} aria-labelledby={title} dir="auto" readOnly rows={3} value={value} onFocus={event=>event.target.select()}
        className="w-full resize-none rounded-md border p-2 font-mono text-sm"/>
      <div className="flex flex-wrap justify-end gap-2">
        <Button type="button" variant="outline" onClick={close}>{tr("关闭")}</Button>
        <Button type="button" onClick={async()=>{await retry();field.current?.select()}}><Copy/>{tr("重试")}</Button>
      </div>
    </div>
  </dialog>
}
