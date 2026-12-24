import {useEffect,useRef,useState} from "react"
import {Turnstile,type TurnstileInstance} from "@marsidev/react-turnstile"
import {language,tr} from "./i18n"
import type {AuthOptions,ChallengeAction,ReadChallenge} from "./sign-in-policy"
import {Button} from "./ui/button"

type Widget = {siteKey:string;action:ChallengeAction;read:()=>string|undefined}

// Keep the proof in the widget until dispatch. It is consumed once, including on a failed request.
export function useInlineChallenge(options:AuthOptions|undefined,action:ChallengeAction){
  const config=options?.turnstile
  const siteKey=config?.actions.includes(action)?config.siteKey:undefined
  const [widget,setWidget]=useState<Widget>()
  const ready=!siteKey||widget?.siteKey===siteKey&&widget.action===action
  const read:ReadChallenge=(key,scope)=>{
    if(!siteKey||key!==siteKey||scope!==action)return
    return ready?widget?.read()??null:null
  }
  const field=siteKey?<ChallengeField key={siteKey+":"+action} siteKey={siteKey} action={action} onChange={setWidget}/>:null
  return {field,ready,read}
}

function ChallengeField({siteKey,action,onChange}:{siteKey:string;action:ChallengeAction;onChange:(widget?:Widget)=>void}){
  const container=useRef<HTMLDivElement>(null)
  const widget=useRef<TurnstileInstance>(undefined)
  const [size,setSize]=useState<"normal"|"compact">()
  const [failed,fail]=useState(false)
  const [loading,load]=useState(true)
  const [attempt,retry]=useState(0)
  useEffect(()=>{
    let previous=""
    const observer=new ResizeObserver(([entry])=>{
      if(!entry.contentRect.width)return
      const next=entry.contentRect.width<300?"compact":"normal"
      if(previous===next)return
      previous=next
      onChange()
      setSize(next)
    })
    observer.observe(container.current!)
    return ()=>{observer.disconnect();onChange()}
  },[onChange])
  useEffect(()=>{
    if(!loading||failed||!size)return
    const timer=window.setTimeout(()=>fail(true),18000)
    return ()=>clearTimeout(timer)
  },[loading,failed,size,attempt])
  function unavailable(){onChange();fail(true)}
  function success(){
    let used=false
    onChange({siteKey,action,read(){
      // The Turnstile ref handle may be replaced on a parent render.
      const instance=widget.current
      if(used||!instance)return
      used=true
      const token=instance.isExpired()?undefined:instance.getResponse()
      onChange()
      instance.reset()
      return token
    }})
  }
  return <div ref={container} data-challenge={action} className="relative grid min-h-16 min-w-0 place-items-center" dir="ltr">
    {failed?<div role="alert" dir="auto" className="flex w-full flex-wrap items-center justify-between gap-2 rounded-md border px-3 py-2 text-sm">
      <span>{tr("人机验证服务暂时不可用，请重试。")}</span>
      <Button type="button" variant="outline" size="sm" onClick={()=>{
        if(!window.turnstile)document.getElementById("cf-turnstile-script")?.remove()
        fail(false);load(true);retry(n=>n+1)
      }}>{tr("重试")}</Button>
    </div>:<>
      {loading&&<span role="status" className="absolute text-xs text-slate-500">{tr("正在加载…")}</span>}
      {size&&<Turnstile key={attempt} ref={widget} siteKey={siteKey}
        options={{action,language:language.split("-CA")[0],size,responseField:false,theme:"light",retry:"never"}}
        onWidgetLoad={()=>load(false)} onSuccess={success} onExpire={()=>onChange()}
        onError={unavailable} onUnsupported={unavailable} onTimeout={unavailable} scriptOptions={{onError:unavailable}}/>}
    </>}
  </div>
}
