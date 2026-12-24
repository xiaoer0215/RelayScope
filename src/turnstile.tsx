import {Dialog} from "@base-ui/react/dialog"
import {DEFAULT_SCRIPT_ID,Turnstile,type TurnstileInstance} from "@marsidev/react-turnstile"
import {ShieldCheck} from "lucide-react"
import {useEffect,useLayoutEffect,useRef,useState} from "react"
import {createRoot} from "react-dom/client"
import {language,tr} from "./i18n"
import {Button} from "./ui/button"
import type {ChallengeAction} from "./sign-in-policy"

type ChallengeProps={siteKey:string;action:ChallengeAction;complete:(token:string)=>void}

function ChallengeWidget({siteKey,action,complete,size,retry}:ChallengeProps&{size:"normal"|"compact";retry:()=>void}){
  const instance=useRef<TurnstileInstance>(undefined)
  const active=useRef(true)
  const [loading,load]=useState(true)
  const [failed,fail]=useState(false)
  function unavailable(){
    if(!active.current)return
    active.current=false
    fail(true)
  }
  // A widget can still call back after a timeout, resize, or dismissal.
  useLayoutEffect(()=>{
    active.current=true
    return ()=>{
      active.current=false
      // The loader skips injection when a failed script still has this ID.
      // Clean up on dismissal as well as retry, including a pending download.
      const script=document.getElementById(DEFAULT_SCRIPT_ID)
      if(script)script.onerror=null
      if(!window.turnstile)script?.remove()
    }
  },[])
  useEffect(()=>{
    if(failed||!loading)return
    const timer=window.setTimeout(unavailable,18000)
    return ()=>clearTimeout(timer)
  },[failed,loading])
  if(failed)return <div className="grid min-w-0 justify-items-center gap-3 text-center" dir="auto">
    <p className="text-sm leading-6 text-slate-700" role="alert">{tr("人机验证服务暂时不可用，请重试。")}</p>
    <Button type="button" onClick={retry}>{tr("重试")}</Button>
  </div>
  return <>
    {loading&&<span role="status" className="absolute text-sm text-slate-600">{tr("正在加载…")}</span>}
    <Turnstile ref={instance} siteKey={siteKey}
      options={{action,language:language.split("-CA")[0],size,responseField:false,theme:"light",retry:"never",refreshExpired:"manual",refreshTimeout:"manual"}}
      onWidgetLoad={()=>load(false)} onSuccess={token=>{
        if(!active.current)return
        if(!token||instance.current?.isExpired()){unavailable();return}
        active.current=false
        complete(token)
      }}
      onExpire={unavailable} onError={unavailable} onUnsupported={unavailable} onTimeout={unavailable} scriptOptions={{onError:unavailable}}/>
  </>
}

function ChallengeField(props:ChallengeProps){
  const container=useRef<HTMLDivElement>(null)
  const [size,setSize]=useState<"normal"|"compact">()
  const [attempt,retry]=useState(0)
  useEffect(()=>{
    const observer=new ResizeObserver(([entry])=>{
      if(entry.contentRect.width)setSize(entry.contentRect.width<300?"compact":"normal")
    })
    observer.observe(container.current!)
    return ()=>observer.disconnect()
  },[])
  return <div ref={container} data-challenge={props.action} className="relative grid min-h-16 min-w-0 place-items-center" dir="ltr">
    {size&&<ChallengeWidget key={size+attempt} {...props} size={size} retry={()=>retry(n=>n+1)}/>}
  </div>
}

let verifying=false
// One pending operation owns each proof. A second submission cannot reuse it.
export function requestProof(siteKey:string,action:ChallengeAction,signal?:AbortSignal,trigger?:Element|null){
  return new Promise<string>((resolve,reject)=>{
    if(signal?.aborted){reject(signal.reason);return}
    if(verifying){reject(new DOMException("Cancelled","AbortError"));return}
    const mount=document.createElement("div")
    document.body.append(mount)
    const root=createRoot(mount)
    verifying=true
    let done=false
    function close(){
      if(done)return
      done=true
      verifying=false
      clearTimeout(timer)
      signal?.removeEventListener("abort",cancel)
      window.removeEventListener("pagehide",cancel)
      window.removeEventListener("popstate",cancel)
      window.removeEventListener("hashchange",cancel)
      queueMicrotask(()=>{
        root.unmount()
        mount.remove()
        // The submitting form re-enables its button once the promise settles.
        requestAnimationFrame(()=>{
          if(document.activeElement===document.body&&trigger instanceof HTMLElement&&trigger.isConnected)trigger.focus({preventScroll:true})
        })
      })
    }
    function cancel(){close();reject(new DOMException("Cancelled","AbortError"))}
    function failure(){close();reject(new Error("Turnstile unavailable"))}
    const timer=window.setTimeout(failure,120000)
    window.addEventListener("pagehide",cancel)
    window.addEventListener("popstate",cancel)
    window.addEventListener("hashchange",cancel)
    signal?.addEventListener("abort",cancel,{once:true})
    root.render(<Dialog.Root open onOpenChange={open=>{if(!open)cancel()}}>
      <Dialog.Portal>
        <Dialog.Backdrop className="fixed inset-0 z-[240] modal-backdrop"/>
        <Dialog.Popup finalFocus={false} className="fixed top-1/2 left-1/2 z-[241] grid max-h-[90dvh] w-[min(360px,calc(100vw-24px))] -translate-x-1/2 -translate-y-1/2 gap-4 overflow-y-auto rounded-md border border-border bg-white p-4 shadow-xl">
          <Dialog.Title className="flex items-center gap-2 text-base font-semibold"><ShieldCheck size={18}/>Cloudflare Turnstile</Dialog.Title>
          <Dialog.Description className="text-sm text-slate-600">{tr("请先完成人机验证。")}</Dialog.Description>
          <ChallengeField siteKey={siteKey} action={action} complete={token=>{close();resolve(token)}}/>
          <Button className="min-h-10" type="button" variant="outline" onClick={cancel}>{tr("取消")}</Button>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>)
  })
}
