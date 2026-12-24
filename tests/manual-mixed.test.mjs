import test from "node:test"
import assert from "node:assert/strict"
import prompts from "../src/manual-prompts.json" with {type:"json"}
import {newCard,newSet} from "../src/manual-prompts.ts"
import instructions from "../src/iq-prompts.json" with {type:"json"}
import {mixedCapabilityQuestions} from "../src/manual-lab-prompts.ts"
import {chanshui} from "../server/fingerprint/chanshui.ts"

test("免令牌数字自测始终混合三种语言，旧单语言参数无法恢复单语言采样",t=>{
  t.mock.method(globalThis.crypto,"getRandomValues",values=>values.fill(0))
  const cards=newSet(undefined,"zh")
  assert.deepEqual(cards.map(card=>card.language),["zh","en","ja"])
  assert.deepEqual(cards.map(card=>card.requested),[292,293,335])
  assert.equal(new Set(cards.map(card=>card.language)).size,3)
  assert.equal(new Set(cards.map(card=>card.requested)).size,3)
  for(const card of cards){
    assert.equal(card.text,"")
    assert.ok(card.prompt.includes(String(card.requested)))
    assert.ok(!card.prompt.includes("{n}"))
    assert.ok(prompts[card.language])
  }
})

test("更换整组和单条提示词保持多语言，替换已填写样本会清空旧回复",t=>{
  t.mock.method(globalThis.crypto,"getRandomValues",values=>values.fill(0))
  const previous=newSet().map(card=>({...card,text:"a previous answer"}))
  const cards=newSet(previous)
  assert.equal(new Set(cards.map(card=>card.language)).size,3)
  assert.equal(new Set(cards.map(card=>card.requested)).size,3)
  assert.ok(cards.some(card=>card.requested>=335))
  for(const [index,card] of cards.entries()){
    assert.notEqual(card.language,previous[index].language)
    assert.notEqual(card.requested,previous[index].requested)
    assert.equal(card.text,"")
  }
  const changed=newCard(cards.slice(1),cards[0],"zh")
  assert.ok(cards.every(card=>card.language!==changed.language))
  assert.ok(cards.every(card=>card.requested!==changed.requested))
  assert.equal(changed.text,"")
})

test("补充到十条样本仍使用不同语言和数字数量，范围包含最大数量",t=>{
  t.mock.method(globalThis.crypto,"getRandomValues",values=>values.fill(4294967295))
  const cards=newSet()
  assert.equal(cards[0].requested,360)
  for(let count=3;count<10;count++)cards.push(newCard(cards))
  assert.equal(new Set(cards.map(card=>card.language)).size,10)
  assert.equal(new Set(cards.map(card=>card.requested)).size,10)
  assert.ok(cards.every(card=>card.requested>=292&&card.requested<=360))
  const replacement=newCard(cards.slice(1),cards[0])
  assert.ok(cards.every(card=>card.language!==replacement.language))
  assert.ok(cards.every(card=>card.requested!==replacement.requested))
})

test("九题能力测试每题固定分配不同语言，保留题目正文、顺序和评分字段",t=>{
  t.mock.method(globalThis.crypto,"getRandomValues",values=>values.fill(0))
  const questions=chanshui().paper(121).map(question=>({id:question.ID,title:question.Title,max:question.MaxScore,prompt:question.Prompt}))
  const original=structuredClone(questions)
  const assigned=mixedCapabilityQuestions(questions)
  assert.equal(assigned.length,9)
  assert.equal(new Set(assigned.map(question=>question.language)).size,9)
  assert.deepEqual(questions,original)
  for(const [index,question] of assigned.entries()){
    const before=original[index]
    assert.deepEqual([question.id,question.title,question.max],[before.id,before.title,before.max])
    assert.equal(question.prompt,question.language==="zh-CN"?before.prompt:instructions[question.language]+"\n"+before.prompt.split("\n").slice(1,-1).join("\n"))
  }
})
