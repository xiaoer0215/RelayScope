import test from "node:test"
import assert from "node:assert/strict"
import {VerificationJobs} from "../server/probe/jobs.ts"
import {AppError} from "../server/validation.ts"

test("已提交报告遇到迟到的取消请求，任务仍返回该报告",async t=>{
  const jobs=new VerificationJobs()
  t.after(()=>jobs.close())
  const committed=Promise.withResolvers()
  const job=jobs.start("owner",()=>committed.promise)
  committed.resolve({id:"committed-report"})
  jobs.cancel("owner",job.id)
  assert.deepEqual(await jobs.wait("owner",job.id),{id:"committed-report"})
  assert.equal(jobs.read("owner",job.id).progress.status,"completed")
})

test("异步验真任务按会话隔离，返回真实进度并在终态保留结果，过期后清理",async t=>{
  const jobs=new VerificationJobs()
  t.after(()=>jobs.close())
  const gate=Promise.withResolvers()
  const job=jobs.start("owner",async(signal,update)=>{
    update({status:"running",percent:40,completed:2,total:5,requestCount:3,requestTotal:5,startedAt:100,
      currentDetector:"numeric",currentLabel:"数值行为指纹",detectors:[{id:"numeric",label:"数值行为指纹",status:"running",completed:0,total:3}]})
    await gate.promise
    assert.equal(signal.aborted,false)
    return {id:"report-test"}
  })
  assert.equal(jobs.read("other",job.id),undefined)
  assert.throws(()=>jobs.cancel("other",job.id),error=>error.statusCode===404)
  const snapshot=jobs.read("owner",job.id)
  assert.equal(snapshot.progress.completed,2)
  snapshot.progress.detectors[0].completed=999
  assert.equal(jobs.read("owner",job.id).progress.detectors[0].completed,0)
  assert.throws(()=>jobs.start("owner",async()=>({id:"duplicate"})),error=>error.statusCode===429)
  gate.resolve()
  assert.deepEqual(await jobs.wait("owner",job.id),{id:"report-test"})
  const done=jobs.read("owner",job.id)
  assert.equal(done.progress.status,"completed")
  assert.equal(done.progress.percent,100)
  assert.equal(done.reportId,"report-test")
  assert.ok(!("owner" in done)&&!("controller" in done))
  jobs.cleanup(done.progress.finishedAt+300001)
  assert.equal(jobs.read("owner",job.id),undefined)
})
test("任务取消和关闭会终止后续执行，队列上限和错误信息均不泄露私密输入",async t=>{
  const jobs=new VerificationJobs()
  t.after(()=>jobs.close())
  const stalled=async signal=>new Promise((resolve,reject)=>{
    signal.addEventListener("abort",()=>reject(new AppError(408,"cancelled")),{once:true})
  })
  const first=jobs.start("one",stalled)
  jobs.start("two",stalled);jobs.start("three",stalled);jobs.start("four",stalled)
  assert.throws(()=>jobs.start("five",stalled),error=>error.statusCode===429)
  jobs.cancel("one",first.id)
  await assert.rejects(jobs.wait("one",first.id),error=>error.statusCode===408)
  assert.equal(jobs.read("one",first.id).progress.status,"cancelled")
  const sensitive="private-input-not-for-output"
  const failed=jobs.start("one",async()=>{throw Error(sensitive)})
  await assert.rejects(jobs.wait("one",failed.id),error=>!error.message.includes(sensitive))
  assert.ok(!JSON.stringify(jobs.read("one",failed.id)).includes(sensitive))
  await jobs.close()
  assert.equal(jobs.read("two",first.id),undefined)
})
