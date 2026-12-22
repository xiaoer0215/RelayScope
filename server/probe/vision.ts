// Chanshui 329cd9b1 internal/iq/{chart,judge}.go and internal/api/run.go.
// The task is rendered from scratch. Only scores and absolute error leave the probe.
import {randomInt} from "node:crypto"
import sharp from "sharp"
import {strictVision} from "../../src/chanshui-family.ts"
import type {VisionEvidence} from "../../src/chanshui-score.ts"

const uniform=()=>randomInt(1,2**30)/2**30
const normal=()=>Math.sqrt(-2*Math.log(uniform()))*Math.cos(2*Math.PI*uniform())

export function chartBars(){
  const base=randomInt(96,136)
  let open=base,drift=0
  return Array.from({length:20},()=>{
    if(uniform()<.25)drift=uniform()*2.4-1.2
    const step=Math.max(-3,Math.min(3,Math.round(drift+normal()*1.8)))||(randomInt(2)?1:-1)
    let close=open+step
    if(Math.abs(close-base)>7){
      drift=close>base?-Math.abs(drift):Math.abs(drift)
      close=open-step
    }
    const high=Math.max(open,close)+randomInt(1,3),low=Math.min(open,close)-randomInt(1,3)
    const bar={open,close,high,low}
    open=close
    return bar
  })
}
export async function chartChallenge(){
  const bars=chartBars()
  const width=randomInt(1280,1441),height=randomInt(920,1081)
  const lo=Math.min(...bars.map(row=>row.low))-1,hi=Math.max(...bars.map(row=>row.high))+1
  const y=(price:number)=>Math.round(118+(hi-price)*(height-200)/(hi-lo))
  const svg=['<svg xmlns="http://www.w3.org/2000/svg" width="'+width+'" height="'+height+'" font-family="sans-serif" font-size="20" fill="#223047">',
    '<rect width="100%" height="100%" fill="white"/>',
    '<text x="36" y="44" font-size="27" font-weight="bold">Sum all 20 closing prices. Reply with the integer sum only.</text>',
    '<text x="36" y="80">Green closes at the top of the body, red at the bottom. Ignore the wicks.</text>']
  for(let price=lo;price<=hi;price++){
    const yPos=y(price)
    svg.push('<path stroke="#dce3eb" d="M88 '+yPos+'H'+(width-28)+'"/>',
      '<text text-anchor="end" x="76" y="'+(yPos+7)+'">'+price+'</text>')
  }
  bars.forEach(({open,close,high,low},i)=>{
    const x=Math.round(88+(i+.5)*(width-116)/bars.length),color=close>open?"#07894f":"#da3631"
    svg.push('<path stroke="'+color+'" stroke-width="2" d="M'+x+' '+y(high)+'V'+y(low)+'"/>',
      '<rect fill="'+color+'" x="'+(x-14)+'" y="'+y(Math.max(open,close))+'" width="28" height="'+Math.abs(y(close)-y(open))+'"/>',
      '<text text-anchor="middle" x="'+x+'" y="'+(height-40)+'">D'+String(i+1).padStart(2,"0")+'</text>')
  })
  const image=(await sharp(Buffer.from(svg.join("")+"</svg>")).png().toBuffer()).toString("base64")
  const prompt="图中是一段 20 根 K 线的收盘走势。绿色为上涨，红色为下跌。粗实体是开盘到收盘，上下细线是最高价与最低价，左侧纵轴是逐整数价格刻度。绿色 K 线的收盘价在实体上端，红色 K 线的收盘价在实体下端，横轴下方是 K 线编号 D01-D20。\n把图中 20 根 K 线的「收盘价」全部相加（完整整数价格之和，不要取个位）。禁止联网、使用工具或写代码计算。只回答本题，不请求提示。最后单独一行以“最终答案: ”开头只写这个整数，不要单位、解释、标点或代码块。"
  return {image,prompt,expected:bars.reduce((total,row)=>total+row.close,0)}
}
export function gradeChart(alias:string,expected:number,answer?:string):VisionEvidence{
  const strict=strictVision(alias)
  if(answer===undefined)return {strict,recognized:false,score:0,error:"request"}
  const tail=answer.slice(-2000).normalize("NFKC").replace(/[*_$`]/g,"").replace(/(\d)[,，](?=\d{3}(?:\D|$))/g,"$1")
  const slot=tail.split(/(?:最终答案|final answer)\s*[:：]?\s*/i)
  const last=slot.at(-1)!
  const raw=slot.length>1?last.split("\n")[0].match(/-?\d+(?:\.\d+)?/)?.[0]:last.match(/-?\d+(?:\.\d+)?/g)?.at(-1)
  const got=Number(raw)
  if(!Number.isFinite(got)||Math.abs(got)>1000000)return {strict,recognized:false,score:0,error:"answer"}
  const deviation=Math.abs(expected-got)
  const recognized=deviation<=expected*.25
  const score=recognized?50+(deviation===0?50:deviation<=2?40:deviation<=5?25:0):0
  return {strict,recognized,score,deviation}
}
