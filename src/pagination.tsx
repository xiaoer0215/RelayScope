import {tr} from "./i18n"
import {ChevronLeft,ChevronRight,Ellipsis} from "lucide-react"
import {pageSteps,pageSizes,type PageInfo} from "./catalog"
import {formatCount} from "./data"
import {Link,urlFor,useApp} from "./state"
import {NativeSelect} from "./ui/native-select"

export function PerPage(){
  const {r,patch}=useApp()
  return <NativeSelect className="page-size" value={r.size} aria-label={tr("每页条数")} onChange={e=>{
    patch({size:Number(e.target.value)})
    window.scrollTo(0,0)
  }}>{pageSizes.map(n=><option key={n} value={n}>{n} {tr("条 / 页")}</option>)}</NativeSelect>
}

export function Pager({info}:{info:PageInfo}){
  const {r}=useApp()
  const {page,pages,total,first,size}=info
  const path=(n:number)=>urlFor({...r,num:n}).slice(2)
  if(!total)return null
  return <nav className="results-pager" aria-label={tr("结果分页")}>
    <div className="range"><span>{tr("{{from}}–{{to}} 条，共 {{total}} 条",{from:formatCount(first+1),to:formatCount(Math.min(total,first+size)),total:formatCount(total)})}</span><PerPage/></div>
    {pages>1&&<div className="page-steps">
      {page>1?<Link aria-label={tr("上一页")} to={path(page-1)}><ChevronLeft/></Link>:<span aria-disabled="true"><ChevronLeft/></span>}
      {pageSteps(page,pages).map((n,i)=>n===0?<span key={"dots"+i}><Ellipsis/></span>:<Link key={n} to={path(n)} aria-label={tr("第 ")+n+tr(" 页")} aria-current={page===n?"page":undefined}>{n}</Link>)}
      {page<pages?<Link aria-label={tr("下一页")} to={path(page+1)}><ChevronRight/></Link>:<span aria-disabled="true"><ChevronRight/></span>}
    </div>}
  </nav>
}
