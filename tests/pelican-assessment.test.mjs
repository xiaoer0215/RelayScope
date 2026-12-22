import assert from "node:assert/strict"
import test from "node:test"
import {readPelican,renderPelican} from "../server/probe/drawing.ts"

const spin=(x,y,ms)=>'<animateTransform attributeName="transform" type="rotate" dur="'+ms+'ms" values="0 '+x+' '+y+';-360 '+x+' '+y+'" repeatCount="indefinite"/>'
const pair=(side,x)=>'<g>'+spin(300,235,1200)+'<rect data-part="pedal-'+side+'" x="'+(x-9)+'" y="233" width="18" height="4"/><ellipse data-part="foot-'+side+'" cx="'+x+'" cy="229" rx="13" ry="6" fill="orange"/></g>'
const attestation='<metadata id="quality-review">'+JSON.stringify(Object.fromEntries(["wheels","pedals","profile","bill"].map(k=>[k,{pass:true,basis:"模型自称通过"}])))+'</metadata>'
const flip='<animateTransform attributeName="transform" type="rotate" dur="6s" values="0 300 200;0 300 200;-360 300 200;-360 300 200" keyTimes="0;.67;.89;1" repeatCount="indefinite"/>'
const jump='<animateTransform attributeName="transform" type="translate" dur="6s" values="0 0;0 0;0 -70;0 -70;0 0;0 4;0 -2;0 0" keyTimes="0;.61;.67;.89;.94;.95;.97;1" repeatCount="indefinite"/>'
const lift='<animateTransform attributeName="transform" type="rotate" dur="6s" values="0 220 240;0 220 240;-24 220 240;-24 220 240;0 220 240;0 220 240" keyTimes="0;.18;.24;.33;.42;1" repeatCount="indefinite"/>'
const spark='<polygon data-part="spark" fill="orange" points="220,284 139,274 190,279 167,260" opacity="0"><animate attributeName="opacity" values="0;0;1;1;0;0" keyTimes="0;.42;.45;.57;.6;1" dur="6s" repeatCount="indefinite"/></polygon>'
const simpleRide='<svg viewBox="0 0 600 400">'+attestation+spark+'<g>'+jump+'<g>'+flip+'<g>'+lift+
  '<circle data-part="rear-wheel" cx="220" cy="240" r="44" fill="none" stroke="blue"/>'+
  '<circle data-part="front-wheel" cx="380" cy="240" r="44" fill="none" stroke="blue"/>'+
  '<path d="M220 240L265 165L300 235L360 165L380 240" fill="none" stroke="purple"/>'+
  '<circle data-part="crank" cx="300" cy="235" r="7"/>'+pair("left",322)+pair("right",278)+
  '<circle data-part="head" cx="322" cy="120" r="21"/><polygon data-part="bill" points="338,118 404,124 339,128"/>'+
  '<ellipse data-part="pouch" cx="366" cy="134" rx="26" ry="11" fill="orange"/></g></g></g></svg>'
const wheelDetail=(side,x)=>'<g>'+spin(x,240,1200)+
  '<circle data-part="'+side+'-hub" cx="'+x+'" cy="240" r="5" fill="navy"/>'+
  '<line x1="'+(x-43)+'" x2="'+(x+43)+'" y1="240" y2="240" stroke="blue"/>'+
  '<line x1="'+x+'" x2="'+x+'" y1="197" y2="283" stroke="blue"/></g>'
const leg=(side,offset)=>{
  // Two rigid segments of length 52, sharing a knee. The toe tracks the spinning pedal.
  const points=Array.from({length:33},(_,i)=>{
    const theta=-Math.PI*i/16
    const x=300+offset*Math.cos(theta)+6*Math.sin(theta),y=235+offset*Math.sin(theta)-6*Math.cos(theta)
    const dx=x-278,dy=y-166,d=Math.hypot(dx,dy),k=Math.sqrt(52**2-d*d/4)/d
    return [278,166,278+dx/2+dy*k,166+dy/2-dx*k,x,y].map(p=>p.toFixed(2)).join(" ")
  })
  return '<polyline data-part="leg-'+side+'" points="'+points[0]+'" fill="none" stroke="orange" stroke-width="5"><animate attributeName="points" dur="1200ms" values="'+points.join(";")+'" repeatCount="indefinite"/></polyline>'
}
const body='<ellipse data-part="body" cx="282" cy="158" rx="38" ry="24" fill="navy"/>'
const details=wheelDetail("rear",220)+wheelDetail("front",380)+body+leg("left",22)+leg("right",-22)
const ride=simpleRide.replace('<circle data-part="crank"',details+'<circle data-part="crank"')

test("同一动画不依赖自评，翻转中反相踏板与蹼足保持对齐",async()=>{
  const image=await renderPelican(ride)
  assert.equal(image.assessment.verdict,"clear")
  assert.deepEqual(image.assessment.checks,{motion:"pass",wheels:"pass",pedals:"pass",profile:"pass",bill:"pass"})
  assert.deepEqual(image.assessment.actions,{sprint:"pass",wheelie:"pass",drift:"pass",flip:"pass",landing:"pass"})
  assert.deepEqual((await renderPelican(ride.replace(attestation,""))).assessment,image.assessment)
  assert.deepEqual((await renderPelican(ride.replaceAll('"pass":true','"pass":false'))).assessment,image.assessment)
  assert.deepEqual(readPelican(JSON.stringify(image)).assessment,image.assessment)
})
test("贴地压缩回弹、反向侧视和可测的路径部件也能完整核验",async()=>{
  const held=jump.replace("0 0;0 4;0 -2;0 0","0 0;0 0;0 0;0 0")
  const press='<animateTransform attributeName="transform" type="scale" values="1 1;1 1;1 .91;1 1.04;1 1" keyTimes="0;.94;.955;.97;1" dur="6s" repeatCount="indefinite"/>'
  const squash=ride.replace(jump,held+'<g transform="translate(0 284)"><g>'+press+'<g transform="translate(0 -284)">').replace('</svg>','</g></g></g></svg>')
  const reflected=ride.replace(attestation,'<g transform="translate(600 0) scale(-1 1)">').replace('</svg>','</g></svg>')
  const curved=ride.replace('<polygon data-part="bill" points="338,118 404,124 339,128"/>','<path data-part="bill" d="M338 118q36 0 66 6L339 128Z"/>')
    .replace('<ellipse data-part="pouch" cx="366" cy="134" rx="26" ry="11" fill="orange"/>','<path data-part="pouch" d="M340 124H392 C391 150 341 150 340 124Z"/>')
    .replace(spark,spark.replace('<polygon data-part="spark" fill="orange" points="220,284 139,274 190,279 167,260"','<line data-part="spark" stroke="orange" x1="220" y1="284" x2="140" y2="284"').replace('</polygon>','</line>'))
  for(const [caseName,svg] of Object.entries({squash,reflected,curved})){
    const {assessment}=await renderPelican(svg)
    assert.equal(assessment.verdict,"clear",caseName+" "+JSON.stringify(assessment))
  }
})
test("踏板固定在车架上、后翻未转完便落地时明确提示异常",async()=>{
  const locked=ride.replaceAll(/<animateTransform[^>]*dur="1200ms"[^>]*\/>/g,"")
  const partial=ride.replaceAll("-360 300 200","-205 300 200")
  for(const [svg,key] of [[locked,"pedals"],[partial,"motion"]]){
    const {assessment}=await renderPelican(svg)
    assert.equal(assessment.checks[key],"fail")
    assert.equal(assessment.verdict,"suspect")
  }
})
test("整车原地旋转、前空翻与未完成的动作不能凭模型声明通过",async()=>{
  for(const svg of [ride.replace(jump,"").replace(lift,"").replace(flip,spin(300,200,6000)),ride.replace(jump,""),ride.replace(flip,flip.replaceAll("-360","360"))]){
    const {assessment}=await renderPelican(svg)
    assert.equal(assessment.actions.flip,"fail")
    assert.equal(assessment.verdict,"suspect")
  }
  for(const [svg,id] of [[ride.replace(spark,""),"drift"],[ride.replace(lift,""),"wheelie"],[ride.replace("220,284 139,274 190,279 167,260","110,270 80,270 95,275 75,261"),"drift"]]){
    const {assessment}=await renderPelican(svg)
    assert.equal(assessment.actions[id],"unknown")
    assert.equal(assessment.verdict,"unknown")
  }
  assert.equal((await renderPelican(ride.replaceAll("data-part=","id="))).assessment.verdict,"clear")
})
test("着地静止、漂移只闪一次与只在翻转时转动的踏板不能报动作通过",async()=>{
  const noBounce=ride.replace(jump,jump.replace("0 0;0 4;0 -2;0 0","0 0;0 0;0 0;0 0"))
  const stillSpark=ride.replace(spark,spark.replace(/<animate[^>]*\/>/,"").replace('opacity="0"','opacity="1"'))
  const locked=(side,x)=>'<g><rect data-part="pedal-'+side+'" x="'+(x-9)+'" y="233" width="18" height="4"/><ellipse data-part="foot-'+side+'" cx="'+x+'" cy="229" rx="13" ry="6" fill="orange"><animateTransform attributeName="transform" type="rotate" values="0 300 235;360 300 235" begin="4.1s" dur="1.2s"/></ellipse></g>'
  const flipOnly=ride.replace(pair("left",322),locked("left",322)).replace(pair("right",278),locked("right",278))
  for(const [svg,key] of [[noBounce,"landing"],[stillSpark,"drift"],[flipOnly,"sprint"]]){
    const {assessment}=await renderPelican(svg)
    assert.notEqual(assessment.actions[key],"pass")
    assert.notEqual(assessment.verdict,"clear")
  }
})
test("不接受自述满分替代周期检查，静态、双足错位、同相踏板和车轮越界都能检出",async()=>{
  for(const [svg,id] of [[ride.replace(/<animate(?:Transform)?[^>]*\/>/g,""),"motion"],[ride.replace('cx="322" cy="229"','cx="275" cy="229"'),"pedals"],[ride.replace(pair("right",278),pair("right",322)),"pedals"],[ride.replace('cx="380"','cx="592"'),"wheels"]]){
    const {assessment,review}=await renderPelican(svg)
    assert.ok(Object.values(review).every(x=>x.pass))
    assert.equal(assessment.checks[id],"fail")
    assert.equal(assessment.verdict,"suspect")
  }
})
test("漏标单个部件、重复标识或只有历史位图不能据此断定退化",async()=>{
  for(const svg of [ride.replace('data-part="foot-left"','data-part="unrecognized"'),ride.replace('data-part="foot-left"','data-part="foot-right"'),ride.replaceAll(/data-part="[^"]+"/g,"")]){
    const {assessment}=await renderPelican(svg)
    assert.equal(assessment.verdict,"unknown")
    assert.equal(assessment.checks.pedals,"unknown")
    assert.equal(assessment.checks.wheels,"pass")
  }
  assert.equal(readPelican("historical").assessment,undefined)
})

test("同一动作中缺少轮毂、辐条、躯干和膝关节证据时保持未确认",async()=>{
  const hub='<circle data-part="rear-hub" cx="220" cy="240" r="5" fill="navy"/>'
  const spoke='<line x1="380" x2="380" y1="197" y2="283" stroke="blue"/>'
  for(const [svg,key] of [
    [simpleRide,"wheels"],[ride.replace(hub,""),"wheels"],[ride.replace(spoke,""),"wheels"],
    [ride.replace(spoke,spoke.replace('stroke="blue"','stroke="none"')),"wheels"],
    [ride.replace(body,""),"profile"],[ride.replace(leg("left",22),""),"pedals"],
    [ride.replace(leg("right",-22),leg("right",-22).replace('stroke="orange"','stroke="none"')),"pedals"]
  ]){
    const {assessment,review}=await renderPelican(svg)
    assert.equal(assessment.verdict,"unknown")
    assert.equal(assessment.checks[key],"unknown")
    assert.equal(assessment.actions.flip,"pass")
    assert.ok(Object.values(review).every(item=>item.pass))
  }
})

test("翻转时轮毂消失、腿接到另一侧踏板，不能被首帧或自评掩盖",async()=>{
  const hidden='><animate attributeName="opacity" dur="6s" values="1;1;0;0;1;1" keyTimes="0;.65;.66;.89;.90;1" repeatCount="indefinite"/></circle>'
  const invisibleHub=ride.replace('r="5" fill="navy"/>','r="5" fill="navy"'+hidden)
  const crossed=ride.replace(leg("left",22),leg("left",-22))
  const unmarked=invisibleHub.replace(' data-part="rear-hub"',"")
  assert.equal((await renderPelican(unmarked)).assessment.verdict,"unknown")
  for(const [svg,key] of [[invisibleHub,"wheels"],[crossed,"pedals"]]){
    const {assessment}=await renderPelican(svg)
    assert.equal(assessment.checks[key],"fail")
    assert.equal(assessment.verdict,"suspect")
    assert.equal(assessment.actions.flip,"pass")
  }
})

test("轮毂无标识但与轮圈同心时，仍可依据两组实际辐条判断",async()=>{
  const inferred=ride.replaceAll(/ data-part="(?:rear|front)-hub"/g,"")
    .replace('<line x1="177" x2="263" y1="240" y2="240" stroke="blue"/><line x1="220" x2="220" y1="197" y2="283" stroke="blue"/>',
      '<path d="M177 240H263M220 197V283" stroke="blue"/>')
  assert.equal((await renderPelican(inferred)).assessment.verdict,"clear")
})

test("腿段伸缩、膝关节固定不能当成自然屈伸通过",async()=>{
  const original=leg("left",22)
  const stiff=original.replace(/278\.00 166\.00 [\d.]+ [\d.]+ /g,"278.00 166.00 311.00 199.00 ")
  const {assessment}=await renderPelican(ride.replace(original,stiff))
  assert.equal(assessment.checks.pedals,"unknown")
  assert.equal(assessment.verdict,"unknown")
})
