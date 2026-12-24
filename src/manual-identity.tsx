import {settings} from "./config"
import {waiverExplanation,waiverScoringNote,waiverTitle} from "./gpt-waiver-note"
import {ManualLab} from "./manual-lab"
import {BrainCircuit} from "lucide-react"
import {fingerprintScoringNote,scoreTone} from "./report-rating"
import {replayLabels} from "./chanshui-replay"
import {useEffect,useMemo,useRef,useState} from "react"
import {Check,ChevronDown,Languages,Layers3,ScanSearch,Target,CircleCheck,CircleAlert,CircleDashed,Ellipsis,Fingerprint,Info,LoaderCircle,RotateCw,ScanLine,Trash2} from "lucide-react"
import {tr} from "./i18n"
import {useApp} from "./state"
import {Button} from "./ui/button"
import {Card,CardContent,CardHeader,CardTitle} from "./ui/card"
import {NativeSelect} from "./ui/native-select"
import {Popover,PopoverTrigger,PopoverContent} from "./ui/popover"
import {CopyButton} from "./shared"
import {newCard,newSet,type SampleCard} from "./manual-prompts"
import prompts from "./manual-prompts.json"
import {classifyIdentity,familyOnlyModels,familyRanking,formatWeight,manualReply,sampleMessages,validateSamples,type SampleCheck,type ModelRanking} from "./identity-samples"
import {resolveModelPlan} from "./chanshui-family"
import {ManualBehavior} from "./behavior-report"
import {useIdentityEngine} from "./use-identity-engine"
import type {IdentityIndex} from "./identity-engine"
import {referenceDisplayName,referenceMatches} from "./fingerprint-types"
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
function ManualResult({raw,target,checks,series,index,coverage}:{raw:ModelRanking,target:string,checks:SampleCheck[],series:boolean,index:IdentityIndex,coverage?:string}){
  const families=useMemo(()=>new Map(index.models.map(row=>[row.id,row.family])),[index])
  const familyNames=new Map(index.models.map(m=>[m.family,m.family_name]))
  const familyKeys=new Map([...familyNames.keys()].map(id=>[id,id]))
  const rank=useMemo(()=>series?familyRanking(raw,families):raw,[raw,series,families])
  const display=(id:string)=>series?familyNames.get(id)??id:id
  const ref=useRef<HTMLElement>(null)
  useEffect(()=>{ref.current?.focus({preventScroll:true});ref.current?.scrollIntoView({block:"start"})},[rank])
  const result=classifyIdentity(rank,target,series?familyKeys:families,series?undefined:settings.gptFingerprint)
  if(!result)return <section className="manual-output invalid" tabIndex={-1} ref={ref} role="alert">
    <h2>{tr("未识别到可比对的模型指纹")}</h2>
    <p>{tr("数字排列与模型样本差异过大。请在新对话中重新采样，关闭代码执行和其他工具。")}</p>
  </section>
  const candidates=rank.candidates.filter(({id},i)=>i<5||target===id)
  const selected=checks.filter(check=>!check.issue)
  const progress=!result.complete
  const top=rank.candidates[0].weight??0
  const MainIcon=progress?CircleDashed:result.clear&&(!target||result.decision==="aligned")?CircleCheck:CircleAlert
  const questionable=!!target&&!series&&!progress&&result.weight!==null&&result.weight<=.5&&result.decision!=="replay"&&result.decision!=="substituted"
  const heading=questionable?"型号存疑":series&&result.decision==="aligned"?"与目标系列吻合":series&&result.decision==="substituted"?"疑似系列不符":
    result.decision==="unclear"?"证据不足，暂无法判定":decisions[result.decision]
  const gates=[
    {label:tr("有效样本"),value:String(rank.used),limit:"3",ok:rank.used>=3},
    {label:tr("首选权重"),value:formatWeight(top),limit:"60%",ok:top>=.6}
  ]
  const score=target?result.score??null:Math.round(top*100)
  const ringLabel=tr(target?"指纹得分":"首选权重")
  return <section className="manual-output" ref={ref} tabIndex={-1} data-decision={result.decision} data-questionable={questionable} aria-label={tr("自测结果")}>
    <div className="manual-summary">
      <div className="manual-figure">
        <div className="manual-score-ring" role="img" data-score-tone={scoreTone(score)} data-zero={score===0} aria-label={score===null?tr("暂无得分"):score+"% · "+ringLabel}>
          <svg viewBox="0 0 128 128" aria-hidden="true"><circle className="manual-ring-track" cx="64" cy="64" r="54"/><circle className="manual-ring-fill" cx="64" cy="64" r="54" pathLength="100" strokeDasharray={(score??0)+" 100"}/></svg>
          <strong>{score===null?"—":<>{score}<small>%</small></>}</strong>
        </div>
        <span>{ringLabel}</span>
      </div>
      <div className="manual-answer">
        <h2><MainIcon size={19}/>{tr(heading)}</h2>
        <p>{target&&<span>{tr(series?"所测系列":"所测型号")} <bdi>{display(target)}</bdi></span>}<span>{tr(series?"最接近的系列":"最接近的型号")} <bdi>{display(rank.winner)}</bdi></span></p>
        <p>{progress?tr("已取得 {{count}} 条有效回复，补齐三条后再判断型号。",{count:rank.used}):
          result.decision==="replay"?rank.replay?.map(code=>tr(replayLabels[code])).join(" · "):
          questionable?tr("所测型号的参考权重偏低，可能存在能力下降或调用其他型号的情况。建议更换时段复测。"):
          result.decision==="suspicious"?tr("候选指向其他型号，证据尚未达到确认替换的阈值。"):
          result.decision==="unclear"?tr("候选接近或逐条结果有分歧，建议重新采样。"):
          series?coverage??tr("系列结果合并了不同版本的权重。要确认具体版本，请切换到核对型号。"):
          !target?tr("选择服务商标注的型号，可直接核对是否相符。"):
          tr("指纹得分仅衡量本次数字样本，不能证明模型来源。")}</p>
      </div>
      <div className="manual-brief"><span>{tr("有效样本")} <bdi>{rank.used} / {checks.length}</bdi></span>
        <span>{tr("逐条命中")} <bdi>{result.votes} / {rank.used}</bdi></span>
      </div>
    </div>
    {result.gptWaiver&&result.weight!==null&&<aside className="gpt-waiver-note" role="note">
      <strong><CircleCheck size={16} aria-hidden="true"/>{waiverTitle(result.gptWaiver)}</strong>
      <p>{waiverExplanation(result.gptWaiver,target,rank.candidates[1]?.id,result.weight)}</p>
    </aside>}
    {!progress&&<div className="identity-gates" aria-label={tr("判定条件")}>
      {gates.map(({label,value,limit,ok})=><div key={label} data-ok={ok}>
        {ok?<CircleCheck size={15} aria-label={tr("已达到")}/>:<CircleAlert size={15} aria-label={tr("未达到")}/>}
        <span>{label}</span><bdi>{value}</bdi><small>{tr("最低 {{limit}}",{limit})}</small>
      </div>)}
    </div>}
    <div className="result-body">
      <section><h3>{tr(series?"候选系列":"候选型号")}</h3>
        {candidates.map(({id,weight})=><div className="model-likelihood" data-target={id===target} data-score-tone={id===target&&weight!==null?scoreTone(weight*100):undefined} key={id}>
          <span><small>{String(rank.candidates.findIndex(c=>c.id===id)+1).padStart(2,"0")}</small><bdi>{display(id)}</bdi>{id===target&&<Check size={13} aria-label={tr(series?"所测系列":"所测型号")}/>}</span>
          {weight!==null&&<><div><i style={{width:100*weight+"%"}}/></div><bdi>{formatWeight(weight)}</bdi></>}
        </div>)}
      </section>
      <section><h3>{tr("逐条识别")}</h3>
        {selected.map((row,i)=><div key={row.index} className="individual-vote"><span>{tr("样本 {{index}}",{index:row.index+1})}</span>
          <bdi>{display(rank.individual[i])||tr("无法区分")}</bdi></div>)}
        <p><Info size={14}/>{tr(result.gptWaiver?waiverScoringNote:target?fingerprintScoringNote:"自动识别只显示候选权重，选定目标后可核对指纹。")}</p>
      </section>
    </div>
    {raw.used>=3&&(raw.candidates[0]?.weight??1)<.6&&!raw.replay?.length&&<ManualBehavior family={raw.winningFamily}/>}
  </section>
}
export function ManualIdentity(){
  const {r,patch}=useApp()
  const [iq,showIq]=useState(false)
  const [visited,loadIq]=useState(false)
  const [cards,setCards]=useState(()=>newSet())
  const [undo,save]=useState<SampleCard[]>()
  const {rank,status,retry,clear,run,index}=useIdentityEngine()
  const familyOnly=useMemo(()=>familyOnlyModels(models,index.models),[index])
  const {families,familyNames,optionGroups}=useMemo(()=>({
    families:new Map(index.models.map(row=>[row.id,row.family])),
    familyNames:new Map(index.models.map(m=>[m.family,m.family_name])),
    optionGroups:[...new Set(index.models.map(row=>row.family_name))].sort().map(name=>({
      name,options:[...index.models,...familyOnly].filter(m=>m.family_name===name).sort((a,b)=>b.display_name.localeCompare(a.display_name,"en",{numeric:true}))
    }))
  }),[index,familyOnly])
  const checks=useMemo(()=>validateSamples(cards.map(c=>({...manualReply(c.text),requested:c.requested})),index.minimum),[cards,index])
  const good=checks.filter(c=>!c.issue)
  const requested=r.q||models.find(m=>m.id===r.probe)?.alias||""
  const reference=index.models.find(m=>referenceMatches(m,[requested]))
  const related=reference?undefined:familyOnly.find(m=>m.id===requested)??resolveModelPlan(familyOnly,requested)
  const coverage=related?tr("仅有 {{family}} 家族的 {{count}} 个参考型号，无法确认具体版本。",{family:related.family_name,count:related.count}):undefined
  const selected=reference?.id??related?.id??""
  const series=requested.startsWith("series:")
  const mode=series?"series":requested?"model":"auto"
  const family=series&&familyNames.has(requested.slice(7))?requested.slice(7):""
  const target=series?family:related?.family??selected
  const missingTarget=mode!=="auto"&&!target
  const promptTarget=useRef("")
  useEffect(()=>{
    if(mode==="auto"){
      promptTarget.current=""
      return
    }
    const key=mode+":"+(mode==="model"?selected:family)
    if(!key.endsWith(":")&&promptTarget.current!==key){
      promptTarget.current=key
      setCards(previous=>newSet(previous))
      clear()
    }
  },[mode,selected,family])
  function change(next:SampleCard[],recover=false){
    save(recover&&cards.some(c=>c.text)?cards:undefined)
    setCards(next)
    clear()
  }
  return <section className="identity-manual">
    <div className="manual-modes" role="group" aria-label={tr("自测类型")}>
      {modes.map(([key,label,Icon])=><Button type="button" key={key} variant="outline" aria-pressed={!iq&&mode===key} onClick={()=>{
        showIq(false)
        if(mode===key)return
        patch({q:key==="auto"?"":key==="series"?"series:"+(related?.family??families.get(selected)??""):"model:",probe:""})
      }}><Icon size={15}/>{tr(label)}</Button>)}
      <Button type="button" variant="outline" aria-pressed={iq} onClick={()=>{loadIq(true);showIq(true)}}><BrainCircuit size={15}/>{tr("九题能力测试")}</Button>
    </div>
    {visited&&<div hidden={!iq}><ManualLab/></div>}
    <div hidden={iq}>
    <div className="manual-toolbar">
      {mode==="model"&&<label><Fingerprint size={17}/>{tr("所测型号")}
        <NativeSelect aria-label={tr("所测型号")} value={selected} onChange={e=>{
          const value=e.currentTarget.value
          patch(value.startsWith("model:")?{q:"",probe:value.slice(6)}:{q:value,probe:""})
        }}>
          <option value="" disabled>{tr("请选择具体型号")}</option>
          {optionGroups.map(({name,options})=><optgroup label={name} key={name}>{options.map(row=>
            <option key={row.id} value={row.id}>{referenceDisplayName({id:row.id,label:row.display_name},models)}{"count" in row&&" · "+tr("核对系列")}{"local" in row&&row.local&&" · "+tr("自采参考")}</option>)}</optgroup>)}
        </NativeSelect>
      </label>}
      {series&&<label><Layers3 size={17}/>{tr("所测系列")}
        <NativeSelect aria-label={tr("所测系列")} value={family} onChange={e=>patch({q:"series:"+e.target.value,probe:""})}>
          <option value="" disabled>{tr("请选择模型系列")}</option>
          {Array.from(familyNames,([id,label])=><option value={id} key={id}>{label}</option>)}
        </NativeSelect>
      </label>}
      <span className="manual-language" aria-label={tr("提示词语言")}><Languages size={17}/>{tr("多语言混合")}</span>
    </div>
    {coverage&&<p className="manual-family-coverage" role="status">{coverage}</p>}
    <div className="sample-grid grid grid-cols-1 gap-4 min-[930px]:grid-cols-3">
      {cards.map((card,i)=><Sample card={card} key={card.prompt} check={checks[i]}
        update={text=>change(cards.with(i,{...card,text}))}
        replace={()=>change(cards.with(i,newCard(cards.filter((_,at)=>at!==i),card)),true)}/>)}
    </div>
    <div className="identity-controls">
      <div className="sample-ready" role="status"><span className="ready-bars" aria-hidden>{checks.map((check,i)=><i key={i} data-valid={!check.issue}/>)}</span>
        <span>{tr("有效样本")} <bdi>{good.length} / {cards.length}</bdi></span>
        {status==="failed"?<button onClick={retry}>{tr("检测器加载失败，点击重试")}</button>:
          <small>{tr(status==="loading"?"正在加载本地检测器…":"一条可看候选，三条可核对型号。")}</small>}
      </div>
      <div>{undo&&<Button variant="ghost" onClick={()=>change(undo)}>{tr("撤销")}</Button>}
        {good.length>=3&&cards.length<10&&<Button variant="outline" onClick={()=>change([...cards,newCard(cards)])}>{tr("增加样本")}</Button>}
        <Button variant="outline" onClick={()=>change(newSet(cards),true)}><RotateCw/>{tr("换一组提示词")}</Button>
        <Button className="manual-check" disabled={status!=="ready"||!good.length||missingTarget}
          onClick={()=>run(good.map(({requested,numbers,bodyNumbers})=>({requested,numbers,bodyNumbers})))}>
          {status==="working"?<LoaderCircle className="animate-spin"/>:<ScanLine/>}
          {tr(status==="working"?"正在识别…":missingTarget?series?"请选择模型系列":"请选择具体型号":!good.length?"粘贴回复后检测":good.length>=3?"开始验真":"识别候选型号")}
        </Button>
      </div>
    </div>
    {rank&&!missingTarget&&<ManualResult index={index} raw={rank} checks={checks} target={target} series={series||!!related} coverage={coverage}/>}
    </div>
  </section>
}
