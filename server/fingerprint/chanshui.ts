import {readFileSync} from "node:fs"
import {gunzipSync} from "node:zlib"
import {createHash} from "node:crypto"
import {openChanshui,type Chanshui} from "../../src/chanshui-core.ts"
import manifest from "../data/chanshui.json" with {type:"json"}

let core:Chanshui|undefined
export function chanshuiBytes(){
  const bytes=gunzipSync(readFileSync(new URL("../data/chanshui.wasm.gz",import.meta.url)),{maxOutputLength:8*1024*1024})
  if(createHash("sha256").update(bytes).digest("hex")!==manifest.sha256)throw Error("Chanshui module checksum mismatch")
  return bytes
}
export function chanshui(){
  return core??=openChanshui(new WebAssembly.Module(chanshuiBytes()))
}
