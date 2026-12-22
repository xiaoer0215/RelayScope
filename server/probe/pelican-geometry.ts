// Only consume the closed SVG grammar reconstructed by pelicanScene.
// The self-review and all other text nodes are ignored.
import {parseFragment,type DefaultTreeAdapterMap} from "parse5"

type Element=DefaultTreeAdapterMap["element"]
type Matrix=[number,number,number,number,number,number]
type Motion={target:string,kind:string,additive:boolean,begin:number,ms:number,times:number[],rows:number[][],discrete:boolean,repeat:boolean}
type Layer={matrix:Matrix,opacity:number,motions:Motion[],paint:Record<string,string>}
type Primitive={name:string,attrs:Record<string,string>,layers:Layer[]}
export type Bounds={x:number,y:number,w:number,h:number,visible:boolean,stroked:boolean,outline:{x:number,y:number}[]}
const identity:Matrix=[1,0,0,1,0,0]
const numbers=(str:string)=>str.trim().split(/[ ,\s]+/).map(Number)
const attrs=(node:Element)=>Object.fromEntries(node.attrs.map(a=>[a.name,a.value]))
const elements=(node:Element)=>node.childNodes.filter((n):n is Element=>"tagName" in n)
function compose([a,b,c,d,x,y]:Matrix,[e,f,g,h,u,v]:Matrix):Matrix{
  return [a*e+c*f,b*e+d*f,a*g+c*h,b*g+d*h,a*u+c*v+x,b*u+d*v+y]
}
function transform(kind:string,values:number[]):Matrix{
  const [a,b,c=0]=values
  if(kind==="translate")return [1,0,0,1,a,b??0]
  if(kind==="scale")return [a,0,0,b??a,0,0]
  if(kind==="matrix"&&values.length===6)return values as Matrix
  const r=a*Math.PI/180
  if(kind==="skewX")return [1,0,Math.tan(r),1,0,0]
  if(kind==="skewY")return [1,Math.tan(r),0,1,0,0]
  if(kind!=="rotate")return [NaN,0,0,0,0,0]
  const co=Math.cos(r),si=Math.sin(r),x=b??0
  return [co,si,-si,co,x-co*x+si*c,c-si*x-co*c]
}
function motion(node:Element):Motion{
  const a=attrs(node),rows=a.values.split(";").map(numbers)
  const times=a.keyTimes?a.keyTimes.split(";").map(Number):rows.map((_,i)=>i/(rows.length-1))
  return {target:a.attributeName,kind:a.type,additive:a.additive==="sum",rows,times,begin:parseFloat(a.begin??"0"),
    ms:parseFloat(a.dur),repeat:a.repeatCount==="indefinite",discrete:a.calcMode==="discrete"}
}
function at(m:Motion,ms:number){
  if(ms<m.begin||!m.repeat&&ms>=m.begin+m.ms)return
  const t=((ms-m.begin)%m.ms)/m.ms
  const i=m.times.findIndex(v=>v>t)
  if(i<=0||m.times[0]!==0||m.times.at(-1)!==1||m.rows[i].length!==m.rows[i-1].length)return [NaN]
  const f=m.discrete?0:(t-m.times[i-1])/(m.times[i]-m.times[i-1])
  return m.rows[i].map((v,k)=>m.rows[i-1][k]*(1-f)+v*f)
}
// Limit sampling to simple, single-contour outlines. A malformed or unsupported
// command makes the whole measurement inconclusive, never a partial silhouette.
function pathOutline(d:string):number[][]{
  if(d.length>1500||!/^\s*[Mm]/.test(d)||/[AaSsTt]/.test(d))return []
  const tokens=d.match(/[a-zA-Z]|[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?/g)??[]
  const arity:Record<string,number>={M:2,L:2,H:1,V:1,Q:4,C:6}
  const points:number[][]=[]
  let cmd="",x=0,y=0
  for(let i=0;i<tokens.length;){
    if(/^[a-zA-Z]$/.test(tokens[i]))cmd=tokens[i++]
    const kind=cmd.toUpperCase()
    if(kind==="Z")return i===tokens.length?points:[]
    const n=arity[kind]
    if(!n||i+n>tokens.length||points.length>256||kind==="M"&&points.length)return []
    const args=tokens.slice(i,i+n).map(Number)
    if(!args.every(Number.isFinite))return []
    i+=n
    if(cmd!==kind)for(let j=0;j<n;j++)args[j]+=kind==="V"||j%2?y:x
    const endX=kind==="V"?x:kind==="H"?args[0]:args[n-2],endY=kind==="H"?y:args[n-1]
    if(kind==="C"||kind==="Q"){
      for(let k=1;k<12;k++){
        const t=k/12,u=1-t
        points.push([x,y].map((v,j)=>kind==="C"
          ?u*u*u*v+3*u*u*t*args[j]+3*u*t*t*args[j+2]+t*t*t*args[j+4]
          :u*u*v+2*u*t*args[j]+t*t*args[j+2]))
      }
    }
    points.push([x=endX,y=endY])
    if(kind==="M")cmd=cmd==="m"?"l":"L"
  }
  return points
}
function pointsFor(shape:string,a:Record<string,string>){
  const x=Number(a.x??0),y=Number(a.y??0),cx=Number(a.cx??0),cy=Number(a.cy??0)
  if(shape==="path")return pathOutline(a.d??"")
  if(shape==="line")return [[Number(a.x1??0),Number(a.y1??0)],[Number(a.x2??0),Number(a.y2??0)]]
  if(shape==="circle"||shape==="ellipse"){
    const rx=Number(a.r??a.rx),ry=Number(a.r??a.ry)
    if(!(rx>0&&ry>0))return []
    return Array.from({length:16},(_,i)=>[cx+rx*Math.cos(i*Math.PI/8),cy+ry*Math.sin(i*Math.PI/8)])
  }
  if(shape==="rect"){
    const w=Number(a.width),h=Number(a.height)
    if(!(w>0&&h>0))return []
    return [[x,y],[x+w,y],[x+w,y+h],[x,y+h]]
  }
  if(shape!=="polygon"&&shape!=="polyline")return []
  if(!a.points||a.points.length>1500)return []
  const values=numbers(a.points)
  if(values.length<6||values.length%2)return []
  return Array.from({length:values.length/2},(_,i)=>values.slice(2*i,2*i+2))
}
const painted=(value:string)=>!["none","transparent"].includes(value)&&!/^#(?:[\da-f]{3}0|[\da-f]{6}00)$/i.test(value)&&!/^rgba\([^)]*,\s*0(?:\.0+)?\s*\)$/i.test(value)
export function measure(part:Primitive,ms:number):Bounds|undefined{
  const a={...part.attrs}
  let matrix=identity,alpha=1
  const paint:Record<string,string>={fill:"black",stroke:"none","stroke-width":"1","stroke-opacity":"1","fill-opacity":"1"}
  for(const layer of part.layers){
    let local=layer.matrix,opacity=layer.opacity
    Object.assign(paint,layer.paint)
    for(const m of layer.motions){
      const row=at(m,ms)
      if(!row)continue
      if(!row.every(Number.isFinite))return
      if(m.target==="transform"){
        const next=transform(m.kind,row)
        local=m.additive?compose(local,next):next
      }else if(m.target==="opacity")opacity=row[0]
      else if(m.target in paint)paint[m.target]=String(row[0])
      else if(m.target!=="stroke-dashoffset")a[m.target]=row.join(" ")
    }
    alpha*=Math.min(1,Math.max(0,opacity))
    matrix=compose(matrix,local)
  }
  const outline=pointsFor(part.name,a).map(([x,y])=>({x:x*matrix[0]+y*matrix[2]+matrix[4],y:x*matrix[1]+y*matrix[3]+matrix[5]}))
  if(!outline.length||!outline.every(p=>Number.isFinite(p.x)&&Number.isFinite(p.y)))return
  const xx=outline.map(p=>p.x),yy=outline.map(p=>p.y)
  const left=Math.min(...xx),top=Math.min(...yy),w=Math.max(...xx)-left,h=Math.max(...yy)-top
  const fill=part.name!=="line"&&outline.length>2&&w>0&&h>0&&painted(paint.fill)&&Number(paint["fill-opacity"])>.05
  const stroke=(w>0||h>0)&&painted(paint.stroke)&&Number(paint["stroke-opacity"])>.05&&Number(paint["stroke-width"])>0
  const visible=alpha>.05&&(fill||stroke)
  return {x:left+w/2,y:top+h/2,w,h,visible,stroked:alpha>.05&&stroke,outline}
}
export function readGeometry(svg:string){
  const root=parseFragment(svg).childNodes.find((n):n is Element=>"tagName" in n&&n.tagName==="svg")!
  const view=numbers(attrs(root).viewBox)
  const parts=new Map<string,Primitive>(),duplicates=new Set<string>(),round:Primitive[]=[]
  const strokes:Primitive[]=[]
  const motions:Motion[]=[]
  let morph=false
  function visit(node:Element,parents:Layer[]){
    if(node.tagName==="metadata")return
    const a=attrs(node),children=elements(node)
    let matrix=identity
    for(const m of (a.transform??"").matchAll(/([a-zA-Z]+)\(([^)]+)\)/g))matrix=compose(matrix,transform(m[1],numbers(m[2])))
    const local=children.filter(c=>c.tagName==="animateTransform"||c.tagName==="animate").map(motion)
    motions.push(...local)
    if(local.some(m=>m.target==="d"||m.target==="points"))morph=true
    const paint=Object.fromEntries(Object.entries(a).filter(([name])=>["fill","stroke","fill-opacity","stroke-opacity","stroke-width"].includes(name)))
    const layers=[...parents,{matrix,opacity:Number(a.opacity??1),motions:local,paint}]
    const part={name:node.tagName,attrs:a,layers}
    const id=a["data-part"]
    if(id){
      if(parts.has(id))duplicates.add(id)
      parts.set(id,part)
    }
    if(node.tagName==="circle"&&round.length<80)round.push(part)
    // Collect bounded candidates only. Spokes are tested geometrically, without requiring per-spoke labels.
    if(strokes.length<128&&(node.tagName==="line"||node.tagName==="polyline"||
      node.tagName==="path"&&a.d?.length<=300&&!/[aAcCqQsStT]/.test(a.d))){
      if(node.tagName==="path"&&/^\s*M/.test(a.d)&&!a.d.includes("m")&&!local.some(m=>m.target==="d")){
        for(const d of a.d.split(/(?=M)/).slice(0,128-strokes.length))strokes.push({...part,attrs:{...a,d}})
      }else strokes.push(part)
    }
    for(const child of children)if(!child.tagName.startsWith("animate"))visit(child,layers)
  }
  visit(root,[])
  for(const key of duplicates)parts.delete(key)
  return {parts,round,strokes,motions,view,morph}
}
