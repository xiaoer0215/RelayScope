import {useEffect,useMemo,useState} from "react"
import {ChevronLeft,ChevronRight,CircleHelp,Search,ScanLine,Tags,X} from "lucide-react"
import {Dialog} from "@base-ui/react/dialog"
import {models,providers,ratioText,type Model,type Provider} from "./data"
import {displayFactor,priceComparison} from "./commerce"
import {PriceControls,usePrices} from "./price-view"
import {get} from "./api"
import {marketSummary,peerPrices,priceRows,newestPrices} from "./market-prices"
import {PricePair,PriceBasis} from "./commerce-ui"
import {language,tr} from "./i18n"
import {paginate,pageSteps} from "./catalog"
import {ModelIcon} from "./visuals"
import {Button} from "./ui/button"
import {Input} from "./ui/input"
import {NativeSelect} from "./ui/native-select"
import {Link} from "./state"
import {verifyLink} from "./verify"
import {useWebsitePaused} from "./web-status"
import {settings} from "./config"
import {isPageHidden} from "./page-visibility"

const percent=new Intl.NumberFormat(language,{maximumFractionDigits:2,style:"percent"})
function Difference({value}:{value?:number}){
  if(value===undefined)return <>—</>
  const amount=percent.format(Math.abs(value)/100)
  return <bdi className="price-diff" data-direction={Math.sign(value)}>{value===0?tr("同价"):value>0?tr("省 {{rate}}",{rate:amount}):tr("高 {{rate}}",{rate:amount})}</bdi>
}
export function PriceDifference({model,ratio}:{model?:Model,ratio:number|null}){
  const {view}=usePrices()
  const {input,output}=priceComparison(model,ratio,view)
  return <span className="plan-discount" title={model?.name}>
    {input===output?<Difference value={input}/>:<>
      <small>{tr("输入")} <Difference value={input}/></small>
      <small>{tr("输出")} <Difference value={output}/></small>
    </>}
  </span>
}

function PriceGuide(){
  const {view:{currency,rechargeRatio}}=usePrices()
  return <Dialog.Root>
    <Dialog.Trigger render={<Button type="button" variant="ghost" size="sm" className="price-guide-trigger"/>}>
      <CircleHelp aria-hidden="true"/>{tr("价格怎么算？")}
    </Dialog.Trigger>
    <Dialog.Portal>
      <Dialog.Backdrop className="modal-backdrop fixed inset-0 z-[200]"/>
      <Dialog.Viewport className="fixed inset-0 z-[201] grid grid-cols-1 place-items-center p-3 sm:p-6">
        <Dialog.Popup className="price-guide flex max-h-[min(90dvh,760px)] w-full max-w-xl min-w-0 flex-col overflow-hidden rounded-md border border-slate-200 bg-white shadow-xl outline-none">
          <header className="flex shrink-0 items-center justify-between gap-3 border-b border-slate-200 px-4 py-3 sm:px-5">
            <Dialog.Title className="flex min-w-0 items-center gap-2 text-base font-semibold text-slate-900">
              <CircleHelp size={18} className="text-slate-500" aria-hidden="true"/>{tr("价格怎么算？")}
            </Dialog.Title>
            <Dialog.Close render={<Button type="button" variant="ghost" size="icon" aria-label={tr("关闭")}/>}>
              <X aria-hidden="true"/>
            </Dialog.Close>
          </header>
          <div className="min-h-0 overflow-y-auto overscroll-contain px-4 py-4 text-[13px] leading-relaxed text-slate-600 [overflow-wrap:anywhere] sm:px-5"
            tabIndex={0} role="region" aria-label={tr("计价依据")}>
            <Dialog.Description>{tr("按标准文本、短上下文和未缓存输入估算。实际扣费以服务商账单为准。")}</Dialog.Description>
            <section>
              <h3>{tr("预估现价")}</h3>
              <div className="grid gap-1 rounded-md bg-slate-50 px-3 py-2 font-medium text-slate-700">
                <p>{tr(rechargeRatio===undefined?"标准价":"充值后")} · {currency} / {tr("百万 Token · 输入 / 输出")}</p>
                {rechargeRatio!==undefined&&<p>{tr("每 1 美元额度需支付 {{amount}} 元人民币",{amount:displayFactor(rechargeRatio)})}</p>}
              </div>
              <PriceBasis/>
            </section>
            <section>
              <h3>{tr("对比官方价")}</h3>
              <p>{tr("官方价只按参考汇率换算，不使用站点充值比例。缺少厂商公开报价时，不显示官方价折扣。")}</p>
            </section>
            <section>
              <h3>{tr("对比市场价")}</h3>
              <p>{tr("比较全站同一型号，每家同行只取最低分组价，不含本站。充值后仅比较已知充值比例的站点。")}</p>
              <p>{tr("Claude 只比较同档倍率，分为 0.01–0.5×、0.7–1×、1.1–1.5×、1.6–3×。其他倍率不参与市场比价。")} {tr("GPT 等其他型号不分倍率档，直接比较同一型号的报价。")}</p>
              <p>{tr("每条报价与同行中位价比较，汇总取各条价差百分比的中位数。同行家数去重，筛选后重新统计。")}</p>
              <p>{tr("报价低于至少一家同行时，计入低价条数。")}</p>
            </section>
          </div>
        </Dialog.Popup>
      </Dialog.Viewport>
    </Dialog.Portal>
  </Dialog.Root>
}

export function BrandPrices({p}:{p:Provider}){
  const paused=useWebsitePaused(p)
  const canVerify=!isPageHidden("verify",settings.branding.hiddenPages)
  const [brand,setBrand]=useState(""),[group,setGroup]=useState(""),[query,setQuery]=useState("")
  const {view}=usePrices()
  const {currency}=view
  const [page,move]=useState(1)
  const [rates,updateRates]=useState<Record<string,number>>()
  useEffect(()=>{
    const controller=new AbortController()
    get<Record<string,number>>("market-rates",controller.signal)
      .then(data=>{if(!controller.signal.aborted)updateRates(data)})
      .catch(()=>{if(!controller.signal.aborted)updateRates({})})
    return ()=>controller.abort()
  },[])
  const rows=useMemo(()=>newestPrices(priceRows(p,models)),[p])
  const compare=useMemo(()=>peerPrices(p,providers,models,rates??{},view.rechargeRatio),[p,rates,view.rechargeRatio])
  if(!rows.length)return null
  const vendors=[...new Set(rows.map(row=>row.model?.vendor).filter((name):name is string=>!!name))]
  const groups=[...new Set(rows.map(row=>row.group))]
  const needle=query.trim().toLowerCase()
  const filtered=rows.filter(row=>(!brand||row.model?.vendor===brand)&&(!group||row.group===group)&&
    (!needle||[row.name,row.model?.alias,row.model?.name,row.model?.vendor].some(s=>s?.toLowerCase().includes(needle))))
  const info=paginate(filtered,page,10)
  const summary=marketSummary(filtered.map(compare))
  return <section className="brand-prices" aria-label={tr("全品牌价格")}>
    <header><div><h3><Tags size={17}/>{tr("全品牌价格")}</h3><small>{currency} / {tr("百万 Token · 输入 / 输出")}</small></div>
      <div className="rate-tools">
        <PriceControls compact/>
        <NativeSelect aria-label={tr("筛选品牌")} value={brand} onChange={e=>{setBrand(e.target.value);move(1)}}>
          <option value="">{tr("全部品牌")}</option>{vendors.map(v=><option key={v} value={v}>{tr(v)}</option>)}
        </NativeSelect>
        <NativeSelect aria-label={tr("筛选分组")} value={group} onChange={e=>{setGroup(e.target.value);move(1)}}>
          <option value="">{tr("全部分组")}</option>{groups.map(g=><option key={g} value={g}>{g}</option>)}
        </NativeSelect>
        <label><Search size={14}/><Input type="search" aria-label={tr("搜索模型")} placeholder={tr("搜索模型")} value={query} onChange={e=>{setQuery(e.target.value);move(1)}}/></label>
      </div>
    </header>
    <div className="market-overview">
      <div aria-live="polite">
        {!rates?tr("正在读取市场报价…"):!summary.compared?tr("暂时没有可比的同行报价"):<> 
          <strong>{tr("{{offers}} 条报价低于 {{sites}} 家同行",{offers:summary.lower,sites:summary.peers})}</strong>
          {summary.saving!==undefined&&<span>{tr("对比市场中位价")} <Difference value={summary.saving}/></span>}
          <small>{tr("共 {{count}} 条可比报价",{count:summary.compared})}</small>
        </>}
      </div>
      <div className="market-actions">
        <PriceGuide/>
        <Link newTab className="read-link" to="positions">{tr("展示口径")}<ChevronRight size={14}/></Link>
      </div>
    </div>
    <div className="rate-table" tabIndex={0} role="region" aria-label={tr("分组价格对比")}>
      <table>
        <thead><tr>{["模型","分组倍率","官方价","预估现价","对比官方价","对比市场价","模型验真"].map(label=><th key={label} scope="col">{tr(label)}</th>)}</tr></thead>
        <tbody>{info.rows.map(row=>{
          const {name,model,group,groupId,ratio}=row,market=compare(row)
          const price=model?.price,official=model?.officialPrice
          const {actual,official:convertedOfficial,base:convertedBase}=priceComparison(model,ratio,view)
          return <tr key={(groupId??group)+"\0"+(model?.id??name)}>
            <th scope="row"><span>{model&&<ModelIcon model={model} size={18}/>}<bdi>{name}</bdi></span></th>
            <td data-label={tr("分组倍率")}><span className="rate-group" title={group}><bdi>{group}</bdi><small>{tr(ratioText(ratio))}</small></span></td>
            <td data-label={tr("官方价")}><PricePair amount={convertedOfficial} currency={currency}/></td>
            <td data-label={tr("预估现价")}><strong><PricePair amount={actual} currency={currency}/></strong>
              {price&&!official&&<small>{tr("基价")} <PricePair amount={convertedBase} currency={currency}/></small>}</td>
            <td data-label={tr("对比官方价")}><PriceDifference model={model} ratio={ratio}/></td>
            <td data-label={tr("对比市场价")} title={market?tr("同型号可比同行 {{count}} 家",{count:market.peers}):undefined}><Difference value={market?.saving}/></td>
            <td>{!model||!groupId||!canVerify||paused===null?"—":paused?
              <button type="button" disabled className="inline-flex cursor-not-allowed items-center gap-1 text-[var(--soft)]" title={tr("官网连续异常，暂不可验真")}><ScanLine size={14}/>{tr("暂停")}</button>:
              <Link className="read-link" to={verifyLink(p.id,groupId,model.id)}><ScanLine size={14}/>{tr("验真")}</Link>}</td>
          </tr>
        })}</tbody>
      </table>
    </div>
    {!info.total&&<p className="listing-empty">{tr("没有匹配的分组或型号")}</p>}
    <footer>
      <span role="status">{tr("共 {{count}} 条价格",{count:info.total})}</span>
      {info.pages>1&&<nav aria-label={tr("价格翻页")}>
        <Button size="icon" variant="outline" disabled={info.page===1} aria-label={tr("上一页")} onClick={()=>move(info.page-1)}><ChevronLeft/></Button>
        {pageSteps(info.page,info.pages).map((n,i)=>n?<button type="button" key={n} aria-current={n===info.page?"page":undefined} onClick={()=>move(n)}>{n}</button>:<span key={"gap"+i}>…</span>)}
        <Button size="icon" variant="outline" disabled={info.page===info.pages} aria-label={tr("下一页")} onClick={()=>move(info.page+1)}><ChevronRight/></Button>
      </nav>}
    </footer>
    <p>{tr("折扣按当前计价方式与厂商官方价比较，切换币种不会改变折扣。实际扣费以服务商账单为准。")}</p>
  </section>
}
