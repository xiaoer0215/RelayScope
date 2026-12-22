import type {DrawingAssessment} from "../../src/pelican-review.ts"
import {measure,readGeometry,type Bounds} from "./pelican-geometry.ts"
import {assessActions,type RideFrame} from "./pelican-actions.ts"

type Part=ReturnType<typeof readGeometry>["round"][number]
type Point={x:number,y:number}
const distance=(a:Point,b:Point)=>Math.hypot(a.x-b.x,a.y-b.y)
const valid=(b:Bounds|undefined):b is Bounds=>!!b?.visible
const turns=(angles:number[])=>angles.slice(1).reduce((sum,r,i)=>sum+Math.atan2(Math.sin(r-angles[i]),Math.cos(r-angles[i])),0)
const verdictFor=(bad:number,n:number)=>bad===0?"pass":bad>=n*.2?"fail":"unknown"

// Count distinct radial axes. A single diameter, even if drawn twice, does not establish spokes.
function spokeAxis(line:Bounds|undefined,wheel:Bounds){
  if(!line?.stroked||line.outline.length!==2)return
  const [a,b]=line.outline
  const r=(wheel.w+wheel.h)/4
  const u=distance(a,wheel),v=distance(b,wheel),length=distance(a,b)
  if(!r||Math.max(u,v)>r*1.17||Math.max(u,v)<r*.74||length<r*.55)return
  const near=Math.min(u,v)<=r*.26
  if(!near&&(Math.min(u,v)<r*.74||length<r*1.48))return
  if(Math.abs((a.x-wheel.x)*(b.y-wheel.y)-(a.y-wheel.y)*(b.x-wheel.x))/length>r*.16)return
  return Math.atan2(b.y-a.y,b.x-a.x)
}
function wheelParts(wheel:Part,hub:Part|undefined,round:Part[],strokes:Part[]){
  const start=measure(wheel,0)
  if(!valid(start))return
  const centred=(b:Bounds)=>distance(b,start)<start.w*.06&&b.w>start.w*.025&&b.w<start.w*.32
  const center=hub??round.find(p=>{
    const b=measure(p,0)
    return valid(b)&&centred(b)
  })
  if(!center||!["circle","ellipse"].includes(center.name))return
  const spokes=strokes.filter(p=>spokeAxis(measure(p,0),start)!==undefined).slice(0,12)
  if(spokes.length<2)return
  return {center,spokes,marked:!!hub}
}
function checkWheel(parts:ReturnType<typeof wheelParts>,rim:Bounds,ms:number){
  if(!parts||!rim.stroked)return "unknown"
  const hub=measure(parts.center,ms)
  if(!hub)return "unknown"
  if(!hub.visible||distance(hub,rim)>rim.w*.16)return parts.marked?"fail":"unknown"
  if(distance(hub,rim)>rim.w*.06||hub.w<rim.w*.025||hub.w>rim.w*.32)return "unknown"
  const axes:number[]=[]
  for(const p of parts.spokes){
    const axis=spokeAxis(measure(p,ms),rim)
    if(axis===undefined)continue
    if(axes.some(other=>Math.abs(Math.sin(axis-other))>.35))return "pass"
    axes.push(axis)
  }
  return "unknown"
}

// Test the actual articulated outline against the matching foot and torso in every frame.
// An unrecognised silhouette cannot establish a disconnected limb.
type LegTrack={bends:number[],upper:number[],lower:number[],detached:number}
function trackLeg(track:LegTrack,leg:Bounds|undefined,foot:Bounds,body:Bounds|undefined,diameter:number){
  if(!leg?.stroked||leg.outline.length!==3||!valid(body))return
  const [hip,knee,ankle]=leg.outline
  const upper=distance(hip,knee),lower=distance(knee,ankle)
  if(!upper||!lower)return
  track.upper.push(upper/diameter)
  track.lower.push(lower/diameter)
  track.bends.push((upper*upper+lower*lower-distance(hip,ankle)**2)/(2*upper*lower))
  if(distance(ankle,foot)>Math.max(foot.w,foot.h)*.55+diameter*.035||
    Math.abs(hip.x-body.x)>body.w*.55+diameter*.05||Math.abs(hip.y-body.y)>body.h*.55+diameter*.05)track.detached++
}
function legFollows(track:LegTrack,n:number){
  if(track.bends.length!==n||track.detached>0)return false
  const stable=(lengths:number[])=>Math.min(...lengths)>.08&&Math.max(...lengths)<1.5&&Math.max(...lengths)<Math.min(...lengths)*1.35
  return stable(track.upper)&&stable(track.lower)&&Math.max(...track.bends)-Math.min(...track.bends)>.12
}

// Only infer unlabelled wheels from two distinct, similar-sized round outlines.
// Do not infer the absence of a wheel from a path, an ellipse or missing markers.
function inferPair(round:Part[],size:number){
  const rings=round.map(p=>({p,b:measure(p,0)})).filter((r):r is {p:Part,b:Bounds}=>valid(r.b)&&r.b.w>size*.09&&r.b.w<size*.55)
    .sort((a,b)=>b.b.w-a.b.w)
  for(const a of rings)for(const b of rings){
    const gap=b.b.x-a.b.x
    if(gap>a.b.w&&gap<4*a.b.w&&Math.abs(a.b.y-b.b.y)<a.b.w*.4&&Math.abs(a.b.w/b.b.w-1)<.14)return [a.p,b.p]
  }
  return []
}

export function assessRide(svg:string):DrawingAssessment{
  const {parts,round,strokes,motions,view:[x,y,w,h],morph}=readGeometry(svg)
  const checks:DrawingAssessment["checks"]={motion:"unknown",wheels:"unknown",pedals:"unknown",profile:"unknown",bill:"unknown"}
  const looping=motions.filter(m=>m.repeat&&m.rows.some(row=>row.some((n,i)=>n!==m.rows[0][i])))
  const rotation=looping.filter(m=>m.kind==="rotate"&&!m.discrete&&Math.abs(Math.max(...m.rows.map(v=>v[0]))-Math.min(...m.rows.map(v=>v[0])))>=350)
  const fallback=parts.has("rear-wheel")||parts.has("front-wheel")?[]:inferPair(round,Math.min(w,h))
  const rear=parts.get("rear-wheel")??fallback[0],front=parts.get("front-wheel")??fallback[1]
  const shared=rear?.layers.filter(l=>front?.layers.includes(l)).flatMap(l=>l.motions).filter(m=>rotation.includes(m))??[]
  const duration=Math.max(0,...(shared.length?shared:looping).map(m=>m.ms))
  const n=duration?96:1
  const result:DrawingAssessment={version:3,samples:n,verdict:"unknown",checks}
  if(!looping.length&&!morph)checks.motion="fail"
  if(rear?.name==="circle"&&front?.name==="circle"){
    const angles:number[]=[],phases:number[]=[]
    const frames:RideFrame[]=[],spark=parts.get("spark")
    const rearDetail=wheelParts(rear,parts.get("rear-hub"),round,strokes)
    const frontDetail=wheelParts(front,parts.get("front-hub"),round,strokes)
    const body=parts.get("body"),legL=parts.get("leg-left"),legR=parts.get("leg-right")
    const legs:LegTrack[]=[0,1].map(()=>({upper:[],lower:[],bends:[],detached:0}))
    let detailFrames=0,hubErrors=0,bodyFrames=0
    let clipped=0,pedalErrors=0,headErrors=0,billErrors=0,pedalSamples=0,billSamples=0,headSamples=0,wheelbase=0
    let facing=0
    const crank=parts.get("crank"),left=parts.get("pedal-left"),right=parts.get("pedal-right"),footL=parts.get("foot-left"),footR=parts.get("foot-right")
    const head=parts.get("head"),bill=parts.get("bill"),pouch=parts.get("pouch")
    const together=!!body&&!!head&&!!bill&&!!pouch&&rear.layers.some(l=>front.layers.includes(l)&&body.layers.includes(l)&&head.layers.includes(l)&&bill.layers.includes(l)&&pouch.layers.includes(l)&&l.motions.some(m=>rotation.includes(m)))
    for(let i=0;i<n;i++){
      const ms=duration*i/n
      const a=measure(rear,ms),b=measure(front,ms)
      if(!a||!b)continue
      const gap=distance(a,b),diameter=(a.w+b.w)/2
      if(!i)wheelbase=gap
      const cropped=(p:Bounds)=>!p.visible||p.x-p.w/2<x-diameter*.06||p.x+p.w/2>x+w+diameter*.06||
        p.y-p.h/2<y-diameter*.06||p.y+p.h/2>y+h+diameter*.06
      if(cropped(a)||cropped(b)||diameter<Math.min(w,h)*.07||gap<diameter*.94||gap>diameter*5||
        Math.abs(gap-wheelbase)>diameter*.16||Math.abs(a.w-b.w)>diameter*.27)clipped++
      if(!diameter||!gap)continue
      const wheels=[checkWheel(rearDetail,a,ms),checkWheel(frontDetail,b,ms)]
      if(wheels.every(v=>v==="pass"))detailFrames++
      if(wheels.includes("fail"))hubErrors++
      const torso=body&&measure(body,ms)
      if(!facing)facing=Math.sign(b.x-a.x)
      const angle=Math.atan2(b.y-a.y,(b.x-a.x)*facing)
      angles.push(angle)
      frames.push({rear:a,front:b,head:head&&measure(head,ms),crank:crank&&measure(crank,ms),spark:spark&&measure(spark,ms)})
      // Coordinates in the moving bicycle frame cancel shared translation and flips.
      const project=(p:Point)=>({x:(p.x-a.x)*facing*Math.cos(angle)+(p.y-a.y)*Math.sin(angle),
        y:-(p.x-a.x)*facing*Math.sin(angle)+(p.y-a.y)*Math.cos(angle)})
      if(crank&&left&&right&&footL&&footR){
        const [c,l,r,f,g]=[crank,left,right,footL,footR].map(part=>measure(part,ms))
        if(valid(c)&&valid(l)&&valid(r)&&valid(f)&&valid(g)){
          pedalSamples++
          const radius=(distance(l,c)+distance(r,c))/2
          trackLeg(legs[0],legL&&measure(legL,ms),f,torso,diameter)
          trackLeg(legs[1],legR&&measure(legR,ms),g,torso,diameter)
          const leftPhase=Math.atan2(l.y-c.y,(l.x-c.x)*facing),rightPhase=Math.atan2(r.y-c.y,(r.x-c.x)*facing)
          const phaseGap=Math.abs(Math.atan2(Math.sin(rightPhase-leftPhase),Math.cos(rightPhase-leftPhase)))
          phases.push(leftPhase-angle)
          if(radius<diameter*.05||radius>diameter*.55||distance({x:(l.x+r.x)/2,y:(l.y+r.y)/2},c)>radius*.24||
            Math.abs(phaseGap-Math.PI)>.35||
            Math.max(distance(f,l),distance(g,r))>diameter*.17||Math.max(f.w,f.h,g.w,g.h)>diameter*.75)pedalErrors++
        }
      }
      if(head&&bill&&pouch){
        const [hd,beak,sac]=[head,bill,pouch].map(part=>measure(part,ms))
        if(valid(hd)&&valid(beak)&&valid(sac)){
          const skull=project(hd),tip=project(beak),throat=project(sac)
          headSamples++
          let misaligned=false
          if(valid(torso)&&!cropped(torso)&&Math.max(torso.w,torso.h)>diameter*.3){
            const trunk=project(torso)
            bodyFrames++
            misaligned=trunk.x< -diameter*.5||trunk.x>gap+diameter*.5||trunk.y>0||trunk.y< -diameter*3||skull.x<trunk.x-diameter*.2||skull.y>trunk.y+diameter*.25
          }
          if(misaligned||cropped(hd)||skull.y>-diameter*.35||skull.y< -diameter*4||skull.x< -diameter||skull.x>gap+diameter||tip.x<skull.x)headErrors++
          const bounds=(p:Bounds)=>{
            const pts=p.outline.map(project),xx=pts.map(p=>p.x),yy=pts.map(p=>p.y)
            return {width:Math.max(...xx)-Math.min(...xx),height:Math.max(...yy)-Math.min(...yy),base:Math.max(...yy)}
          }
          const upper=bounds(beak),lower=bounds(sac)
          billSamples++
          if(cropped(beak)||cropped(sac)||upper.width<diameter*.35||upper.width<upper.height*1.7||lower.base-upper.base<diameter*.05||
            lower.width<upper.width*.33||Math.abs(tip.x-throat.x)>upper.width*.5||distance(tip,skull)>upper.width+diameter*.35)billErrors++
        }
      }
    }
    if(angles.length===n){
      checks.wheels=clipped>n*.05||hubErrors>=n*.2?"fail":clipped===0&&detailFrames===n?"pass":"unknown"
      const flips=Math.abs(turns(angles))>=Math.PI*1.8
      if(duration&&clipped===0){
        const actions=assessActions(frames,pedalSamples===n?phases:[])
        result.actions=actions
        if(Object.values(actions).every(v=>v==="pass"))checks.motion="pass"
        else if(actions.flip==="fail"||actions.landing==="fail")checks.motion="fail"
      }
      if(headSamples===n&&duration)checks.profile=headErrors>=n*.2?"fail":together&&flips&&headErrors===0&&bodyFrames===n?"pass":"unknown"
    }
    if(billSamples===n)checks.bill=verdictFor(billErrors,n)
    if(pedalSamples===n&&duration){
      const spins=Math.abs(turns(phases))>=Math.PI*1.7
      // A fast crank can alias at a particular frame rate. Only report a
      // locked pair when the source also has no independent pedal motion.
      const locked=phases.every(p=>Math.cos(p-phases[0])>.999)&&![left,right,crank].some(part=>
        part?.layers.some(l=>!(rear.layers.includes(l)&&front.layers.includes(l))&&
          l.motions.some(m=>!["opacity","fill-opacity","stroke-opacity","stroke-dashoffset"].includes(m.target))))
      const detached=legs.some(track=>track.detached>=n*.2)
      checks.pedals=pedalErrors>=n*.2||locked||detached?"fail":spins&&pedalErrors===0&&legs.every(track=>legFollows(track,n))?"pass":"unknown"
    }
  }
  const states=Object.values(checks)
  if(states.every(v=>v==="pass"))result.verdict="clear"
  else if(checks.motion==="fail"||checks.pedals==="fail"||checks.wheels==="fail"||states.filter(v=>v==="fail").length>=2)result.verdict="suspect"
  return result
}
