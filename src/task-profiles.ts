export const taskProfiles=["openai","claude","gemini","deepseek","qwen","kimi","zhipu","grok","minimax","mistral","compatible"] as const
export type TaskProfile=typeof taskProfiles[number]
export const taskLabels:Record<TaskProfile,string>={
  openai:"代码追踪",claude:"文档交叉定位",gemini:"表格与单位",deepseek:"整除与余数",
  qwen:"中文字段聚合",kimi:"跨段落关联",zhipu:"条件排序",grok:"事件时间差",
  minimax:"多轮状态更新",mistral:"字段格式转换",compatible:"条件提取"
}
export function taskProfileFor(brand?:string,override?:TaskProfile):TaskProfile{
  if(override)return override
  return taskProfiles.find(item=>item===brand)??"compatible"
}
