import test from "node:test"
import assert from "node:assert/strict"
import {EventEmitter} from "node:events"
import {mkdirSync,readFileSync,rmSync} from "node:fs"
import {resolve} from "node:path"
import {randomUUID} from "node:crypto"
import {syncBuiltinESMExports} from "node:module"
import dns from "node:dns/promises"
import https from "node:https"
import {admin,browser,instance,login,member,random} from "./support.mjs"
import {createApp} from "../server/app.ts"
import {captureMessages} from "../src/capture-types.ts"
import {activeBank,installFingerprints} from "../server/fingerprint/repository.ts"
import {fingerprintFileSchema,storedBankSchema} from "../server/fingerprint/schema.ts"

const path="ops/fingerprints/capture",library="ops/fingerprints"
const input={revision:1,address:"https://qa-capture.example/private/v1",protocol:"openai",model:"qa/claude-dev-9.1",
  id:"claude-lab-9.1",label:"QA Lab 9.1",aliases:["qa-lab"],token:random(),authorized:true}
const labeled=JSON.parse(readFileSync(new URL("./fixtures/dubias-claude-56.json",import.meta.url),"utf8")).groups.flatMap(group=>group.samples)

// Deterministic QA-only distribution. Holdouts use distinct prompts, lengths and sequences.
const numbers=(index,count)=>Array.from({length:count},(_,i)=>(i*i*17+i*31+index*41+(index+i)%7*index*19+(i%37)*(i%11)*13)%63+1)
function gateway(t){
  const state={calls:0,rows:[],active:0,peak:0,cancelled:0,host:"93.184.216.34",reply:numbers,requests:[]}
  t.mock.method(dns,"lookup",async()=>[{address:state.host,family:4}])
  syncBuiltinESMExports()
  t.after(()=>{t.mock.restoreAll();syncBuiltinESMExports()})
  t.mock.method(https,"request",(opts,receive)=>{
    const request=new EventEmitter()
    request.end=raw=>{
      const body=JSON.parse(raw)
      state.requests.push({opts,body})
      const count=Number(/(\d+) 个 1 到 355/.exec(body.messages[0].content)[1])
      const index=state.calls++
      state.peak=Math.max(state.peak,++state.active)
      const abort=()=>{
        state.active--
        state.cancelled++
        request.emit("error",new Error("upstream echoed "+input.token))
      }
      opts.signal.addEventListener("abort",abort,{once:true})
      const row=state.reply(index,count)
      if(row===null)return
      state.rows.push(row)
      setImmediate(()=>{
        if(opts.signal.aborted)return
        opts.signal.removeEventListener("abort",abort)
        state.active--
        const response=new EventEmitter()
        response.destroy=()=>{}
        response.statusCode=typeof row==="number"?row:200
        receive(response)
        const text=Array.isArray(row)?row.join(","):input.token
        const result={model:body.model,choices:[{message:{content:text},finish_reason:"stop"}]}
        if(state.incomplete){
          result.choices[0].delta={content:text}
          response.emit("data",Buffer.from("data: "+JSON.stringify(result)+"\n\n"))
        }else response.emit("data",Buffer.from(JSON.stringify(result)))
        response.emit("end")
      })
    }
    return request
  })
  return state
}

async function finished(ops){
  for(let i=0;i<8;i++){
    // The fixture dispatches one reply per event loop turn, up to 52 replies.
    for(let j=0;j<8;j++)await new Promise(setImmediate)
    const {job}=await ops(path)
    if(!["running","validating"].includes(job.status))return job
  }
  assert.fail("capture did not finish")
}

test("自采仅限型号管理员，验证授权、地址、用量和内置型号冲突后才会发送请求",async t=>{
  const {app}=await instance(t,"live","capture_permissions")
  const ops=await admin(app),{request}=await browser(app),upstream=gateway(t)
  const reader=await member(app,"CaptureReader")
  const {member:{id}}=await reader("account")
  await ops("ops/access",{id,role:"admin",permissions:["messages"]})
  await reader("account/operator",{})
  await request(path,undefined,401)
  await request(path,input,401)
  await reader(path,undefined,403)
  await reader(path,input,403)
  await ops(path,input,403,{"csrf-token":""})
  for(const suffix of ["/cancel","/publish","/remove"]){
    await reader(path+suffix,{},403)
    await ops(path+suffix,{},403,{"csrf-token":""})
  }
  const invalid=[{authorized:false},{revision:0},{train:29},{train:41},{holdout:10},{timeoutSeconds:9},{concurrency:5},
    {address:"http://test.example"},{address:"https://localhost"},{address:"https://example.org/v1?key=secret"},
    {label:input.token},{model:input.token},{token:"a\nb"},{maxOutputTokens:99999}]
  for(const [i,change] of invalid.entries())
    await ops(path,{...input,...change},400,{"x-forwarded-for":"198.51.100."+(100+i)})
  await ops(path,{...input,revision:2},409)
  for(const change of [{id:"claude-opus-5.6"},{aliases:["deepseek-flash"]},{model:"provider/claude-sonnet-5-6-thinking"}])
    assert.equal((await ops(path,{...input,...change},409)).error,captureMessages.conflict)
  await ops(path+"/remove",{id:"claude-opus-5.6",revision:1},409)
  upstream.host="127.0.0.1"
  await ops(path,input)
  assert.equal((await finished(ops)).status,"failed")
  assert.equal(upstream.calls,0)
})

test("独立验证全部命中后才能发布，公开数据不含训练序列，撤回后可恢复历史版本",async t=>{
  const {app,db}=await instance(t,"live","capture_publish")
  const ops=await admin(app),{request}=await browser(app),upstream=gateway(t)
  const before=await ops(library)
  await ops("ops/models",{id:"qa-captured",name:input.label,alias:input.model,brand:"claude",family:"Claude",vendor:"QA",type:"通用"})
  const plan=async()=>(await request("verification/plans")).find(row=>row.alias===input.model).numeric
  assert.deepEqual((await plan()).referenceIds,[])
  const {jobId,status}=await ops(path,input)
  assert.equal(status,"running")
  const ready=await finished(ops)
  assert.equal(ready.status,"ready",ready.error)
  assert.equal(ready.completed,48)
  assert.equal(ready.trainUsable,36)
  assert.equal(ready.holdoutUsable,12)
  assert.equal(ready.groups.length,4)
  assert.ok(ready.groups.every(item=>item.passed&&item.topModel===input.id&&item.weight>0&&item.weight<=1))
  assert.equal(upstream.peak,3)
  assert.equal(upstream.calls,48)
  assert.equal(new Set(upstream.rows.map(row=>row.length)).size,48)
  for(const {opts,body} of upstream.requests){
    assert.equal(opts.host,"93.184.216.34")
    assert.equal(opts.servername,"qa-capture.example")
    assert.equal(opts.path,"/private/v1/chat/completions")
    assert.equal(opts.headers.Authorization,"Bearer "+input.token)
    assert.equal(body.model,input.model)
    assert.equal(body.max_tokens,16384)
    assert.equal(body.stream,true)
    assert.ok(!JSON.stringify(body).includes(input.token))
  }
  assert.deepEqual(await ops(library),before)
  await ops(path,input,409)
  await ops(path+"/publish",{jobId,revision:2},409)
  await ops(path+"/publish",{jobId:randomUUID(),revision:1},404)
  const result=await ops(path+"/publish",{jobId,revision:1})
  await ops(path+"/publish",{jobId,revision:1},409)
  assert.equal(result.revision,2)
  assert.deepEqual(result.references.filter(ref=>ref.local).map(ref=>ref.id),[input.id])
  assert.notEqual(result.activeId,before.activeId)
  assert.deepEqual((await plan()).referenceIds,[input.id])
  const state=await ops(path)
  assert.equal(state.job.status,"published")
  const count=upstream.rows.slice(0,36).reduce((n,row)=>n+row.length,0)
  assert.deepEqual(state.items,[{id:input.id,label:input.label,aliases:[...input.aliases,input.model],model:input.model,
    protocol:input.protocol,samples:36,numbers:count,capturedAt:state.items[0].capturedAt}])
  const ref=(await request("verification/library")).references.find(x=>x.id===input.id)
  assert.equal(ref.local,true)
  assert.equal(ref.samples,36)
  assert.equal(ref.numbers,count)
  const raw=await request("verification/identity-reference")
  assert.deepEqual(raw.numeric.models.filter(row=>row.local).map(row=>row.id),[input.id])
  const exported=await ops(library+"/"+result.activeId+"/export")
  assert.equal(fingerprintFileSchema.safeParse(exported).success,true)
  assert.deepEqual(raw.numeric,exported.numeric)
  const [stored]=await db.rows("SELECT profile FROM fingerprint_banks WHERE bank_id=?",[result.activeId])
  const profile=storedBankSchema.parse(JSON.parse(stored.profile))
  assert.deepEqual(profile.local.items[0].samples,upstream.rows.slice(0,36))
  await ops(library+"/import",profile,400)
  for(const data of [raw,exported,state,result]){
    assert.equal(data.local,undefined)
    assert.ok(!JSON.stringify(data).includes(JSON.stringify(upstream.rows[0])))
  }
  const audit=await db.rows("SELECT * FROM audit_events")
  for(const secret of [input.token,"qa-capture.example","/private/v1","第一反应"]){
    assert.ok(!JSON.stringify([audit,profile,ready,state,raw,exported]).includes(secret))
  }
  await installFingerprints(db)
  assert.equal((await activeBank(db)).id,result.activeId)
  await ops(path+"/remove",{id:input.id,revision:1},409)
  const removed=await ops(path+"/remove",{id:input.id,revision:2})
  assert.equal(removed.activeId,before.activeId)
  assert.deepEqual((await ops(path)).items,[])
  assert.deepEqual((await plan()).referenceIds,[])
  await ops(library+"/activate",{id:result.activeId,revision:removed.revision})
  assert.deepEqual((await ops(path)).items,state.items)
})

test("取消中断所有在途请求，鉴权失败及限流停止派发且不泄露上游报文",async t=>{
  const {app}=await instance(t,"live","capture_cancel")
  const ops=await admin(app),upstream=gateway(t)
  upstream.reply=()=>null
  const {jobId}=await ops(path,input)
  assert.equal(upstream.active,3)
  await ops(path,input,409)
  await ops(path+"/publish",{jobId,revision:1},409)
  await ops(path+"/cancel",{jobId:randomUUID()},404)
  const cancelled=await ops(path+"/cancel",{jobId})
  assert.equal(cancelled.status,"cancelled")
  assert.equal(upstream.active,0)
  assert.equal(upstream.cancelled,3)
  assert.equal(upstream.calls,3)
  assert.equal((await ops(path)).job.status,"cancelled")
  for(const [code,message] of [[401,captureMessages.auth],[429,captureMessages.limited]]){
    const before=upstream.calls
    upstream.reply=index=>index===before+1?code:null
    await ops(path,{...input,concurrency:3})
    const failure=await finished(ops)
    assert.equal(upstream.calls-before,3)
    assert.equal(upstream.active,0)
    assert.equal(failure.error,message)
    assert.equal(failure.status,"failed")
    assert.ok(!JSON.stringify(failure).includes(input.token))
  }
})

test("训练不足、留出样本复用、候选不符和发布版本过期均不写入新版本",async t=>{
  const {app}=await instance(t,"live","capture_reject")
  const ops=await admin(app),upstream=gateway(t)
  const before=await ops(library)
  const start={...input,train:30,holdout:9,concurrency:1}
  for(const [scenario,expected] of [["interrupted","training"],["short","training"],["duplicate","holdout"],["mismatch","mismatch"]]){
    const offset=upstream.calls
    upstream.incomplete=scenario==="interrupted"
    upstream.reply=(index,count)=>{
      index-=offset
      if(scenario==="short")return [2,4,6]
      if(index<30)return numbers(index,count)
      if(scenario==="duplicate")return numbers(0,count)
      return labeled[index-30].numbers
    }
    const {jobId}=await ops(path,start)
    const rejected=await finished(ops)
    assert.equal(rejected.status,"failed")
    assert.equal(rejected.error,captureMessages[expected])
    if(scenario==="short")assert.equal(upstream.calls-offset,1)
    if(scenario==="mismatch")assert.ok(rejected.groups.some(row=>!row.passed))
    await ops(path+"/publish",{jobId,revision:1},409)
    assert.deepEqual(await ops(library),before)
  }
  const offset=upstream.calls
  upstream.reply=(index,count)=>numbers(index-offset,count)
  const {jobId}=await ops(path,{...start,concurrency:4})
  assert.equal((await finished(ops)).status,"ready")
  const next=await ops(library+"/activate",{id:before.activeId,revision:1})
  await ops(path+"/publish",{jobId,revision:1},409)
  await ops(path+"/publish",{jobId,revision:next.revision},409)
  assert.deepEqual(await ops(library),next)
  assert.equal((await ops(path+"/cancel",{jobId})).status,"cancelled")
})

test("自采结果持久化且同 ID 重新采集只替换本地参考，旧版本保留原始统计",async t=>{
  mkdirSync(resolve(".runtime","tmp"),{recursive:true})
  const file=resolve(".runtime","tmp","qa-capture-"+randomUUID()+".db")
  const env={DATA_MODE:"live",DB_CLIENT:"sqlite",SQLITE_PATH:file,SESSION_SECRET:random(),AUTH_KEY:random()}
  const launch=()=>createApp({env,staticFiles:false,worker:false})
  const original=await launch()
  let restart
  t.after(async()=>{
    if(restart)await restart.app.close()
    else await original.app.close()
    for(const suffix of ["","-wal","-shm"])rmSync(file+suffix,{force:true})
  })
  const ops=await admin(original.app),upstream=gateway(t)
  const start=await ops(path,input)
  assert.equal((await finished(ops)).status,"ready")
  const published=await ops(path+"/publish",{jobId:start.jobId,revision:1})
  await original.app.close()
  restart=await launch()
  const {request}=await browser(restart.app)
  await request("session/login",login)
  const resumed=await request(path)
  assert.equal(resumed.job,undefined)
  assert.equal(resumed.activeId,published.activeId)
  assert.equal(resumed.items[0].samples,36)
  assert.equal(upstream.calls,48)
  upstream.reply=(index,count)=>numbers(index-48,count)
  const renewal=await request(path,{...input,label:"New label",train:30,holdout:9,revision:resumed.revision})
  assert.equal((await finished(request)).status,"ready")
  const next=await request(path+"/publish",{jobId:renewal.jobId,revision:resumed.revision})
  assert.notEqual(next.activeId,published.activeId)
  assert.equal(next.references.length,published.references.length)
  const local=next.references.filter(ref=>ref.id===input.id)
  assert.equal(local.length,1)
  assert.equal(local[0].label,"New label")
  assert.equal(local[0].samples,30)
  const previous=await request(library+"/activate",{id:published.activeId,revision:next.revision})
  assert.deepEqual(previous.references,published.references)
  assert.deepEqual((await request(path)).items,resumed.items)
})
