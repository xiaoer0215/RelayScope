import {Fragment,useState} from "react"
import {ArrowUpRight,ChevronDown,Database,Layers3,MessagesSquare,Hash,Box} from "lucide-react"
import {language,localizedBankLabel,tr} from "./i18n"
import {models} from "./data"
import {inferBrand,type PublicPlan} from "./endpoint"
import {paginate} from "./catalog"
import {referenceDisplayName,referenceMatches,referenceName,type ReferenceLibrary} from "./fingerprint-types"
import {claudeHiReference,type ClaudeUsageReference} from "./chanshui-claude"
import {referenceFamily} from "./chanshui-family"
import {Link,useApp} from "./state"
import {Pager} from "./pagination"
import {SearchBox} from "./pages"
import {NativeSelect} from "./ui/native-select"
import {NoResults} from "./shared"
import {ModelIcon} from "./visuals"

const count=(value:number|undefined)=>value?.toLocaleString(language)??"—"
const searchTerm=(text:string)=>text.toLowerCase().replace(/[\s./_-]+/g,"")
type Reference=ReferenceLibrary["references"][number]
type CoverageRow=Reference|(Omit<Reference,"numbers"|"samples">&{
  control:ClaudeUsageReference,modelId:string,numbers?:never,samples?:never
})

function matchesSearch(ref:CoverageRow,query:string){
  const names=[ref.id,ref.label,ref.familyName,ref.family,...ref.aliases??[]]
  return names.some(name=>{
    const term=searchTerm(name)
    return term.includes(query)||term.replace(/^claude(?:opus|sonnet|haiku|fable)/,"claude").includes(query)
  })
}

export function SampleLibrary({library,plans}:{library:ReferenceLibrary,plans:PublicPlan[]}){
  const {r,patch}=useApp()
  const [family,setFamily]=useState("")
  const [order,setOrder]=useState("name")
  const [expanded,setExpanded]=useState("")
  const refs=library.references.map(ref=>({...ref,label:referenceDisplayName(ref,models)}))
  const families=new Map(refs.map(ref=>[ref.family,ref.familyName]))
  const samples=refs.every(ref=>ref.samples!==undefined)?refs.reduce((sum,ref)=>sum+ref.samples!,0):undefined
  const numbers=refs.reduce((sum,ref)=>sum+ref.numbers,0)
  const byAlias=new Map(models.map(model=>[referenceName(model.alias),model]))
  const related=refs.filter(ref=>referenceFamily(ref.family)==="claude")
  // Keep protocol-only entries out of numeric totals and let a real bank
  // reference, including one registered under an alias, take precedence.
  const rows:CoverageRow[]=[...refs]
  for(const plan of plans){
    const control=plan.usageReference
    if(!plan.enabled||!control||refs.some(ref=>referenceMatches(ref,[plan.alias,...plan.aliases]))||r.bank&&!related.length)continue
    rows.push({id:control.model,label:plan.name,aliases:[plan.alias,...plan.aliases],family:related[0]?.family??"claude",familyName:related[0]?.familyName??"Claude",control,modelId:plan.model})
  }
  const filters=Array.from(new Map(rows.map(ref=>[ref.family,ref.familyName]))).sort((a,b)=>a[1].localeCompare(b[1]))
  const query=searchTerm(claudeHiReference(r.q)?.model??r.q)
  const matches=rows.filter(ref=>(!family||ref.family===family)&&matchesSearch(ref,query))
  matches.sort((a,b)=>(order==="samples"?(b.samples??-1)-(a.samples??-1):order==="numbers"?(b.numbers??-1)-(a.numbers??-1):0)
    ||a.familyName.localeCompare(b.familyName)||a.label.localeCompare(b.label,"en",{numeric:true}))
  const info=paginate(matches,r.num,r.size)
  const maxSamples=Math.max(1,...refs.map(ref=>ref.samples??0))
  const source=/^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/?$/.test(library.source)?
    library.source.replace(/\/$/,"")+"/tree/"+library.sourceCommit:library.source
  return <section className="reference-library">
    <header>
      <div><h2><Database size={18}/>{tr("数值指纹样本库")}</h2>
        <p>{tr("API 验真和免令牌自测共用这份样本库。参考回答是建立指纹时收集的回复。")}</p>
      </div>
      <a href={source} target="_blank" rel="noopener noreferrer" className="read-link">
        <bdi>{localizedBankLabel(library.label)}</bdi><span><code>{library.sourceCommit.slice(0,8)}</code><ArrowUpRight size={14}/></span>
      </a>
    </header>
    <dl className="library-stats">
      <div><dt><Layers3/>{tr("模型家族")}</dt><dd>{count(families.size)}</dd></div>
      <div><dt><Box/>{tr("库内参考型号")}</dt><dd>{count(refs.length)}</dd></div>
      <div><dt><MessagesSquare/>{tr("参考回答")}</dt><dd>{count(samples)}</dd></div>
      <div><dt><Hash/>{tr("有效数值")}</dt><dd>{count(numbers)}</dd></div>
    </dl>
    <div className="lab-toolbar">
      <div className="bank-switch" role="group" aria-label={tr("样本库")}>
        <button aria-pressed={!r.bank} onClick={()=>{setFamily("");patch({bank:""})}}>{tr("API 验真")}</button>
        <button aria-pressed={!!r.bank} onClick={()=>{setFamily("");patch({bank:"manual"})}}>{tr("免令牌自测")}</button>
      </div>
      <SearchBox placeholder={tr("搜索参考型号或家族")}/>
      <div className="monitor-actions">
        <NativeSelect aria-label={tr("模型家族")} value={family} onChange={e=>{setFamily(e.target.value);patch({num:1})}}>
          <option value="">{tr("全部家族")}</option>
          {filters.map(([id,label])=><option key={id} value={id}>{label}</option>)}
        </NativeSelect>
        <NativeSelect aria-label={tr("排序")} value={order} onChange={e=>{setOrder(e.target.value);patch({num:1})}}>
          <option value="name">{tr("按名称排序")}</option>
          <option value="samples">{tr("参考回答从多到少")}</option>
          <option value="numbers">{tr("有效数值从多到少")}</option>
        </NativeSelect>
      </div>
    </div>
    {info.total?<><div className="library-table">
      <table aria-label={tr("数值指纹样本库")}>
        <thead><tr><th scope="col">{tr("型号")}</th><th scope="col">{tr("模型家族")}</th>
          <th scope="col">{tr("参考回答")}</th><th scope="col">{tr("有效数值")}</th></tr></thead>
        <tbody>{info.rows.map(ref=>{
          if("control" in ref){
            const open=expanded===ref.id&&related.length>0
            const brand=byAlias.get(referenceName(ref.id))?.brand??inferBrand(ref.id)
            return <Fragment key={ref.id}>
              <tr className="library-pending">
                <th scope="row"><div>{brand!=="other"?<ModelIcon model={{brand}} size={18}/>:<Box size={17}/>}
                  <div><Link className="library-model-link" to={"verify?"+(r.bank?"tab=manual&":"")+"probe="+encodeURIComponent(ref.modelId)}><bdi>{ref.label}</bdi></Link>
                    <small>{tr("暂无专属数值样本")}</small>
                    {!r.bank&&plans.some(plan=>plan.model===ref.modelId&&plan.claudeChecks)&&<small>{tr("Claude 5.6 专属核对")}</small>}
                    {related.length>0&&<button type="button" className="family-samples" aria-expanded={open} aria-controls={open?"samples-"+ref.id:undefined}
                      aria-label={ref.label+" · "+tr("同家族参考")} onClick={()=>setExpanded(open?"":ref.id)}>
                      {tr("同家族参考")}<ChevronDown size={14}/></button>}
                  </div>
                </div></th>
                <td><bdi>{ref.familyName}</bdi></td>
                <td>—</td><td>—</td>
              </tr>
              {open&&<tr className="library-related" id={"samples-"+ref.id}>
                <td colSpan={4}>
                  <p>{tr("仅有 {{family}} 家族的 {{count}} 个参考型号，无法确认具体版本。",{family:ref.familyName,count:related.length})}</p>
                  {!r.bank&&<p>{tr(ref.control.source==="suite"?"自定义短请求基线 · hi 输入 {{count}} Token":"掺水短请求基线 · hi 输入 {{count}} Token",{count:ref.control.tokens})} · {tr("仅用于核对短请求用量，不参与型号评分。")}</p>}
                  <ul>{related.map(item=><li key={item.id}><bdi>{item.label}</bdi>
                    <span>{tr("参考回答")} <bdi>{count(item.samples)}</bdi></span>
                    <span>{tr("有效数值")} <bdi>{count(item.numbers)}</bdi></span></li>)}</ul>
                </td>
              </tr>}
            </Fragment>
          }
          const brand=byAlias.get(referenceName(ref.id))?.brand??inferBrand(ref.id)
          const targets=plans.filter(plan=>plan.enabled&&plan.numeric?.ready&&plan.numeric.referenceIds.includes(ref.id)&&
            referenceMatches(ref,[plan.alias,...plan.aliases]))
          const name=<bdi>{ref.label}</bdi>
          return <tr key={ref.id}>
            <th scope="row"><div>{brand!=="other"?<ModelIcon model={{brand}} size={18}/>:<Box size={17}/>}
              {r.bank?<span><Link to={"verify?tab=manual&q="+encodeURIComponent(ref.id)} className="read-link">{name}<ArrowUpRight size={13}/></Link>{ref.local&&<small>{tr("自采参考")}</small>}</span>:
                <span dir="ltr">{targets.length===1?<Link className="library-model-link" to={"verify?probe="+encodeURIComponent(targets[0].model)}>{name}</Link>:name}
                  {ref.id!==ref.label&&<small>{ref.id}</small>}
                  {ref.local&&<small>{tr("自采参考")}</small>}
                  {targets.some(plan=>plan.claudeChecks)&&<small>{tr("Claude 5.6 专属核对")}</small>}</span>}</div></th>
            <td><bdi>{ref.familyName}</bdi></td>
            <td><div className="library-count">
              <span aria-hidden="true"><i style={{width:100*(ref.samples??0)/maxSamples+"%"}}/></span>
              <bdi>{count(ref.samples)}</bdi>
            </div></td>
            <td><bdi>{count(ref.numbers)}</bdi></td>
          </tr>
        })}</tbody>
      </table>
    </div><Pager info={info}/></>:<NoResults title={tr("没有符合条件的参考型号")} reset={()=>{setFamily("");patch({q:""})}}/>}
  </section>
}
