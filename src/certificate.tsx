import {useRef,useState,useEffect} from "react"
import {Award,BadgeCheck,Clipboard,Copy,Download,FileJson,Moon,ShieldAlert,Sun,X,CodeXml,ZoomIn,ZoomOut} from "lucide-react"
import {Button} from "./ui/button"
import {newTabProps,brandName,tr} from "./i18n"
import type {CheckResult} from "./verification"
import {badgeSvg,certificateConclusion,certificateEvidence,certificateUrl,paintCertificate,paintQR} from "./certificate-art"
import {timestamp} from "./api"
import {useTextCopy} from "./ui/text-copy"

export function SealResult({report}:{report:CheckResult}){
  const valid=!!report.certificate?.verified
  return <div className="seal-result" role="status" data-valid={valid}>
    {valid?<BadgeCheck size={18}/>:<ShieldAlert size={18}/>}
    <b>{tr(valid?"平台签章核验通过":"签章无效，请核对原始链接")}</b>
    {valid&&<bdi>{report.certificate!.number} · {report.evidence.requested} · {certificateConclusion(report)}</bdi>}
  </div>
}
function download(blob:Blob,name:string){
  const url=URL.createObjectURL(blob),link=document.createElement("a")
  link.href=url
  link.download=name
  link.click()
  setTimeout(()=>URL.revokeObjectURL(url),20000)
}
export function CertificateButton({report:r}:{report:CheckResult}){
  const dialog=useRef<HTMLDialogElement>(null),canvas=useRef<HTMLCanvasElement>(null),qr=useRef<HTMLCanvasElement>(null)
  const [zoom,setZoom]=useState(false)
  const [dark,setDark]=useState(false),[open,setOpen]=useState(false),[status,flash]=useState("")
  const {copy,fallback}=useTextCopy(()=>flash(tr("已复制")))
  const c=r.certificate!,url=certificateUrl(r)
  useEffect(()=>{
    if(!open)return
    paintQR(qr.current!,url)
    paintCertificate(canvas.current!,qr.current!,r,dark)
  },[open,dark,r,url])
  useEffect(()=>{
    if(!status)return
    const timer=setTimeout(()=>flash(""),2700)
    return ()=>clearTimeout(timer)
  },[status])
  const png=()=>new Promise<Blob>((resolve,reject)=>canvas.current!.toBlob(b=>b?resolve(b):reject(),"image/png"))
  const action=async(kind:"png"|"image"|"md"|"svg"|"json")=>{
    flash("")
    try{
      if(kind==="png")return download(await png(),c.number+".png")
      if(kind==="json"){
        const data={...r,canUnshare:undefined,verificationUrl:url}
        return download(new Blob([JSON.stringify(data,null,2)],{type:"application/json"}),c.number+".json")
      }
      if(kind==="svg")return copy(badgeSvg(r))
      if(kind==="md"){
        const lines=["**"+brandName()+" · "+tr("验真报告")+"**","",r.evidence.requested+" · **"+certificateConclusion(r)+"**",
          timestamp(r.testedAt)+" · "+c.number,...certificateEvidence(r).map(row=>"- "+row),"","["+tr("核验报告")+"]("+url+")"]
        return copy(lines.join("\n"))
      }
      await navigator.clipboard.write([new ClipboardItem({"image/png":png()})])
      flash(tr("已复制"))
    }catch{flash(tr("复制失败，请下载文件或检查剪贴板权限。"))}
  }
  return <>
    <Button type="button" variant="outline" className="certificate-trigger" onClick={()=>{dialog.current?.showModal();setOpen(true)}}><Award size={16}/>{tr("导出证书")}</Button>
    <dialog ref={dialog} className="certificate-preview" onClose={()=>{setOpen(false);setZoom(false);flash("")}} aria-labelledby="certificate-title">
      <header><div><h2 id="certificate-title"><Award size={20}/>{tr("验真证书预览")}</h2><p>{c.number} · 2× PNG · {tr("平台签章核验")}</p></div>
        <nav><Button variant="ghost" size="sm" aria-pressed={!dark} onClick={()=>setDark(false)}><Sun size={15}/>{tr("浅色")}</Button>
        <Button variant="ghost" size="sm" aria-pressed={dark} onClick={()=>setDark(true)}><Moon size={15}/>{tr("深色")}</Button>
        <Button variant="ghost" size="icon-sm" aria-pressed={zoom} aria-label={tr(zoom?"适应宽度":"放大证书")} title={tr(zoom?"适应宽度":"放大证书")} onClick={()=>setZoom(value=>!value)}>{zoom?<ZoomOut size={17}/>:<ZoomIn size={17}/>}</Button>
        <Button variant="ghost" size="icon-sm" aria-label={tr("关闭")} onClick={()=>dialog.current?.close()}><X size={18}/></Button></nav>
      </header>
      <div tabIndex={0} className="certificate-scroll" data-zoom={zoom} data-dark={dark}><canvas ref={canvas} aria-label={r.evidence.requested+" · "+certificateConclusion(r)}/></div>
      <div className="certificate-proof"><canvas ref={qr} aria-label={tr("扫码核对原报告及有效状态")}/><section>
        <b>{tr("核验链接")}</b><a dir="ltr" href={url} {...newTabProps()}>{url}</a>
        <a className="certificate-badge" href={url} {...newTabProps()}><img alt={tr("验真徽章")} src={"data:image/svg+xml,"+encodeURIComponent(badgeSvg(r))}/></a>
        <span>{tr("签章仅验证平台记录，无法证明上游官方身份。")}</span></section></div>
      <footer>
        <Button onClick={()=>void action("png")}><Download/>{tr("下载高清 PNG")}</Button>
        <Button variant="outline" onClick={()=>void action("image")}><Copy/>{tr("复制证书图片")}</Button>
        <Button variant="outline" onClick={()=>void action("md")}><Clipboard/>{tr("复制论坛 Markdown")}</Button>
        <Button variant="outline" onClick={()=>void action("svg")}><CodeXml/>{tr("复制徽章 SVG")}</Button>
        <Button variant="outline" onClick={()=>void action("json")}><FileJson/>{tr("导出 JSON")}</Button>
        <span className="certificate-feedback" role="status">{status}</span>
      </footer>
    </dialog>
    {fallback}
  </>
}
