import test from "node:test"
import assert from "node:assert/strict"
import {completeUsage,correctedUsage,measuredTokens,prefixReading,summarizeCalls} from "../src/usage.ts"
import {requestFor,streamReader} from "../server/probe/protocol.ts"

function read(protocol,...events){
  const parser=streamReader(protocol)
  for(const event of events)parser.push("data: "+JSON.stringify(event)+"\n\n")
  return parser.finish().usage
}

test("各协议逐次汇总输入、缓存、推理和输出，避免把累计事件或子项叠加两次",()=>{
  const messages=read("anthropic",
    {type:"message_start",message:{usage:{input_tokens:20,output_tokens:1,cache_read_input_tokens:140,cache_creation_input_tokens:12}}},
    {type:"message_delta",usage:{output_tokens:29}},
    {type:"message_delta",usage:{output_tokens:31}})
  assert.equal(measuredTokens("anthropic",messages),172)
  assert.equal(messages.totalTokens,203)
  const chat=read("openai",{usage:{prompt_tokens:80,completion_tokens:45,prompt_tokens_details:{cached_tokens:75},completion_tokens_details:{reasoning_tokens:11}}})
  const responses=read("responses",{type:"response.completed",response:{status:"completed",usage:{input_tokens:80,output_tokens:45,input_tokens_details:{cached_tokens:75},output_tokens_details:{reasoning_tokens:11},total_tokens:125}}})
  assert.deepEqual(chat,responses)
  assert.equal(chat.totalTokens,125)
  const google=read("google",{usageMetadata:{promptTokenCount:60,cachedContentTokenCount:20,candidatesTokenCount:27,thoughtsTokenCount:80}})
  assert.equal(google.totalTokens,167)
  assert.equal(completeUsage("google",{...google,totalTokens:170}).totalTokens,170)
  assert.equal(correctedUsage("anthropic",{...messages,totalTokens:51}).totalTokens,203)
  assert.equal(correctedUsage("anthropic",messages).totalTokens,203)
  assert.equal(correctedUsage("openai",chat).totalTokens,125)
})

test("缺失用量保持未知，完整次数独立统计，报告总量有矛盾时保留原值",()=>{
  const rows=[
    {protocol:"openai",usage:{inputTokens:6,outputTokens:10,totalTokens:19}},
    {protocol:"openai",usage:{outputTokens:7}},
    {protocol:"openai",usage:{inputTokens:2,outputTokens:1}},
    {protocol:"openai",status:"failed"}
  ]
  assert.deepEqual(summarizeCalls(rows),{totalRequests:4,reportedRequests:3,completeRequests:2,inconsistent:1,inputTokens:8,outputTokens:18,totalTokens:22})
  assert.equal(summarizeCalls([rows[3]]),undefined)
  assert.equal(read("openai",{usage:{prompt_tokens:-1,completion_tokens:1.5,total_tokens:2e9}}),undefined)
  assert.equal(read("google",{usageMetadata:{candidatesTokenCount:0,promptTokenCount:0}}).totalTokens,0)
})

test("鹈鹕沿用模型默认输出，仅 Messages 设置必填的 max_tokens，实耗按回传统计",()=>{
  for(const protocol of ["openai","responses","google","anthropic"]){
    const {body}=requestFor(protocol,"gpt-5.2","draw","unused",true)
    assert.equal(body.max_tokens??body.max_completion_tokens??body.max_output_tokens??body.generationConfig?.maxOutputTokens,protocol==="anthropic"?16384:undefined)
  }
  for(const used of [651,2300])assert.equal(read("openai",{usage:{completion_tokens:used}}).outputTokens,used)
})

test("短输入需要三次独立对照并扣除输入长度和协议余量，波动较大时不指认固定前缀",()=>{
  const samples=[{bytes:26,tokens:2040},{bytes:58,tokens:2067},{bytes:42,tokens:2051}]
  assert.deepEqual(prefixReading(samples),{count:3,state:"elevated",low:2040,high:2067,excess:1945})
  assert.equal(prefixReading(samples.slice(1)).state,"insufficient")
  assert.equal(prefixReading([...samples,{bytes:60,tokens:100}]).state,"varying")
  assert.equal(prefixReading(samples.map(row=>({...row,tokens:50}))).state,"normal")
})
