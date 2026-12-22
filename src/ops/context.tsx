import {tr} from "../i18n"
import {createContext,useContext,useEffect,useState,type ReactNode} from "react"
import {ChevronLeft,ChevronRight,Search} from "lucide-react"
import {Input} from "../ui/input"
import {NativeSelect} from "../ui/native-select"
import {Button} from "../ui/button"
import {paginate} from "../catalog"
import type {ManagementIndex} from "../contracts"

export type Workspace={
 data:ManagementIndex,
 reload:()=>Promise<void>,
 busy:boolean,
 fail:(message:string)=>void,
 save:<T,>(path:string,input:unknown,notice:string)=>Promise<T|undefined>,
}
export const WorkspaceContext=createContext<Workspace|null>(null)
export function useOps(){
 const data=useContext(WorkspaceContext)
 if(!data)throw new Error(tr("缺少工作台上下文"))
 return data
}
export function Block({title,hint,action,children}:{title:string,hint?:string,action?:ReactNode,children:ReactNode}){
 return <section className="ops-block">
  <header><div><h2>{title}</h2>{hint&&<p>{hint}</p>}</div>{action}</header>{children}
 </section>
}
export type RemotePage={page:number,pages:number,size:number,total:number}
function RemotePager({info,change}:{info:RemotePage,change:(page:number,size:number)=>void}){
 const {page,pages,size,total}=info
 const start=total?(page-1)*size+1:0
 return <div className="ops-pager">
   <span className="me-auto tabular-nums"><bdi dir="ltr">{start}–{Math.min(total,page*size)} / {total.toLocaleString(document.documentElement.lang)}</bdi></span>
   <label className="inline-flex items-center gap-2 text-xs">{tr("每页条数")}
     <NativeSelect aria-label={tr("每页条数")} value={size} onChange={event=>change(1,Number(event.target.value))}>
       {[10,25,50,100].map(value=><option key={value} value={value}>{value}</option>)}
     </NativeSelect>
   </label>
   <div className="flex items-center gap-2">
     <Button variant="outline" size="icon" disabled={page<=1} aria-label={tr("上一页")} onClick={()=>change(page-1,size)}><ChevronLeft className="rtl:rotate-180"/></Button>
     <span className="text-xs tabular-nums"><bdi dir="ltr">{page} / {pages}</bdi></span>
     <Button variant="outline" size="icon" disabled={page>=pages} aria-label={tr("下一页")} onClick={()=>change(page+1,size)}><ChevronRight className="rtl:rotate-180"/></Button>
   </div>
 </div>
}
export function Grid<T>({items,headers,render,terms,placeholder,filters,empty=tr("暂无记录"),remote,onPageItems}:{ 
 items:T[],headers:string[],render:(item:T)=>ReactNode,terms?:(item:T)=>string,placeholder?:string,filters?:ReactNode,empty?:string,
 remote?:{info:RemotePage,change:(page:number,size:number)=>void},onPageItems?:(items:T[])=>void}){
 const [page,move]=useState(1)
 const [search,setSearch]=useState("")
 const filtered=terms&&search?items.filter(item=>terms(item).toLowerCase().includes(search.trim().toLowerCase())):items
 const info=remote?{...remote.info,rows:items}:paginate(filtered,page,25)
 useEffect(()=>onPageItems?.(info.rows),[info.rows,onPageItems])
 return <>
  {(terms||filters)&&<div className="ops-filter">
    {terms&&<label className="ops-search"><Search size={15}/><Input aria-label={placeholder??tr("搜索记录")} placeholder={placeholder??tr("搜索记录")} type="search" value={search} onChange={e=>{setSearch(e.target.value);move(1)}}/></label>}
    {filters}{!remote&&<span>{tr("共")} {filtered.length.toLocaleString(document.documentElement.lang)} {tr("条")}</span>}
  </div>}
  {remote&&<RemotePager {...remote}/>}
  {info.total?<div className="ops-scroll" tabIndex={0}><table><thead><tr>{headers.map(label=><th key={label}>{label}</th>)}</tr></thead>
   <tbody>{info.rows.map(render)}</tbody></table></div>:<div className="ops-empty">{empty}</div>}
  {remote?info.pages>1&&<RemotePager {...remote}/>:info.pages>1&&<footer className="ops-pager">
   <Button variant="outline" size="icon" disabled={info.page===1} aria-label={tr("上一页")} onClick={()=>move(info.page-1)}><ChevronLeft/></Button>
   <span>{tr("第")} {info.page} / {info.pages} {tr("页")}</span>
   <Button variant="outline" size="icon" disabled={info.page===info.pages} aria-label={tr("下一页")} onClick={()=>move(info.page+1)}><ChevronRight/></Button>
  </footer>}
 </>
}
export function EditActions({text,onCancel}:{text:string,onCancel?:()=>void}){
 const {busy}=useOps()
 return <div className="ops-foot">{onCancel&&<Button type="button" variant="outline" onClick={onCancel}>{tr("取消")}</Button>}
   <Button disabled={busy} type="submit">{busy?tr("正在保存…"):text}</Button></div>
}
export function Flag({on,children}:{on:boolean,children:ReactNode}){
 return <span className={"ops-flag"+(on?" on":"")}>{children}</span>
}
export const toggleItem=(values:string[],key:string)=>values.includes(key)?values.filter(id=>id!==key):[...values,key]
