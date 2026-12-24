import {Check,Link2,Unlink2} from "lucide-react"
import {useEffect,useState} from "react"
import {get,messageFor,sessionEvents,timestamp} from "./api"
import {AuthProviderIcon} from "./auth-provider"
import {authPath} from "./community-context"
import {language,tr} from "./i18n"
import {MemberBlock,useMemberAction} from "./member-forms"
import {providerNames,type IdentityProvider,type LoginConnection,type LoginConnections} from "./sign-in-policy"
import {useApp} from "./state"
import {Button} from "./ui/button"
import {Popover,PopoverContent,PopoverDescription,PopoverTitle,PopoverTrigger} from "./ui/popover"

export function AccountConnections({memberId}:{memberId:string}){
  const {go}=useApp()
  const {notify}=useApp()
  const {send,busy,fail}=useMemberAction()
  const [data,setData]=useState<LoginConnections>()
  const [problem,setProblem]=useState("")
  const [confirm,setConfirm]=useState<IdentityProvider>()
  const [revision,reload]=useState(0)
  const [result,setResult]=useState(()=>new URLSearchParams(location.search).get("oauth"))
  useEffect(()=>{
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
  const reauth=data?.reauthenticate&&data.providers.some(row=>row.linkedAt||row.enabled)
  return <MemberBlock title={tr("快捷登录")} note={tr("绑定后可通过对应平台登录当前账号。邮箱相同的账号不会自动合并。")}>
    <div className="auth-connections">
      {result==="linked"&&data?.providers.some(row=>row.linkedAt)&&<p className="connection-success" role="status"><Check size={16}/>{tr("已绑定快捷登录")}</p>}
      {problem?<div className="connection-prompt"><p>{tr("快捷登录设置暂时无法读取，请检查提示并重试。")}</p>
        <Button variant="outline" onClick={()=>{fail("");reload(n=>n+1)}}>{tr("重试")}</Button>
      </div>:!data?<p role="status">{tr("正在读取账号…")}</p>:<>
        {reauth&&<div className="connection-prompt">
          <p>{tr("请重新登录后再管理快捷登录。")}</p>
          <Button variant="outline" disabled={busy} onClick={async()=>{
            if(await send("account/logout",{}))go("#/"+authPath("account/security"))
          }}>{tr("重新登录")}</Button>
        </div>}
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
              <PopoverTrigger render={<Button type="button" variant="outline" disabled={busy||!!reauth||!canUnlink} aria-label={tr("解绑")+" "+name}/>}>
                <Unlink2/>{tr("解绑")}
              </PopoverTrigger>
              <PopoverContent align="end" className="connection-confirm">
                <PopoverTitle>{tr("解除与 {{provider}} 的绑定？",{provider:name})}</PopoverTitle>
                <PopoverDescription>{tr("解绑后，其他设备将退出登录。下次请使用其他方式登录。")}</PopoverDescription>
                <div className="flex flex-wrap justify-end gap-2">
                  <Button variant="outline" onClick={()=>setConfirm(undefined)}>{tr("取消")}</Button>
                  <Button variant="destructive" disabled={busy||!!reauth||!canUnlink} onClick={()=>void unlink(row)}>{tr("解绑")}</Button>
                </div>
              </PopoverContent>
            </Popover>:enabled&&<Button type="button" variant="outline" disabled={busy||!!reauth} aria-label={tr("绑定")+" "+name} onClick={()=>void link(provider)}>
              <Link2/>{tr("绑定")}
            </Button>}
          </div>
        })}
      </>}
    </div>
  </MemberBlock>
}
