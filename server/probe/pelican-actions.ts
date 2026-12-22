import type {DrawingAssessment} from "../../src/pelican-review.ts"
import type {Bounds} from "./pelican-geometry.ts"

export type RideFrame={rear:Bounds,front:Bounds,head?:Bounds,crank?:Bounds,spark?:Bounds}
type Actions=NonNullable<DrawingAssessment["actions"]>
const delta=(a:number,b:number)=>Math.atan2(Math.sin(b-a),Math.cos(b-a))
const bottom=(p:Bounds)=>p.y+p.h/2

// Read the actual wheel trajectory, never the names or declared angles of animations.
// A stationary full turn and a backflip have the same net angle but different contacts.
export function assessActions(frames:RideFrame[],pedalPhases:number[]):Actions{
  const actions:Actions={sprint:"unknown",wheelie:"unknown",drift:"unknown",flip:"unknown",landing:"unknown"}
  const start=frames[0]
  const d=(start.rear.w+start.front.w)/2
  const direction=Math.sign(start.front.x-start.rear.x)
  if(!d||!direction||Math.abs(bottom(start.rear)-bottom(start.front))>.12*d)return actions
  const ground=(bottom(start.rear)+bottom(start.front))/2
  const near=(p:Bounds)=>Math.abs(bottom(p)-ground)<=.1*d
  const track=frames.map(({rear,front,head,crank,spark})=>{
    const angle=Math.atan2(front.y-rear.y,(front.x-rear.x)*direction)
    const level=near(rear)&&near(front)&&Math.abs(angle)<.12
    const airborne=Math.max(bottom(rear),bottom(front))<ground-.06*d
    const lean=head?.visible&&crank?.visible?(head.x-crank.x)*direction/d:undefined
    const trail=spark?.visible&&spark.w>.14*d&&(rear.x-spark.x)*direction>0&&
      Math.abs(spark.x+direction*spark.w/2-rear.x)<d*.28&&Math.abs(spark.y-bottom(rear))<d*.26
    // The tyre contact can stay pinned while the rider or the frame compresses.
    // Measure each displacement against the initial riding position, not against
    // the final airborne frame, which may still be descending towards the road.
    const compression=[
      (bottom(rear)+bottom(front))/2-ground,
      (start.rear.h+start.front.h-rear.h-front.h)/2,
      head?.visible&&start.head?.visible?head.y-start.head.y-(rear.y+front.y-start.rear.y-start.front.y)/2:NaN
    ]
    return {angle,level,airborne,lean,trail,compression,sparkVisible:!!spark?.visible,rearDown:near(rear),frontLift:bottom(front)<ground-.22*d}
  })
  if(!track[0].level)return actions
  let rotation=0,airRotation=0,takeoff=-1,landed=-1,turned=false
  for(let i=1;i<track.length;i++){
    const prev=track[i-1],now=track[i]
    const step=delta(prev.angle,now.angle)
    rotation+=step
    if(now.airborne||prev.airborne){
      if(takeoff<0)takeoff=i-1
      airRotation+=step
      if(airRotation< -Math.PI*1.75)turned=true
    }else if(!turned){takeoff=-1;airRotation=0}
    if(turned&&now.level&&landed<0)landed=i
  }
  // Positive SVG rotation is a forward somersault when the bike faces right.
  if(turned&&Math.abs(rotation+Math.PI*2)<.45)actions.flip="pass"
  else if(Math.abs(rotation)>Math.PI*1.8||takeoff<0||
    Math.abs(rotation)>Math.PI*.5&&track.slice(-3).every(f=>Math.abs(f.angle)>.45))actions.flip="fail"
  if(turned){
    const end=track.at(-1)!
    if(landed>=0&&end.level){
      const after=track.slice(landed,Math.min(track.length,landed+10))
      const bounced=after.some((f,i)=>f.level&&f.compression.some((value,k)=>value>d*.035&&
        after.slice(i+1).some(next=>next.level&&next.compression[k]<d*.025)))
      if(bounced)actions.landing="pass"
    }
    else if(!end.level&&Math.abs(end.angle)>.45)actions.landing="fail"
  }
  const before=track.slice(0,takeoff>0?takeoff:track.length)
  const lifted=before.findIndex((f,i)=>f.rearDown&&f.frontLift&&f.angle<-.2&&f.angle> -1.2&&
    before[i+1]?.rearDown&&before[i+1]?.frontLift&&before[i+1]!.angle<-.2)
  if(lifted>0)actions.wheelie="pass"
  let pedalArc=0
  for(let i=1;i<Math.min(takeoff,pedalPhases.length);i++)pedalArc+=delta(pedalPhases[i-1]!,pedalPhases[i]!)
  const startRide=before.slice(0,lifted>0?lifted:before.length).filter(f=>f.level)
  if(takeoff>10&&Math.abs(pedalArc)>=Math.PI*.45&&startRide.length>=2&&
    startRide.some(f=>f.lean!==undefined&&f.lean>.12))actions.sprint="pass"
  if(lifted>0){
    let continuous=0,longest=0
    for(let i=lifted+1;i<before.length;i++){
      if(before[i]!.level&&before[i]!.trail&&!before[i]!.airborne)continuous++
      else continuous=0
      longest=Math.max(longest,continuous)
    }
    if(longest>=3&&!track[0]!.sparkVisible&&!track.some(f=>f.airborne&&f.trail))actions.drift="pass"
  }
  return actions
}
