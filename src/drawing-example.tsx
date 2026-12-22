import {useMemo,useState} from "react"
import {Download,Pause,Play} from "lucide-react"
import {nightRide} from "./night-ride"
import {tr} from "./i18n"

export function DrawingExample(){
  const [paused,pause]=useState(false)
  const image=useMemo(()=>[false,true].map(still=>"data:image/svg+xml;charset=utf-8,"+encodeURIComponent(nightRide(still))),[])
  return <figure className="ride-reference">
    <figcaption><b>{tr("霓虹海岸 · 鹈鹕特技夜骑")}</b>{tr("题目示例，非模型实测")}</figcaption>
    <img src={image[Number(paused)]} width="960" height="680" alt={tr("鹈鹕骑自行车")}/>
    <div className="drawing-actions">
      <button type="button" className="read-link motion-switch" onClick={()=>pause(!paused)}>
        {paused?<Play size={14}/>:<Pause size={14}/>}{tr(paused?"播放动画":"查看静帧")}
      </button>
      <a className="read-link" download="neon-coast.svg" href={image[0]}><Download size={14}/>{tr("下载 SVG")}</a>
    </div>
  </figure>
}
