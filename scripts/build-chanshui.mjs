// Rebuild only when updating the pinned sources. No Go installation is
// required at runtime. The module and its inputs stay on this machine.
import {execFileSync} from "node:child_process"
import {gzipSync} from "node:zlib"
import {mkdirSync,writeFileSync,readFileSync} from "node:fs"
import {fileURLToPath} from "node:url"
import {resolve} from "node:path"
import {createHash} from "node:crypto"

const root=fileURLToPath(new URL("../",import.meta.url))
const tmp=resolve(root,".runtime/go-tmp")
const raw=resolve(tmp,"chanshui.wasm")
const target=resolve(root,"server/data/chanshui.wasm.gz")
mkdirSync(tmp,{recursive:true})
const env={...process.env,GOOS:"wasip1",GOARCH:"wasm",GOENV:"off",GOPROXY:"off",GOWORK:"off",CGO_ENABLED:"0",
  GOPATH:resolve(root,".runtime/go"),GOCACHE:resolve(root,".runtime/go-cache"),GOTMPDIR:tmp,GOTOOLCHAIN:"local"}
execFileSync("go",["build","-trimpath","-buildvcs=false","-buildmode=c-shared","-ldflags=-s -w -buildid=","-o",raw,"."],
  {env,cwd:resolve(root,"scripts/chanshui"),stdio:"inherit",windowsHide:true})
const bytes=readFileSync(raw)
const module=await WebAssembly.compile(bytes)
if(!["input","output","run","_initialize","memory"].every(name=>WebAssembly.Module.exports(module).some(e=>e.name===name)))throw Error("Unexpected module exports")
const compressed=gzipSync(bytes,{level:9})
writeFileSync(target,compressed)
const sha256=createHash("sha256").update(bytes).digest("hex")
const manifest={commit:"329cd9b15858d250a76df536d5b6520817b14a58",sha256}
writeFileSync(resolve(root,"server/data/chanshui.json"),JSON.stringify(manifest,null,2)+"\n")
console.log("Chanshui",compressed.length,sha256)
