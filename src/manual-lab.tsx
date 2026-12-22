import {tr,language} from "./i18n"
import {useEffect,useRef,useState} from "react"
import {ArrowLeft,ArrowRight,CheckCircle2,ClipboardCheck,FolderLock,LoaderCircle,RotateCw,TriangleAlert} from "lucide-react"
import {CopyButton} from "./shared"
import {Button} from "./ui/button"
import {NativeSelect} from "./ui/native-select"
import {languages,type Language} from "./public-paths"
import instructions from "./iq-prompts.json"

declare const IQ_WORKER_VERSION:string
type Item={id:string,title:string,max:number,prompt:string}
type Result={score:number,grades:{max:number,earned:number,half:boolean,answer:string}[]}

function localizedPrompt(prompt:string,locale:Language){
  if(locale==="zh-CN")return prompt
  const code=locale==="en-CA"?"en":locale==="fr-CA"?"fr":locale
  const blocks=prompt.split("\n").slice(1,-1).join("\n")
  return instructions[code]+"\n"+blocks
}
export function ManualLab(){
  const [revision,refresh]=useState(0)
  const [questions,setQuestions]=useState<Item[]>([])
  const [answers,write]=useState<string[]>([])
  const [result,display]=useState<Result>()
  const [locale,setLocale]=useState<Language>(language)
  const [current,choose]=useState(0)
  const [busy,pending]=useState(false)
  const [failed,fail]=useState(false)
  const [confirm,ask]=useState(false)
  const worker=useRef<Worker|null>(null)
  const completed=answers.filter(s=>s.trim()).length
  const selected=questions[current]
  useEffect(()=>{
    let engine:Worker
    const error=()=>{fail(true);pending(false)}
    try{engine=new Worker("/assets/iq-worker.js?v="+IQ_WORKER_VERSION)}
    catch{error();return}
    worker.current=engine
    engine.onerror=engine.onmessageerror=error
    engine.onmessage=({data})=>{
      if(worker.current!==engine)return
      if(data.questions){setQuestions(data.questions);write(data.questions.map(()=>""));return}
      if(!data.result){error();return}
      display(data.result)
      pending(false)
    }
    return ()=>{worker.current=null;engine.terminate()}
  },[revision])
  function reset(){
    fail(false);display(undefined);choose(0);setQuestions([]);write([]);ask(false);refresh(value=>value+1)
  }
  if(failed)return <div className="manual-intro" role="alert"><Button variant="outline" onClick={reset}><RotateCw/>{tr("检测器加载失败，点击重试")}</Button></div>
  if(!selected)return <div className="manual-intro" role="status"><span><LoaderCircle className="animate-spin" size={16}/>{tr("正在加载本地检测器…")}</span></div>
  return <section className="manual-lab iq-lab">
    <div className="manual-intro"><div><h2>{tr("掺水 · 动态九题")}</h2><p>{tr("每题新建一个对话，粘贴完整回复。全部答完后按题目分值计算能力分。")}</p></div>
      <span><FolderLock size={15}/>{tr("本机计算，回复不上传")}</span>
    </div>
    <div className="iq-navigation">
      <div role="group" aria-label={tr("选择题目")}>{questions.map(({id,title},i)=>
        <Button key={id} type="button" variant="outline" aria-label={id+" "+tr(title)} aria-pressed={i===current} data-answered={!!answers[i]?.trim()}
          onClick={()=>{choose(i);ask(false)}}>{id}</Button>)}</div>
      <span aria-live="polite">{tr("已填写 {{count}} / {{total}} 题",{count:completed,total:questions.length})}</span>
    </div>
    <div className="test-wrap">
      <section className="manual-sheet">
        <header><h3><span>{current+1}</span>{tr(selected.title)} <small>{tr("{{count}} 分",{count:selected.max})}</small></h3>
          <NativeSelect value={locale} aria-label={tr("提示词语言")} onChange={event=>setLocale(event.target.value as Language)}>
            {Object.entries(languages).map(([code,label])=><option key={code} value={code}>{label}</option>)}
          </NativeSelect>
        </header>
        <pre key={selected.id} lang={locale} dir="auto" tabIndex={0}>{localizedPrompt(selected.prompt,locale)}</pre>
        <footer><CopyButton text={localizedPrompt(selected.prompt,locale)} label={tr("复制题目")}/></footer>
      </section>
      <section className="manual-sheet">
        <header><h3>{tr(result?"能力测试明细":"模型回答")}</h3>
          {result&&<Button variant="ghost" onClick={()=>display(undefined)}>{tr("修改回答")}</Button>}</header>
        {result?<div role="status" className="manual-score">
          <div><strong>{result.score}</strong> / 100 <b>{tr("能力分")}</b></div>
          {result.grades.map((g,i)=>{
            const ok=!g.half&&g.earned===g.max
            return <div key={questions[i].id} className={ok?"hit":"miss"}>
              {ok?<CheckCircle2 size={16}/>:<TriangleAlert size={16}/>}<button onClick={()=>choose(i)}>{tr(questions[i].title)}</button>
              <small>{!ok&&tr("标准答案 ")+g.answer+" · "}{g.earned} / {g.max}</small>
            </div>
          })}
          <p>{tr("按掺水规则，半分只在明细展示，不计入能力分。能力分不参与型号判定。")}</p>
        </div>:<form onSubmit={event=>{
          event.preventDefault()
          if(!worker.current||busy||completed!==questions.length)return
          pending(true);worker.current.postMessage({answers})
        }}>
          <textarea key={selected.id} aria-label={tr("模型回答")} autoComplete="off" spellCheck={false} dir="auto" rows={8} disabled={busy}
            maxLength={32000} placeholder={tr("粘贴模型的完整答案。请勿填写 API Key 或其他隐私内容。")} value={answers[current]??""}
            onChange={event=>{write(answers.with(current,event.currentTarget.value));ask(false)}}/>
          <footer><Button type="button" variant="ghost" disabled={!current} onClick={()=>choose(current-1)}><ArrowLeft/>{tr("上一题")}</Button>
            {completed<questions.length?<Button type="button" onClick={()=>choose(current+1<questions.length?current+1:answers.findIndex(s=>!s.trim()))}>{tr("下一题")}<ArrowRight/></Button>:
              <Button type="submit" disabled={busy}>{busy?<LoaderCircle className="animate-spin"/>:<ClipboardCheck/>}{tr("本机评分")}</Button>}</footer>
        </form>}
      </section>
    </div>
    <div className="iq-reset">{confirm?<><span>{tr("换题会清空本组回答。")}</span><Button variant="ghost" onClick={()=>ask(false)}>{tr("取消")}</Button>
      <Button variant="outline" onClick={reset}>{tr("确认换题")}</Button></>:<Button variant="ghost" disabled={busy} onClick={()=>completed?ask(true):reset()}><RotateCw/>{tr("换一组")}</Button>}</div>
  </section>
}
