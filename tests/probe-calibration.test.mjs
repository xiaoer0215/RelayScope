import test from "node:test"
import assert from "node:assert/strict"
import {EventEmitter} from "node:events"
import {readFileSync} from "node:fs"
import {parseNumericReply} from "../src/chanshui-numeric.ts"
import {replaySignals} from "../src/chanshui-replay.ts"
import {manualReply,validateSamples} from "../src/identity-samples.ts"
import {measurePosterior} from "../server/fingerprint/posterior.ts"
import {cacheResult,nativeCheck,runChannel} from "../server/probe/channel.ts"
import {checkInjection} from "../server/probe/injection.ts"
import {streamReader} from "../server/probe/protocol.ts"
import {checkTool} from "../server/probe/tool-check.ts"
import {ProbeFailure,rejectUpstream} from "../server/probe/transport.ts"
import {runSuite} from "../server/probe/run.ts"
import {defaultSuite} from "../server/suites.ts"

const signal=new AbortController().signal
const progress={completed:1,requestCount:1,total:1,detectors:[],startedAt:1}
const valid={sse:true,structure:true,complete:true,ended:true,text:"OK",incremental:true}
const simpleModel={id:"mock",alias:"model",brand:"openai",name:"Mock"}
const suite={...defaultSuite(simpleModel),taskEngine:"custom",tasks:[1,2,3,4,5,6].map(n=>({prompt:"Q"+n,expected:"OK"}))}

test("正文回放与型号归因分开解析，插入说明不会制造或隐藏循环",()=>{
  const range=(first,n)=>Array.from({length:n},(_,i)=>first+i)
  const cycle=[...range(1,90),...range(1,15)]
  const prefix=range(220,50)
  const answer="1..355: "+prefix.join(" ")+" seventy "+cycle.join(" ")
  const parsed=parseNumericReply(answer)
  assert.deepEqual(parsed.numbers,cycle)
  assert.deepEqual(parsed.bodyNumbers,[...prefix,...cycle])
  assert.deepEqual(replaySignals([{...parsed,requested:160}]),[])
  const split="１..３５５："+cycle.slice(0,43).join(",")+" seventy "+cycle.slice(43).join(",")
  const [manual]=validateSamples([{...manualReply(split),requested:108}])
  assert.equal(manual.numbers.length,62)
  assert.deepEqual(manual.bodyNumbers,cycle)
  assert.deepEqual(replaySignals([manual]),["fp_cyclic_wrap"])
  assert.deepEqual(replaySignals([{...manual,requested:90}]),[])
  assert.deepEqual(parseNumericReply("1 2 3 x 4 5 6"),{numbers:[1,2,3]})
})

test("输入负漂移在首尾对照相等时也抑制分词器误判，保留正匹配",async()=>{
  const bank=JSON.parse(readFileSync(new URL("../server/data/numeric-reference.json",import.meta.url),"utf8")).tokenizer
  for(const [setting,expected] of [["auto","match"],["cl100k","ambiguous"]]){
    const tokens=[3488,3514,30,3509,3510,58,30,3502,3508,3528,37,3523,3516,3488]
    const result=await measurePosterior(bank,"gpt-6.3-astra",setting,14,async()=>tokens.shift())
    assert.equal(result.baselineDrift,false)
    assert.equal(result.variableInput,true)
    assert.equal(result.state,expected)
  }
})

test("有效斜率的负截距按零处理，正截距和独立缓存证据仍保留，短请求超时不覆盖主结果",async()=>{
  for(const [offset,threshold,method,expected] of [[-5,4096,"cache",0],[520,4096,"visible",520],[-5,3600,"cache",496]]){
    const evidence={protocol:"anthropic",calls:[]}
    const result=await checkInjection(async(prompt,options)=>{
      if(prompt==="hi")throw new ProbeFailure("timeout","timeout")
      const total=Math.max(1,Math.round(options.system.length*.38+offset)),write=total>=threshold?total:0
      return {complete:true,usage:{inputTokens:total-write,cacheWriteTokens:write}}
    },"claude-opus-4-6",signal,evidence,progress,undefined,{model:"claude-opus-4-6",source:"suite",tokens:10})
    assert.equal(evidence.injection.method,method)
    assert.ok(Math.abs(evidence.injection.tokens-expected)<(threshold<4096?9:1))
    assert.equal(evidence.injection.hi.state,"inconclusive")
    assert.equal(result.detectors.at(-1).status,expected?"warning":"passed")
  }
})

test("工具回执容许正常说明，拒绝截断、附加标识符、换行拼接及额外调用",async()=>{
  const variants=[
    [value=>"查询成功，**"+value+"**。","passed"],
    [value=>"ok: "+value+"!","passed"],
    [value=>value.slice(1),"invalid"],
    [value=>"x"+value,"invalid"],
    [value=>value+"-more","invalid"],
    [value=>value.slice(0,8)+"\n"+value.slice(8),"invalid"],
    [value=>value,"invalid",true]
  ]
  for(const [render,expected,secondCall] of variants){
    const evidence={protocol:"openai",calls:[]}
    let receipt
    await checkTool(async(prompt,{tool})=>{
      const sample=prompt.match(/set to ([a-f0-9]+)/)[1]
      if(tool.step==="call")return {...valid,toolCall:{name:"lookup_sample",id:"first",args:{sample}}}
      receipt=tool.value
      assert.match(receipt,/^[0-9a-f]{24}$/)
      const reader=streamReader("openai",true)
      const delta={content:render(receipt)}
      if(secondCall)delta.tool_calls=[{index:0,id:"again",function:{name:"lookup_sample",arguments:"{}"}}]
      reader.push("data: "+JSON.stringify({choices:[{delta,finish_reason:"stop"}]})+"\n\ndata: [DONE]\n\n")
      return {...reader.finish(),sse:true}
    },signal,evidence,progress)
    assert.equal(evidence.toolCheck.state,expected)
    assert.equal(JSON.stringify(evidence).includes(receipt),false)
  }
})

test("纯文本拒调工具可判定，断流、空内容或超时不提供工具证据",async()=>{
  for(const [reply,state] of [[valid,"invalid"],[{...valid,ended:false},"unavailable"],[{...valid,text:""},"unavailable"],[undefined,"unavailable"]]){
    const evidence={protocol:"openai",calls:[]}
    const result=await checkTool(async()=>{
      if(!reply)throw new ProbeFailure("timeout","timeout",false,{inputTokens:17})
      return reply
    },signal,evidence,progress)
    assert.equal(evidence.toolCheck.state,state)
    assert.equal(result.detectors[0].status,state==="invalid"?"failed":"insufficient")
    if(!reply)assert.equal(evidence.usage.inputTokens,17)
  }
})

test("Responses 隐式零写缓存允许一次单块轻微回落，拒绝多块丢失、连续侵蚀和虚增",()=>{
  const chain=(reads,protocol="responses",write=0)=>reads.map(cacheReadTokens=>({
    status:"complete",protocol,usage:{inputTokens:2400,cacheReadTokens,cacheWriteTokens:write}
  }))
  const reads=[0,1024,1536,1920,2048,1920]
  assert.equal(cacheResult(chain(reads)).passed,true)
  assert.equal(cacheResult(chain([0,1024,1536,1920,2048,2176])).passed,true)
  assert.equal(cacheResult(chain([0,1024,1536,1920,2048,1792])).passed,false)
  assert.equal(cacheResult(chain([0,1024,1536,2048,1920,1792])).passed,false)
  assert.equal(cacheResult(chain([0,1024,1536,1920,2048,2600])).passed,false)
  assert.equal(cacheResult(chain([0,256,512,768,1024,896])).passed,false)
  assert.equal(cacheResult(chain(Array(6).fill(1024))).passed,false)
  assert.equal(cacheResult(chain(Array(6).fill(0))).known,false)
  assert.equal(cacheResult(chain(reads,"anthropic")).passed,false)
  assert.equal(cacheResult(chain(reads,"responses",10)).passed,false)
  const reader=streamReader("responses")
  reader.json(JSON.stringify({status:"completed",output:[],usage:{input_tokens:2200,cache_read_tokens:2048,cache_write_tokens:0}}))
  const parsed=reader.finish()
  assert.equal(parsed.usage.cacheReadTokens,2048)
  assert.equal(parsed.usage.cacheWriteTokens,0)
})

test("网关错误体、纯心跳及中断不作为原生协议或联网异常证据，正文中的错误文本不触发停排",async()=>{
  for(const row of [{error:{code:"gateway_concurrency_limit"}},{type:"response.failed",response:{error:{code:"gateway_concurrency_limit"}}},
    {status:"failed",code:"gateway_concurrency_limit",message:"limit"},{code:"gateway_concurrency_limit",message:"limit"}]){
    const reader=streamReader("responses")
    reader.push("data: "+JSON.stringify(row)+"\n\n")
    const result=reader.finish()
    assert.equal(reader.capacityBlocked,true)
    assert.equal(result.invalid,true)
    assert.equal(nativeCheck("gpt-6","responses",result),undefined)
  }
  const heartbeat=streamReader("responses")
  heartbeat.push(":ping\n\n")
  assert.equal(heartbeat.finish().invalid,true)
  const content=streamReader("openai")
  content.push('data: {"choices":[{"delta":{"content":"gateway_concurrency_limit"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n')
  assert.equal(content.finish().complete,true)
  assert.equal(content.capacityBlocked,false)
  const interrupted={protocol:"anthropic",calls:[]}
  const outcome=await checkInjection(async()=>({...valid,ended:false,usage:{inputTokens:100}}),
    "claude-opus-4-6",signal,interrupted,progress)
  assert.equal(interrupted.injection.issue,"request")
  assert.equal(interrupted.usage.inputTokens,100)
  assert.equal(outcome.detectors[0].status,"insufficient")
  const plan={injection:false,tools:false,vision:false,cache:false,native:false,web:true}
  for(const [reply,known] of [[{...valid,ended:false},false],[{...valid,complete:false},false],[{...valid,text:""},false],[valid,true]]){
    const evidence={protocol:"responses",calls:[]}
    const result=await runChannel(plan,async()=>reply,"gpt-6",signal,evidence,progress)
    assert.deepEqual(evidence.web,{known,passed:false,requests:1})
    assert.equal(result.detectors[0].status,known?"warning":"insufficient")
  }
})

test("余额不足立即停止后续任务，保留先前结果和已知用量，不保留错误原文",async()=>{
  let count=0
  const result=await runSuite(suite,simpleModel,"openai",async()=>{
    count++
    if(count===2)throw new ProbeFailure(402,"billing-private")
    return {...valid,model:simpleModel.alias,usage:{inputTokens:7,outputTokens:3}}
  },undefined,false,{personal:true,concurrent:{concurrency:1}})
  assert.equal(count,2)
  assert.equal(result.partial,"upstream")
  assert.equal(result.usage.totalTokens,10)
  assert.equal(result.validReplies,1)
  assert.equal(JSON.stringify(result).includes("billing-private"),false)
})

test("参数反馈仅交给内存分类器，拒绝非结构化、超长、资源受限和其他状态的反馈",async()=>{
  const raw=JSON.stringify({error:{message:"parameter-private"}})
  const cases=[[400,raw,true],[422,raw,true],[503,raw,false],[400,"parameter-private",false],[422,"{invalid",false],
    [400,JSON.stringify({error:{message:"parameter-private",code:"gateway_concurrency_limit"}}),false],
    [400,JSON.stringify({error:{message:"parameter-private"+"z".repeat(8300)}}),false],[402,raw,false]]
  for(const [status,body,expected] of cases){
    const res=Object.assign(new EventEmitter(),{destroy(){this.destroyed=true}})
    const seen=[]
    const cause=await new Promise(resolve=>{
      rejectUpstream(res,resolve,status,message=>seen.push(message))
      res.emit("data",Buffer.from(body))
      res.emit("end")
    })
    assert.equal(res.destroyed,true)
    assert.equal(cause.code,status)
    assert.deepEqual(seen,expected?["parameter-private"]:[])
    assert.doesNotMatch(String(cause)+JSON.stringify(cause),/parameter-private/)
    if(status===402)assert.equal(cause.stopsRun,true)
  }
})
