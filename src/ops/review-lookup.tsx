import {useEffect,useRef,useState} from "react"
import {ChevronDown,RefreshCw} from "lucide-react"
import {tr} from "../i18n"
import {messageFor,post,timestamp} from "../api"
import type {Detection,SiteNotice} from "../community"
import type {Submission} from "../contracts"
import {DetectedProfile} from "../submit"
import {Button} from "../ui/button"
import {Input} from "../ui/input"
import {NativeSelect} from "../ui/native-select"
import {useOps} from "./context"

type Preview=Detection&{previewId:string,archive?:SiteNotice[],noticeIssue?:"restricted"|"incomplete"}
type Props={item:Submission,adopt:(preview?:Detection)=>void,adopted?:Detection,reading:boolean,setReading:(value:boolean)=>void}
export function ReviewLookup({item,adopt,adopted,reading,setReading}:Props){
  const {data,busy,fail}=useOps()
  const managed=item.hasDedicated&&data.access.role==="owner"
  const [source,choose]=useState(managed?"managed":"temporary")
  const [profile,preview]=useState<Preview>()
  const request=useRef<AbortController|null>(null)
  const username=useRef<HTMLInputElement>(null)
  const password=useRef<HTMLInputElement>(null)
  const consent=useRef<HTMLInputElement>(null)
  function apply(next?:Preview){
    preview(next)
    adopt(next)
  }
  function clear(){
    if(username.current)username.current.value=""
    if(password.current)password.current.value=""
    if(consent.current)consent.current.checked=false
  }
  useEffect(()=>{
    const hide=()=>{request.current?.abort();clear();setReading(false);preview(undefined)}
    window.addEventListener("pagehide",hide)
    return ()=>{request.current?.abort();window.removeEventListener("pagehide",hide)}
  },[setReading])
  if(item.stage!=="pending"||data.mode!=="live")return null
  async function read(){
    if(reading||busy)return
    const temporary=source==="temporary"
    if(temporary&&(!username.current?.value.trim()||!password.current?.value||!consent.current?.checked)){
      fail(tr("请填写专用账号和密码并确认授权。"))
      return
    }
    const input={id:item.id,domain:item.domain,source,...temporary&&{
      username:username.current!.value.trim(),password:password.current!.value,authorized:true}}
    clear()
    fail("")
    preview(undefined)
    const controller=new AbortController()
    request.current=controller
    setReading(true)
    try{
      const result=await post<Preview>("ops/review/preview",input,controller.signal)
      if(!controller.signal.aborted)apply(result)
    }catch(error){if(!controller.signal.aborted)fail(messageFor(error))}
    finally{
      delete input.password
      delete input.username
      if(!controller.signal.aborted)setReading(false)
    }
  }
  if(adopted&&!profile)return <div className="review-lookup review-lookup-controls">
    <strong>{tr("已采纳预览，审核通过后发布。")}</strong>
    <Button type="button" size="sm" variant="outline" disabled={busy} onClick={()=>{preview(undefined);adopt()}}>{tr("恢复原资料")}</Button>
  </div>
  const notices=profile?.archive??profile?.announcements?.map((text,i)=>({text,publishedAt:profile.announcementTimes?.[i]}))
  return <details className="review-lookup group/lookup" onToggle={e=>{if(e.target===e.currentTarget&&!e.currentTarget.open)clear()}}>
    <summary className="flex list-none items-center gap-2 [&::-webkit-details-marker]:hidden"><RefreshCw size={15} aria-hidden="true"/>{tr("重新读取分组、倍率、型号与公告")}<ChevronDown size={15} aria-hidden="true" className="ms-auto shrink-0 group-open/lookup:rotate-180"/></summary>
    {!profile&&<fieldset className="catalog-lookup" disabled={reading||busy} onKeyDown={e=>{if(e.key==="Enter"&&e.target instanceof HTMLInputElement){e.preventDefault();void read()}}}>
      <div className="review-lookup-controls">
        {managed?<NativeSelect aria-label={tr("专用账号")} value={source} onChange={e=>{clear();preview(undefined);choose(e.target.value)}}>
          <option value="managed">{tr("已授权托管")}</option>
          <option value="temporary">{tr("仅本次使用")}</option>
        </NativeSelect>:<b>{tr("仅本次使用")}</b>}
        <bdi dir="ltr">{item.domain}</bdi>
      </div>
      {source==="temporary"&&<>
        <div className="review-credentials col-span-full">
          <label>{tr("用户名或邮箱")}<Input ref={username} autoComplete="off" maxLength={160} placeholder={tr("服务商授权的低权限账号")}/></label>
          <label>{tr("专用账号密码")}<Input ref={password} type="password" autoComplete="new-password" maxLength={160}/></label>
        </div>
        <label className="col-span-full"><input ref={consent} type="checkbox"/>{tr("已获站方授权，仅本次读取分组、倍率和型号，不保存账号密码。")}</label>
      </>}
      <div><Button type="button" variant="outline" onClick={()=>void read()}><RefreshCw/>{reading?tr("正在读取…"):tr("读取分组和型号")}</Button></div>
    </fieldset>}
    {profile&&<>
      <DetectedProfile data={{...profile,announcements:[]}} catalog={data.models}
        supplement={{review:true,busy:reading||busy,setReading,fail,update:next=>apply({...profile,...next})}}/>
      {profile.noticeIssue&&<p className="ops-help">{profile.noticeIssue==="restricted"?tr("公告仅登录可见"):tr("公告读取不完整")}</p>}
      {!!notices?.length&&<details className="review-notices">
        <summary>{tr("公告")} · {notices.length}</summary>
        <ol>{notices.map((notice,index)=><li key={index}>{notice.publishedAt&&<time>{timestamp(notice.publishedAt)} UTC+8</time>}<p>{notice.text}</p></li>)}</ol>
      </details>}
      <div className="review-lookup-controls">
        <strong>{tr("已采纳预览，审核通过后发布。")}</strong>
        <Button type="button" variant="outline" disabled={busy||reading} onClick={()=>preview(undefined)}>{tr("收起")}</Button>
        <Button type="button" variant="outline" disabled={busy||reading} onClick={()=>apply()}>{tr("恢复原资料")}</Button>
        <span>{tr("保留手动调整的分组。预览有效期为 15 分钟。")}</span>
      </div>
    </>}
  </details>
}
