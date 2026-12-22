import {useState} from "react"
import {ChevronDown,TextSearch} from "lucide-react"
import {behaviorPrompts,compareBehavior,type BehaviorEvidence} from "./chanshui-behavior"
import {tr} from "./i18n"
import {CopyButton} from "./shared"
import {Button} from "./ui/button"

export function BehaviorReport({value}:{value:BehaviorEvidence}){
  return <section className="lab-block behavior-report">
    <header><div><h2><TextSearch size={18}/>{tr("行为比对")}</h2>
      <p>{tr("比较回答措辞、格式和数字偏好，仅供观察，不参与型号判定或渠道评分。")}</p></div>
      <span>{tr("有效回复")} <bdi>{value.answered} / {behaviorPrompts.length}</bdi></span>
    </header>
    {value.candidates.length>0?<div className="behavior-results">
      <div><b>{tr("写作风格相近的型号")}</b><span>{tr("行为相似度")}</span></div>
      {value.candidates.map(candidate=><div key={candidate.id}>
        <bdi dir="ltr">{candidate.label}</bdi>
        <strong dir="ltr">{(candidate.similarity*100).toFixed(2)}%</strong>
      </div>)}
    </div>:<p className="lab-help">{tr("有效回复不足 3 条，未生成行为比对结果。")}</p>}
    <footer>{tr("{{count}} 个参考型号",{count:value.modelCount})} · <bdi>Chanshui {value.sourceCommit.slice(0,8)}</bdi></footer>
  </section>
}

export function ManualBehavior({family}:{family?:string}){
  const [replies,setReplies]=useState(()=>behaviorPrompts.map(()=>""))
  const [result,setResult]=useState<BehaviorEvidence>()
  return <details className="manual-behavior">
    <summary><TextSearch size={16}/>{tr("补充行为比对")}<ChevronDown size={16}/></summary>
    <p>{tr("为了匹配行为库，请使用以下三条中文原文，分别在新对话中提问。回复只在本机计算。")}</p>
    <div className="behavior-questions">{behaviorPrompts.map((prompt,i)=><div key={prompt}>
      <div><label htmlFor={"behavior-"+i}>{tr("样本 {{index}}",{index:i+1})}</label><CopyButton compact label={tr("复制提示词")} text={prompt}/></div>
      <p lang="zh-CN" dir="auto">{prompt}</p>
      <textarea id={"behavior-"+i} dir="auto" maxLength={16000} autoComplete="off" spellCheck={false} rows={4} value={replies[i]}
        placeholder={tr("将模型对这条提示词的完整回复粘贴到这里")}
        onChange={event=>{setReplies(replies.with(i,event.target.value));setResult(undefined)}}/>
    </div>)}</div>
    <Button type="button" disabled={!replies.every(reply=>reply.trim())}
      onClick={()=>setResult(compareBehavior(replies,family))}>{tr("比对行为")}</Button>
    <div aria-live="polite">{result&&<BehaviorReport value={result}/>}</div>
  </details>
}
