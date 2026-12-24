import {Dialog} from "@base-ui/react/dialog"
import {CircleAlert,RefreshCw,X} from "lucide-react"
import {tr} from "./i18n"
import {Button} from "./ui/button"

type Props={failure?:{status:number|null},message:string,close:()=>void,retry:()=>void}
export function ModelListFailure({failure,message,close,retry}:Props){
  return <Dialog.Root open={!!failure} onOpenChange={open=>{if(!open)close()}}>
    <Dialog.Portal>
      <Dialog.Backdrop className="modal-backdrop fixed inset-0 z-[200]"/>
      <Dialog.Popup finalFocus={()=>document.getElementById("token-model")??true}
        className="confirm-popup fixed start-1/2 top-1/2 z-[201] grid max-h-[90dvh] w-[min(430px,calc(100vw-28px))] -translate-x-1/2 -translate-y-1/2 gap-4 overflow-y-auto rounded-md border bg-white p-5 rtl:translate-x-1/2">
        <div className="flex items-start justify-between gap-3">
          <Dialog.Title className="flex items-center gap-2 text-base font-semibold">
            <CircleAlert className="size-[18px] shrink-0 text-amber-700"/>{tr("无法读取模型列表")}
          </Dialog.Title>
          <Dialog.Close render={<Button type="button" variant="ghost" size="icon-sm" aria-label={tr("关闭")}/>}>
            <X/>
          </Dialog.Close>
        </div>
        <div className="grid gap-2 text-sm leading-6">
          {failure?.status!=null&&<div className="w-fit rounded bg-orange-50 px-2 py-1 text-sm font-semibold text-orange-900">
            {tr("上游响应")} <bdi dir="ltr">HTTP {failure.status}</bdi>
          </div>}
          <Dialog.Description className="text-slate-700">{message}</Dialog.Description>
        </div>
        <div className="flex flex-wrap justify-end gap-2">
          <Dialog.Close render={<Button type="button" variant="outline"/>}>{tr("手动填写")}</Dialog.Close>
          <Button type="button" onClick={retry}><RefreshCw/>{tr("重试")}</Button>
        </div>
      </Dialog.Popup>
    </Dialog.Portal>
  </Dialog.Root>
}
