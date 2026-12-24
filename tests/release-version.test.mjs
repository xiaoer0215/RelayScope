import test from "node:test"
import assert from "node:assert/strict"
import {mkdirSync,mkdtempSync,readFileSync,rmSync,writeFileSync} from "node:fs"
import {join,resolve} from "node:path"
import {prepareVersion} from "../scripts/release-version.mjs"

function fixture(t,version){
  const base=resolve(".runtime/tmp")
  mkdirSync(base,{recursive:true})
  const directory=mkdtempSync(join(base,"release-version-"))
  t.after(()=>rmSync(directory,{recursive:true,force:true}))
  mkdirSync(join(directory,"src"))
  const files={
    "VERSION":version+"\n",
    "package.json":JSON.stringify({name:"relayscope",version,dependencies:{sample:"1.2.9"}},null,2)+"\n",
    "src/version.ts":'export const appVersion="'+version+'"\nexport const applicationRepository="xiaoer0215/RelayScope"\n',
    "README.md":"# RelayScope\n\n当前源码版本为 `"+version+"`。保留历史记录 `1.2.9`。\n"
  }
  for(const [file,text] of Object.entries(files))writeFileSync(join(directory,file),text)
  return {directory,read:file=>readFileSync(join(directory,file),"utf8")}
}

test("正式版本只增加一个补丁号，重试不重复递增，文档历史和依赖版本保持原值",t=>{
  const {directory,read}=fixture(t,"1.2.9")
  assert.equal(prepareVersion(directory),"v1.2.9")
  assert.equal(prepareVersion(directory,"v1.2.9"),"v1.2.10")
  assert.equal(prepareVersion(directory,"v1.2.9"),"v1.2.10")
  assert.equal(read("VERSION"),"1.2.10\n")
  assert.deepEqual(JSON.parse(read("package.json")),{name:"relayscope",version:"1.2.10",dependencies:{sample:"1.2.9"}})
  assert.match(read("src/version.ts"),/^export const appVersion="1\.2\.10"/)
  assert.match(read("README.md"),/当前源码版本为 `1\.2\.10`。保留历史记录 `1\.2\.9`。/)
  assert.equal(prepareVersion(directory,"v1.2.10"),"v1.2.11")
})

test("拒绝跳号、倒退、预发布标签和不一致的版本声明，不写入半套版本号",t=>{
  const {directory,read}=fixture(t,"0.0.3")
  for(const tag of ["v0.0.1","v0.0.4","v0.0.03","v0.0.3-rc","0.0.3","v1.0.0"])
    assert.throws(()=>prepareVersion(directory,tag))
  writeFileSync(join(directory,"src/version.ts"),'export const appVersion="0.0.4"\n')
  assert.throws(()=>prepareVersion(directory,"v0.0.3"),/same release/)
  assert.equal(read("VERSION"),"0.0.3\n")
  assert.equal(JSON.parse(read("package.json")).version,"0.0.3")
  assert.match(read("README.md"),/当前源码版本为 `0\.0\.3`/)
})
