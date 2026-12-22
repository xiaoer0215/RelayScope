import {reviewLabels,type DrawingReview,type ReviewKey} from "../../src/pelican-review.ts"

// Evaluate only the schema. The statements are model self-reports, not platform grades.
export function parseReview(raw:string):DrawingReview|undefined{
  if(raw.length>5000)return
  let data:unknown
  try{data=JSON.parse(raw)}catch{return}
  if(!data||typeof data!=="object"||Array.isArray(data))return
  const review:DrawingReview={}
  for(const key of Object.keys(reviewLabels) as ReviewKey[]){
    const item=(data as Record<string,unknown>)[key]
    if(!item||typeof item!=="object")continue
    const {pass,basis}=item as Record<string,unknown>
    if(typeof pass!=="boolean"||typeof basis!=="string")continue
    const text=basis.replace(/\s+/g," ").trim()
    if(!text||text.length>240||/[<>&@\\\u0000-\u001f\u202a-\u202e\u2066-\u2069]|(?:https?:|data:|www\.|sk-[\w-]{12})/i.test(text))continue
    review[key]={pass,basis:text}
  }
  return Object.keys(review).length?review:undefined
}

export const pelicanPrompt=`创建《霓虹海岸：鹈鹕特技夜骑》（pelican riding a bicycle）。只返回一个完整的 SVG 图片，根元素 <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 960 640">。不要脚本、外部资源、HTML、链接、Markdown 围栏或额外说明。
采用 2D 正侧视角，霓虹街机竞速风格。长喙鹈鹕骑过夜间海岸，远处有极光和水面倒影，近处移动路面标线。鸟车居中，手机上看得清蹼足与踏板。
四段连续循环，俯身冲刺、翘头平衡（以后轮轴为支点，后轮贴地）、甩尾漂移（火花从后轮接地点向后拖出光轨）、腾空后空翻（鸟车整体向后旋转 360 度，落地压缩回弹再衔接冲刺）。按 1.85 倍速播放，例如原 12 秒一轮实际 dur="6.486s"。保持首帧完整，页面会为 prefers-reduced-motion 提供该静帧。
用基本图形和嵌套 g 组、几何属性、SVG 原生 animate 或 animateTransform、values 和 keyTimes。只使用 rotate、translate、scale 和数字坐标、透明度、路径动画。不要 CSS、滤镜、引用、字体、图片或外部依赖。每个周期 repeatCount="indefinite"。
逐段检查四项，包括动作切换。wheels 两轮始终完整可见，有轮圈轮毂辐条。pedals 双踏板围绕同一曲柄轴旋转，相位差 180 度，双足贴合各自踏板，膝随动自然弯曲，翻转也不脱离。profile 头身喙和车同向正侧视，共同翻转。bill 上喙细长，喉囊明显下垂，加速翻转时轮廓可辨。
将 data-part 标在实际可见的单个图形上，各用一次。两轮外圈 circle 为 rear-wheel、front-wheel，轮毂 circle 为 rear-hub、front-hub，辐条用连接轮毂与轮圈的 line。曲柄轴心 circle 为 crank，踏板为 pedal-left、pedal-right，蹼足为 foot-left、foot-right，两腿各用一条带描边的 polyline 标为 leg-left、leg-right，三个点依次为髋、膝、脚，用 animate 改变 points。躯干为 body，头部为 head，上喙为 bill，喉囊为 pouch，漂移时从后轮着地点向后延伸、其余时间隐藏的火花光轨为 spark。踏板、脚、躯干、头、喙囊和光轨用 rect、ellipse、circle 或 polygon。动作放在其父级 g 上，后空翻使用整车和鸟共有的 rotate 动画，首尾两轮着地。
在根元素内放 <metadata id="quality-review">，其中只写 JSON 对象，键为 wheels、pedals、profile、bill，每项为 {"pass":true,"basis":"针对该项的具体源码依据"}。按实际情况填 true 或 false，每项说明不超过 100 字，不写任何地址或身份信息。最后闭合 metadata 和 svg。`
