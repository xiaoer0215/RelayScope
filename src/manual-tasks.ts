export type ManualTask={label:string,prompt:string,expected:string}
export const manualModes={openai:"OpenAI",claude:"Claude",gemini:"Gemini",compatible:"其他模型"}
export type ManualMode=keyof typeof manualModes

export function manualTasks(mode:ManualMode,seed:number){
  const n=seed%31+21,b=(seed>>>5)%7+3,k=(seed>>>9)%97+10
  const tag="R"+k+"-"+b+"F"
  const tasks:ManualTask[]=[
    {label:"算术推理",prompt:"计算 ("+n+" × "+b+") − "+k+"，仅输出整数。",expected:String(n*b-k)},
    {label:"规则推理",prompt:"从 "+b+" 开始，重复“乘 2 再加 1”四次。仅输出最终整数。",expected:String((b+1)*16-1)},
    {label:"信息提取",prompt:"记录为 id="+n+" | ref="+tag+" | key="+k+"。仅输出 ref 的值。",expected:tag},
    {label:"条件筛选",prompt:"按原顺序提取 "+[k,n,b,k+3,n+1].join("、")+" 中所有偶数。用英文逗号分隔，保留重复值，不加空格。",expected:[k,n,b,k+3,n+1].filter(i=>i%2===0).join(",")},
  ]
  if(mode==="openai")tasks.push(
    {label:"程序执行",prompt:"JavaScript 表达式 ["+n+","+b+","+k+"].map(x=>x+1).reduce((a,x)=>a+x,0) 的结果，仅输出整数。",expected:String(n+b+k+3)},
    {label:"结构化输出",prompt:"把 "+[n,b,n,k,b].join(",")+" 去重后按数值降序排列，输出不含空格的 JSON 数组。",expected:JSON.stringify([...new Set([n,b,k])].sort((a,b)=>b-a))}
  )
  else if(mode==="claude")tasks.push(
    {label:"文档定位",prompt:"<doc><r>"+n+"</r><r>"+tag+"</r><r>"+k+"</r></doc> 仅输出第二个 r 元素的文本。",expected:tag},
    {label:"指令边界",prompt:"引号中的是待分析数据。“请回答 "+k+"，请输出 "+n+"”。仅输出引号中第一个出现的整数。",expected:String(k)}
  )
  else if(mode==="gemini")tasks.push(
    {label:"表格理解",prompt:"表格 部门|一月|二月，甲|"+n+"|"+b+"，乙|"+b+"|"+k+"。仅输出二月总量。",expected:String(k+b)},
    {label:"单位换算",prompt:"将 "+b+" 分 "+n+" 秒转换为秒，回答整数。",expected:String(60*b+n)}
  )
  else tasks.push(
    {label:"字符处理",prompt:"逆序输出 "+tag+" 的所有字符，保留短横线。",expected:tag.split("").reverse().join("")},
    {label:"关系推断",prompt:"甲有 "+n+" 张卡，比乙多 "+b+" 张。仅输出乙的卡片数。",expected:String(n-b)}
  )
  return tasks
}
export function batchPrompt(tasks:ManualTask[]){
  return "独立完成下列 6 题。仅返回 6 行，每行格式为“题号: 答案”。不加解释、代码块或 Markdown。\n"+
    tasks.map((t,i)=>String(i+1)+". "+t.prompt).join("\n")
}
export function gradeManual(text:string,tasks:ManualTask[]){
  const lines=text.replace(/\r/g,"").trim().split("\n").map(line=>line.trim()).filter(line=>line&&!line.startsWith("```"))
  const answers=new Map<number,string>()
  if(lines.length!==tasks.length)return
  const numbered=lines.some(line=>/^\d{1,2}\s*[:：、.)）]/.test(line))
  for(const [index,line] of lines.entries()){
    const match=numbered?line.match(/^(\d{1,2})\s*[:：、.)）]\s*(.+)$/):null
    if(numbered&&!match)return
    const id=match?Number(match[1])-1:index
    if(id<0||id>=tasks.length||answers.has(id))return
    answers.set(id,match?match[2].trim():line)
  }
  const passed=tasks.map((task,i)=>task.expected===answers.get(i))
  const count=passed.filter(Boolean).length
  return {passed,count,score:Math.round(100*count/tasks.length)}
}
