import {ManualLab} from "./manual-lab"
import {BrainCircuit} from "lucide-react"
import {replayLabels} from "./chanshui-replay"
import {useEffect,useMemo,useRef,useState} from "react"
import {ArrowRight,Check,ChevronDown,Languages,Layers3,ScanSearch,Target,CircleCheck,CircleAlert,CircleDashed,Ellipsis,Fingerprint,Info,LoaderCircle,LockKeyhole,RotateCw,ScanLine,Trash2} from "lucide-react"
import {tr,language,localizedBankLabel} from "./i18n"
import {Link,useApp} from "./state"
import {Button} from "./ui/button"
import {Card,CardContent,CardHeader,CardTitle} from "./ui/card"
import {NativeSelect} from "./ui/native-select"
import {Popover,PopoverTrigger,PopoverContent} from "./ui/popover"
import {CopyButton} from "./shared"
import {newCard,newSet,type PromptLanguage,type SampleCard} from "./manual-prompts"
import prompts from "./manual-prompts.json"
import {classifyIdentity,familyRanking,formatWeight,manualNumbers,sampleMessages,validateSamples,type SampleCheck,type ModelRanking} from "./identity-samples"
import {ManualBehavior} from "./behavior-report"
import {useIdentityEngine} from "./use-identity-engine"
import type {IdentityIndex} from "./identity-engine"
import {referenceMatches} from "./fingerprint-types"
import {models} from "./data"

const modes=[["auto","自动识别",ScanSearch],["model","核对型号",Target],["series","核对系列",Layers3]] as const
const decisions={replay:"检测到样本回放特征",partial:"还需补充样本",aligned:"与目标型号吻合",version:"疑似版本不符",substituted:"疑似模型替换",suspicious:"需要复核",identified:"已识别候选型号",unclear:"证据不足"} as const
function Sample({card,check,update,replace}:{card:SampleCard,check:SampleCheck,update:(text:string)=>void,replace:()=>void}){
  const [expanded,toggle]=useState(false)
  const [actions,open]=useState(false)
  const title=tr("样本 {{index}}",{index:check.index+1})
  const hasInput=!!card.text.trim()
  const state=hasInput?check.issue?"error":check.warning?"warning":"ready":"empty"
  const stateText=!hasInput?tr("待填写"):check.issue||check.warning?tr(sampleMessages[(check.issue??check.warning)!]):tr("格式有效")
  const name="sample-"+check.index
  return <Card className="sample-card min-w-0" data-state={state}>
    <CardHeader className="sample-title">
      <CardTitle><h2>{title}</h2></CardTitle>
      <span role="status">{state==="ready"&&<CircleCheck size={14}/>}{state==="warning"&&<CircleAlert size={14}/>}{stateText}</span>
      <Popover open={actions} onOpenChange={open}>
        <PopoverTrigger render={<Button variant="ghost" size="icon-xs" aria-label={tr("管理样本 {{index}}",{index:check.index+1})}/>}><Ellipsis size={16}/></PopoverTrigger>
        <PopoverContent align="end" className="sample-actions">
          <Button variant="ghost" onClick={()=>{open(false);replace()}}><RotateCw/>{tr("更换提示词")}</Button>
          <Button variant="ghost" disabled={!card.text} onClick={()=>{open(false);update("")}}><Trash2/>{tr("清空回复")}</Button>
        </PopoverContent>
      </Popover>
    </CardHeader>
    <CardContent className="sample-body">
      <div className="prompt-caption">
        <span>{tr("提示词")} <small lang={card.language}>{prompts[card.language][0]}</small></span>
        <CopyButton text={card.prompt} label={tr("复制")}/>
      </div>
      <p lang={card.language} dir="auto" id={name+"-prompt"} className={expanded?"":"line-clamp-3"}>{card.prompt}</p>
      <button type="button" aria-expanded={expanded} aria-controls={name+"-prompt"} onClick={()=>toggle(!expanded)} className="expand-prompt">
        {tr(expanded?"收起":"展开")} <ChevronDown size={13}/>
      </button>
      <label htmlFor={name}>{tr("模型回复")} <span>{tr("目标 {{count}} 个数字",{count:card.requested})}</span></label>
      <textarea rows={6} id={name} autoComplete="off" spellCheck={false} inputMode="text" dir="auto" maxLength={16000}
        aria-label={title+" · "+tr("模型回复")} aria-invalid={state==="error"} aria-describedby={name+"-count"}
        placeholder={tr("将模型对这条提示词的完整回复粘贴到这里")} value={card.text} onChange={e=>update(e.currentTarget.value)}/>
      <div className="sample-count" id={name+"-count"}>
        <span>{tr("{{count}} 个数字",{count:check.numbers.length})}</span>
        {check.issue==="short"?<span>{tr("还缺 {{count}} 个",{count:check.minimum-check.numbers.length})}</span>:
          hasInput&&<button type="button" onClick={()=>update("")}>{tr("清空")}</button>}
      </div>
    </CardContent>
  </Card>
}
function ManualResult({raw,target,checks,series,index}:{raw:ModelRanking,target:string,checks:SampleCheck[],series:boolean,index:IdentityIndex}){
  const families=useMemo(()=>new Map(index.models.map(row=>[row.id,row.family])),[index])
  const familyNames=new Map(index.models.map(m=>[m.family,m.family_name]))
  const familyKeys=new Map([...familyNames.keys()].map(id=>[id,id]))
  const rank=useMemo(()=>series?familyRanking(raw,families):raw,[raw,series,families])
  const display=(id:string)=>series?familyNames.get(id)??id:id
  const ref=useRef<HTMLElement>(null)
  useEffect(()=>{ref.current?.focus({preventScroll:true});ref.current?.scrollIntoView({block:"start"})},[rank])
  const result=classifyIdentity(rank,target,series?familyKeys:families)
  if(!result)return <section className="manual-output invalid" tabIndex={-1} ref={ref} role="alert">
    <h2>{tr("未识别到可比对的模型指纹")}</h2>
    <p>{tr("数字排列与模型样本差异过大。请在新对话中重新采样，关闭代码执行和其他工具。")}</p>
  </section>
  const candidates=rank.candidates.filter(({id},i)=>i<5||target===id)
  const selected=checks.filter(check=>!check.issue)
  const progress=!result.complete
  const top=rank.candidates[0].weight??0
  const MainIcon=progress?CircleDashed:result.clear&&(!target||result.decision==="aligned")?CircleCheck:CircleAlert
  const heading=series&&result.decision==="aligned"?"与目标系列吻合":series&&result.decision==="substituted"?"疑似系列不符":
    result.decision==="unclear"?"证据不足，暂无法判定":decisions[result.decision]
  const gates=[
    {label:tr("有效样本"),value:String(rank.used),limit:"3",ok:rank.used>=3},
    {label:tr("首选权重"),value:formatWeight(top),limit:"60%",ok:top>=.6}
  ]
  return <section className="manual-output" ref={ref} tabIndex={-1} data-decision={result.decision} aria-label={tr("自测结果")}>
    <div className="manual-summary">
      <div className="manual-figure"><span>{tr(target?"指纹得分":"首选权重")}</span><strong>{target?result.score:formatWeight(top)}{target&&<small> / 100</small>}</strong></div>
      <div className="manual-answer">
        <h2><MainIcon size={19}/>{tr(heading)}</h2>
        <p>{target&&<span>{tr(series?"所测系列":"所测型号")} <bdi>{display(target)}</bdi></span>}<span>{tr(series?"最接近的系列":"最接近的型号")} <bdi>{display(rank.winner)}</bdi></span></p>
        <p>{progress?tr("已取得 {{count}} 条有效回复，补齐三条后再判断型号。",{count:rank.used}):
          result.decision==="replay"?rank.replay?.map(code=>tr(replayLabels[code])).join(" · "):
          result.decision==="suspicious"?tr("候选指向其他型号，证据尚未达到确认替换的阈值。"):
          result.decision==="unclear"?tr(target?"候选证据不足，保留指纹分，不确认型号。":"候选接近或逐条结果有分歧，建议重新采样。"):
          series?tr("系列结果合并了不同版本的权重。要确认具体版本，请切换到核对型号。"):
          !target?tr("选择服务商标注的型号，可直接核对是否相符。"):
          tr("指纹得分仅衡量本次数字样本，不能证明模型来源。")}</p>
      </div>
      <div className="manual-brief"><span>{tr("有效样本")} <bdi>{rank.used} / {checks.length}</bdi></span>
        <span>{tr("逐条命中")} <bdi>{result.votes} / {rank.used}</bdi></span>
      </div>
    </div>
    {!progress&&<div className="identity-gates" aria-label={tr("判定条件")}>
      {gates.map(({label,value,limit,ok})=><div key={label} data-ok={ok}>
        {ok?<CircleCheck size={15} aria-label={tr("已达到")}/>:<CircleAlert size={15} aria-label={tr("未达到")}/>}
        <span>{label}</span><bdi>{value}</bdi><small>{tr("最低 {{limit}}",{limit})}</small>
      </div>)}
    </div>}
    <div className="result-body">
      <section><h3>{tr(series?"候选系列":"候选型号")}</h3>
        {candidates.map(({id,weight})=><div className="model-likelihood" data-target={id===target} key={id}>
          <span><small>{String(rank.candidates.findIndex(c=>c.id===id)+1).padStart(2,"0")}</small><bdi>{display(id)}</bdi>{id===target&&<Check size={13} aria-label={tr(series?"所测系列":"所测型号")}/>}</span>
          {weight!==null&&<><div><i style={{width:100*weight+"%"}}/></div><bdi>{formatWeight(weight)}</bdi></>}
        </div>)}
      </section>
      <section><h3>{tr("逐条识别")}</h3>
        {selected.map((row,i)=><div key={row.index} className="individual-vote"><span>{tr("样本 {{index}}",{index:row.index+1})}</span>
          <bdi>{display(rank.individual[i])||tr("无法区分")}</bdi></div>)}
        <p><Info size={14}/>{tr(target?"至少 3 组有效回复。其他候选权重达到 99.9% 或检测到回放特征时，指纹项计零分。满分不证明型号。":"自动识别只显示候选权重，选定目标后可核对指纹。")}</p>
        <a href={/^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/?$/.test(index.source)?index.source.replace(/\/$/,"")+"/tree/"+rank.version:index.source} target="_blank" rel="noopener noreferrer">{index.label} · {rank.version.slice(0,8)} <ArrowRight size={13}/></a>
      </section>
    </div>
    {raw.used>=3&&(raw.candidates[0]?.weight??1)<.6&&!raw.replay?.length&&<ManualBehavior family={raw.winningFamily}/>}
  </section>
}
export function ManualIdentity(){
  const {r,patch}=useApp()
  const initialLanguage=language==="zh-TW"?"zh-TW":language.split("-")[0]
  const [locale,setLocale]=useState<PromptLanguage>(()=>Object.hasOwn(prompts,initialLanguage)?initialLanguage as PromptLanguage:"mixed")
  const [iq,showIq]=useState(false)
  const [visited,loadIq]=useState(false)
  const [cards,setCards]=useState(()=>newSet(undefined,locale))
  const [undo,save]=useState<{cards:SampleCard[],locale:PromptLanguage}>()
  const {rank,status,retry,clear,run,index}=useIdentityEngine()
  const {families,familyNames,optionGroups}=useMemo(()=>({
    families:new Map(index.models.map(row=>[row.id,row.family])),
    familyNames:new Map(index.models.map(m=>[m.family,m.family_name])),
    optionGroups:[...new Set(index.models.map(row=>row.family_name))].sort().map(name=>({
      name,options:index.models.filter(m=>m.family_name===name).sort((a,b)=>b.display_name.localeCompare(a.display_name,"en",{numeric:true}))
    }))
  }),[index])
  const checks=useMemo(()=>validateSamples(cards.map(c=>({numbers:manualNumbers(c.text),requested:c.requested})),index.minimum),[cards,index])
  const good=checks.filter(c=>!c.issue)
  const requested=r.q||models.find(m=>m.id===r.probe)?.alias||""
  const selected=index.models.find(m=>referenceMatches(m,[requested]))?.id??""
  const series=requested.startsWith("series:")
  const mode=series?"series":requested?"model":"auto"
  const family=series&&familyNames.has(requested.slice(7))?requested.slice(7):""
  const target=series?family:selected
  const missingTarget=mode!=="auto"&&!target
  function change(next:SampleCard[],recover=false,nextLocale=locale){
    save(recover&&cards.some(c=>c.text)?{cards,locale}:undefined)
    setLocale(nextLocale)
    setCards(next)
    clear()
  }
  return <section className="identity-manual">
    <div className="manual-modes" role="group" aria-label={tr("自测类型")}>
      {modes.map(([key,label,Icon])=><Button type="button" key={key} variant="outline" aria-pressed={!iq&&mode===key} onClick={()=>{
        showIq(false)
        if(mode===key)return
        patch({q:key==="auto"?"":key==="series"?"series:"+(families.get(selected)||""):"model:",probe:""})
      }}><Icon size={15}/>{tr(label)}</Button>)}
      <Button type="button" variant="outline" aria-pressed={iq} onClick={()=>{loadIq(true);showIq(true)}}><BrainCircuit size={15}/>{tr("九题能力测试")}</Button>
    </div>
    {visited&&<div hidden={!iq}><ManualLab/></div>}
    <div hidden={iq}>
    <div className="manual-toolbar">
      {mode==="model"&&<label><Fingerprint size={17}/>{tr("所测型号")}
        <NativeSelect aria-label={tr("所测型号")} value={selected} onChange={e=>patch({q:e.currentTarget.value,probe:""})}>
          <option value="" disabled>{tr("请选择具体型号")}</option>
          {optionGroups.map(({name,options})=><optgroup label={name} key={name}>{options.map(row=>
            <option key={row.id} value={row.id}>{row.display_name}</option>)}</optgroup>)}
        </NativeSelect>
      </label>}
      {series&&<label><Layers3 size={17}/>{tr("所测系列")}
        <NativeSelect aria-label={tr("所测系列")} value={family} onChange={e=>patch({q:"series:"+e.target.value,probe:""})}>
          <option value="" disabled>{tr("请选择模型系列")}</option>
          {Array.from(familyNames,([id,label])=><option value={id} key={id}>{label}</option>)}
        </NativeSelect>
      </label>}
      <label className="prompt-language"><Languages size={17}/>{tr("提示词语言")}
        <NativeSelect aria-label={tr("提示词语言")} value={locale} onChange={e=>{
          const next=e.target.value as PromptLanguage
          change(newSet(cards,next),true,next)
        }}>
          <option value="mixed">{tr("多语言混合")}</option>
          {Object.entries(prompts).map(([lang,[label]])=><option key={lang} value={lang}>{label}</option>)}
        </NativeSelect>
      </label>
      <div><span><LockKeyhole size={14}/>{tr("本机计算，回复不上传")}</span><small className="manual-engine" dir="auto">{localizedBankLabel(index.label)}</small>
        <Link className="read-link" to="verify?tab=library&bank=manual">{tr("{{count}} 个型号",{count:index.models.length})}<ArrowRight size={14}/></Link>
      </div>
    </div>
    <div className="sample-grid grid grid-cols-1 gap-4 min-[930px]:grid-cols-3">
      {cards.map((card,i)=><Sample card={card} key={card.prompt} check={checks[i]}
        update={text=>change(cards.with(i,{...card,text}))}
        replace={()=>change(cards.with(i,newCard(cards.filter((_,at)=>at!==i),card,locale)),true)}/>)}
    </div>
    <div className="identity-controls">
      <div className="sample-ready" role="status"><span className="ready-bars" aria-hidden>{checks.map((check,i)=><i key={i} data-valid={!check.issue}/>)}</span>
        <span>{tr("有效样本")} <bdi>{good.length} / {cards.length}</bdi></span>
        {status==="failed"?<button onClick={retry}>{tr("检测器加载失败，点击重试")}</button>:
          <small>{tr(status==="loading"?"正在加载本地检测器…":"一条可看候选，三条可核对型号。")}</small>}
      </div>
      <div>{undo&&<Button variant="ghost" onClick={()=>change(undo.cards,false,undo.locale)}>{tr("撤销")}</Button>}
        {good.length>=3&&cards.length<10&&<Button variant="outline" onClick={()=>change([...cards,newCard(cards,undefined,locale)])}>{tr("增加样本")}</Button>}
        <Button variant="outline" onClick={()=>change(newSet(cards,locale),true)}><RotateCw/>{tr("换一组提示词")}</Button>
        <Button className="manual-check" disabled={status!=="ready"||!good.length||missingTarget}
          onClick={()=>run(good.map(({requested,numbers})=>({requested,numbers})))}>
          {status==="working"?<LoaderCircle className="animate-spin"/>:<ScanLine/>}
          {tr(status==="working"?"正在识别…":missingTarget?series?"请选择模型系列":"请选择具体型号":!good.length?"粘贴回复后检测":good.length>=3?"开始验真":"识别候选型号")}
        </Button>
      </div>
    </div>
    {rank&&!missingTarget&&<ManualResult index={index} raw={rank} checks={checks} target={target} series={series}/>}
    </div>
  </section>
}
