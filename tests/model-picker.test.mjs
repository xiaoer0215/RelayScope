import test from "node:test"
import assert from "node:assert/strict"
import {newestModelFirst,protocolForVendor} from "../src/model-picker.ts"

test("model picker sorts published release dates newest first and puts undated models last",()=>{
  const models=[
    {id:"old",name:"Model 5",alias:"model-5",releasedOn:"2025-03-01"},
    {id:"unknown",name:"Model 9",alias:"model-9"},
    {id:"new",name:"Model 4",alias:"model-4",releasedOn:"2026-01-02"},
    {id:"same-lower",name:"Model 5.4",alias:"model-5.4",releasedOn:"2026-01-02"},
    {id:"same-higher",name:"Model 5.5",alias:"model-5.5",releasedOn:"2026-01-02"}
  ]
  const sorted=newestModelFirst(models)
  assert.deepEqual(sorted.map(model=>model.id),["new","same-lower","same-higher","old","unknown"])
  assert.deepEqual(models.map(model=>model.id),["old","unknown","new","same-lower","same-higher"])
})

test("vendor choice recommends its unambiguous native protocol",()=>{
  const models=[
    {id:"claude-sonnet",vendor:"Anthropic",brand:"claude"},
    {id:"claude-opus",vendor:"Anthropic",brand:"claude"},
    {id:"gpt",vendor:"OpenAI",brand:"openai"}
  ]
  const preferred=brand=>brand==="claude"?"anthropic":brand==="gemini"?"google":"openai"
  assert.equal(protocolForVendor(models,"Anthropic",[],preferred),"anthropic")
  assert.equal(protocolForVendor(models,"OpenAI",[],preferred),"openai")
  assert.equal(protocolForVendor(models,"Unknown",[],preferred),undefined)
})

test("a selected model resolves an otherwise ambiguous vendor protocol",()=>{
  const models=[
    {id:"chat",vendor:"Example",brand:"openai"},
    {id:"messages",vendor:"Example",brand:"claude"}
  ]
  const preferred=brand=>brand==="claude"?"anthropic":"openai"
  assert.equal(protocolForVendor(models,"Example",[],preferred),undefined)
  assert.equal(protocolForVendor(models,"Example",["messages"],preferred),"anthropic")
})
