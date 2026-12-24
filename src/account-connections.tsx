import {Check,Link2,Unlink2} from "lucide-react"
import {useEffect,useState} from "react"
import {Dialog} from "@base-ui/react/dialog"
import {Input} from "./ui/input"
import {get,messageFor,sessionEvents,timestamp} from "./api"
import {AuthProviderIcon} from "./auth-provider"
import {language,tr} from "./i18n"
import {MemberBlock,useMemberAction} from "./member-forms"
import {providerNames,type IdentityProvider,type LoginConnection,type LoginConnections} from "./sign-in-policy"
import {useApp} from "./state"
import {Button} from "./ui/button"
import {Popover,PopoverContent,PopoverDescription,PopoverTitle,PopoverTrigger} from "./ui/popover"

export function AccountConnections({memberId}:{memberId:string}){
  const {notify}=useApp()
  const {send,busy,fail}=useMemberAction()
  const [data,setData]=useState<LoginConnections>()
  const [problem,setProblem]=useState("")
  const [confirm,setConfirm]=useState<IdentityProvider>()
  const [pending,setPending]=useState<LoginConnection>()
  const [confirmationError,showConfirmationError]=useState("")
  const [checking,setChecking]=useState(false)
  const [revision,reload]=useState(0)
  const [result,setResult]=useState(()=>new URLSearchParams(location.search).get("oauth"))
  useEffect(()=>{
    if(result==="confirmed")notify(tr("身份已确认，请继续操作。"))
    if(result==="failed")notify(tr("绑定失败，请重新授权。"),"error")
    if(result==="conflict")notify(tr("此平台账号已绑定，无法重复绑定。"),"error")
  },[result])
  useEffect(()=>{if(problem)notify(problem,"error")},[problem])
  useEffect(()=>{
    const url=new URL(location.href)
    if(url.searchParams.has("oauth")){
      url.searchParams.delete("oauth")
      history.replaceState(history.state,"",url)
    }
  },[])
  useEffect(()=>{
    const controller=new AbortController()
    get<LoginConnections>("account/oauth/links",controller.signal).then(value=>{
      if(controller.signal.aborted)return
      if(value.memberId!==memberId){setProblem(tr("登录账号已切换，请刷新后重试。"));return}
      setData(value)
      setProblem("")
    }).catch(error=>{if(!controller.signal.aborted)setProblem(messageFor(error))})
    const refresh=()=>{if(!document.hidden)reload(n=>n+1)}
    document.addEventListener("visibilitychange",refresh)
    return ()=>{
      controller.abort()
      document.removeEventListener("visibilitychange",refresh)
    }
  },[memberId,revision])
  async function link(provider:IdentityProvider){
    setResult(null)
    const response=await send<{url:string}>("account/oauth/start",{intent:"link",provider,expectedMember:memberId,language},"",false)
    if(response)location.assign(response.url)
    else reload(n=>n+1)
  }
  async function unlink({provider,linkedAt}:LoginConnection){
    setConfirm(undefined)
    setResult(null)
    const ok=await send("account/oauth/unlink",{provider,expectedMember:memberId,linkedAt},tr("已解除快捷登录绑定"))
    if(ok)sessionEvents?.postMessage("changed")
    reload(n=>n+1)
  }
  async function change(row:LoginConnection){
    if(checking||busy)return
    setConfirm(undefined)
    setChecking(true)
    try{
      const fresh=await get<LoginConnections>("account/oauth/links")
      if(fresh.memberId!==memberId){setProblem(tr("登录账号已切换，请刷新后重试。"));return}
      setData(fresh)
      const current=fresh.providers.find(item=>item.provider===row.provider)
      if(!current||current.linkedAt!==row.linkedAt){fail(tr("设置已更新，请刷新后重试。"));return}
      if(fresh.reauthenticate){showConfirmationError("");setPending(row);return}
      if(row.linkedAt)await unlink(row)
      else await link(row.provider)
    }catch(e){fail(messageFor(e))}
    finally{setChecking(false)}
  }
  const alternatives=data?.providers.filter(row=>row.enabled&&row.linkedAt)??[]
  return <MemberBlock title={tr("快捷登录")} note={tr("绑定后可通过对应平台登录当前账号。邮箱相同的账号不会自动合并。")}>
    <div className="auth-connections">
      {result==="linked"&&data?.providers.some(row=>row.linkedAt)&&<p className="connection-success" role="status"><Check size={16}/>{tr("已绑定快捷登录")}</p>}
      {problem?<div className="connection-prompt"><p>{tr("快捷登录设置暂时无法读取，请检查提示并重试。")}</p>
        <Button variant="outline" onClick={()=>{fail("");reload(n=>n+1)}}>{tr("重试")}</Button>
      </div>:!data?<p role="status">{tr("正在读取账号…")}</p>:<>
        {data.providers.map(row=>{
          const {provider,enabled,linkedAt,canUnlink}=row
          const name=providerNames[provider]
          return <div key={provider} className="connection-item">
            <AuthProviderIcon provider={provider}/>
            <div>
              <bdi>{name}</bdi>
              <span className={linkedAt?"connection-linked":undefined}>{linkedAt?<><Check size={13}/>{tr("已绑定")} · {timestamp(linkedAt)}</>:enabled?tr("未绑定"):tr("未启用")}</span>
              {linkedAt&&!enabled&&<small>{tr("该快捷登录方式尚未开启。")}</small>}
              {linkedAt&&!canUnlink&&<small>{tr("请至少保留一种可用的登录方式。")}</small>}
            </div>
            {linkedAt?<Popover open={confirm===provider} onOpenChange={open=>setConfirm(open?provider:undefined)}>
              <PopoverTrigger render={<Button type="button" variant="outline" disabled={busy||checking||!canUnlink} aria-label={tr("解绑")+" "+name}/>}>
                <Unlink2/>{tr("解绑")}
              </PopoverTrigger>
              <PopoverContent align="end" className="connection-confirm">
                <PopoverTitle>{tr("解除与 {{provider}} 的绑定？",{provider:name})}</PopoverTitle>
                <PopoverDescription>{tr("解绑后，其他设备将退出登录。下次请使用其他方式登录。")}</PopoverDescription>
                <div className="flex flex-wrap justify-end gap-2">
                  <Button variant="outline" onClick={()=>setConfirm(undefined)}>{tr("取消")}</Button>
                  <Button variant="destructive" disabled={busy||checking||!canUnlink} onClick={()=>void change(row)}>{tr("解绑")}</Button>
                </div>
              </PopoverContent>
            </Popover>:enabled&&<Button type="button" variant="outline" disabled={busy||checking} aria-label={tr("绑定")+" "+name} onClick={()=>void change(row)}>
              <Link2/>{tr("绑定")}
            </Button>}
          </div>
        })}
      </>}
    </div>
    <Dialog.Root open={!!pending} onOpenChange={open=>{if(!open&&!busy)setPending(undefined)}}>
      <Dialog.Portal>
        <Dialog.Backdrop className="confirm-backdrop fixed inset-0 z-[200]"/>
        <Dialog.Popup className="confirm-popup fixed top-1/2 left-1/2 z-[201] grid max-h-[90dvh] w-[min(400px,calc(100vw-28px))] -translate-x-1/2 -translate-y-1/2 gap-4 overflow-y-auto rounded-md border border-border bg-white p-5 shadow-xl">
          <Dialog.Title className="text-base font-semibold">{tr("确认身份")}</Dialog.Title>
          <Dialog.Description className="text-sm leading-6 text-slate-600">{tr("更改快捷登录方式前，请确认是本人操作。")}</Dialog.Description>
          {pending&&data?.passwordSet?<form className="grid gap-4" noValidate onSubmit={async event=>{
            event.preventDefault()
            const field=event.currentTarget.elements.namedItem("password") as HTMLInputElement
            const password=field.value
            field.value=""
            showConfirmationError("")
            const ok=await send("account/oauth/confirm",{expectedMember:memberId,password},"",false,showConfirmationError)
            if(!ok){field.focus();return}
            setPending(undefined)
            if(pending.linkedAt)await unlink(pending)
            else await link(pending.provider)
          }}>
            <label className="grid gap-2 text-sm">{tr("当前密码")}<Input required autoComplete="current-password" name="password" type="password" maxLength={160} aria-invalid={!!confirmationError} aria-describedby={confirmationError?"identity-error":undefined} onChange={()=>showConfirmationError("")}/></label>
            <div className="flex justify-end gap-2"><Button type="button" variant="outline" disabled={busy} onClick={()=>setPending(undefined)}>{tr("取消")}</Button>
              <Button type="submit" disabled={busy}>{tr("继续")}</Button></div>
          </form>:<>
            {alternatives.map(({provider})=><Button key={provider} variant="outline" disabled={busy} onClick={async()=>{
              const result=await send<{url:string}>("account/oauth/start",{intent:"confirm",provider,expectedMember:memberId,language},"",false,showConfirmationError)
              if(result)location.assign(result.url)
            }}><AuthProviderIcon provider={provider}/>{providerNames[provider]}</Button>)}
            {!alternatives.length&&<p role="alert">{tr("该快捷登录方式尚未开启。")}</p>}
            <Button variant="outline" disabled={busy} onClick={()=>setPending(undefined)}>{tr("取消")}</Button>
          </>}
          {confirmationError&&<p id="identity-error" className="text-sm text-red-700" role="alert">{confirmationError}</p>}
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  </MemberBlock>
}
