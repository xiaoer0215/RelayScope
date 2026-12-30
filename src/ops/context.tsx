import {tr} from "../i18n"
import {formatCount} from "../data"
import {Children,cloneElement,createContext,Fragment,isValidElement,useContext,useEffect,useLayoutEffect,useRef,useState,type ReactNode} from "react"
import {ChevronLeft,ChevronRight,Inbox,Search,SearchX} from "lucide-react"
import {createPortal} from "react-dom"
import {FieldHelp} from "../ui/field-help"
import {Input} from "../ui/input"
import {NativeSelect} from "../ui/native-select"
import {Button} from "../ui/button"
import {Badge} from "../ui/badge"
import {Table,TableBody,TableHeader,TableHead} from "../ui/table"
import {paginate} from "../catalog"
import type {ManagementIndex} from "../contracts"

export type Workspace={
 data:ManagementIndex,
 pageTitle:string,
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
export function Block({title,hint,help,action,children}:{title:string,hint?:string,help?:string,action?:ReactNode,children:ReactNode}){
 const current=useContext(WorkspaceContext)?.pageTitle
 const repeated=title===current
 const [heading,setHeading]=useState<HTMLElement|null>(null)
 useLayoutEffect(()=>{
   if(repeated&&help)setHeading(document.getElementById("ops-heading-help"))
 },[repeated,help])
 const note=hint||(repeated&&!heading?help:undefined)
 return <section className="ops-block">
  {repeated&&help&&heading&&createPortal(<FieldHelp label={title} text={help}/>,heading)}
  {(!repeated||note||action)&&<header className="flex items-center justify-between gap-x-5 gap-y-2.5 border-b border-ops-divider px-(--work-pad) py-4 @max-[761px]/admin:flex-wrap @max-[496px]/admin:py-3.5" data-intro={repeated||undefined}>
    {(!repeated||note)&&<div>
      {!repeated&&(help?<div className="field-help-title"><h2>{title}</h2><FieldHelp label={title} text={help}/></div>:<h2>{title}</h2>)}
      {note&&<p className="mt-1 max-w-[88ch] text-[12.5px] leading-[1.65] text-pretty text-ops-muted">{note}</p>}
    </div>}{action}
  </header>}{children}
 </section>
}
export type RemotePage={page:number,pages:number,size:number,total:number}
function GridPager({info,change}:{info:RemotePage,change:(page:number,size:number)=>void}){
 const {page,pages,size,total}=info
 const start=total?(page-1)*size+1:0
 return <nav className="ops-pager" aria-label={tr("结果分页")}>
   <span className="me-auto text-[12px] text-ops-muted tabular-nums @max-[496px]/admin:basis-full"><bdi>{tr("{{from}}–{{to}} 条，共 {{total}} 条",{from:formatCount(start),to:formatCount(Math.min(total,page*size)),total:formatCount(total)})}</bdi></span>
   <label className="inline-flex flex-wrap items-center gap-2 text-xs">{tr("每页条数")}
     <NativeSelect aria-label={tr("每页条数")} value={size} onChange={event=>change(1,Number(event.target.value))}>
       {[10,25,50,100].map(value=><option key={value} value={value}>{formatCount(value)}</option>)}
     </NativeSelect>
   </label>
   {pages>1&&<div className="flex items-center gap-2">
     <Button type="button" variant="outline" size="icon" disabled={page<=1} aria-label={tr("上一页")} onClick={()=>change(page-1,size)}><ChevronLeft className="rtl:rotate-180"/></Button>
     <span className="text-xs tabular-nums"><bdi dir="ltr">{formatCount(page)} / {formatCount(pages)}</bdi></span>
     <Button type="button" variant="outline" size="icon" disabled={page>=pages} aria-label={tr("下一页")} onClick={()=>change(page+1,size)}><ChevronRight className="rtl:rotate-180"/></Button>
   </div>}
 </nav>
}

// Rows can contain conditional fragments. The mobile label must follow the
// rendered column order, including when a permission removes a cell.
function labelledRow(row:ReactNode,headers:string[]){
 if(!isValidElement<{children:ReactNode,role?:string}>(row)||row.type!=="tr")return row
 let column=0
 const cells=(nodes:ReactNode):ReactNode=>Children.map(nodes,cell=>{
   if(!isValidElement<{children:ReactNode,"data-field"?:string,colSpan?:number,role?:string}>(cell))return cell
   if(cell.type===Fragment)return cloneElement(cell,{},cells(cell.props.children))
   if(cell.type!=="td")return cell
   const label=headers[column]
   column+=cell.props.colSpan??1
   return cloneElement(cell,{"data-field":label,role:"cell"})
 })
 return cloneElement(row,{role:"row"},cells(row.props.children))
}
export function Grid<T>({items,headers,render,terms,placeholder,filters,empty=tr("暂无记录"),remote,onPageItems}:{
 items:T[],headers:string[],render:(item:T)=>ReactNode,terms?:(item:T)=>string,placeholder?:string,filters?:ReactNode,empty?:string,
 remote?:{info:RemotePage,change:(page:number,size:number)=>void},onPageItems?:(items:T[])=>void}){
 const [page,move]=useState(1)
 const [size,resize]=useState(25)
 const [search,setSearch]=useState("")
 const query=search.trim().toLowerCase()
 const filtered=terms&&query?items.filter(item=>terms(item).toLowerCase().includes(query)):items
 const info=remote?{...remote.info,rows:items}:paginate(filtered,page,size)
 useEffect(()=>onPageItems?.(info.rows),[info.rows,onPageItems])
 const anchor=useRef<HTMLDivElement>(null)
 const change=(next:number,count:number)=>{
   if(anchor.current&&anchor.current.getBoundingClientRect().top<0)anchor.current.scrollIntoView({block:"start"})
   if(remote)remote.change(next,count)
   else {move(next);resize(count)}
 }
 const EmptyIcon=query?SearchX:Inbox
 return <>
  {(terms||filters)&&<div className="ops-filter" onChange={()=>move(1)}>
    {terms&&<label className="ops-search"><Search size={15}/><Input aria-label={placeholder??tr("搜索记录")} placeholder={placeholder??tr("搜索记录")} type="search" value={search} onChange={e=>setSearch(e.target.value)}/></label>}
    {filters}{!remote&&<span role="status">{tr("共计 {{total}} 条记录",{total:formatCount(filtered.length)})}</span>}
  </div>}
  {info.total?<div ref={anchor} className="ops-scroll ops-records @container/records scroll-mt-3.5" data-actions={headers.at(-1)===tr("操作")}>
   <Table role="table" className="min-w-0 text-ops-body whitespace-normal tabular-nums">
     <TableHeader role="rowgroup" className="[&_tr]:border-0">
       <tr role="row">{headers.map((label,i)=><TableHead className="h-auto text-start align-middle whitespace-normal" scope="col" role="columnheader" key={i}>{label}</TableHead>)}</tr>
     </TableHeader>
     <TableBody role="rowgroup">{info.rows.map(item=>labelledRow(render(item),headers))}</TableBody>
   </Table>
  </div>
   :<div className="ops-empty ops-no-results grid justify-items-center gap-2.5 text-ops-body [&>svg]:text-slate-400" role="status"><EmptyIcon size={24} aria-hidden="true"/>{empty}
     {query&&<Button type="button" size="sm" variant="outline" onClick={()=>{setSearch("");move(1)}}>{tr("清空搜索")}</Button>}
   </div>}
  {info.total>10||info.pages>1?<GridPager info={info} change={change}/>:remote&&info.total>0&&
    <div className="ops-pager"><span role="status">{tr("共计 {{total}} 条记录",{total:formatCount(info.total)})}</span></div>}
 </>
}
export function EditActions({text,onCancel,disabled}:{text:string,onCancel?:()=>void,disabled?:boolean}){
 const {busy}=useOps()
 return <div className="ops-foot ops-submit">{onCancel&&<Button type="button" variant="outline" onClick={onCancel}>{tr("取消")}</Button>}
   <Button disabled={busy||disabled} type="submit">{busy?tr("正在保存…"):text}</Button></div>
}
export function Flag({on,children}:{on:boolean,children:ReactNode}){
 return <Badge variant="secondary" className={"ops-flag h-auto max-w-full rounded border-0 px-2 py-0.5 text-[12px] leading-normal wrap-anywhere whitespace-normal "+(on?"on bg-emerald-50 text-emerald-800":"bg-slate-100 text-slate-600")}>{children}</Badge>
}
export const toggleItem=(values:string[],key:string)=>values.includes(key)?values.filter(id=>id!==key):[...values,key]
