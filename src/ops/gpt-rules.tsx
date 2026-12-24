import {useEffect,useState} from "react"
import {Plus,Trash2} from "lucide-react"
import {get,messageFor} from "../api"
import type {GptFingerprintRules} from "../gpt-fingerprint"
import {tr} from "../i18n"
import {Button} from "../ui/button"
import {Checkbox} from "../ui/checkbox"
import {NativeSelect} from "../ui/native-select"
import {Block,Flag,useOps} from "./context"

type RulesResponse=GptFingerprintRules&{models:{id:string,label:string}[]}
type Pair=GptFingerprintRules["pairs"][number]
const maxPairs=128

const pairKey=(a:string,b:string)=>JSON.stringify(a<b?[a,b]:[b,a])

export function GptRules(){
 const {busy,save}=useOps()
 const [saved,setSaved]=useState<RulesResponse>()
 const [edits,setEdits]=useState<GptFingerprintRules>()
 const [error,setError]=useState("")
 const [attempt,retry]=useState(0)
 const [failed,setFailed]=useState(false)
 useEffect(()=>{
   const controller=new AbortController()
   get<RulesResponse>("ops/fingerprints/gpt-rules",controller.signal).then(result=>{
     if(!controller.signal.aborted)setSaved(result)
   }).catch(reason=>{if(!controller.signal.aborted)setError(messageFor(reason))})
   return ()=>controller.abort()
 },[attempt])
 if(!saved)return <Block title={tr("GPT 指纹规则")}>
   <div className="ops-empty grid justify-items-center gap-3 text-ops-body" role={error?"alert":"status"}>
     {error?<>{error}<Button type="button" variant="outline" onClick={()=>{setError("");retry(n=>n+1)}}>{tr("重试")}</Button></>:tr("正在加载…")}
   </div>
 </Block>

 const {revision,pairs,waiveAbove90}=edits??saved
 const names=new Map(saved.models.map(model=>[model.id,model.label||model.id]))
 const changed=waiveAbove90!==saved.waiveAbove90||JSON.stringify(pairs)!==JSON.stringify(saved.pairs)
 const counts=new Map<string,number>()
 for(const [a,b] of pairs){
   const key=pairKey(a,b)
   counts.set(key,(counts.get(key)??0)+1)
 }
 const invalid=counts.size!==pairs.length||pairs.some(([a,b])=>!names.has(a)||!names.has(b)||a===b)
 const update=(next:Pair[])=>setEdits({revision,pairs:next,waiveAbove90})
 const canSave=changed&&!invalid&&!busy
 return <form className="ops-form min-w-0" data-ops-dirty={changed} onSubmit={async event=>{
   event.preventDefault()
   if(!canSave)return
   setFailed(false)
   const result=await save<RulesResponse>("fingerprints/gpt-rules",{revision,pairs,waiveAbove90},tr("已保存 GPT 指纹规则"))
   if(!result){setFailed(true);return}
   setSaved(result)
   setEdits(undefined)
 }}>
   <Block title={tr("GPT 指纹规则")} help={tr("两条规则独立生效，仅适用于已通过身份核对的完整 GPT 具体型号检测。所测型号须排名第一且权重至少为 60%，样本达标，证据无冲突。")}>
     <div className="grid gap-2.5 px-(--work-pad) py-4 text-ops-body">
       <label className="flex w-fit cursor-pointer items-start gap-2.5 font-medium">
         <Checkbox checked={waiveAbove90} disabled={busy} className="mt-0.5" onCheckedChange={value=>setEdits({revision,pairs,waiveAbove90:value})}/>
         {tr("所测型号自身权重高于 90% 时免扣指纹分")}
       </label>
     </div>
   </Block>
   <Block title={tr("相近型号配对")} hint={tr("前两名须与一组配对完全一致，包含所测型号，且合计权重至少为 90%，才可免扣指纹分。")}
     help={tr("从当前参考库选择两个不同的 GPT 型号，顺序不限。移除所有配对即可关闭此规则。")}
     action={<div className="flex items-center gap-3 text-ops-body text-ops-muted">
       {!pairs.length&&<Flag on={false}>{tr("未启用")}</Flag>}
       <bdi dir="ltr" className="tabular-nums">{pairs.length} / {maxPairs}</bdi>
     </div>}>
     {pairs.map(([a,b],row)=>{
       const unavailable=!!(a&&!names.has(a)||b&&!names.has(b))
       const repeated=(counts.get(pairKey(a,b))??0)>1
       return <fieldset key={row} className="grid min-w-0 gap-3 border-b border-ops-divider px-(--work-pad) py-4 text-ops-body @min-[640px]/admin:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto]">
         <legend className="sr-only">{tr("相近型号配对")} {row+1}</legend>
         {[a,b].map((id,col)=>{
           const other=col===0?b:a
           const missing=!!id&&!names.has(id)
           return <label key={col} className="grid min-w-0 content-start gap-1.5">
             <span className="font-medium">{tr("参考型号")} {col+1}</span>
             <NativeSelect className="w-full min-w-0" title={id||undefined} value={id} disabled={busy} aria-invalid={missing||repeated||!!id&&id===other}
               onChange={event=>{
                 const next=pairs.slice()
                 const value=event.target.value
                 next[row]=col===0?[value,b]:[a,value]
                 update(next)
               }}>
               <option value="">{tr("请选择具体型号")}</option>
               {missing&&<option value={id} disabled>{tr("不可用")} · {id}</option>}
               {saved.models.map(model=><option key={model.id} value={model.id} disabled={model.id===other||!!other&&id!==model.id&&counts.has(pairKey(model.id,other))}>
                 {model.label&&model.label!==model.id?model.label+" · "+model.id:model.id}
               </option>)}
             </NativeSelect>
           </label>
         })}
         <Button type="button" variant="ghost" className="h-auto min-h-8 max-w-full self-start justify-self-end whitespace-normal text-ops-muted @min-[640px]/admin:mt-[26px]"
           aria-label={tr("移除")+" · "+(names.get(a)||a)+" / "+(names.get(b)||b)+" · "+(row+1)} disabled={busy} onClick={()=>update(pairs.filter((_,i)=>i!==row))}>
           <Trash2/>{tr("移除")}
         </Button>
         {(unavailable||repeated||a&&a===b)&&<p role="alert" className="col-span-full text-destructive">{repeated?tr("相近型号组合不能重复。"):tr("请选择当前参考库中的两个不同 GPT 型号。")}</p>}
       </fieldset>
     })}
     <div className="flex flex-wrap items-center gap-3 px-(--work-pad) py-3.5">
       <Button type="button" variant="outline" className="h-auto min-h-8 max-w-full whitespace-normal" disabled={busy||invalid||pairs.length>=maxPairs||names.size<2||pairs.length>=names.size*(names.size-1)/2} onClick={()=>update([...pairs,["",""]])}>
         <Plus/>{tr("添加配对")}
       </Button>
       {names.size<2&&<p className="text-ops-body text-ops-muted">{tr("当前参考库中可用的 GPT 型号不足两个。")}</p>}
     </div>
   </Block>
   <div className="ops-foot">
     <p className="me-auto max-w-[86ch] text-ops-body leading-relaxed text-ops-muted">{tr("仅免除指纹项扣分，保留原始权重。未通过或证据不足的结论不变。保存后，新规则也适用于可复核的历史报告。")}</p>
     {changed&&<Flag on={false}>{tr("待保存")}</Flag>}
     <Button type="submit" disabled={!canSave}>{busy?tr("正在保存…"):tr("保存设置")}</Button>
   </div>
   {failed&&changed&&<p className="text-ops-body text-destructive" role="alert">{tr("修改尚未保存。若其他人已更新规则，请刷新后重新编辑。")}</p>}
 </form>
}
