import type {Model} from "../src/data.ts"
import type {ModelPrice} from "../src/commerce.ts"

// Text rates as of 2026-12-19 unless dated, USD per 1M tokens at short context, uncached input.
// Source selection and archived model aliases are documented in docs/commerce.md.
const standard=new Map<string,[number,number,ModelPrice["source"],string?]>([
  ["claude-sonnet-4-5",[3,15,"Anthropic"]],
  ["gpt-5.2",[1.75,14,"OpenAI"]],
  ["gemini-3-pro",[2,12,"models.dev"]],
  ["deepseek-v3.2",[0.28,0.4,"LiteLLM"]],
  ["claude-opus-4-5",[5,25,"Anthropic"]],
  ["qwen3-max",[1.2,6,"LiteLLM"]],
  ["kimi-k2",[0.4,2.5,"models.dev"]],
  ["gpt-5-mini",[0.25,2,"LiteLLM"]],
  ["gemini-3-flash",[0.5,3,"models.dev"]],
  ["grok-4",[3,15,"models.dev"]],
  ["gpt-5.5",[5,30,"OpenAI"]],
  ["gpt-5.4",[2.5,15,"OpenAI"]],
  ["claude-sonnet-4-6",[3,15,"Anthropic"]],
  ["claude-opus-4-6",[5,25,"Anthropic"]],
  ["gemini-1.5-flash",[0.075,0.3,"archive"]],
  ["deepseek-chat",[0.28,0.42,"LiteLLM"]],
  ["gpt-6.3-astra",[8,40,"OpenAI"]],
  ["gpt-6.2-astra-pro",[8,40,"OpenRouter"]],
  ["gpt-6.2-astra",[8,40,"OpenAI"]],
  ["gpt-6.2-sol-pro",[2,10,"OpenRouter"]],
  ["gpt-6.2-sol",[2,10,"OpenAI"]],
  ["gpt-6.1-terra",[1,5,"OpenAI"]],
  ["gpt-6.1-sol",[2,10,"OpenAI"]],
  ["gpt-6-astra",[10,50,"OpenAI"]],
  ["gpt-6-sol",[2,10,"OpenAI"]],
  ["gpt-6-luna",[0.1,0.5,"OpenAI"]],
  ["gpt-5.6-luna",[0.2,1.2,"OpenAI"]],
  ["gpt-5.6-terra",[2,12,"OpenAI"]],
  ["gpt-5.6-sol",[5,30,"OpenAI"]],
  ["gpt-5.5-pro",[30,180,"OpenAI"]],
  ["gpt-5.4-pro",[30,180,"OpenAI"]],
  ["gpt-5.4-mini",[0.75,4.5,"OpenAI"]],
  ["gpt-5.4-nano",[0.2,1.25,"OpenAI"]],
  ["gpt-5.3-codex",[1.75,14,"LiteLLM"]],
  ["claude-fable-5-2",[8,40,"Anthropic"]],
  ["claude-mythos-5-2",[8,40,"LiteLLM"]],
  ["claude-haiku-5-5",[0.1,0.5,"Anthropic"]],
  ["claude-sonnet-5-6",[2,10,"models.dev","2026-12-22"]],
  ["claude-opus-5-6",[4,20,"models.dev","2026-12-22"]],
  ["claude-sonnet-5-5",[2,10,"Anthropic"]],
  ["claude-opus-5-5",[4,20,"Anthropic"]],
  ["claude-fable-5-1",[10,50,"Anthropic"]],
  ["claude-mythos-5-1",[10,50,"LiteLLM"]],
  ["claude-opus-5",[5,25,"Anthropic"]],
  ["claude-sonnet-5",[2,10,"Anthropic"]],
  ["claude-fable-5",[10,50,"Anthropic"]],
  ["claude-opus-4-8",[5,25,"Anthropic"]],
  ["claude-opus-4-7",[5,25,"Anthropic"]],
  ["claude-haiku-4-5",[1,5,"Anthropic"]],
  ["gemini-4-neon",[3,15,"Google"]],
  ["gemini-4-carbon",[4,20,"Google"]],
  ["gemini-4-hydrogen",[1.5,7.5,"Google"]],
  ["gemini-4-argon",[4,20,"Google Cloud"]],
  ["gemini-3.8-flash",[0.75,3.75,"Google"]],
  ["gemini-3.6-flash",[0.75,3.75,"Google"]],
  ["gemini-3.5-flash-lite",[0.3,2.5,"Google"]],
  ["gemini-3.1-pro-preview",[2,12,"Google"]],
  ["gemini-3.1-flash-lite",[0.25,1.5,"Google"]],
  ["gemini-3-flash-preview",[0.5,3,"LiteLLM"]],
  ["gemini-2.5-pro",[1.25,10,"LiteLLM"]],
  ["gemini-2.5-flash",[0.3,2.5,"LiteLLM"]],
  ["deepseek-v4.1-flash-1214",[0.3,1.2,"DeepSeek"]],
  ["deepseek-v4.1-flash",[0.3,1.2,"DeepSeek"]],
  ["deepseek-v4-pro-0813",[1.32,3.96,"DeepSeek"]],
  ["deepseek-v4-pro",[1.32,3.96,"DeepSeek"]],
  ["deepseek-v4-flash",[0.3,1.2,"DeepSeek"]],
  ["deepseek-reasoner",[0.28,0.42,"LiteLLM"]],
  ["grok-4.7",[2,6,"xAI"]],
  ["grok-4.6",[2,6,"xAI"]],
  ["grok-4.5",[2,6,"xAI"]],
  ["grok-4.3",[1.25,2.5,"xAI"]],
  ["qwen4-max",[1.5,4.5,"LiteLLM"]],
  ["qwen4-35b-a3b",[0.02,0.15,"OpenRouter"]],
  ["qwen3.8-max-prime",[4,12,"OpenRouter"]],
  ["qwen3.8-flash",[0.15,0.47,"LiteLLM"]],
  ["qwen3.7-plus",[0.4,1.6,"LiteLLM"]],
  ["qwen3.7-max",[2.5,7.5,"LiteLLM"]],
  ["kimi-k3.1-pro",[2,10,"Kimi"]],
  ["kimi-k3",[3,15,"Kimi"]],
  ["kimi-k2.7-code",[0.95,4,"Kimi"]],
  ["kimi-k2.6",[0.95,4,"Kimi"]],
  ["kimi-k2.5",[0.6,3,"LiteLLM"]],
  ["glm-5.4",[1.4,4.4,"LiteLLM"]],
  ["glm-5.3",[1.4,4.4,"LiteLLM"]],
  ["glm-5.3-flash",[0.15,0.5,"LiteLLM"]],
  ["glm-5.2",[1.4,4.4,"LiteLLM"]],
  ["glm-5.1",[1.4,4.4,"LiteLLM"]],
  ["glm-5",[1,3.2,"LiteLLM"]],
  ["minimax-m4",[0.8,3.1,"OpenRouter"]],
  ["minimax-m3.1-flash",[0.15,0.6,"LiteLLM"]],
  ["minimax-m3",[0.3,1.2,"LiteLLM"]],
  ["minimax-m2.7",[0.3,1.2,"models.dev"]],
  ["mistral-5-flash",[0.21,0.6,"LiteLLM"]],
  ["mistral-5-nano",[0.105,0.3,"LiteLLM"]]
])

export const officialSources={
  OpenAI:"https://developers.openai.com/api/docs/pricing",
  Anthropic:"https://www.anthropic.com/pricing",
  Google:"https://ai.google.dev/gemini-api/docs/pricing",
  "Google Cloud":"https://cloud.google.com/model-garden/pricing",
  DeepSeek:"https://api-docs.deepseek.com/quick_start/pricing",
  Kimi:"https://platform.kimi.ai/docs/pricing/chat",
  xAI:"https://docs.x.ai/developers/models"
} satisfies Partial<Record<ModelPrice["source"],string>>

export function withModelPrice(model:Model):Model{
  const alias=model.alias.toLowerCase()
  const entry=standard.get(alias)
  if(model.price===null)return {...model,officialPrice:undefined}
  if(!entry)return model
  const [input,output,source,asOf="2026-12-19"]=entry
  const published={input,output,source,asOf}
  const sourceUrl=source==="xAI"?officialSources.xAI+"/"+alias:Object.hasOwn(officialSources,source)?officialSources[source as keyof typeof officialSources]:undefined
  const officialPrice=model.officialPrice??(sourceUrl?{...published,sourceUrl}:undefined)
  return {...model,price:model.price??published,officialPrice}
}
