// Chanshui 339216d6, internal/integrity/family.go. MIT, see licenses/chanshui.txt.
export const chanshuiRules="339216d61c5cfc04b2ef0fb760b45ad9fc71cb46"
const routingSuffixes=["-non-thinking","-no-thinking","-nothinking","-thinking",":thinking",":extended",":exacto",":online",":nitro",":floor",":free","-free","-minimal","-medium","-xhigh","-high","-low","-abliterated","-uncensored","-unc"]
export function bareModel(value:string){
  let name=value.trim().toLowerCase().replace(/^(?:\[[^\]]+\]\s*)+/,"").split("/").at(-1)!
  for(;;){
    const suffix=routingSuffixes.find(suffix=>name.endsWith(suffix)&&name.length>suffix.length)
    if(!suffix)return name
    name=name.slice(0,-suffix.length)
  }
}
export function canonicalModel(value:string){
  const name=bareModel(value)
  return (name==="deepseek-flash"?"deepseek-v4.1-flash-1214":name).replace(/[^a-z0-9]/g,"")
}
// Resolve a plan only. The gateway must still receive the original ID, including
// its routing and reasoning flags. Never pick an arbitrary ambiguous alias.
export function resolveModelPlan<T extends {alias:string,aliases?:string[]}>(plans:readonly T[],requested:string){
  if(!requested)return
  const exact=plans.find(plan=>plan.alias===requested)
  if(exact)return exact
  const configured=plans.filter(plan=>plan.aliases?.includes(requested))
  if(configured.length)return configured.length===1?configured[0]:undefined
  const name=canonicalModel(requested)
  if(!name)return
  const direct=plans.filter(plan=>canonicalModel(plan.alias)===name)
  if(direct.length)return direct.length===1?direct[0]:undefined
  const matches=plans.filter(plan=>plan.aliases?.some(alias=>canonicalModel(alias)===name))
  return matches.length===1?matches[0]:undefined
}
const familyRules:[string,RegExp][]=[
  ["claude",/^claude/],["gpt",/^(?:gpt|codex|o[134](?:[.-]|$))|chatgpt/],["gemini",/^gemini/],
  ["deepseek",/^deepseek/],["grok",/^grok/],["kimi",/^(?:kimi|moonshot(?:[.-]|$))/],
  ["glm",/^(?:glm|chatglm|zhipu)/],["qwen",/^qwen/],["minimax",/^minimax/],["mimo",/^mimo/],
  ["hunyuan",/^(?:hunyuan|hy4|hy-)/],["muse",/^muse/],["seed",/^(?:seed|doubao)/],["openpangu",/^(?:openpangu|pangu)/],
  ["step",/^step(?:\d|[.-]|$)/],["swe",/^swe(?:\d|[.-]|$)/],["ergo",/^(?:ergo|amazon[-.]ergo)/]
]
export function modelFamily(value:string){
  const name=bareModel(value)
  return familyRules.find(([,match])=>match.test(name))?.[0]??""
}
const familyNames=new Map<string,string>()
for(const [family,others] of Object.entries({
  gpt:["openai","chatgpt","codex"],claude:["anthropic"],grok:["xai","x-ai"],glm:["zhipu","z-ai","zhipuai","chatglm"],
  gemini:["google"],kimi:["moonshot","moonshotai","moonshot-ai"],ergo:["amazon ergo","amazon-ergo","amazon_ergo"],
  seed:["doubao","bytedance"],openpangu:["pangu"],hunyuan:["hy","hy4","tencent"],mimo:["xiaomi"],step:["stepfun"]
}))for(const name of others)familyNames.set(name,family)
export function referenceFamily(value:string){
  const name=value.toLowerCase().trim()
  return familyNames.get(name)??name
}
export function differentLine(requested:string,actual:string){
  const a=bareModel(requested).match(/opus|sonnet|haiku/)?.[0],b=bareModel(actual).match(/opus|sonnet|haiku/)?.[0]
  return !!a&&!!b&&a!==b
}
export function compatibleNames(requested:string,actual:string){
  const a=canonicalModel(requested),b=canonicalModel(actual)
  if(!a||!b)return false
  if(a===b||a==="gpt61sol"&&b==="gpt6astra"||a==="deepseekv41flash"&&b.startsWith(a))return true
  return modelFamily(requested)==="claude"&&(a.startsWith(b)&&/^20\d{6}$/.test(a.slice(b.length))||b.startsWith(a)&&/^20\d{6}$/.test(b.slice(a.length)))
}
export function strictVision(value:string){
  const model=bareModel(value)
  return Number(/^claude[-.](?:[a-z]+[-.])?(\d{1,2})(?:$|\D)/.exec(model)?.[1])>=5||
    Number(/^(?:gpt|chatgpt|codex)[-.](\d{1,2})(?:$|\D)/.exec(model)?.[1])>=6
}
export function numericOutputLimit(alias:string,referenceSamples?:number){
  return referenceSamples||["deepseek","kimi","glm","minimax"].includes(modelFamily(alias))?16384:4096
}
