import test from "node:test"
import assert from "node:assert/strict"
import {baselineTemplate,previewBaseline} from "../src/baseline.ts"
import {suiteInput,defaultSuite,suiteUsageReference} from "../server/suites.ts"

const model={id:"qa-model",alias:"qa-target",name:"QA",brand:"openai"}
const input=()=>({
  targetModel:model.alias,controlModel:"qa-control",batch:"batch-123",
  questions:Array.from({length:6},(_,i)=>({prompt:"题目 "+i,target:["B","B","B","A","B"],control:["A","A","A"]}))
})
test("基线导入只保留能稳定区分两个型号的题目，发布草稿不含逐轮回答",()=>{
  const d=input()
  d.questions.push({prompt:"两边相同",target:["A","A","A"],control:["A","A","A"]},
    {prompt:"未到八成",target:["A","A","D"],control:["C","C","C"]},
    {prompt:"对照平票",target:["A","A","A"],control:["C","D","C","D"]})
  const preview=previewBaseline(JSON.stringify(d),model.alias)
  assert.equal(preview.baseline,"batch-123 · qa-control")
  assert.equal(preview.unstable,2)
  assert.equal(preview.same,1)
  assert.deepEqual(preview.comparison,d.questions.slice(0,6).map(({prompt})=>({prompt,target:"B",control:"A"})))
  const {baseline,comparison}=preview
  const suite={...defaultSuite(model),baseline,comparison}
  assert.equal(suiteInput.safeParse(suite).success,true)
  assert.equal(suiteInput.safeParse({...suite,comparison:comparison.slice(0,5)}).success,false)
  assert.equal(suiteInput.safeParse({...suite,comparison:[...comparison,{...comparison[1],prompt:"题目　１"}]}).success,false)
})

test("空模板、错误型号、同型号别名和不合规文件不会变成身份基线",()=>{
  const d=input()
  const read=data=>previewBaseline(JSON.stringify(data),model.alias,["qa-synonym"])
  assert.equal(read(baselineTemplate(model.alias)),"invalid")
  assert.equal(read({...d,targetModel:"elsewhere"}),"model")
  assert.equal(read({...d,controlModel:"QA-SYNONYM"}),"model")
  assert.equal(read({...d,controlModel:model.alias}),"model")
  assert.equal(read({...d,unexpected:"test"}),"invalid")
  for(const patch of [{target:["A","A"]},{control:["A","A","A and B"]},{prompt:"题目  1"},{prompt:"  "}]){
    assert.equal(read({...d,questions:[{...d.questions[0],...patch},...d.questions.slice(1)]}),"invalid")
  }
  assert.equal(previewBaseline("invalid",model.alias),"invalid")
})

test("每个 Claude 验真方案可独立配置 hi 短请求输入基线",()=>{
  const suite=defaultSuite({id:"opus56",alias:"claude-opus-5-6",name:"Claude Opus 5.6",brand:"claude"})
  assert.equal(suite.usageReferenceTokens,undefined)
  assert.equal(suiteUsageReference(suite,"claude-opus-5-6").tokens,10)
  assert.equal(suiteUsageReference(suite,"claude-opus-5-6").source,"chanshui")
  assert.equal(suiteUsageReference({...suite,usageReferenceTokens:null},"claude-opus-5-6"),null)
  assert.deepEqual(suiteUsageReference({...suite,usageReferenceTokens:12},"claude-opus-5-6"),
    {model:"claude-opus-5-6",source:"suite",tokens:12})
  assert.equal(suiteInput.safeParse({...suite,usageReferenceTokens:12}).success,true)
  assert.equal(suiteInput.safeParse({...suite,usageReferenceTokens:null}).success,true)
  assert.equal(suiteInput.safeParse({...suite,usageReferenceTokens:1.5}).success,false)
  assert.equal(suiteInput.safeParse({...suite,usageReferenceTokens:0}).success,false)
})
