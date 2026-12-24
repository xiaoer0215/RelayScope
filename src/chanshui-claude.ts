import {bareModel} from "./chanshui-family.ts"

// Chanshui v0.1.173, internal/claudecheck/fingerprint.go (hiRefs).
// This is a Messages input-usage control, never a numeric model centroid.
export const claudeUsageRevision="04c97094a9e06d5126244ab64baca5d09b747b03"
export const claudeUsageReferences=[
  {model:"claude-opus-5-6",tokens:10},
  {model:"claude-sonnet-5-6",tokens:10}
] as const

export function claudeHiReference(alias:string){
  const name=bareModel(alias).replaceAll(".","-").replace(/-20\d{6}$/,"")
  return claudeUsageReferences.find(entry=>entry.model===name)
}

export type ClaudeUsageReference={
  model:string,tokens:number,source:"chanshui"|"suite",revision?:string
}

// Undefined inherits a pinned built-in reference. Null explicitly disables it.
// A configured value belongs to the operator's versioned suite.
export function claudeUsageReference(alias:string,tokens?:number|null):ClaudeUsageReference|undefined{
  if(tokens===null)return
  if(tokens!==undefined)return {model:alias,tokens,source:"suite"}
  const reference=claudeHiReference(alias)
  if(reference)return {...reference,source:"chanshui",revision:claudeUsageRevision}
}

export type ClaudeHiCheck={
  model:string,reference:number,revision?:string,source?:ClaudeUsageReference["source"],
  measured?:number,state:"aligned"|"higher"|"inconclusive"
}

// Chanshui v0.1.175, internal/identity/claude.go and internal/knowledge/cutoff.go.
// Protocol observations are separate from both numeric samples and the hi control.
export const claudeParameters=["betweenTools","forcedTool","temperature"] as const
export const claudeParameterLabels={betweenTools:"between_tools",forcedTool:"tool_choice",temperature:"temperature"} as const
export type ClaudeParameter=typeof claudeParameters[number]
export type ClaudeResponse="unsupported"|"accepted"|"otherModel"|"unknown"
export type ClaudeKnowledgeResult={date:string,state:"correct"|"incorrect"|"unknown"}
export type ClaudeEvidence={
  model:string,revision:string,requests:number,
  parameters?:Partial<Record<ClaudeParameter,ClaudeResponse>>,
  output?:{reference:number,declared?:number},
  knowledge?:{reference:string,results:ClaudeKnowledgeResult[]}
}
export function claudeRules(alias:string,adapter:string){
  if(adapter!=="claude")return
  const entry=claudeHiReference(alias)
  if(!entry||entry.model!=="claude-opus-5-6"&&entry.model!=="claude-sonnet-5-6")return
  return {model:entry.model,revision:"79e0b6e17b8cf3ce670afa222faed202001891f1",output:128000,knowledge:"2025-10-04"}
}
export function claudeBudget(checks?:boolean,knowledge?:boolean){
  return (checks?claudeParameters.length+1:0)+(knowledge?2:0)
}
