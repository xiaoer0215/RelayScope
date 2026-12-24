// Exercise the production streaming downloader and Docker loader before publishing.
// The native runner serves its own archive over loopback while the tag is still private.
import {execFileSync} from "node:child_process"
import {createHash} from "node:crypto"
import {once} from "node:events"
import {createReadStream,statSync} from "node:fs"
import {createServer} from "node:http"
import {tmpdir} from "node:os"
import {loadUbuntuRelease} from "./ubuntu-release.mjs"

const {ARCH,TAG,TREE,GITHUB_SHA}=process.env
if(!["amd64","arm64"].includes(ARCH)||!/^v\d+\.\d+\.\d+$/.test(TAG)||
  !/^[0-9a-f]{40}$/.test(TREE)||!/^[0-9a-f]{40}$/.test(GITHUB_SHA))throw Error("Missing CI version metadata")
const name="relayscope-"+TAG+"-ubuntu-"+ARCH+".tar.gz"
const hash=createHash("sha256")
for await(const chunk of createReadStream(name))hash.update(chunk)
const url="https://github.com/xiaoer0215/RelayScope/releases/download/"+TAG+"/"+name
const asset={name,state:"uploaded",size:statSync(name).size,digest:"sha256:"+hash.digest("hex"),browser_download_url:url}
const server=createServer((req,res)=>{
  res.writeHead(200,{"Content-Type":"application/octet-stream","Content-Length":asset.size})
  createReadStream(name).pipe(res)
})
server.listen(0,"127.0.0.1")
await once(server,"listening")
try{
  const fetcher=async(path,options)=>{
    if(path===url)return fetch("http://127.0.0.1:"+server.address().port+"/"+name,options)
    if(path.endsWith("/git/ref/tags/"+TAG))return Response.json({object:{type:"commit",sha:GITHUB_SHA}})
    if(path.endsWith("/git/commits/"+GITHUB_SHA))return Response.json({sha:GITHUB_SHA,tree:{sha:TREE}})
    throw Error("Unexpected release URL")
  }
  const run=(binary,args,{timeout=30000}={})=>execFileSync(binary,args,{encoding:"utf8",timeout}).trim()
  await loadUbuntuRelease({run,fetcher,workspace:tmpdir(),release:{assets:[asset]},target:{version:TAG.slice(1),commit:GITHUB_SHA}})
}finally{server.close()}
