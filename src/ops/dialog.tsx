import type {ReactNode} from "react"
import {Dialog} from "@base-ui/react/dialog"
import {X} from "lucide-react"
import {tr} from "../i18n"
import {Button} from "../ui/button"

export function OpsDialog({open,onOpenChange,title,description,children}:{
  open:boolean,onOpenChange:(open:boolean)=>void,title:string,description?:string,children:ReactNode
}){
  return <Dialog.Root open={open} onOpenChange={onOpenChange}>
    <Dialog.Portal>
      <Dialog.Backdrop className="fixed inset-0 z-50 modal-backdrop data-open:animate-in data-open:fade-in-0 data-closed:animate-out data-closed:fade-out-0"/>
      <Dialog.Viewport className="fixed inset-0 z-50 grid place-items-center overflow-y-auto p-3 sm:p-6">
        <Dialog.Popup className="ops relative my-auto flex min-h-0 [--work-pad:1rem] [--work-gap:1rem] max-h-[min(90dvh,900px)] w-full max-w-3xl flex-col overflow-hidden rounded-md border border-slate-200 bg-white shadow-2xl outline-none data-open:animate-in data-open:fade-in-0 data-open:zoom-in-95 data-closed:animate-out data-closed:fade-out-0">
          <header className="flex shrink-0 items-start justify-between gap-4 border-b border-slate-200 px-4 py-3 sm:px-5">
            <div className="min-w-0">
              <Dialog.Title className="text-base font-semibold text-slate-900">{title}</Dialog.Title>
              {description&&<Dialog.Description className="mt-1 text-sm leading-6 text-slate-600">{description}</Dialog.Description>}
            </div>
            <Dialog.Close render={<Button type="button" variant="ghost" size="icon-sm" aria-label={tr("关闭")}/> }><X size={16}/></Dialog.Close>
          </header>
          <div className="min-h-0 overflow-y-auto">{children}</div>
        </Dialog.Popup>
      </Dialog.Viewport>
    </Dialog.Portal>
  </Dialog.Root>
}
