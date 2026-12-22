import {brandName} from "./i18n"
import {useState,type CSSProperties} from "react"
import type {Provider,Model} from "./data"

declare const MODEL_ICONS: Record<string,string>
export function ModelIcon({model,size=20}:{model:Pick<Model,"brand">,size?:number}){
  return <img className="model-icon" width={size} height={size} aria-hidden="true" alt="" src={MODEL_ICONS[model.brand]??"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='%23596884' stroke-width='2'%3E%3Cpath d='M12 2 3 7v10l9 5 9-5V7zM3 7l9 5 9-5M12 12v10'/%3E%3C/svg%3E"}/>
}
export function BrandMark(){
  return <svg aria-hidden="true" width="32" height="32" viewBox="0 0 36 36" fill="none">
      <path d="M1 30 14 5a4.1 4.1 0 0 1 3.5-2h7L10.1 30.9A3.9 3.9 0 0 1 6.7 33H2.9c-1.6 0-2.5-1.6-1.9-3Z" fill="#F4512D"/>
      <path d="M18.2 21.5 27.7 3H31c3.8 0 5.3 3.7 3.6 6.9L28.5 21a4 4 0 0 1-3.5 2h-7.6l.8-1.5Z" fill="#FF8050"/>
      <path d="m16.1 25.7 10.7-.1 6.1 7.4H22.3a3 3 0 0 1-2.2-1.1l-4-6.2Z" fill="#E7421A"/>
    </svg>
}
export function Brand({name=brandName()}:{name?:string}){
  return <span className="brand">
    <BrandMark/>
    <span title={name}>{name}</span>
  </span>
}
const marks = [
  <><path d="m3 21 11-17-1 16-10 1Zm13-16 9 16-9-1V5Z" fill="currentColor"/><path d="M3 23h22L20 26H7Z" fill="#83b6ff"/></>,
  <><path d="m3 24 3-19h5l7 10 2-10h5l-3 19h-5l-7-10-2 10Z" fill="currentColor"/><path d="M8 5h3l7 10-1 6Z" fill="#bba5ff"/></>,
  <><path d="m14 2 8 11h-4l8 10H2l8-10H6Z" fill="currentColor"/><path d="M14 2v21H2l8-10H6Z" fill="#51c6a4"/><path d="M13 23h2v3h-2z" fill="currentColor"/></>,
  <g fill="currentColor">{Array.from({length:8},(_,i)=><rect key={i} x="12" y="2" width="4" height="9.8" rx="2" transform={"rotate("+i*45+" 14 14)"}/>)}</g>,
  <><path d="M14 1c2 9 4 11 13 13-9 1-11 4-13 13C12 18 10 15 1 14 10 12 12 10 14 1Z" fill="currentColor"/><circle cx="23" cy="5" r="2.5" fill="currentColor"/></>,
  <><path d="M2 8 14 1l12 7-12 7Z" fill="#50c6ce"/><path d="m2 11 10.5 6v10L2 21z" fill="currentColor"/><path d="m26 11-10.5 6v10L26 21z" fill="#17688e"/></>,
  <g fill="currentColor">{Array.from({length:9},(_,i)=><rect key={i} x={3+i%3*8} y={3+Math.floor(i/3)*8} width="6" height="6" rx="1.8" opacity={i%2?1:.55}/>)}</g>,
  <g stroke="currentColor" fill="none" strokeWidth="2.6"><ellipse cx="14" cy="14" rx="13" ry="6" transform="rotate(40 14 14)"/><ellipse cx="14" cy="14" rx="13" ry="6" transform="rotate(-40 14 14)"/></g>,
  <g fill="none" stroke="currentColor" strokeWidth="3.5" strokeLinecap="round">{[7,14,21].map(y=><path key={y} d={"M3 "+y+" c7 -8 14 8 22 0"}/>)}</g>,
  <path fill="currentColor" d="M2 6h24L6 26l4-13h7l-8-2z"/>,
  <><path d="M1 11 9 3h10l8 8-13 15Z" fill="currentColor"/><path fill="#9cabc3" d="M1 11h26L19 3H9Z"/><path d="M8 11h12l-6 15Z" fill="#c8d1dc"/></>,
  <path stroke="currentColor" fill="none" strokeWidth="3" d="M14 2 25 8v12l-11 6-11-6V8Z M3 8l11 6 11-6m-11 6v12"/>,
]
export function SiteMark({p,size=32}:{p:Provider,size?:number}){
  const [failed,unavailable]=useState<string>()
  return <span className="site-mark" style={{"--brand":p.color,"--mark":size+"px"} as CSSProperties}>
    {p.logoId&&p.logoId!==failed?<img src={"/api/v1/logo/"+p.logoId} alt="" loading="lazy" onError={()=>unavailable(p.logoId)}/>:p.simulated?<svg viewBox="0 0 28 28" aria-hidden="true">{marks[p.index%marks.length]}</svg>:<span aria-hidden="true" className="site-monogram">{Array.from(p.name)[0]?.toUpperCase()}</span>}
  </span>
}
