import {toolReader,type ToolRound,type ToolCall} from "./tool-protocol.ts"
import {capacityError,quotaExhausted} from "./capacity.ts"
import {completeUsage,drawingTokenLimit} from "../../src/usage.ts"
import type {Protocol} from "../../src/data.ts"
import {protocolPath} from "../../src/endpoint.ts"
import {canonicalModel} from "../../src/chanshui-family.ts"
import type {TokenUsage} from "../../src/detection.ts"
export interface Output {
  elapsedMs?:number
  toolCall?:ToolCall
  toolActivity?:boolean
  native?:{responseId:boolean,responseObject:boolean,created:boolean,cacheFields:boolean,usageFields:boolean,messageStart:boolean,delta:boolean,stop:boolean,chatFrame:boolean}
  search?:{executed:boolean,sources:boolean}
  sse?:boolean
  invalid?:boolean
  truncated?:boolean
  modelChanged?:boolean
  usageOK?:boolean
  usage?:TokenUsage
  text:string
  model:string
  structure:boolean
  ended:boolean
  complete:boolean
  incremental:boolean
}
export type GenerationOptions={image?:string,web?:boolean,history?:{role:"user"|"assistant",content:string}[],system?:string,cacheKey?:string,lowEffort?:boolean,maxOutputTokens?:number,temperature?:number,tool?:ToolRound,
  claudeParameter?:import("../../src/chanshui-claude.ts").ClaudeParameter,onParameterError?:(message:string)=>void}
export function requestFor(protocol:Protocol,model:string,prompt:string,token:string,illustration=false,options:GenerationOptions={}){
  const image=options.image
  const content=!image?prompt:protocol==="anthropic"?
    [{type:"image",source:{type:"base64",media_type:"image/png",data:image}},{type:"text",text:prompt}]:
    protocol==="responses"?[{type:"input_image",image_url:"data:image/png;base64,"+image},{type:"input_text",text:prompt}]:
      [{type:"image_url",image_url:{url:"data:image/png;base64,"+image}},{type:"text",text:prompt}]
  const messages=[...options.history??[],{role:"user",content}]
  const path=protocolPath(protocol,model)
  const minimum=options.system?4:protocol==="anthropic"&&prompt==="hi"&&options.maxOutputTokens===8?8:16
  const max=illustration?drawingTokenLimit(protocol):Math.min(16384,Math.max(minimum,options.maxOutputTokens??220))
  if(protocol==="google")return {
    path,headers:{"x-goog-api-key":token},
    body:{...(options.system?{systemInstruction:{parts:[{text:options.system}]}}:{}),contents:[{role:"user",parts:[...(image?[{inlineData:{mimeType:"image/png",data:image}}]:[]),{text:prompt}]}],generationConfig:{...(max===undefined?{}:{maxOutputTokens:max}),...(options.temperature!==undefined?{temperature:options.temperature}:{})}}
  }
  if(protocol==="anthropic")return {
    path,headers:{"x-api-key":token,"anthropic-version":"2023-06-01"},
    body:{model,max_tokens:max,stream:true,messages,
      ...(options.claudeParameter==="betweenTools"?{thinking:{type:"between_tools"}}:{}),
      ...(options.claudeParameter==="forcedTool"&&options.tool?.step==="call"?{tool_choice:{type:"any"}}:{}),
      ...(options.claudeParameter==="temperature"?{temperature:0.5}:{}),
      ...(options.web?{tools:[{type:"web_search_20250305",name:"web_search",max_uses:1}]}:{}),
      ...(options.system?{system:[{type:"text",text:options.system,cache_control:{type:"ephemeral"}}]}:{}),...(options.temperature!==undefined?{temperature:options.temperature}:{})}
  }
  const headers={Authorization:"Bearer "+token}
  const cache=options.cacheKey?{prompt_cache_key:options.cacheKey}:{}
  const low=options.lowEffort||illustration&&/^(?:gpt-[5-9]|o[134](?:-|$))/i.test(model.split("/").at(-1)!)
  if(protocol==="responses")return {path,headers,body:{model,stream:true,...(max===undefined?{}:{max_output_tokens:max}),input:messages,store:false,
    ...(options.web?{tools:[{type:"web_search"}],include:["web_search_call.action.sources"]}:{}),
    ...cache,...(options.system?{instructions:options.system}:{}),...(low?{reasoning:{effort:"low"}}:{})}}
  return {path,headers,body:{model,stream:true,
    ...(max===undefined?{}:/^(?:gpt-[5-9]|o[1-9](?:-|$))/i.test(model)?{max_completion_tokens:max}:{max_tokens:max}),
    ...cache,...(low?{reasoning_effort:"low"}:{}),messages:options.system?[{role:"system",content:options.system},...messages]:messages,stream_options:{include_usage:true},...(options.temperature!==undefined?{temperature:options.temperature}:{})}}
}
export function streamReader(protocol:Protocol,readCall=false){
  const tool=readCall?toolReader(protocol):undefined
  const native={responseId:false,responseObject:false,created:false,cacheFields:false,usageFields:false,messageStart:false,delta:false,stop:false,chatFrame:false}
  const search={executed:false,sources:false}
  const hasUrl=(item:unknown)=>typeof item==="string"&&/^https?:\/\/[^\s/]+/i.test(item)
  let model="",text="",structure=false,ended=false,complete=false,incremental=false,upstreamError=false
  let pending="",data:string[]=[],usageOK=false
  let modelChanged=false,truncated=false,capacityBlocked=false,quotaBlocked=false
  function identifier(value:unknown){
    if(typeof value!=="string"||!value.trim())return
    if(model&&model!==value&&(!canonicalModel(model)||canonicalModel(model)!==canonicalModel(value)))modelChanged=true
    model=value
  }
  const usage:TokenUsage={}
  function record(key:keyof TokenUsage,value:unknown){
    if(typeof value==="number"&&Number.isSafeInteger(value)&&value>=0&&value<=1000000000)usage[key]=Math.max(usage[key]??0,value)
  }
  function event(raw:string,whole=false){
    if(raw==="[DONE]"){if(protocol==="openai")ended=true;return}
    let row
    try{row=JSON.parse(raw)}catch{upstreamError=true;return}
    if(!row||typeof row!=="object"||Array.isArray(row)){upstreamError=true;return}
    if(row.error||row.type==="error"||row.type==="response.failed"||row.status==="failed"||row.response?.status==="failed"||
      row.code&&row.code!=="0"&&row.code!==200&&row.code!=="200"&&typeof row.message==="string"&&!row.choices&&!row.candidates&&!row.output){
      capacityBlocked ||=capacityError(row.error??row.response?.error??row)
      quotaBlocked ||=quotaExhausted(row.error??row.response?.error??row)
      upstreamError=true
      return
    }
    if(whole){
      if(protocol==="openai"){
        const choice=row.choices?.[0]
        if(!choice?.message||!choice.finish_reason){upstreamError=true;return}
        choice.delta=choice.message
      }else if(protocol==="anthropic"){
        if(row.type!=="message"||!Array.isArray(row.content)||!row.stop_reason){upstreamError=true;return}
        identifier(row.model)
        structure=true
        text=row.content.map((block:{type?:string,text?:string})=>block?.type==="text"&&typeof block.text==="string"?block.text:"").join("")
        complete=["end_turn","stop_sequence"].includes(row.stop_reason)
        truncated=row.stop_reason==="max_tokens"
      }else if(protocol==="responses"){
        if(!Array.isArray(row.output)||!row.status){upstreamError=true;return}
        structure=true
        row={type:row.status==="completed"?"response.completed":"response.incomplete",response:row}
      }
    }
    const previousEnd=ended
    if(!previousEnd)tool?.observe(row)
    const reported=protocol==="google"?row.usageMetadata:protocol==="responses"?row.response?.usage:protocol==="anthropic"?row.usage??row.message?.usage:row.usage
    if(reported){
      const output=protocol==="google"?reported.candidatesTokenCount:protocol==="openai"?reported.completion_tokens:reported.output_tokens
      const input=protocol==="google"?reported.promptTokenCount:protocol==="openai"?reported.prompt_tokens:reported.input_tokens
      const total=protocol==="google"?reported.totalTokenCount:reported.total_tokens
      native.usageFields ||=Number.isSafeInteger(input)&&input>0&&Number.isSafeInteger(output)&&output>=0
      const hit=reported.prompt_cache_hit_tokens,miss=reported.prompt_cache_miss_tokens
      native.cacheFields ||=Number.isSafeInteger(hit)&&hit>=0&&Number.isSafeInteger(miss)&&miss>=0&&hit+miss===input
      record("inputTokens",input);record("outputTokens",output);record("totalTokens",total)
      record("reasoningTokens",protocol==="google"?reported.thoughtsTokenCount:reported.completion_tokens_details?.reasoning_tokens??reported.output_tokens_details?.reasoning_tokens)
      record("cacheReadTokens",protocol==="google"?reported.cachedContentTokenCount:reported.cache_read_input_tokens??reported.prompt_tokens_details?.cached_tokens??reported.input_tokens_details?.cached_tokens??(protocol==="responses"?reported.cache_read_tokens:undefined))
      record("cacheWriteTokens",reported.cache_creation_input_tokens??(protocol==="responses"?reported.cache_write_tokens:undefined))
      usageOK ||=typeof output==="number"&&Number.isSafeInteger(output)&&output>=0&&output<=1000000000
    }
    if(protocol==="responses"){
      native.responseId ||= typeof row.response?.id==="string"&&row.response.id.startsWith("resp_")
      native.responseObject ||=row.response?.object==="response"
      native.created ||=row.type==="response.created"
      search.executed ||=row.type==="response.web_search_call.completed"
      const items=Array.isArray(row.response?.output)?row.response.output:row.item?[row.item]:[]
      for(const item of items){
        if(item?.type==="web_search_call"&&item.status==="completed"){
          search.executed=true
          if(Array.isArray(item.action?.sources))search.sources ||=item.action.sources.some((s:{url?:string})=>hasUrl(s?.url))
        }
        if(Array.isArray(item?.content))for(const part of item.content)if(Array.isArray(part?.annotations)){
          search.sources ||=part.annotations.some((a:{type?:string,url?:string})=>a?.type==="url_citation"&&hasUrl(a.url))
        }
      }
      if(row.annotation?.type==="url_citation")search.sources ||=hasUrl(row.annotation.url)
    }
    if(row.type==="response.incomplete"){ended=true;truncated=row.response?.incomplete_details?.reason==="max_output_tokens";complete=false;return}
    let delta=""
    if(protocol==="anthropic"){
      const blocks=whole&&Array.isArray(row.content)?row.content:[row.content_block]
      for(const block of blocks)if(block?.type==="web_search_tool_result"&&Array.isArray(block.content)){
        search.executed=true
        search.sources ||=block.content.some((source:{type?:string,url?:string})=>source?.type==="web_search_result"&&hasUrl(source.url))
      }
      native.messageStart ||=row.type==="message_start"&&row.message?.type==="message"&&row.message?.role==="assistant"
      native.delta ||=row.type==="content_block_delta"
      native.stop ||=row.type==="message_stop"
      if(row.type==="message_start"){identifier(row.message?.model);structure=row.message?.type==="message"}
      if(row.type==="content_block_delta"&&row.delta?.type==="text_delta")delta=row.delta.text
      if(row.type==="message_delta"){
        complete=["end_turn","stop_sequence"].includes(row.delta?.stop_reason)
        truncated=row.delta?.stop_reason==="max_tokens"
      }
      if(row.type==="message_stop")ended=true
    }else if(protocol==="responses"){
      identifier(row.response?.model)
      if(row.type==="response.created")structure=!!row.response
      if(row.type==="response.output_text.delta")delta=row.delta
      if(row.type==="response.completed"){
        ended=true;complete=row.response?.status==="completed"
        if(!text&&Array.isArray(row.response?.output)){
          for(const item of row.response.output)if(item?.type==="message"&&Array.isArray(item.content)){
            for(const part of item.content)if(part?.type==="output_text"&&typeof part.text==="string")text+=part.text
          }
        }
      }
    }else if(protocol==="google"){
      const first=row.candidates?.[0]
      identifier(row.modelVersion)
      if(Array.isArray(first?.content?.parts)){
        structure=true
        delta=first.content.parts.flatMap((part:{thought?:boolean,text?:string}|null)=>part&&!part.thought&&typeof part.text==="string"?[part.text]:[]).join("")
      }
      if(first?.finishReason){ended=true;complete=first.finishReason==="STOP";truncated=first.finishReason==="MAX_TOKENS"}
    }else{
      identifier(row.model)
      const choice=row.choices?.[0]
      native.chatFrame ||=row.object==="chat.completion.chunk"&&typeof row.id==="string"&&Number.isInteger(row.created)&&choice?.index===0
      if(Array.isArray(row.choices)&&choice?.delta&&typeof choice.delta==="object"&&!Array.isArray(choice.delta))structure=true
      delta=choice?.delta?.content
      if(choice?.finish_reason){complete=choice.finish_reason==="stop";truncated=choice.finish_reason==="length"}
    }
    if(whole&&protocol!=="google")ended=true
    if(typeof delta==="string"&&delta.length){
      if(previousEnd){upstreamError=true;return}
      incremental=!whole
      text+=delta
    }
  }
  function line(value:string){
    if(!value){if(data.length)event(data.join("\n"));data=[]}
    else if(value.startsWith("data:"))data.push(value.slice(5).trimStart())
  }
  return {
    get textLength(){return text.length},
    get frameLength(){return pending.length},
    get usage(){return Object.keys(usage).length?completeUsage(protocol,usage):undefined},
    get capacityBlocked(){return capacityBlocked},
    get quotaBlocked(){return quotaBlocked},
    get terminal(){return upstreamError||ended&&(protocol!=="google"||usageOK)},
    json(raw:string){event(raw,true)},
    push(chunk:string){
      pending+=chunk
      const lines=pending.split(/\r?\n/)
      pending=lines.pop()!
      for(const value of lines)line(value)
    },
    finish():Output{
      if(pending)line(pending)
      if(data.length)event(data.join("\n"))
      data=[];pending=""
      const toolCall=tool?.result()
      if(!structure&&!text.trim()&&!tool?.activity&&!search.executed&&!Object.keys(usage).length)upstreamError=true
      if(toolCall&&ended&&!upstreamError)complete=true
      return {native,search,...(tool?.activity?{toolActivity:true}:{}),...(toolCall?{toolCall}:{}),usageOK,usage:Object.keys(usage).length?completeUsage(protocol,usage):undefined,text:text.trim(),model:typeof model==="string"?model:"",
        structure,ended,...(truncated?{truncated}:{}),complete:complete&&!upstreamError,incremental,invalid:upstreamError,modelChanged}
    }
  }
}
