import {tr} from "./i18n"
import type {GptWaiver} from "./gpt-fingerprint"
import {formatWeight} from "./identity-samples"

export function gptModelLabel(id:string){
  const match=/^gpt-(\d+(?:\.\d+)?[a-z]?)(?:-([a-z]+))?$/i.exec(id)
  if(!match)return id
  const variant=match[2]
  return "GPT-"+match[1]+(variant?" "+variant[0].toUpperCase()+variant.slice(1):"")
}

export function waiverTitle(reason:GptWaiver){
  return tr(reason==="pair"?"身份一致 · 相近型号":"所测型号权重超过 90%")
}
export function waiverExplanation(reason:GptWaiver,target:string,peer:string|undefined,weight:number){
  if(reason==="pair"&&peer)return tr("{{target}} 和 {{peer}} 同属 OpenAI GPT 系列，回答特征接近。本次样本难以区分具体版本。所测的 {{target}} 是其中之一，平台按身份一致处理。",{
    target:gptModelLabel(target),peer:gptModelLabel(peer)
  })
  return tr("所测的 {{target}} 在参考库中的权重为 {{weight}}，超过了平台设定的 90% 免扣线。",{target:gptModelLabel(target),weight:formatWeight(weight)})
}
export const waiverScoringNote="仅数值指纹按满分计，实测权重和其他检测项保持不变。"
