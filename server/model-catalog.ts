import type {Database} from "./database.ts"
import {getModels,recordChange} from "./repository.ts"
import {defaultSuite,getSuites} from "./suites.ts"
import {modelInput} from "./validation.ts"
import {addNewGroupModels} from "./group-models.ts"

// Public text model identifiers. Claude 5.6 checked against models.dev on 2026-12-22.
// Each release has its own suite. Never infer identity baselines from a model name.
const families:[string,string,string,string,[string,string,string][]][]=[
  ["openai","GPT","OpenAI","通用对话",[
    ["gpt-55","gpt-5.5","GPT-5.5"],
    ["gpt-54","gpt-5.4","GPT-5.4"]
  ]],
  ["openai","GPT","OpenAI","编程与推理",[
    ["gpt-6-3-astra","gpt-6.3-astra","GPT-6.3 Astra"],
    ["gpt-6-2-astra-pro","gpt-6.2-astra-pro","GPT-6.2 Astra Pro"],
    ["gpt-6-2-astra","gpt-6.2-astra","GPT-6.2 Astra"],
    ["gpt-6-2-sol-pro","gpt-6.2-sol-pro","GPT-6.2 Sol Pro"],
    ["gpt-6-2-sol","gpt-6.2-sol","GPT-6.2 Sol"],
    ["gpt-6-1-terra","gpt-6.1-terra","GPT-6.1 Terra"],
    ["gpt-6-1-sol","gpt-6.1-sol","GPT-6.1 Sol"],
    ["gpt-6-astra","gpt-6-astra","GPT-6 Astra"],
    ["gpt-6-sol","gpt-6-sol","GPT-6 Sol"],
    ["gpt-6-luna","gpt-6-luna","GPT-6 Luna"],
    ["gpt-5-6-luna","gpt-5.6-luna","GPT-5.6 Luna"],
    ["gpt-5-6-terra","gpt-5.6-terra","GPT-5.6 Terra"],
    ["gpt-5-6-sol","gpt-5.6-sol","GPT-5.6 Sol"],
    ["gpt-5-5-pro","gpt-5.5-pro","GPT-5.5 Pro"],
    ["gpt-5-4-pro","gpt-5.4-pro","GPT-5.4 Pro"],
    ["gpt-5-4-mini","gpt-5.4-mini","GPT-5.4 Mini"],
    ["gpt-5-4-nano","gpt-5.4-nano","GPT-5.4 Nano"],
    ["gpt-5-3-codex","gpt-5.3-codex","GPT-5.3 Codex"]
  ]],
  ["claude","Claude","Anthropic","编程与推理",[
    ["sonnet-46","claude-sonnet-4-6","Claude Sonnet 4.6"],
    ["opus-46","claude-opus-4-6","Claude Opus 4.6"],
    ["claude-opus-5-6","claude-opus-5-6","Claude Opus 5.6"],
    ["claude-sonnet-5-6","claude-sonnet-5-6","Claude Sonnet 5.6"],
    ["claude-fable-5-2","claude-fable-5-2","Claude Fable 5.2"],
    ["claude-mythos-5-2","claude-mythos-5-2","Claude Mythos 5.2"],
    ["claude-haiku-5-5","claude-haiku-5-5","Claude Haiku 5.5"],
    ["claude-sonnet-5-5","claude-sonnet-5-5","Claude Sonnet 5.5"],
    ["claude-opus-5-5","claude-opus-5-5","Claude Opus 5.5"],
    ["claude-fable-5-1","claude-fable-5-1","Claude Fable 5.1"],
    ["claude-mythos-5-1","claude-mythos-5-1","Claude Mythos 5.1"],
    ["claude-opus-5","claude-opus-5","Claude Opus 5"],
    ["claude-sonnet-5","claude-sonnet-5","Claude Sonnet 5"],
    ["claude-fable-5","claude-fable-5","Claude Fable 5"],
    ["claude-opus-4-8","claude-opus-4-8","Claude Opus 4.8"],
    ["claude-opus-4-7","claude-opus-4-7","Claude Opus 4.7"],
    ["claude-haiku-4-5","claude-haiku-4-5","Claude Haiku 4.5"]
  ]],
  ["gemini","Gemini","Google","多模态",[
    ["flash-15","gemini-1.5-flash","Gemini 1.5 Flash"],
    ["gemini-4-neon","gemini-4-neon","Gemini 4 Neon"],
    ["gemini-4-carbon","gemini-4-carbon","Gemini 4 Carbon"],
    ["gemini-4-hydrogen","gemini-4-hydrogen","Gemini 4 Hydrogen"],
    ["gemini-4-argon","gemini-4-argon","Gemini 4 Argon"],
    ["gemini-3-8-flash","gemini-3.8-flash","Gemini 3.8 Flash"],
    ["gemini-3-6-flash","gemini-3.6-flash","Gemini 3.6 Flash"],
    ["gemini-3-5-flash-lite","gemini-3.5-flash-lite","Gemini 3.5 Flash Lite"],
    ["gemini-3-1-pro-preview","gemini-3.1-pro-preview","Gemini 3.1 Pro Preview"],
    ["gemini-3-1-flash-lite","gemini-3.1-flash-lite","Gemini 3.1 Flash Lite"],
    ["gemini-3-flash-preview","gemini-3-flash-preview","Gemini 3 Flash Preview"],
    ["gemini-2-5-pro","gemini-2.5-pro","Gemini 2.5 Pro"],
    ["gemini-2-5-flash","gemini-2.5-flash","Gemini 2.5 Flash"]
  ]],
  ["deepseek","DeepSeek","DeepSeek","通用对话",[
    ["deepseek-chat","deepseek-chat","DeepSeek Chat"]
  ]],
  ["deepseek","DeepSeek","DeepSeek","编程与推理",[
    ["deepseek-v4-1-flash-1214","deepseek-v4.1-flash-1214","DeepSeek V4.1 Flash 1214"],
    ["deepseek-v4-1-flash","deepseek-v4.1-flash","DeepSeek V4.1 Flash"],
    ["deepseek-v4-pro-0813","deepseek-v4-pro-0813","DeepSeek V4 Pro 0813"],
    ["deepseek-v4-pro","deepseek-v4-pro","DeepSeek V4 Pro"],
    ["deepseek-v4-flash","deepseek-v4-flash","DeepSeek V4 Flash"],
    ["deepseek-reasoner","deepseek-reasoner","DeepSeek Reasoner"]
  ]],
  ["grok","Grok","xAI","通用对话",[
    ["grok-4-7","grok-4.7","Grok 4.7"],
    ["grok-4-6","grok-4.6","Grok 4.6"],
    ["grok-4-5","grok-4.5","Grok 4.5"],
    ["grok-4-3","grok-4.3","Grok 4.3"]
  ]],
  ["qwen","Qwen","通义千问","通用对话",[
    ["qwen4-max","qwen4-max","Qwen 4 Max"],
    ["qwen4-35b-a3b","qwen4-35b-a3b","Qwen 4 35B A3B"],
    ["qwen3-8-max-prime","qwen3.8-max-prime","Qwen 3.8 Max Prime"],
    ["qwen3-8-flash","qwen3.8-flash","Qwen 3.8 Flash"],
    ["qwen3-7-plus","qwen3.7-plus","Qwen 3.7 Plus"],
    ["qwen3-7-max","qwen3.7-max","Qwen 3.7 Max"]
  ]],
  ["kimi","Kimi","月之暗面","长文本",[
    ["kimi-k3-1-pro","kimi-k3.1-pro","Kimi K3.1 Pro"],
    ["kimi-k3","kimi-k3","Kimi K3"],
    ["kimi-k2-7-code","kimi-k2.7-code","Kimi K2.7 Code"],
    ["kimi-k2-6","kimi-k2.6","Kimi K2.6"],
    ["kimi-k2-5","kimi-k2.5","Kimi K2.5"]
  ]],
  ["zhipu","GLM","智谱 AI","编程与推理",[
    ["glm-5-4","glm-5.4","GLM-5.4"],
    ["glm-5-3","glm-5.3","GLM-5.3"],
    ["glm-5-3-flash","glm-5.3-flash","GLM-5.3 Flash"],
    ["glm-5-2","glm-5.2","GLM-5.2"],
    ["glm-5-1","glm-5.1","GLM-5.1"],
    ["glm-5","glm-5","GLM-5"]
  ]],
  ["minimax","MiniMax","MiniMax","编程与推理",[
    ["minimax-m4","MiniMax-M4","MiniMax M4"],
    ["minimax-m3-1-flash","MiniMax-M3.1-Flash","MiniMax M3.1 Flash"],
    ["minimax-m3","MiniMax-M3","MiniMax M3"],
    ["minimax-m2-7","MiniMax-M2.7","MiniMax M2.7"]
  ]],
  ["mistral","Mistral","Mistral AI","通用对话",[
    ["mistral-5-flash","mistral-5-flash","Mistral 5 Flash"],
    ["mistral-5-nano","mistral-5-nano","Mistral 5 Nano"]
  ]]
]

// The file importer and a fresh installation must agree on these model IDs.
const originalIds=new Set(["gpt-55","gpt-54","sonnet-46","opus-46","flash-15","deepseek-chat"])
export const legacyModels=families.flatMap(([brand,family,vendor,type,items])=>items
  .filter(([id])=>originalIds.has(id)).map(([id,alias,name])=>modelInput.parse({id,alias,name,brand,family,vendor,type})))

export async function installCatalogModels(db:Database){
  return db.transaction(async tx=>{
    if(tx.driver==="mysql")await tx.rows("SELECT config_id FROM app_config WHERE config_id=1 FOR UPDATE")
    const known=await getModels(tx)
    const suites=await getSuites(tx,known)
    const ids=new Set(known.map(model=>model.id))
    // Installation is additive. Respect explicit removals across restarts.
    const removed=await tx.rows<{resource:string}>("SELECT DISTINCT resource FROM audit_events WHERE operation=?",["删除型号"])
    for(const {resource} of removed)ids.add(resource)
    const aliases=new Set([...known.map(m=>m.alias),...suites.flatMap(s=>s.aliases??[])].map(v=>v.toLowerCase()))
    const added=[]
    for(const [brand,family,vendor,type,items] of families){
      for(const [id,alias,name] of items){
        const alternate=brand==="claude"?alias.replace(/(\d)-(\d)$/,"$1.$2"):alias.toLowerCase()
        // An operator may have registered the dotted Claude ID before it shipped.
        if(ids.has(id)||aliases.has(alias.toLowerCase())||aliases.has(alternate.toLowerCase()))continue
        const model=modelInput.parse({id,alias,name,brand,family,vendor,type})
        const suite=defaultSuite(model)
        if(alternate!==alias)suite.aliases=[alternate]
        await tx.run("INSERT INTO catalog_models(model_id,position_num,profile) VALUES(?,?,?)",[id,known.length+added.length,JSON.stringify(model)])
        await tx.run("INSERT INTO verification_suites(model_id,version_num,created_at,profile) VALUES(?,?,?,?)",[id,1,Date.now(),JSON.stringify(suite)])
        added.push(model)
        ids.add(id)
        aliases.add(alias.toLowerCase())
        aliases.add(alternate.toLowerCase())
      }
    }
    if(added.length){
      await addNewGroupModels(tx,added,"系统")
      await recordChange(tx,"系统","更新型号目录","2026-12-22","新增 "+added.length+" 个型号及独立验真方案",true)
    }
    return added.length
  })
}
