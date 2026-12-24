import {useConfirm} from "../ui/confirm"
import {useCallback,useEffect,useState} from "react"
import {ArrowUpRight,CloudDownload,RefreshCw} from "lucide-react"
import {get,messageFor,post,timestamp} from "../api"
import {newTabProps,tr} from "../i18n"
import {Button} from "../ui/button"
import {applicationRepository,type ApplicationRelease,type UpdateStatus} from "../version"
import {Block,useOps} from "./context"

const path="ops/updates"
const repository="https://github.com/"+applicationRepository
const states=():Record<UpdateStatus["state"],string>=>({
  disabled:tr("未启用"),offline:tr("更新服务未连接。"),idle:tr("已连接"),running:tr("正在更新…"),
  succeeded:tr("更新成功"),"rolled-back":tr("已恢复到上一版本"),failed:tr("更新失败")
})

export function ApplicationUpdates(){
  const confirmAction=useConfirm()
  const {data,busy}=useOps()
  const labels=states()
  const [status,setStatus]=useState<UpdateStatus>()
  const [release,setRelease]=useState<ApplicationRelease>()
  const [pending,setPending]=useState<"check"|"apply">()
  const [error,setError]=useState("")
  const [connectionError,setConnectionError]=useState("")
  const running=status?.state==="running"
  const disabled=busy||!!pending||running
  const connected=!!status&&!connectionError&&status.state!=="disabled"&&status.state!=="offline"
  const readStatus=useCallback(async(signal?:AbortSignal)=>{
    try{
      const result=await get<UpdateStatus>(path,signal)
      if(signal?.aborted)return
      setStatus(result)
      setConnectionError("")
    }catch(err){if(!signal?.aborted)setConnectionError(messageFor(err))}
  },[])
  useEffect(()=>{
    const controller=new AbortController()
    void readStatus(controller.signal)
    return ()=>controller.abort()
  },[readStatus])
  useEffect(()=>{
    if(!running)return
    const controller=new AbortController()
    let timer:number
    const poll=async()=>{
      await readStatus(controller.signal)
      if(!controller.signal.aborted)timer=window.setTimeout(poll,4000)
    }
    timer=window.setTimeout(poll,4000)
    return ()=>{controller.abort();clearTimeout(timer)}
  },[running,readStatus])
  const check=async()=>{
    if(disabled)return
    setPending("check")
    setRelease(undefined)
    setError("")
    try{
      const [latest]=await Promise.all([post<ApplicationRelease>(path+"/check",{}),readStatus()])
      setRelease(latest)
    }catch(err){setError(messageFor(err))}
    finally{setPending(undefined)}
  }
  const install=async()=>{
    if(disabled||!connected||!release?.newer)return
    const {version,commit}=release
    if(!await confirmAction(tr("安装 v{{version}} 并重启应用？服务会短暂中断。",{version})))return
    setPending("apply")
    setError("")
    setRelease(undefined)
    try{setStatus(await post<UpdateStatus>(path+"/apply",{version,commit}))}
    catch(err){setError(messageFor(err));await readStatus()}
    finally{setPending(undefined)}
  }
  const installed=status?.state==="succeeded"&&status.version&&status.version.localeCompare(data.version,"en",{numeric:true})>0
  return <div className="ops-form application-updates grid min-w-0 content-start gap-(--work-gap)">
    <Block title="RelayScope" action={<Button variant="outline" disabled={disabled} onClick={check}>
      <RefreshCw size={15} className={pending==="check"?"animate-spin":""}/>{tr("检查新版本")}
    </Button>}>
      <dl className="ops-facts" aria-live="polite">
        <div><dt>{tr("当前版本")}</dt><dd><bdi>v{data.version}</bdi></dd></div>
        <div><dt>{tr("最新正式版")}</dt><dd>{release?<bdi>v{release.version}</bdi>:"—"}</dd></div>
        <div><dt>{tr("发布时间")}</dt><dd>{release?<bdi>{timestamp(release.publishedAt)} UTC+8</bdi>:"—"}</dd></div>
        <div><dt>{tr("更新服务")}</dt><dd>{status?labels[status.state]:"—"}</dd></div>
      </dl>
      <div className="ops-inline flex flex-wrap items-center gap-4">
        <a className="read-link" href={repository+"/releases"+(release?"/tag/v"+release.version:"")} {...newTabProps()}>{tr("发布说明")}<ArrowUpRight size={14}/></a>
        <a className="read-link" href={repository+"/blob/master/docs/ubuntu-update.md"} {...newTabProps()}>Ubuntu · {tr("部署指南")}<ArrowUpRight size={14}/></a>
        {release&&<a href={repository+"/commit/"+release.commit} {...newTabProps()} className="font-mono text-xs">{release.commit.slice(0,10)}</a>}
      </div>
      {status?.version&&<p className="ops-inline text-sm" role="status">{labels[status.state]} · <bdi>v{status.version}</bdi>
        {status.updatedAt&&<> · <bdi>{timestamp(status.updatedAt)} UTC+8</bdi></>}
      </p>}
      {(error||connectionError)&&<p role="alert" className="ops-inline ops-error">{error||connectionError}</p>}
      {(status?.state==="disabled"||status?.state==="offline"||connectionError)&&
        <div className="ops-inline flex flex-wrap items-center justify-between gap-3 text-sm">
          <div className="grid min-w-0 flex-1 basis-64 gap-2">
            <p>{status?.state==="disabled"?tr("首次使用时，请在 Ubuntu 服务器上安装更新服务。以后可直接在此安装正式版。"):tr("请按部署指南连接更新服务。")}</p>
            {status?.state==="disabled"&&<a href={repository+"/releases/latest/download/relayscope-ubuntu-updater.tar.gz"} {...newTabProps()} className="read-link w-fit">
              <CloudDownload size={15}/>relayscope-ubuntu-updater.tar.gz<ArrowUpRight size={14}/>
            </a>}
          </div>
          <Button variant="outline" disabled={disabled} onClick={()=>void readStatus()}><RefreshCw size={15}/>{tr("检查更新服务")}</Button>
        </div>}
      {installed?<div className="ops-foot"><Button onClick={()=>location.reload()}>{tr("重新加载页面")}</Button></div>:
        release&&(!release.newer||connected)&&<div className="ops-foot flex-wrap" role="status">
          {!release.newer?tr("已是最新版本"):
            <Button disabled={disabled} onClick={install}><CloudDownload size={16}/>{tr("安装更新")} <bdi>v{release.version}</bdi></Button>}
        </div>}
    </Block>
  </div>
}
