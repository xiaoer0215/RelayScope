import {useState} from "react"
import {ArrowUpRight,Database,Layers3,MessagesSquare,Hash,Box} from "lucide-react"
import {language,localizedBankLabel,tr} from "./i18n"
import {models} from "./data"
import {inferBrand} from "./endpoint"
import {paginate} from "./catalog"
import {referenceName,type ReferenceLibrary} from "./fingerprint-types"
import {Link,useApp} from "./state"
import {Pager} from "./pagination"
import {SearchBox} from "./pages"
import {NativeSelect} from "./ui/native-select"
import {NoResults} from "./shared"
import {ModelIcon} from "./visuals"

const count=(value:number|undefined)=>value?.toLocaleString(language)??"—"
const searchTerm=(text:string)=>text.toLowerCase().replace(/[\s./_-]+/g,"")

export function SampleLibrary({library}:{library:ReferenceLibrary}){
  const {r,patch}=useApp()
  const [family,setFamily]=useState("")
  const [order,setOrder]=useState("name")
  const refs=library.references
  const families=Array.from(new Map(refs.map(ref=>[ref.family,ref.familyName]))).sort((a,b)=>a[1].localeCompare(b[1]))
  const samples=refs.every(ref=>ref.samples!==undefined)?refs.reduce((sum,ref)=>sum+ref.samples!,0):undefined
  const numbers=refs.reduce((sum,ref)=>sum+ref.numbers,0)
  const query=searchTerm(r.q)
  const matches=refs.filter(ref=>(!family||ref.family===family)&&
    [ref.id,ref.label,ref.familyName,ref.family].some(text=>searchTerm(text).includes(query)))
  matches.sort((a,b)=>(order==="samples"?(b.samples??-1)-(a.samples??-1):order==="numbers"?b.numbers-a.numbers:0)
    ||a.familyName.localeCompare(b.familyName)||a.label.localeCompare(b.label,"en",{numeric:true}))
  const info=paginate(matches,r.num,r.size)
  const maxSamples=Math.max(1,...refs.map(ref=>ref.samples??0))
  const byAlias=new Map(models.map(model=>[referenceName(model.alias),model]))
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
      <div><dt><Layers3/>{tr("模型家族")}</dt><dd>{count(families.length)}</dd></div>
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
          {families.map(([id,label])=><option key={id} value={id}>{label}</option>)}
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
          const brand=byAlias.get(referenceName(ref.id))?.brand??inferBrand(ref.id)
          return <tr key={ref.id}>
            <th scope="row"><div>{brand!=="other"?<ModelIcon model={{brand}} size={18}/>:<Box size={17}/>}
              {r.bank?<Link to={"verify?tab=manual&q="+encodeURIComponent(ref.id)} className="read-link"><bdi>{ref.label}</bdi><ArrowUpRight size={13}/></Link>:<span dir="ltr">{ref.label}{ref.id!==ref.label&&<small>{ref.id}</small>}</span>}</div></th>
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
