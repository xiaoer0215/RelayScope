import {tr} from "./i18n"
import { Check, ChevronRight, Copy, SearchX, Star } from "lucide-react"
import { useState } from "react"
import { type Provider } from "./data"
import { Link, useApp } from "./state"
import { Button } from "./ui/button"
import { Empty, EmptyTitle, EmptyDescription, EmptyMedia } from "./ui/empty"

export function StarButton({p,label=false}:{p:Provider,label?:boolean}){
  const {stars,star}=useApp()
  const saved=stars.includes(p.id)
  const title=(saved?tr("取消收藏 "):tr("收藏 "))+p.name
  return <Button variant={label?"outline":"ghost"} size={label?"default":"icon"} className="favorite" data-on={saved} aria-pressed={saved} title={title} aria-label={title}
    onClick={()=>star(p.id)}><Star fill={saved?"currentColor":"none"}/>{label&&(saved?tr("已收藏"):tr("收藏"))}</Button>
}
export function NoResults({title=tr("没有符合条件的服务商"),description=tr("试试其他关键词或清空筛选。"),action=tr("清空筛选"),reset}:{title?:string,description?:string,action?:string,reset:()=>void}){
  return <Empty className="empty-state"><EmptyMedia variant="icon"><SearchX/></EmptyMedia><EmptyTitle>{title}</EmptyTitle><EmptyDescription>{description}</EmptyDescription><Button variant="outline" onClick={reset}>{action}</Button></Empty>
}
export function Crumbs({label,models=false}:{label:string,models?:boolean}){
  return <nav aria-label={tr("当前位置")} className="crumbs">
    <Link to="">{tr("首页")}</Link>
    {models&&<><ChevronRight/><Link to="models">{tr("模型库")}</Link></>}
    <ChevronRight/><span aria-current="page">{label}</span>
  </nav>
}
export function CopyButton({text,label,compact=false}:{text:string,label:string,compact?:boolean}){
  const {notify}=useApp()
  const [manual,setManual]=useState(false)
  const [copied,setCopied]=useState(false)
  return <div className="copy-control">
    <Button variant={compact?"ghost":"outline"} size={compact?"icon":"default"} title={label} aria-label={label}
      onClick={async()=>{
        try{
          await navigator.clipboard.writeText(text)
          setCopied(true)
          notify(tr("已复制")+label.replace("复制",""))
          setTimeout(()=>setCopied(false),1600)
        }catch{setManual(true);notify(tr("请在下方文本框中手动复制"))}
      }}>{copied?<Check/>:<Copy/>}{!compact&&(copied?tr("已复制"):label)}</Button>
    {manual&&<input aria-label={tr("手动复制内容")} readOnly value={text} autoFocus onFocus={e=>e.target.select()} onBlur={()=>setManual(false)}/>}
  </div>
}
