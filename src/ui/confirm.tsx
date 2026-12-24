import {createContext,useCallback,useContext,useRef,useState,type ReactNode} from "react"
import {Dialog} from "@base-ui/react/dialog"
import {CircleAlert} from "lucide-react"
import {tr} from "../i18n"
import {Button} from "./button"

type Confirmation={id:number;message:string;resolve:(value:boolean)=>void}
const ConfirmContext=createContext<((message:string)=>Promise<boolean>)|undefined>(undefined)
let nextConfirmationId=0

export function ConfirmProvider({children}:{children:ReactNode}){
  const cancel=useRef<HTMLButtonElement>(null)
  const [queue,setQueue]=useState<Confirmation[]>([])
  const ask=useCallback((message:string)=>new Promise<boolean>(resolve=>{
    const entry={id:++nextConfirmationId,message,resolve}
    setQueue(current=>[...current,entry])
  }),[])
  const active=queue[0]
  const finish=useCallback((answer:boolean)=>{
    if(!active)return
    active.resolve(answer)
    setQueue(current=>current[0]?.id===active.id?current.slice(1):current)
  },[active])

  return <ConfirmContext.Provider value={ask}>
    {children}
    <Dialog.Root open={!!active} onOpenChange={open=>{if(!open)finish(false)}}>
      <Dialog.Portal>
        <Dialog.Backdrop className="confirm-backdrop fixed inset-0 z-[200]"/>
        <Dialog.Popup initialFocus={cancel} className="confirm-popup fixed top-1/2 left-1/2 z-[201] grid max-h-[min(90dvh,520px)] w-[min(420px,calc(100vw-28px))] -translate-x-1/2 -translate-y-1/2 gap-4 overflow-y-auto rounded-md border border-border bg-white p-5 shadow-xl">
          <Dialog.Title className="flex items-center gap-2 text-base font-semibold"><CircleAlert size={18}/>{tr("确认")}</Dialog.Title>
          <Dialog.Description className="whitespace-pre-wrap break-words text-sm leading-6 text-slate-600">{active?.message}</Dialog.Description>
          <div className="flex justify-end gap-2 pt-1">
            <Button type="button" variant="outline" ref={cancel} onClick={()=>finish(false)}>{tr("取消")}</Button>
            <Button type="button" onClick={()=>finish(true)}>{tr("继续")}</Button>
          </div>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  </ConfirmContext.Provider>
}

export function useConfirm(){
  const ask=useContext(ConfirmContext)
  if(!ask)throw new Error("useConfirm must be used within ConfirmProvider")
  return ask
}
