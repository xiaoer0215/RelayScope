import {useState} from "react"
import type {Model} from "../data"
import {newTabProps,tr} from "../i18n"
import {Block,EditActions,useOps} from "./context"
import {Input} from "../ui/input"
import {NativeSelect} from "../ui/native-select"
import {priceSource} from "../commerce-ui"

export function PriceEditor({item,close,official=false}:{item:Model,close:()=>void,official?:boolean}){
  const {save,busy}=useOps()
  const [mode,setMode]=useState(official?"official":"manual")
  const current=mode==="official"||mode==="restoreOfficial"?item.officialPrice:item.price
  return <form className="ops-form" onSubmit={async e=>{
    e.preventDefault()
    const fields=new FormData(e.currentTarget)
    const rates={input:Number(fields.get("input")),output:Number(fields.get("output"))}
    const releasedOn=fields.get("releasedOn")||null
    const patch=mode==="date"?{}:mode==="official"?{officialPrice:{...rates,sourceUrl:fields.get("sourceUrl")}}:
      mode==="restoreOfficial"?{officialPrice:null}:mode==="reset"?{reset:true}:mode==="hide"?{price:null}:{price:rates}
    if(await save("model-price",{model:item.id,revision:item.priceRevision??0,...patch,...(mode==="date"||releasedOn!==(item.releasedOn??null)?{releasedOn}:{})},tr("已更新模型价格")))close()
  }}>
    <Block title={item.name+" · "+tr(official?"官方价格":"模型价格")} hint={tr("价格单位为美元 / 百万 Token。基价用于估算分组价格，官方价格用于计算折扣。")}>
      <div className="form-grid min-w-0 [&_small]:font-normal [&_small]:text-(--soft)">
        <label>{tr("价格设置")}<NativeSelect value={mode} onChange={e=>setMode(e.currentTarget.value)}>
          <option value="manual">{tr("手动设置")}</option><option value="reset">{tr("恢复内置价格")}</option>
          <option value="official">{tr("更新官方报价")}</option>
          <option value="restoreOfficial">{tr("恢复内置官方报价")}</option>
          <option value="date">{tr("仅更新发布日期")}</option>
          <option value="hide">{tr("暂停展示")}</option>
        </NativeSelect></label>
        <div className="ops-help flex-wrap min-w-0 wrap-anywhere">
          {current?priceSource(current)+" · "+current.asOf:tr("未配置")}
          {current?.sourceUrl&&<a className="read-link" {...newTabProps()} href={current.sourceUrl}>{tr("厂商公开报价链接")}</a>}
        </div>
        {(mode==="manual"||mode==="official")&&(["input","output"] as const).map(k=><label key={mode+k}>{tr(mode==="official"?(k==="input"?"官方输入价":"官方输出价"):(k==="input"?"输入基价":"输出基价"))}
          <Input type="number" min="0" max="1000000" step="0.000001" name={k} required defaultValue={(mode==="official"?item.officialPrice:item.price)?.[k]}/></label>)}
        {mode==="official"&&<label className="full">{tr("厂商公开报价链接")}
          <Input type="url" name="sourceUrl" maxLength={400} required defaultValue={item.officialPrice?.sourceUrl} pattern="https://[^?#@]+" dir="ltr"/>
          <small>{tr("填写无参数的 HTTPS 公开链接。官方价只用于计算折扣。")}</small></label>}
        <label>{tr("型号发布日期")}<Input name="releasedOn" type="date" defaultValue={item.releasedOn} max={new Date(Date.now()+28800000).toISOString().slice(0,10)}/>
          <small>{tr("用于型号排序，日期未知可留空。")}</small></label>
      </div>
      <EditActions text={tr("保存价格")} onCancel={busy?undefined:close}/>
    </Block>
  </form>
}
