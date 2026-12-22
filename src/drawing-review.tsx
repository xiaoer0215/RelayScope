import {tr} from "./i18n"
import {CircleHelp,ScanLine,ShieldCheck,TriangleAlert} from "lucide-react"
import {actionLabels,measurementLabels,rideVerdicts,type DrawingAssessment,type DrawingCheck,reviewLabels,type DrawingReview,type ReviewKey,type RideAction} from "./pelican-review"

export function DrawingAssessmentPanel({assessment,review}:{assessment?:DrawingAssessment|null,review?:DrawingReview|null}){
  const verdict=assessment?.verdict??"unknown"
  const Icon=verdict==="clear"?ShieldCheck:verdict==="suspect"?TriangleAlert:CircleHelp
  const checks=assessment?.checks
  return <div className="ride-assessment" data-verdict={verdict}>
    <h4><Icon size={18}/>{tr(rideVerdicts[verdict])}</h4>
    <div className="ride-audit-note">{tr(!checks?"未取得可核验的完整动画。":checks.motion==="fail"&&assessment.samples===1?"仅返回静态画面，未完成循环骑行任务。":verdict==="unknown"?"部分动作或部件无法可靠定位，建议播放动画复核。":"结论只针对本次绘图表现，不影响渠道真实度。")}</div>
    {checks&&<details className="ride-checks" open={verdict!=="clear"}>
      <summary><ScanLine size={14}/>{tr("平台检查")} · {tr("抽样 {{count}} 帧",{count:assessment.samples})}</summary>
      <dl>{(Object.keys(measurementLabels) as DrawingCheck[]).map(key=>
        <div key={key}><dt>{tr(measurementLabels[key])}</dt><dd data-state={checks[key]}>{tr(checks[key]==="pass"?"通过":checks[key]==="fail"?"未通过":"未确认")}</dd></div>
      )}</dl>
      {assessment.actions&&<dl className="ride-stages">{(Object.keys(actionLabels) as RideAction[]).map(key=>{
        const state=assessment.actions![key]
        return <div key={key}><dt>{tr(actionLabels[key])}</dt><dd data-state={state}>{tr(state==="pass"?"通过":state==="fail"?"未通过":"未确认")}</dd></div>
      })}</dl>}
      <small>{tr("根据 SVG 几何和动作抽样，无法核实的项目不算失败。模型自评不参与判断。")}</small>
    </details>}
    {checks&&review&&<details className="ride-self"><summary>{tr("模型源码自评")}</summary><DrawingReviewList review={review}/></details>}
  </div>
}

function DrawingReviewList({review}:{review?:DrawingReview|null}){
  return <section className="drawing-review">
    <small>{tr("由绘图模型自行填写，平台未逐帧核验。")}</small>
    <dl>{(Object.keys(reviewLabels) as ReviewKey[]).map(key=>{
      const item=review?.[key]
      return <div key={key}>
        <dt>{tr(reviewLabels[key])}<span data-result={item?.pass}>{tr(!item?"未提供":item.pass?"通过":"未通过")}</span></dt>
        {item&&<dd><bdi>{item.basis}</bdi></dd>}
      </div>
    })}</dl>
  </section>
}
