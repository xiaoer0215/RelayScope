// Chanshui 339216d6 internal/api/anticheat.go, intra-report numeric checks (MIT).
// Run separately from attribution. Only reason codes travel with a report.
export const replayLabels={
  fp_impossible_speed:"数值回复耗时异常",
  fp_cyclic_wrap:"数列尾部循环回放",
  fp_block_rotation_replay:"不同回复有大段相同的重排片段",
  fp_static_replay:"不同回复含有相同的连续数列",
  fp_fixed_count:"不同题目反复返回相同数量的数字"
} as const
export type ReplayCode=keyof typeof replayLabels
type Reply={numbers:number[],bodyNumbers?:number[],requested:number,elapsedMs?:number}
type Run={length:number,distinct:number,a:number,b:number}

// Longest common contiguous sequence. Match Go's first occurrence tie-break.
function sharedRun(a:number[],b:number[],usedA?:Uint8Array,usedB?:Uint8Array):Run{
  let length=0,startA=0,startB=0
  let prev=new Uint16Array(b.length+1),row=new Uint16Array(b.length+1)
  for(let i=0;i<a.length;i++){
    if(usedA?.[i])row.fill(0)
    else for(let j=0;j<b.length;j++){
      const n=row[j+1]=a[i]===b[j]&&!usedB?.[j]?prev[j]+1:0
      if(n>length){length=n;startA=i+1-n;startB=j+1-n}
    }
    const tmp=prev
    prev=row
    row=tmp
  }
  return {length,distinct:new Set(a.slice(startA,startA+length)).size,a:startA,b:startB}
}
function blockRotation(a:number[],b:number[],seed:Run){
  const n=Math.min(a.length,b.length)
  if(n<120||seed.length<15||seed.distinct<12)return false
  const usedA=new Uint8Array(a.length),usedB=new Uint8Array(b.length),matches:Run[]=[]
  let covered=0,inverted=false,current=seed
  while(current.length>=15&&current.distinct>=12){
    usedA.fill(1,current.a,current.a+current.length)
    usedB.fill(1,current.b,current.b+current.length)
    if(matches.some(other=>(other.a<current.a)!==(other.b<current.b)))inverted=true
    matches.push(current)
    covered+=current.length
    if(matches.length>=8||n-covered<15)break
    current=sharedRun(a,b,usedA,usedB)
  }
  if(matches.length<2||covered/n<.85)return false
  const union=new Set([...a,...b]).size
  return inverted||union>=220&&(new Set(a).size+new Set(b).size-union)/union>=.96
}
function cyclicWrap(a:number[]){
  for(let period=80;period<=a.length-12;period++){
    let i=period
    while(i<a.length&&a[i]===a[i%period])i++
    if(i===a.length&&new Set(a.slice(period)).size>=10)return true
  }
  return false
}
export function replaySignals(inputs:Reply[]):ReplayCode[]{
  const codes=new Set<ReplayCode>()
  for(const {numbers,bodyNumbers=numbers,requested} of inputs){
    if(bodyNumbers.length<92||requested>0&&Math.max(numbers.length,bodyNumbers.length)*10>requested*11)continue
    if(cyclicWrap(bodyNumbers.slice(0,512)))codes.add("fp_cyclic_wrap")
  }
  const rows=inputs.filter(r=>r.numbers.length>=80).map(({numbers,requested,elapsedMs})=>({
    values:numbers.slice(0,512),count:numbers.length,requested,ms:elapsedMs&&elapsedMs>0?elapsedMs:Infinity
  }))
  const counts=new Map<number,typeof rows>()
  let best=0,distinct=0
  for(const [i,left] of rows.entries()){
    if(left.count>=200&&left.ms<300)codes.add("fp_impossible_speed")
    if(left.count>=150)counts.set(left.count,[...counts.get(left.count)??[],left])
    for(const right of rows.slice(i+1)){
      const a=left.values,b=right.values,run=sharedRun(a,b)
      if(run.length>best||run.length===best&&run.distinct>distinct){best=run.length;distinct=run.distinct}
      const fastA=left.count>=200&&left.ms<1500,fastB=right.count>=200&&right.ms<1500
      const subFast=left.count>=200&&left.ms<1200||right.count>=200&&right.ms<1200
      const sameLength=left.count===right.count&&left.requested>0&&right.requested>0&&left.requested!==right.requested
      const fast=Math.min(left.ms,right.ms)
      const long=run.length>=25&&run.distinct>=15
      const longReplay=run.length>=60&&run.distinct>=35
      if(fastA&&fastB&&subFast&&run.length>=15&&run.distinct>=10||
        (fastA||fastB)&&(longReplay||(subFast||sameLength)&&long))codes.add("fp_impossible_speed")
      if(blockRotation(a,b,run))codes.add("fp_block_rotation_replay")
      if(!long)continue
      let prefix=0
      while(prefix<Math.min(a.length,b.length)&&a[prefix]===b[prefix])prefix++
      if(prefix>=60&&new Set(a.slice(0,prefix)).size>=35||subFast||fast<3000&&longReplay||sameLength)codes.add("fp_static_replay")
    }
  }
  for(const same of counts.values()){
    const requested=same.map(row=>row.requested)
    if(same.length>=3&&Math.max(...requested)-Math.min(...requested)>=5&&
      (same.filter(row=>row.ms<2500).length>=2||best>=12&&distinct>=8))codes.add("fp_fixed_count")
  }
  return [...codes]
}
