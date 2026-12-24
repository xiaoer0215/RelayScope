import {useRef,useState} from "react"
import {Download,FileInput} from "lucide-react"
import {baselineLimit,baselineTemplate,previewBaseline,type BaselinePreview} from "../baseline"
import {tr} from "../i18n"
import {Button} from "../ui/button"
import type {Suite} from "../verification"

type Props={alias:string,aliases?:string[],apply:(draft:Pick<Suite,"comparison"|"baseline">)=>void}

export function BaselineImport({alias,aliases,apply}:Props){
  const input=useRef<HTMLInputElement>(null)
  const [reading,setReading]=useState(false)
  const [preview,show]=useState<BaselinePreview>()
  const [error,fail]=useState("")
  function download(){
    const blob=new Blob([JSON.stringify(baselineTemplate(alias),null,2)],{type:"application/json"})
    const url=URL.createObjectURL(blob)
    const a=document.createElement("a")
    a.href=url
    a.target="_blank"
    a.rel="noopener noreferrer"
    a.download=alias+"-baseline.json"
    a.click()
    window.setTimeout(()=>URL.revokeObjectURL(url),1000)
  }
  async function read(file:File){
    fail("")
    show(undefined)
    setReading(true)
    try{
      const result=file.size>baselineLimit?"invalid":previewBaseline(await file.text(),alias,aliases)
      if(result==="model")fail(tr("请核对目标型号，并选用不同的对照型号。"))
      else if(result==="invalid")fail(tr("请按模板填写批次、型号和 6–16 道不同题目，每个型号每题填写 3–20 个 A–D 答案。"))
      else show(result)
    }catch{fail(tr("读取失败"))}
    finally{setReading(false)}
  }
  return <div className="baseline-import min-w-0">
    <div className="baseline-controls [&>button]:max-w-full">
      <Button type="button" variant="outline" onClick={download}><Download/>{tr("下载 JSON 模板")}</Button>
      <input type="file" hidden ref={input} accept=".json,application/json" onChange={event=>{
        const file=event.target.files?.[0]
        event.target.value=""
        if(file)void read(file)
      }}/>
      <Button type="button" variant="outline" disabled={reading} onClick={()=>input.current?.click()}><FileInput/>{tr("导入实测答案")}</Button>
    </div>
    <p className="ops-help">{tr("在本机筛选两组实测答案。只保留双方各自一致率达到 80% 且答案不同的题目。")}</p>
    {error&&<p className="ops-error" role="alert">{error}</p>}
    {preview&&<div className="baseline-preview min-w-0 [&>bdi]:min-w-0 [&>p]:min-w-0" role="status">
      <bdi>{preview.baseline}</bdi>
      <p>{tr("有效 {{valid}} 题，答案相同 {{same}} 题，结果不稳定 {{unstable}} 题。",{valid:preview.comparison.length,same:preview.same,unstable:preview.unstable})}</p>
      <Button type="button" variant="outline" disabled={preview.comparison.length<6} onClick={()=>{
        apply({baseline:preview.baseline,comparison:preview.comparison})
        show(undefined)
      }}>{tr("替换草稿中的对照题")}</Button>
    </div>}
  </div>
}
