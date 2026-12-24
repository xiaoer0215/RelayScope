import type {Protocol} from "../../src/data.ts"

// The only available function is a local lookup with a single generated argument.
// Keep the native call envelope in memory only for the immediately following turn.
export const functionName="lookup_sample"
export type ToolCall={name:string,id?:string,args:unknown,context?:unknown[]}
export type ToolRound={step:"call"}|{step:"result",call:ToolCall,value:string}
const parameters={type:"object",properties:{sample:{type:"string"}},required:["sample"],additionalProperties:false}
const definition={name:functionName,description:"Look up the receipt for this sample.",parameters}

export function toolBody(protocol:Protocol,base:object,prompt:string,round:ToolRound){
  const next=round.step==="result"?round:undefined
  const user={role:"user",content:prompt}
  const call=next?.call,output=JSON.stringify({receipt:next?.value})
  switch(protocol){
    case "anthropic":
      return {...base,tools:[{name:functionName,description:definition.description,input_schema:parameters}],
        messages:call?[user,{role:"assistant",content:[{type:"tool_use",id:call.id,name:call.name,input:call.args}]},
          {role:"user",content:[{type:"tool_result",tool_use_id:call.id,content:output}]}]:[user]}
    case "google":{
      const first={role:"user",parts:[{text:prompt}]}
      const {additionalProperties,...schema}=parameters
      return {...base,tools:[{functionDeclarations:[{...definition,parameters:schema}]}],
        contents:call?[first,{role:"model",parts:call.context},{role:"user",parts:[{functionResponse:{name:call.name,id:call.id,response:{receipt:next?.value}}}]}]:[first]}
    }
    case "responses":
      return {...base,tools:[{type:"function",...definition}],include:["reasoning.encrypted_content"],
        input:call?[user,...call.context??[],{type:"function_call",call_id:call.id,name:call.name,arguments:JSON.stringify(call.args)},
          {type:"function_call_output",call_id:call.id,output}]:[user]}
    case "openai":
      return {...base,tools:[{type:"function",function:definition}],
        messages:call?[user,{role:"assistant",content:null,tool_calls:[{type:"function",id:call.id,function:{name:call.name,arguments:JSON.stringify(call.args)}}]},
          {role:"tool",tool_call_id:call.id,content:output}]:[user]}
  }
}

type StreamEvent={
  type?:string,index?:number,item?:{type?:string},content_block?:{type?:string,id?:string,name?:string,input?:unknown},
  delta?:{type?:string,partial_json?:string,stop_reason?:string},
  response?:{status?:string,output?:{type:string,name?:string,call_id?:string,arguments?:string}[]},
  choices?:{finish_reason?:string,delta?:{tool_calls?:{index?:number,id?:string,function?:{name?:string,arguments?:string}}[]}}[],
  candidates?:{finishReason?:string,content?:{parts?:{functionCall?:{id?:string,name?:string,args?:unknown}}[]}}[]
}
export function toolReader(protocol:Protocol){
  let name="",id:string|undefined,args:unknown,raw="",block=-1,closed=false,invalid=false,activity=false
  const context:unknown[]=[]
  function observe(row:StreamEvent){
    if(protocol==="openai"){
      const first=row.choices?.[0]
      const calls=first?.delta?.tool_calls
      if(Array.isArray(row.choices)&&row.choices.some(choice=>choice?.delta?.tool_calls?.length||choice?.finish_reason==="tool_calls"))activity=true
      if(Array.isArray(calls))for(const part of calls){
        if(!part||part.index!==0||part.id&&id&&part.id!==id){invalid=true;return}
        id=part.id||id
        name+=part.function?.name??""
        raw+=part.function?.arguments??""
      }
      if(first?.finish_reason)closed=first.finish_reason==="tool_calls"
    }else if(protocol==="anthropic"){
      if(row.type==="content_block_start"&&row.content_block?.type==="tool_use"){
        activity=true
        if(block!==-1||typeof row.index!=="number"){invalid=true;return}
        block=row.index
        name=row.content_block.name??""
        id=row.content_block.id
        args=row.content_block.input
      }
      if(row.type==="content_block_delta"&&row.index===block&&row.delta?.type==="input_json_delta")raw+=row.delta.partial_json??""
      if(row.type==="message_delta"){closed=row.delta?.stop_reason==="tool_use";activity ||=closed}
    }else if(protocol==="google"){
      const first=row.candidates?.[0],parts=first?.content?.parts
      if(Array.isArray(row.candidates)&&row.candidates.some(c=>Array.isArray(c?.content?.parts)&&c.content.parts.some(part=>part?.functionCall)))activity=true
      if(Array.isArray(parts))for(const part of parts){
        const call=part?.functionCall
        if(!call)continue
        if(context.length){invalid=true;return}
        name=call.name??""
        id=call.id
        args=call.args
        context.push(part)
      }
      if(first?.finishReason)closed=first.finishReason==="STOP"
    }else if(row.item?.type==="function_call"||row.type==="response.function_call_arguments.delta"){
      activity=true
    }else if(row.type==="response.completed"&&row.response?.status==="completed"){
      const items=row.response.output
      if(!Array.isArray(items))return
      const calls=items.filter(item=>item?.type==="function_call")
      activity ||=calls.length>0
      if(calls.length!==1){invalid=true;return}
      const call=calls[0]
      name=call.name??""
      id=call.call_id
      raw=call.arguments??""
      for(const item of items)if(item?.type==="reasoning")context.push(item)
      closed=true
    }
  }
  function result():ToolCall|undefined{
    if(!closed||invalid||typeof name!=="string"||!name)return
    if(raw){
      try{args=JSON.parse(raw)}catch{args=undefined}
    }
    return {name,id,args,context}
  }
  return {observe,result,get activity(){return activity}}
}
