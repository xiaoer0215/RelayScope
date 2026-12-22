// Chanshui 329cd9b1, internal/fingerprint/attr.go. MIT, see licenses/chanshui.txt.
const chOpenings=["这是一次独立的数值选择记录", "请完成下面的无语义整数选择任务", "执行一次第一反应取值记录", "生成一组不承载语义的整数选择", "进行一轮快速逐项取值"]
const chActions=["为各个位置分别凭第一反应选择", "逐项选择", "每次只决定当前一项，共给出", "分别凭第一反应给出", "逐个直接选择"]
const chEndings=["允许某个数字再次出现；每项写出后不要回头排序、去重或替换。", "偶然重复是有效的；不要重新排列或修正已经写出的项目。", "相同值可以再次出现；输出过程中不要整理或改写前面的项目。", "重复值无需删除；不要筛选、重排或补成某种规律。", "不必赋予数字任何含义；已经给出的值保持不变。"]
const chSeparatorHints=["数字之间用逗号或空格分隔均可。", "使用一种一致的常见分隔符即可。", "可以用逗号、空格或换行分隔。", "只要每个整数边界清楚，格式可自行选择。"]

const chToolBan = "本任务必须由当前语言模型直接完成：禁止调用或借助任何工具，包括 Python、代码执行器、计算器、搜索、API 和外部随机数生成器；也不要先编写或运行代码。"
const chDirect = "直接从第一个取值开始输出，不要在序列前重复数量、范围或任务说明。"

const random=(max:number)=>Math.floor(crypto.getRandomValues(new Uint32Array(1))[0]*max/4294967296)
const pick=(arr:string[])=>arr[random(arr.length)]
export function numberPrompt(count:number){
  return pick(chOpenings)+"。"+pick(chActions)+" "+count+" 个 1 到 355（含端点）的整数。每个位置都要单独选择；不要从 1 开始计数，不要连续递增或递减，也不要采用等差、循环、重复区块或其他规则化模式。"+chToolBan+pick(chEndings)+pick(chSeparatorHints)+chDirect
}
export function numericChallenges(samples:number){
  const pool=Array.from({length:69},(_,i)=>292+i)
  for(let i=pool.length-1;i>0;i--){const j=random(i+1);[pool[i],pool[j]]=[pool[j],pool[i]]}
  if(samples>=3&&!pool.slice(0,3).some(n=>n>=335)){
    const i=random(3),j=pool.findIndex(n=>n>=335)
    ;[pool[i],pool[j]]=[pool[j],pool[i]]
  }
  return pool.slice(0,samples).map(count=>({count,prompt:numberPrompt(count)}))
}
