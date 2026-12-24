export const toolsDescription="查找 AI 助手、编程工具和 API 调试工具的官网、下载页与安装指南。"
export const toolCategories={client:"对话客户端",cli:"命令行助手",editor:"编程工具",api:"API 与本地服务"} as const
export type ToolCategory=keyof typeof toolCategories
export type ToolEntry={
  name:string
  category:ToolCategory
  description:string
  url:string
  icon:string
  destination:"download"|"guide"|"website"
  keywords?:string
}

// Only link to publisher pages. Releases and installers stay with the publisher.
export const tools:readonly ToolEntry[]=[
  {category:"client",name:"千问",icon:"qwen",description:"用千问搜索资料、整理文档和制作演示文稿。",destination:"download",url:"https://www.qianwen.com/download",keywords:"Qwen Tongyi 通义千问 阿里 Alibaba"},
  {category:"client",name:"豆包",icon:"doubao",description:"用豆包写作、翻译和总结网页内容。",destination:"download",url:"https://www.doubao.com/download",keywords:"Doubao 字节跳动 ByteDance"},
  {category:"client",name:"腾讯元宝",icon:"yuanbao",description:"在电脑、手机或浏览器中用元宝搜索和写作。",destination:"download",url:"https://yuanbao.tencent.com/download",keywords:"Tencent Yuanbao"},
  {category:"client",name:"DeepSeek",icon:"deepseek",description:"下载适用于 iOS 和 Android 的 DeepSeek 应用。",destination:"download",url:"https://download.deepseek.com/",keywords:"深度求索"},
  {category:"client",name:"Kimi",icon:"kimi",description:"用 Kimi 阅读长文档、分析资料和编写代码。",destination:"website",url:"https://www.kimi.com/",keywords:"Moonshot AI 月之暗面"},
  {category:"client",name:"百度文心",icon:"wenxin",description:"用文心助手整理办公文档和学习笔记。",destination:"website",url:"https://wenxin.baidu.com/",keywords:"Baidu Wenxin Ernie 文心一言"},
  {category:"client",name:"智谱清言",icon:"chatglm",description:"在云端组合多个智能体，协作完成办公任务。",destination:"website",url:"https://chatglm.cn/",keywords:"Zhipu Qingyan AgentMore ChatGLM"},
  {category:"client",name:"讯飞星火",icon:"spark",description:"用讯飞星火答疑、写作和翻译。",destination:"website",url:"https://xinghuo.xfyun.cn/",keywords:"iFLYTEK Spark 科大讯飞"},
  {category:"client",name:"MiniMax",icon:"minimax",description:"查看 MiniMax 的对话、语音和视频生成工具。",destination:"website",url:"https://www.minimax.cn/",keywords:"海螺 Hailuo"},
  {category:"client",name:"Cherry Studio",icon:"cherrystudio",description:"在一个桌面应用中管理多个服务商和助手。",destination:"download",url:"https://www.cherryai.com.cn/download"},
  {category:"client",name:"Chatbox",icon:"chatbox",description:"使用自定义 API 地址和模型进行对话。",destination:"download",url:"https://github.com/chatboxai/chatbox/releases"},
  {category:"client",name:"LM Studio",icon:"lmstudio",description:"下载本地模型，离线对话或启动 API 服务。",destination:"download",url:"https://lmstudio.ai/download"},
  {category:"cli",name:"Claude Code",icon:"claudecode",description:"在终端中用 Claude 阅读、修改和测试代码。",destination:"guide",url:"https://code.claude.com/docs/en/setup",keywords:"Anthropic"},
  {category:"cli",name:"Codex CLI",icon:"codex",description:"在本地项目中用 Codex 编写和审查代码。",destination:"guide",url:"https://developers.openai.com/codex/cli/",keywords:"OpenAI GPT"},
  {category:"cli",name:"Gemini CLI",icon:"geminicli",description:"在终端中用 Gemini 处理文件和开发任务。",destination:"guide",url:"https://geminicli.com/docs/get-started/installation/",keywords:"Google"},
  {category:"cli",name:"Qwen Code",icon:"qwen",description:"在终端中用千问修改文件、运行测试。",destination:"guide",url:"https://github.com/QwenLM/qwen-code#installation",keywords:"Tongyi 通义千问 阿里 Alibaba"},
  {category:"cli",name:"Kimi Code CLI",icon:"kimi",description:"让 Kimi 在终端中阅读项目并执行命令。",destination:"guide",url:"https://github.com/MoonshotAI/kimi-code#install",keywords:"Moonshot AI 月之暗面"},
  {category:"editor",name:"Cursor",icon:"cursor",description:"支持代码补全和多文件编辑的 AI 编辑器。",destination:"download",url:"https://cursor.com/download"},
  {category:"editor",name:"Visual Studio Code",icon:"vscode",description:"通过扩展接入编程助手和调试工具。",destination:"download",url:"https://code.visualstudio.com/download",keywords:"Microsoft VS Code vscode"},
  {category:"editor",name:"OpenCode",icon:"opencode",description:"可切换模型服务商的开源编程助手。",destination:"download",url:"https://opencode.ai/desktop#download"},
  {category:"editor",name:"TRAE",icon:"trae",description:"在编辑器中补全代码，用智能体修改多个文件。",destination:"download",url:"https://www.trae.cn/download",keywords:"字节跳动 ByteDance IDE"},
  {category:"editor",name:"WorkBuddy Code",icon:"codebuddy",description:"用腾讯云的编程助手理解和修改代码。",destination:"website",url:"https://www.codebuddy.cn/home/",keywords:"CodeBuddy 腾讯云 Tencent Cloud"},
  {category:"api",name:"Postman",icon:"postman",description:"发送 API 请求，检查响应和调试鉴权。",destination:"download",url:"https://www.postman.com/downloads/"},
  {category:"api",name:"Bruno",icon:"bruno",description:"将 API 请求保存在本地，使用 Git 管理版本。",destination:"download",url:"https://www.usebruno.com/downloads"},
  {category:"api",name:"Ollama",icon:"ollama",description:"在本机运行模型并提供本地 API。",destination:"download",url:"https://ollama.com/download"},
  {category:"api",name:"腾讯混元",icon:"hunyuan",description:"查看腾讯混元模型、开发文档和接入方式。",destination:"website",url:"https://hunyuan.tencent.com/",keywords:"Tencent Hunyuan"}
]
