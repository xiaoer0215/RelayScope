import {tr} from "./i18n"

export function gptModelLabel(id:string){
  const match=/^gpt-(\d+(?:\.\d+)?[a-z]?)(?:-([a-z]+))?$/i.exec(id)
  if(!match)return id
  const variant=match[2]
  return "GPT-"+match[1]+(variant?" "+variant[0].toUpperCase()+variant.slice(1):"")
}

export function similarModelExplanation(target:string,peer:string){
  return tr("{{target}} 和 {{peer}} 同属 OpenAI GPT 系列，回答特征接近。本次样本难以区分具体版本。",{
    target:gptModelLabel(target),peer:gptModelLabel(peer)
  })
}
