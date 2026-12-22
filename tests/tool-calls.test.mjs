import test from "node:test"
import assert from "node:assert/strict"
import {streamReader,requestFor} from "../server/probe/protocol.ts"
import {toolBody} from "../server/probe/tool-protocol.ts"
import {checkTool} from "../server/probe/tool-check.ts"
import {ProbeFailure} from "../server/probe/transport.ts"

const previous={completed:1,requestCount:1,total:1,detectors:[],startedAt:1}
function evidence(protocol){
  return {protocol,validReplies:1,calls:[{stage:"ability",protocol,usage:{inputTokens:1,outputTokens:2,totalTokens:3}}]}
}
function parse(protocol,rows){
  const parser=streamReader(protocol,true)
  for(const row of rows){
    const data="data: "+(row==="[DONE]"?row:JSON.stringify(row))+"\n\n"
    parser.push(data.slice(0,15))
    parser.push(data.slice(15))
  }
  return {...parser.finish(),sse:true}
}
for(const protocol of ["openai","responses","anthropic","google"]){
  test("原生工具调用往返 "+protocol+"，只持久化检测结果和计数",async()=>{
    const e=evidence(protocol)
    const progress=[],id="call_test42",name="lookup_sample"
    let args,receipt
    const result=await checkTool(async(prompt,options)=>{
      const {body}=requestFor(protocol,"test-model",prompt,"unused",false,options)
      const envelope=toolBody(protocol,body,prompt,options.tool)
      if(options.tool.step==="call"){
        assert.ok(JSON.stringify(envelope.tools).includes(name))
        args={sample:prompt.match(/set to ([a-f0-9]+)/)[1]}
        const json=JSON.stringify(args)
        const scenario={
          openai:[{choices:[{delta:{tool_calls:[{index:0,id,function:{name,arguments:json.slice(0,6)}}]}}]},
            {choices:[{delta:{tool_calls:[{index:0,function:{arguments:json.slice(6)}}]},finish_reason:"tool_calls"}]},"[DONE]"],
          responses:[{type:"response.created",response:{model:"test-model"}},
            {type:"response.completed",response:{status:"completed",output:[{type:"function_call",name,arguments:json,call_id:id}]}}],
          anthropic:[{type:"message_start",message:{type:"message",model:"test-model"}},
            {type:"content_block_start",index:0,content_block:{type:"tool_use",input:{},id,name}},
            {type:"content_block_delta",index:0,delta:{type:"input_json_delta",partial_json:json}},
            {type:"message_delta",delta:{stop_reason:"tool_use"}},{type:"message_stop"}],
          google:[{candidates:[{content:{parts:[{functionCall:{name,args}}]},finishReason:"STOP"}]}]
        }
        const response=parse(protocol,scenario[protocol])
        assert.deepEqual(response.toolCall.args,args)
        return {...response,usage:{inputTokens:6,outputTokens:9,totalTokens:15}}
      }
      receipt=options.tool.value
      assert.ok(!prompt.includes(receipt))
      assert.ok(JSON.stringify(envelope).includes(receipt))
      if(protocol==="openai")assert.equal(envelope.messages.at(-1).tool_call_id,id)
      if(protocol==="responses")assert.equal(envelope.input.at(-1).call_id,id)
      if(protocol==="google")assert.deepEqual(envelope.contents.at(-1).parts[0].functionResponse.response,{receipt})
      if(protocol==="anthropic")assert.equal(envelope.messages.at(-1).content[0].tool_use_id,id)
      return {text:receipt,sse:true,structure:true,complete:true,ended:true,usage:{inputTokens:13,outputTokens:3,totalTokens:16}}
    },new AbortController().signal,e,previous,p=>progress.push(p))
    assert.equal(result.completed,3)
    assert.deepEqual(progress.map(p=>p.requestCount),[2,3,3])
    assert.equal(e.toolCheck.state,"passed")
    assert.equal(e.toolCheck.requests,2)
    assert.equal(e.usage.totalTokens,34)
    assert.equal(e.requestCount,3)
    assert.equal(e.validReplies,3)
    for(const value of [args.sample,receipt,id])assert.ok(!JSON.stringify(e).includes(value))
  })
}

test("拒绝不匹配参数，不追加请求，回传未完成与错误回传分别记录",async()=>{
  for(const [mode,expected,count] of [["invalid","invalid",1],["wrong","invalid",2],["error","incomplete",2]]){
    const e=evidence("openai")
    const ask=async(prompt,options)=>{
      const reply={structure:true,complete:true,sse:true,ended:true}
      if(options.tool.step==="call"){
        const sample=mode==="invalid"?"wrong":prompt.match(/set to ([a-f0-9]+)/)[1]
        return {...reply,toolCall:{name:"lookup_sample",args:{sample},id:"call1"}}
      }
      if(mode==="error")throw new ProbeFailure(400,"invalid")
      return {...reply,text:"wrong"}
    }
    await checkTool(ask,new AbortController().signal,e,previous)
    assert.equal(e.toolCheck.state,expected)
    assert.equal(e.toolCheck.requests,count)
    assert.equal(e.usage.totalRequests,1+count)
    assert.equal(e.usage.completeRequests,1)
  }
})
