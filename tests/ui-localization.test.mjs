import assert from "node:assert/strict"
import test from "node:test"
import {readFileSync} from "node:fs"
import ts from "typescript"
import {languages} from "../src/public-paths.ts"

const read=lang=>JSON.parse(readFileSync(new URL("../src/locales/"+lang+".json",import.meta.url),"utf8"))
const source=read("zh-CN")
const labels=new Set(Object.values(source))

test("客户端静态翻译和服务端业务错误都能在语言包中找到",()=>{
  const missing=[]
  // Follow the shipped entry points so local previews don't become product strings.
  const app=ts.createProgram(["src/start.ts","src/identity-worker.ts","src/iq-worker.ts","server/main.ts"],{
    moduleResolution:ts.ModuleResolutionKind.Bundler,module:ts.ModuleKind.ESNext,
    jsx:ts.JsxEmit.ReactJSX,target:ts.ScriptTarget.Latest,types:[],noEmit:true
  })
  for(const tree of app.getSourceFiles()){
    if(tree.isDeclarationFile||app.isSourceFileFromExternalLibrary(tree))continue
    if(!/\p{Script=Han}/u.test(tree.text))continue
    function check(node){
      if(!node)return
      if(ts.isConditionalExpression(node)){
        check(node.whenTrue)
        check(node.whenFalse)
      }else if(ts.isStringLiteralLike(node)||ts.isJsxText(node)){
        const label=node.text.trim()
        if(/\p{Script=Han}/u.test(label)&&!labels.has(label)){
          const line=tree.getLineAndCharacterOfPosition(node.getStart(tree)).line+1
          missing.push(tree.fileName+":"+line+" "+label)
        }
      }
    }
    function visit(node){
      if(ts.isCallExpression(node)&&ts.isIdentifier(node.expression)&&["tr","translate","localizedError"].includes(node.expression.text))check(node.arguments[0])
      if(ts.isNewExpression(node)&&ts.isIdentifier(node.expression)&&node.expression.text==="AppError")check(node.arguments?.[1])
      if(ts.isJsxText(node))check(node)
      ts.forEachChild(node,visit)
    }
    visit(tree)
  }
  assert.deepEqual(missing,[])
})

test("各语言启动失败提示、验真结论和授权方案均有译文，非中日文界面不回落到汉字",()=>{
  const keys=["Could not load the page. Retry","Full scoring match","Model plan","Save and start probe"]
  for(const lang of Object.keys(languages)){
    const dictionary=read(lang)
    for(const key of keys)assert.ok(dictionary[key]?.trim(),lang+" "+key)
    if(!["zh-CN","zh-TW","ja"].includes(lang)){
      const leaked=Object.keys(dictionary).filter(k=>/\p{Script=Han}/u.test(dictionary[k]))
      assert.deepEqual(leaked,[],lang)
    }
  }
})
