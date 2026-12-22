// Local MIT-licensed numeric detector. Source hashes pin the browser implementation and its data together.
// Usage: node scripts/import-dubias.mjs DIRECTORY_OF_THE_PINNED_CHECKOUT
import {build} from "esbuild"
import {createHash} from "node:crypto"
import {mkdir,readFile,writeFile} from "node:fs/promises"
import {resolve} from "node:path"
import {fileURLToPath} from "node:url"
import assert from "node:assert/strict"

const source="https://github.com/Ikaleio/dubias"
const commit="9db0f219503bbad738f98d26624992486e47108a"
const hashes={
  "shared/shared-detector.ts":"87660d4e33da017e0dbdf51274ef86128885ab672819542b684cc720d6a0ed98",
  "shared/detector-codec.ts":"dc81fc16d94e7d4e34918142338bc810e07f42e0ddea32d5e229dced254addbb",
  "shared/positional.ts":"e2c72c352ac3c1120ff23891ec40fff9a652973345badb29a9ce389de9cfc28a",
  "shared/rerank.ts":"bd3285af02a6697f8b963a2b97f77106b6f9f65e937fbd289b5cab433e52dbee",
  "shared/rerank-wasm.ts":"502c1fc127da068330b809bf1080483a8899ff691d0390a842b630b272bf9841",
  "shared/fingerprint-core.js":"8ae793cc6b566169393b15c9ba092238c8405b39f797a1e553c2cb08cdc614a9",
  "data/shared_detector.bin":"fcb574e118f6ed1a5d60594284125d9fa9c69ff1dc286b7b94fd7bf162646fd2",
  "data/unified_bank.json":"088010abf352b534fbfe208c9fa70e45672cd389f5b41aa8bbd7a1c3a50368bf",
  "LICENSE":"238afb57e498990742f84b9ce6167b4e256ac06104a9938ce953bc41c14bea51"
}
const root=fileURLToPath(new URL("../",import.meta.url))
const dir=resolve(process.argv[2]??resolve(root,".runtime/references/dubias-"+commit.slice(0,8)))
const read=async name=>{
  const data=await readFile(resolve(dir,name))
  assert.equal(createHash("sha256").update(data).digest("hex"),hashes[name],name+" does not match "+commit)
  return data
}
const entries=new Map()
for(const name of Object.keys(hashes))entries.set(name,await read(name))
const bank=JSON.parse(entries.get("data/unified_bank.json"))
const binary=entries.get("data/shared_detector.bin")
const header=JSON.parse(binary.subarray(4,4+binary.readUInt32LE(0)))
const models=bank.models.map(({id,family,family_name,display_name,response_count,valid_number_count})=>({id,family,family_name,display_name,response_count,valid_number_count}))
assert.deepEqual(models.map(m=>m.id),header.model_ids)
assert.equal(bank.built_at,header.bank_built_at)
assert.equal(bank.reference_sha256,header.source_reference_sha256)
assert.ok(entries.get("LICENSE").equals(await readFile(resolve(root,"licenses/dubias.txt"))))
const result=await build({stdin:{contents:'export {analyzeSharedOutputs,supportsSharedDetector,rankSharedNumbers} from "./shared/shared-detector.ts";export {decodeDetector} from "./shared/detector-codec.ts"; export {parseNumbers} from "./shared/fingerprint-core.js"',resolveDir:dir},
  write:false,bundle:true,platform:"neutral",target:"es2022",format:"esm",legalComments:"inline",metafile:true,
  banner:{js:"// Dubias "+commit+" · Copyright (c) 2026 xqy2006 · MIT · licenses/dubias.txt\n// Generated with scripts/import-dubias.mjs. Includes the original numeric reranker."}})
for(const name of Object.keys(result.metafile.inputs))if(name!=="<stdin>")assert.ok([...entries.keys()].some(f=>resolve(name)===resolve(dir,f)),name)
const index={source,commit,checksum:hashes["data/shared_detector.bin"],bytes:binary.length,built_at:bank.built_at,models}
await mkdir(resolve(root,"src/vendor/dubias"),{recursive:true})
await writeFile(resolve(root,"src/vendor/dubias/engine.mjs"),result.outputFiles[0].contents)
await writeFile(resolve(root,"src/vendor/dubias/index.json"),JSON.stringify(index,null,2)+"\n")
await writeFile(resolve(root,"server/data/dubias-detector.bin"),binary)
console.log("Pinned detector",commit,models.length,"models",models.reduce((sum,row)=>sum+row.response_count,0),"replies")
