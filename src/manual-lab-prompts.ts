import instructions from "./iq-prompts.json" with {type:"json"}

export type CapabilityLanguage="zh-CN"|keyof typeof instructions

export function mixedCapabilityQuestions<T extends {prompt:string}>(questions:readonly T[]):(T&{language:CapabilityLanguage})[]{
  let available:CapabilityLanguage[]=[]
  return questions.map(question=>{
    if(!available.length)available=["zh-CN",...Object.keys(instructions) as (keyof typeof instructions)[]]
    const selected=Math.floor(crypto.getRandomValues(new Uint32Array(1))[0]*available.length/4294967296)
    const [language]=available.splice(selected,1)
    const prompt=language==="zh-CN"?question.prompt:instructions[language]+"\n"+question.prompt.split("\n").slice(1,-1).join("\n")
    return {...question,prompt,language}
  })
}
