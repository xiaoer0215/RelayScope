import {Dialog} from "@base-ui/react/dialog"
import {Turnstile} from "@marsidev/react-turnstile"
import {ShieldCheck} from "lucide-react"
import {createRoot} from "react-dom/client"
import {language,tr} from "./i18n"
import {Button} from "./ui/button"
import type {ChallengeAction} from "./sign-in-policy"

// Render only while a protected action is being submitted. No third-party script is loaded while disabled.
export function requestProof(siteKey:string,action:ChallengeAction,signal?:AbortSignal){
  return new Promise<string>((resolve,reject)=>{
    if(signal?.aborted){reject(signal.reason);return}
    const mount=document.createElement("div")
    document.body.append(mount)
    const root=createRoot(mount)
    let done=false
    function close(){
      if(done)return
      done=true
      clearTimeout(timer)
      signal?.removeEventListener("abort",cancel)
      window.removeEventListener("pagehide",cancel)
      window.removeEventListener("popstate",cancel)
      queueMicrotask(()=>{root.unmount();mount.remove()})
    }
    function cancel(){close();reject(new DOMException("Cancelled","AbortError"))}
    function failure(){close();reject(new Error("Turnstile unavailable"))}
    const timer=window.setTimeout(failure,120000)
    window.addEventListener("pagehide",cancel)
    window.addEventListener("popstate",cancel)
    signal?.addEventListener("abort",cancel,{once:true})
    root.render(<Dialog.Root open onOpenChange={open=>{if(!open)cancel()}}>
      <Dialog.Portal>
        <Dialog.Backdrop className="fixed inset-0 z-[200] bg-slate-950/40"/>
        <Dialog.Popup className="fixed top-1/2 left-1/2 z-[201] grid max-h-[90dvh] w-[min(360px,95vw)] -translate-x-1/2 -translate-y-1/2 gap-4 overflow-y-auto rounded-md border bg-white p-5 shadow-lg">
          <Dialog.Title className="flex items-center gap-2 text-base"><ShieldCheck size={18}/>Cloudflare Turnstile</Dialog.Title>
          <Dialog.Description className="text-sm text-slate-600">{tr("请先完成人机验证。")}</Dialog.Description>
          <div dir="ltr" className="grid min-h-16 place-items-center">
            <Turnstile siteKey={siteKey} options={{action,language:language.split("-CA")[0],size:window.innerWidth<370?"compact":"normal",responseField:false,theme:"light"}}
              onSuccess={token=>{close();resolve(token)}} onError={failure} onUnsupported={failure} onTimeout={failure} scriptOptions={{onError:failure}}/>
          </div>
          <Button type="button" variant="outline" onClick={cancel}>{tr("取消")}</Button>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>)
  })
}
