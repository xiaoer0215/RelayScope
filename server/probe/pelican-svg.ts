import {parseReview} from "./pelican-review.ts"
import {AppError} from "../validation.ts"

const invalid=()=>new AppError(422,"模型未返回可展示的完整 SVG 图形。")
const shapes=new Set(["svg","g","circle","ellipse","rect","path","line","polyline","polygon"])
const partNames=new Set(["rear-wheel","front-wheel","rear-hub","front-hub","crank","pedal-left","pedal-right","foot-left","foot-right","leg-left","leg-right","body","head","bill","pouch","spark"])
const animated=new Set(["animateTransform","animate"])
const dimensions=new Set(["x","y","x1","x2","y1","y2","cx","cy","rx","ry","r","width","height","stroke-width","stroke-dashoffset","opacity","stroke-opacity","fill-opacity","stroke-miterlimit","pathLength"])
const coordinates=new Set(["opacity","fill-opacity","stroke-opacity","x","y","x1","x2","y1","y2","cx","cy","rx","ry","r","stroke-dashoffset"])
const numeric=/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d{1,2})?$/
const duration=/^-?(?:\d+(?:\.\d+)?|\.\d+)(?:s|ms)$/
const path=/^[AaCcHhLlMmQqSsTtVvZz0-9Ee+.,\s-]+$/
const simple=/^(?:none|currentColor|transparent|[a-zA-Z]{1,24}|#[a-fA-F0-9]{3,8}|rgba?\([0-9.,%\s]+\))$/
const fontless=/^(?:nonzero|evenodd|round|square|butt|bevel|miter|non-scaling-stroke|none)$/
const list=(value:string)=>value.trim().split(/[\s,]+/)
function number(value:string){
  return numeric.test(value)&&Math.abs(Number(value))<=1e5
}
function timeMs(value:string){
  return duration.test(value)?parseFloat(value)*(value.endsWith("ms")?1:1000):NaN
}
function geometric(key:string,value:string){
  if(dimensions.has(key))return number(value)||/^\d{1,3}(?:\.\d+)?%$/.test(value)
  if(key==="viewBox")return list(value).length===4&&list(value).every(number)&&list(value).slice(2).every(v=>Number(v)>0)
  if(key==="fill"||key==="stroke"||key==="color")return simple.test(value)
  if(key==="d")return value.length<60000&&path.test(value)
  if(key==="points"||key==="stroke-dasharray")return value==="none"||list(value).every(number)
  if(key==="transform")return value.length<600&&/^(?:(?:translate|rotate|matrix|scale|skewX|skewY)\([0-9Ee+.,\s-]+\)[\s,]*)+$/.test(value)
  if(["stroke-linecap","stroke-linejoin","fill-rule","clip-rule","vector-effect"].includes(key))return fontless.test(value)
  return false
}
function motion(tag:string,attr:Map<string,string>){
  const target=attr.get("attributeName")??""
  const transform=tag==="animateTransform"
  const kind=attr.get("type")??""
  if(transform?(target!=="transform"||!["rotate","translate","scale"].includes(kind)):!coordinates.has(target)&&target!=="d"&&target!=="points")throw invalid()
  const ms=timeMs(attr.get("dur")??"")
  if(!(ms>=160&&ms<=60000))throw invalid()
  const from=attr.get("from"),to=attr.get("to")
  const values=attr.get("values")?.split(";").map(v=>v.trim()).filter(Boolean)??(from&&to?[from,to]:[])
  if(values.length<2||values.length>64||values.join("").length>20000)throw invalid()
  for(const v of values){
    if(transform){
      const parts=list(v)
      if(!(kind==="rotate"?[1,3]:[1,2]).includes(parts.length)||!parts.every(number)||kind==="scale"&&parts.some(v=>Math.abs(+v)>10))throw invalid()
    }else if(!geometric(target,v))throw invalid()
  }
  let result='<'+tag+' attributeName="'+target+'"'+(transform?' type="'+kind+'"':"")+' dur="'+ms+'ms" values="'+values.join(";")+'"'
  if(attr.get("repeatCount")==="indefinite")result+=' repeatCount="indefinite"'
  else if(/^\d{1,3}$/.test(attr.get("repeatCount")??""))result+=' repeatCount="'+attr.get("repeatCount")+'"'
  const begin=timeMs(attr.get("begin")??"")
  if(Math.abs(begin)<=60000)result+=' begin="'+begin+'ms"'
  if(attr.get("additive")==="sum"&&transform)result+=' additive="sum"'
  const times=attr.get("keyTimes")?.split(";").map(s=>s.trim())
  if(times&&times.length===values.length&&times.every(t=>number(t)&&+t>=0&&+t<=1))result+=' keyTimes="'+times.join(";")+'"'
  if(attr.get("calcMode")==="discrete")result+=' calcMode="discrete"'
  return {markup:result+"/>",moving:values.some(v=>v!==values[0])}
}

// Parse a deliberately small, closed SVG grammar. Only reconstructed geometry
// and numeric, local SMIL keyframes leave this module. Never forward raw XML.
export function pelicanScene(raw:string){
  if(raw.length>196608)throw invalid()
  let review:ReturnType<typeof parseReview>,found=false
  const svg=raw.trim().replace(/^\x60{3}(?:svg|xml|html)?\s*/i,"").replace(/\s*\x60{3}$/,"")
    .replace(/^\s*<\?xml[^<>]*\?>/,"").replace(/<!--[\s\S]*?-->/g,"")
    .replace(/<(title|desc)>[^<>]*<\/\1>/g,"").trim()
    .replace(/<metadata\s+id=(?:"quality-review"|'quality-review')\s*>([^<>]{0,5000})<\/metadata>/g,(_,body:string)=>{
      if(found)throw invalid()
      found=true
      review=parseReview(body)
      return ""
    }).trim()
  if(!/^<svg\s/.test(svg)||!svg.endsWith("</svg>")||/[&\\@]|<!|<\?|url\s*\(/i.test(svg))throw invalid()
  const tags=svg.match(/<[^<>]+>/g)??[]
  if(tags.length>1600||svg.replace(/<[^<>]+>/g,"").trim())throw invalid()
  const names:string[]=[],output:string[]=[],still:string[]=[]
  let root=false,visible=false,moving=false,animations=0
  for(const token of tags){
    const close=token.match(/^<\/([a-zA-Z]+)\s*>$/)
    if(close){
      if(names.pop()!==close[1])throw invalid()
      if(animated.has(close[1]))continue
      output.push("</"+close[1]+">")
      still.push("</"+close[1]+">")
      continue
    }
    const start=token.match(/^<([a-zA-Z]+)(?=[\s/>])/)
    if(!start||names.length>32||animated.has(names.at(-1)??""))throw invalid()
    const tag=start[1],self=token.endsWith("/>")
    if(!shapes.has(tag)&&!animated.has(tag))throw invalid()
    if(tag==="svg"){
      if(root||names.length||self)throw invalid()
      root=true
    }else if(!names.length)throw invalid()
    const attr=new Map<string,string>()
    const content=token.slice(start[0].length,self?-2:-1).trim()
    const pattern=/([a-zA-Z][\w-]*)\s*=\s*(?:"([^"<>&]*)"|'([^'<>&]*)')\s*/y
    let offset=0
    while(offset<content.length){
      const found=pattern.exec(content)
      if(!found||attr.size>=48||attr.has(found[1])||/^(?:on|href|style|src)/i.test(found[1]))throw invalid()
      attr.set(found[1],(found[2]??found[3]).trim())
      offset=pattern.lastIndex
    }
    if(!self)names.push(tag)
    if(animated.has(tag)){
      if(++animations>80)throw invalid()
      const frame=motion(tag,attr)
      output.push(frame.markup)
      moving||=frame.moving
      continue
    }
    if(tag!=="svg"&&tag!=="g")visible=true
    let canonical="<"+tag
    if(tag==="svg"){
      canonical+=' xmlns="http://www.w3.org/2000/svg" width="600" height="400"'
      if(!attr.has("viewBox"))canonical+=' viewBox="0 0 600 400"'
    }
    for(const [key,value] of attr){
      if(tag==="svg"&&["width","height","xmlns"].includes(key))continue
      if(key==="id"&&partNames.has(value)&&!attr.has("data-part")&&tag!=="svg"&&tag!=="g"){
        canonical+=' data-part="'+value+'"'
        continue
      }
      if(key==="data-part"?tag==="svg"||tag==="g"||!partNames.has(value):!geometric(key,value))continue
      canonical+=" "+key+'="'+value+'"'
    }
    canonical+=self?"/>":">"
    output.push(canonical)
    still.push(canonical)
  }
  if(names.length||!visible||output.join("").length>210000)throw invalid()
  const metadata=review?'<metadata id="quality-review">'+JSON.stringify(review)+'</metadata>':""
  return {svg:output[0]+metadata+output.slice(1).join(""),still:still.join(""),animated:moving,review}
}
