import {numberPrompt} from "./chanshui-prompts.ts"
import prompts from "./manual-prompts.json" with {type:"json"}
export type SampleCard={language:keyof typeof prompts,requested:number,prompt:string,text:string}
const random=(max:number)=>Math.floor(crypto.getRandomValues(new Uint32Array(1))[0]*max/4294967296)
export type PromptLanguage="mixed"|SampleCard["language"]
export function newCard(others:SampleCard[],previous?:SampleCard,locale:PromptLanguage="mixed"):SampleCard{
  const lengths=Array.from({length:69},(_,i)=>292+i).filter(n=>n!==previous?.requested&&!others.some(row=>row.requested===n))
  if(others.length===2&&others.every(c=>c.requested<335))lengths.splice(0,lengths.findIndex(n=>n>=335))
  const choices=(Object.keys(prompts) as (keyof typeof prompts)[]).filter(lang=>lang!==previous?.language&&!others.some(row=>row.language===lang))
  const language=locale==="mixed"?choices[random(choices.length)]:locale,requested=lengths[random(lengths.length)]
  return {language,requested,prompt:language==="zh"?numberPrompt(requested):prompts[language][1].replace("{n}",String(requested)),text:""}
}
export function newSet(previous?:SampleCard[],locale:PromptLanguage="mixed"){
  const cards:SampleCard[]=[]
  for(let i=0;i<3;i++)cards.push(newCard(cards,previous?.[i],locale))
  return cards
}
