import test from "node:test"
import assert from "node:assert/strict"
import {syncBuiltinESMExports} from "node:module"
import dns from "node:dns/promises"
import https from "node:https"
import {EventEmitter} from "node:events"
import {singleUseClient,ProbeFailure} from "../server/probe/transport.ts"
import {runSuite} from "../server/probe/run.ts"
import {defaultSuite} from "../server/suites.ts"
import {replaySignals} from "../src/chanshui-replay.ts"

function upstream(t,respond){
  t.mock.method(dns,"lookup",async()=>({address:"93.184.216.34",family:4}))
  syncBuiltinESMExports()
  t.after(()=>{t.mock.restoreAll();syncBuiltinESMExports()})
  const calls=[]
  t.mock.method(https,"request",(options,receive)=>{
    const req=new EventEmitter()
    req.end=body=>{
      const res=Object.assign(new EventEmitter(),{statusCode:200,headers:{"content-type":"text/event-stream"},destroy(){this.destroyed=true;this.emit("aborted")}})
      calls.push({res,options,body:JSON.parse(body)})
      respond({req,res,options,receive:()=>receive(res),send:chunk=>res.emit("data",Buffer.from(chunk))})
    }
    return req
  })
  return calls
}
const client=(protocol,signal=new AbortController().signal)=>singleUseClient("https://example.org","model",protocol,"temporary-test",signal,true)
const sse=v=>"data: "+(typeof v==="string"?v:JSON.stringify(v))+"\r\n\r\n"
const chat=(content,reason=null)=>({model:"model",choices:[{delta:{content},finish_reason:reason}]})

test("只有真实的网关响应才归为 HTTP 502，连接超时与不完整的响应单独标记且不重发",async t=>{
  const kinds=["timeout","interrupted","gateway"]
  const calls=upstream(t,({req,res,receive})=>{
    const mode=kinds.shift()
    if(mode==="timeout")return req.emit("error",Object.assign(Error("internal"),{code:"ETIMEDOUT"}))
    res.statusCode=mode==="interrupted"?undefined:502
    receive()
    res.emit("end")
  })
  const ask=await client("openai")
  await assert.rejects(ask("timeout"),error=>error.code==="timeout"&&!error.reason)
  await assert.rejects(ask("incomplete"),error=>error.reason==="interrupted")
  await assert.rejects(ask("gateway"),error=>error.code===502&&!error.reason)
  assert.equal(calls.length,3)
})

test("网关号池耗尽停止排队并保留前序用量，普通参数错误和模型正文不触发此规则",async t=>{
  const responses=[
    {code:400,body:{error:{message:"invalid max_tokens",detail:"no available account"}}},
    {code:503,body:"No available upstream for the requested model"},
    {code:400,body:{error:{message:"No available account "+"a".repeat(8300)}}},
    {code:200},
    {code:400,body:{error:{message:"当前分组无可用渠道。private-marker"}}},
    // These two requests are already in flight when the error arrives.
    {code:200},{code:200}
  ]
  const calls=upstream(t,({res,receive,send})=>{
    const {code,body}=responses.shift()
    res.statusCode=code
    receive()
    if(code===200)send(sse({...chat("no available channel","stop"),usage:{prompt_tokens:4,completion_tokens:7,total_tokens:11}})+sse("[DONE]"))
    else{
      const bytes=Buffer.from(typeof body==="string"?body:JSON.stringify(body))
      send(bytes.subarray(0,26))
      send(bytes.subarray(26))
    }
    res.emit("end")
  })
  const ask=await client("openai")
  await assert.rejects(ask("first"),error=>error.code===400&&!error.stopsRun)
  await assert.rejects(ask("second"),error=>error.code===503&&error.stopsRun)
  await assert.rejects(ask("third"),error=>error.code===400&&!error.stopsRun)
  const model={id:"mock",alias:"model",brand:"openai",name:"Mock"}
  const result=await runSuite({...defaultSuite(model),taskEngine:"custom",tasks:[1,2,3,4,5,6].map(n=>({prompt:"Q"+n,expected:"OK"}))},
    model,"openai",ask,undefined,false,{personal:true})
  assert.equal(result.partial,"upstream")
  assert.equal(result.requestCount,4)
  assert.equal(result.validReplies,3)
  assert.equal(result.usage.totalTokens,33)
  assert.equal(calls.length,7)
  assert.equal(JSON.stringify(result).includes("private-marker"),false)
})
test("流式资源不足事件立即停止等待，保留错误前的已知用量，不回传原始报错",async t=>{
  const calls=upstream(t,({receive,send})=>{
    receive()
    send(sse({type:"message_start",message:{type:"message",role:"assistant",usage:{input_tokens:13}}}))
    send(sse({type:"error",error:{type:"overloaded_error",message:"private-marker"}}))
  })
  const ask=await client("anthropic")
  await assert.rejects(ask("test"),error=>{
    assert.equal(error.usage.inputTokens,13)
    assert.equal(error.stopsRun,true)
    assert.doesNotMatch(String(error)+JSON.stringify(error),/private-marker/)
    return error instanceof ProbeFailure
  })
  assert.equal(calls[0].res.destroyed,true)
})

test("Chat retains trailing usage and closes immediately on DONE even if the server leaves the socket open",async t=>{
  const calls=upstream(t,({receive,send})=>{
    receive()
    const bytes=Buffer.from(sse(chat("鹈鹕"))+sse(chat("","stop")))
    const split=bytes.indexOf("鹈")+1
    send(bytes.subarray(0,split))
    send(bytes.subarray(split))
    send(sse({usage:{prompt_tokens:21,completion_tokens:34,total_tokens:55},choices:[]}))
    send(sse("[DONE]"))
  })
  const ask=await client("openai")
  const out=await ask("draw")
  assert.deepEqual([out.complete,out.ended,out.sse,out.text,out.usage.totalTokens],[true,true,true,"鹈鹕",55])
  assert.ok(calls[0].res.destroyed)
  assert.equal(calls.length,1)
})
test("SSE metadata over 512 KB does not truncate a drawing or a long fingerprint sample",async t=>{
  const calls=upstream(t,({receive,send})=>{
    receive()
    send(sse({type:"response.created",response:{model:"model"}}))
    for(let i=0;i<120;i++)send(sse({type:"response.output_text.delta",delta:"a",padding:"x".repeat(5300)}))
    send(sse({type:"response.completed",response:{status:"completed",usage:{output_tokens:2932}}}))
  })
  const drawing=await (await client("responses"))("draw")
  const ask=await singleUseClient("https://example.org","model","responses","temporary-test",new AbortController().signal)
  const sample=await ask("numbers",{maxOutputTokens:4096})
  for(const output of [drawing,sample]){
    assert.equal(output.text,"a".repeat(120))
    assert.equal(output.usage.outputTokens,2932)
    assert.equal(output.complete,true)
  }
  assert.equal(calls[0].body.max_output_tokens,undefined)
  assert.equal(calls[1].body.max_output_tokens,4096)
  await assert.rejects(ask("short"),/响应过大/)
})
test("non-streaming gateways can finish a drawing on all four protocols without fabricating SSE",async t=>{
  const replies=[
    {model:"model",choices:[{message:{content:"draw"},finish_reason:"stop"}],usage:{prompt_tokens:4,completion_tokens:5}},
    {model:"model",type:"message",content:[{type:"text",text:"draw"}],stop_reason:"end_turn",usage:{input_tokens:4,output_tokens:5}},
    {model:"model",status:"completed",output:[{type:"message",content:[{type:"output_text",text:"draw"}]}],usage:{input_tokens:4,output_tokens:5}},
    {modelVersion:"model",candidates:[{content:{parts:[{text:"draw"}]},finishReason:"STOP"}],usageMetadata:{promptTokenCount:4,candidatesTokenCount:5}}
  ]
  const calls=upstream(t,({res,receive,send})=>{
    res.headers["content-type"]="application/json"
    receive()
    send("\n")
    send("\uFEFF"+JSON.stringify(replies.shift()))
    res.emit("end")
  })
  for(const protocol of ["openai","anthropic","responses","google"]){
    const out=await (await client(protocol))("test")
    assert.deepEqual([out.complete,out.ended,out.sse,out.incremental,out.text,out.usage.totalTokens],[true,true,false,false,"draw",9],protocol)
  }
  assert.equal(calls.length,4)
})
test("protocol truncation is distinct from a timeout, terminal events release the response",async t=>{
  const calls=upstream(t,({receive,send})=>{
    receive()
    send(sse({type:"response.incomplete",response:{status:"incomplete",incomplete_details:{reason:"max_output_tokens"},usage:{input_tokens:12,output_tokens:512}}}))
  })
  const out=await (await client("responses"))("test")
  assert.deepEqual([out.complete,out.truncated,out.usage.outputTokens],[false,true,512])
  assert.equal(calls[0].res.destroyed,true)
})
test("disconnects, response limits and cancellations do not repeat a chargeable request",async t=>{
  const controller=new AbortController()
  const cases=[
    ({req})=>req.emit("error",new Error("reset")),
    ({res,receive})=>{receive();res.emit("aborted")},
    ({receive,send})=>{receive();send(Buffer.alloc(512001))},
    ({res,receive})=>{res.statusCode=429;receive()},
    ({req})=>{controller.abort();req.emit("error",new Error("aborted"))}
  ]
  const calls=upstream(t,args=>cases.shift()(args))
  const ask=await client("anthropic",controller.signal)
  for(const [code,reason] of [[502,"network"],[502,"interrupted"],[502,"oversize"],[429],["timeout"],["timeout"]]){
    await assert.rejects(ask("draw"),err=>err instanceof ProbeFailure&&err.code===code&&err.reason===reason&&!err.message.includes("temporary-test"))
  }
  assert.equal(calls.length,5)
  assert.ok(calls[2].res.destroyed)
})
test("replay rules separate genuine slow shared segments from fast, rotated and wrapped responses",()=>{
  const sample=Array.from({length:300},(_,i)=>i+1)
  const a={numbers:sample,requested:300}
  const b={numbers:[...sample.slice(50),...sample.slice(0,50)],requested:300}
  assert.deepEqual(replaySignals([a,b]),["fp_block_rotation_replay"])
  assert.deepEqual(replaySignals([{...a,numbers:[...sample,...sample.slice(0,15)]}]),["fp_cyclic_wrap"])
  assert.deepEqual(replaySignals([{...a,numbers:[...sample,...sample.slice(0,31)]}]),[])
  assert.deepEqual(replaySignals([{...a,elapsedMs:299}]),["fp_impossible_speed"])
  assert.deepEqual(replaySignals([{...a,elapsedMs:300}]),[])
  const shared={...a,numbers:[...sample.slice(0,260).reverse(),...sample.slice(260)]}
  assert.deepEqual(replaySignals([a,shared]),[])
  // Chanshui 339216d6 requires strictly under 1200 ms for this 40-integer overlap.
  assert.deepEqual(replaySignals([a,{...shared,elapsedMs:1200}]),[])
  assert.ok(replaySignals([a,{...shared,elapsedMs:1199}]).includes("fp_static_replay"))
  assert.ok(replaySignals([a,{...shared,requested:310},{...shared,requested:320}]).includes("fp_fixed_count"))
})
