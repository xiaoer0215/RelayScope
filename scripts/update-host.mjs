// Optional Ubuntu host service. No imports from the checkout being updated.
import {spawn} from "node:child_process"
import {constants} from "node:fs"
import {chmod,lstat,mkdtemp,open,readFile,rename,rm,unlink,writeFile} from "node:fs/promises"
import {createServer} from "node:http"
import {createConnection} from "node:net"
import {dirname,isAbsolute,join} from "node:path"
import {once} from "node:events"
import {parseEnv} from "node:util"
import {latestUbuntuRelease,loadUbuntuRelease,verifyDeployment} from "./ubuntu-release.mjs"

const repository="xiaoer0215/RelayScope"
const versionPattern=/^(?:0|[1-9]\d{0,7})\.(?:0|[1-9]\d{0,7})\.(?:0|[1-9]\d{0,7})$/
const sha=/^[a-f0-9]{40}$/
const digest=/^sha256:[a-f0-9]{64}$/
const maxBody=512
const stateDir="/var/lib/relayscope-update"
const approval="/etc/relayscope-update/approved.json"

class Rejected extends Error {
  constructor(code){super("Update declined");this.code=code}
}
function validTarget(value){
  return typeof value?.version==="string"&&versionPattern.test(value.version)&&
    typeof value.commit==="string"&&sha.test(value.commit)
}
function parseTarget(body){
  let target
  try{target=JSON.parse(body)}catch{throw new Rejected(400)}
  // Target strings have an ASCII-only alphabet. Reject duplicate JSON keys as well.
  if(!validTarget(target)||Object.keys(target).length!==2||JSON.stringify(target)!==body.replace(/[ \t\r\n]/g,""))
    throw new Rejected(422)
  return target
}
function newer(next,current){
  const a=next.split(".").map(Number),b=current.split(".").map(Number)
  for(let i=0;i<3;i++)if(a[i]!==b[i])return a[i]>b[i]
  return false
}

async function approved(target){
  try{
    const parent=await lstat(dirname(approval))
    if(!parent.isDirectory()||parent.uid!==0||(parent.mode&0o022))return false
    const file=await open(approval,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK)
    try{
      const info=await file.stat()
      if(!info.isFile()||info.uid!==0||(info.mode&0o022)||info.size>maxBody)return false
      const allowed=parseTarget(await file.readFile("utf8"))
      return allowed.version===target.version&&allowed.commit===target.commit
    }finally{await file.close()}
  }catch{return false}
}

// Do not forward application secrets, proxy configuration, Git helpers or Docker
// endpoint overrides to child processes. Only the trusted deployment reads .env.
function command(binary,args,{cwd,tag,timeout=15000,capture=true,signal}={}){
  const env={PATH:"/usr/local/bin:/usr/bin:/bin",HOME:stateDir,GIT_CONFIG_GLOBAL:"/dev/null",
    GIT_CONFIG_NOSYSTEM:"1",GIT_TERMINAL_PROMPT:"0",GIT_ALLOW_PROTOCOL:"https",
    ...(tag?{IMAGE_TAG:tag}:{})}
  return new Promise((resolve,reject)=>{
    const child=spawn(binary,args,{cwd,env,signal,timeout,killSignal:"SIGKILL",shell:false,
      stdio:["ignore",capture?"pipe":"ignore","ignore"]})
    let length=0
    const chunks=[]
    child.stdout?.on("data",chunk=>{
      length+=chunk.length
      if(length>1024*1024)child.kill("SIGKILL")
      else chunks.push(chunk)
    })
    child.once("error",reject)
    child.once("close",code=>{
      if(code!==0||length>1024*1024)return reject(Error("Command failed"))
      resolve(Buffer.concat(chunks).toString("utf8").trim())
    })
  })
}

function manifestVersion(data){
  const manifest=JSON.parse(data)
  if(manifest?.name!=="relayscope"||typeof manifest.version!=="string"||!versionPattern.test(manifest.version))
    throw Error("Invalid application manifest")
  return manifest.version
}

async function buildImage(run,target,workspace,authorize){
  const cwd=await mkdtemp(join(workspace,"build-"))
  try{
    const git=(args,options)=>run("git",args,{cwd,...options})
    await git(["init","--quiet","--template=","."])
    await git(["-c","http.followRedirects=false","-c","fetch.fsckObjects=true","fetch","--no-tags",
      "--no-recurse-submodules","--depth=1","https://github.com/"+repository+".git","refs/tags/v"+target.version],
      {timeout:180000,capture:false})
    // Peel both annotated and lightweight tags. Verify the authenticated Git
    // objects before creating any files or building the reviewed Dockerfile.
    if(await git(["rev-parse","--verify","FETCH_HEAD^{commit}"])!==target.commit)throw Error("Tag moved")
    const modes=await git(["ls-tree","-r","--format=%(objectmode)",target.commit])
    if(!modes.split(/\r?\n/).every(mode=>mode==="100644"||mode==="100755"))throw Error("Unsupported file")
    await git(["-c","core.hooksPath=/dev/null","checkout","--quiet","--detach",target.commit])
    await rm(join(cwd,".git"),{recursive:true})
    const read=file=>readFile(join(cwd,file),"utf8")
    const declared=(await read("src/version.ts")).match(/^export\s+const\s+appVersion\s*=\s*["']([0-9.]+)["']\s*;?\s*$/m)?.[1]
    if((await read("VERSION")).trim()!==target.version||manifestVersion(await read("package.json"))!==target.version||
       declared!==target.version||!await authorize(target))throw Error("Version or approval changed")
    const tag="update-"+target.commit
    await run("docker",["build","--tag","relayscope:"+tag,"."],{cwd,timeout:1800000,capture:false})
    const image=await run("docker",["image","inspect","--format","{{.Id}}","relayscope:"+tag])
    if(!digest.test(image))throw Error("Invalid image")
    return {tag,image,version:target.version}
  }finally{await rm(cwd,{recursive:true,force:true})}
}

export function createUpdater({run=command,fetcher=fetch,authorize=approved,workspace=stateDir,log=console.info,driver="mysql",channel="manual"}={}){
  if(driver!=="sqlite"&&driver!=="mysql")throw Error("Unsupported deployment database")
  if(channel!=="manual"&&channel!=="official")throw Error("Unsupported update policy")
  // Only the administrator-installed service can select the official release channel.
  // Keep the original root-approved, source-build policy for existing installations.
  const official=channel==="official"
  // An explicit -f ignores COMPOSE_FILE. Preserve the original SQLite override
  // for inspection, replacement and recovery without accepting arbitrary files.
  const compose=["compose","-f","compose.yaml",...(driver==="sqlite"?["-f","compose.sqlite.yaml"]:[]),"-f","deploy/compose.update.yaml"]
  const file=join(workspace,"status.json")
  let status={state:"idle"},busy=false,completion=Promise.resolve()
  async function publish(state,{version,commit},previous){
    const next={state,version,commit,updatedAt:Date.now()}
    await writeFile(file+".tmp",JSON.stringify({...next,previous}),{mode:0o600,flush:true})
    await rename(file+".tmp",file)
    status=next
    log(state,version,commit)
  }
  async function current(signal,checkVolumes=false){
    const id=await run("docker",[...compose,"ps","--quiet","--no-trunc","app"],{signal})
    if(!/^[a-f0-9]{64}$/.test(id))throw Error("Expected one running app")
    const details=await run("docker",["container","inspect","--format","{{.Image}} {{.State.Health.Status}}",id],{signal})
    const [image,health]=details.split(" ")
    if(!digest.test(image)||health!=="healthy")throw Error("Application unhealthy")
    if(official&&checkVolumes){
      const config=JSON.parse(await run("docker",[...compose,"config","--format","json"],{signal}))
      const container=JSON.parse(await run("docker",["container","inspect","--format","{{json .}}",id],{signal}))
      verifyDeployment(config,container)
    }
    const version=manifestVersion(await run("docker",["exec",id,"cat","/app/package.json"],{signal}))
    return {version,image,id}
  }
  async function switchApp({tag,image,version}){
    await run("docker",[...compose,"up","-d","--no-deps","--no-build","--pull","never",
      "--wait","--wait-timeout","1050","app"],{tag,timeout:1110000,capture:false})
    const active=await current()
    if(active.image!==image||active.version!==version)throw Error("Unexpected application")
    if(official)await run("docker",["image","tag",image,"relayscope:managed"])
  }
  async function restore(target,previous){
    if(!digest.test(previous.image)||!versionPattern.test(previous.version))throw Error("Invalid previous image")
    const tag="rollback-"+previous.image.slice(7)
    await run("docker",["image","tag",previous.image,"relayscope:"+tag])
    await switchApp({...previous,tag})
    await publish("rolled-back",target)
  }
  async function update(target,previous){
    let switching=false,phase="release"
    try{
      const release=await latestUbuntuRelease(fetcher,target)
      phase=official?"download":"build"
      const next=official?await loadUbuntuRelease({run,fetcher,workspace,release,target}):
        await buildImage(run,target,workspace,authorize)
      phase="preflight"
      const active=await current(undefined,true)
      if(active.id!==previous.id||active.image!==previous.image||active.version!==previous.version||
         (!official&&!await authorize(target)))throw Error("Deployment changed")
      // Pin the exact image before replacing the container, even when the
      // original local tag has since been reused by another build.
      await run("docker",["image","tag",previous.image,"relayscope:rollback-"+previous.image.slice(7)])
      await publish("running",target,{image:previous.image,version:previous.version})
      switching=true
      phase="health"
      await switchApp(next)
      await publish("succeeded",target)
    }catch{
      log("update-error",phase)
      if(switching){
        try{await restore(target,previous);return}catch{log("rollback-error",previous.image)}
      }
      await publish("failed",target)
    }
  }
  async function recover(){
    let saved
    try{saved=JSON.parse(await readFile(file,"utf8"))}catch(error){if(error.code==="ENOENT")return;throw error}
    const {state,version,commit,updatedAt,previous}=saved
    if(!validTarget(saved)||!Number.isSafeInteger(updatedAt)||updatedAt<0||
       !["running","succeeded","rolled-back","failed"].includes(state))throw Error("Invalid update journal")
    status={state,version,commit,updatedAt}
    if(state!=="running")return
    if(previous){
      try{await restore(saved,previous);return}catch{log("interrupted-rollback-error")}
    }
    await publish("failed",saved)
  }
  async function apply(target,signal){
    if(busy)throw new Rejected(409)
    busy=true
    try{
      if(!official&&!await authorize(target))throw new Rejected(403)
      const active=await current(signal)
      if(!newer(target.version,active.version))throw new Rejected(422)
      signal.throwIfAborted()
      await publish("running",target)
      const accepted=status
      completion=update(target,active).catch(()=>{
        status={...accepted,state:"failed",updatedAt:Date.now()}
        log("journal-error")
      }).finally(()=>{busy=false})
      return accepted
    }catch(error){busy=false;throw error}
  }
  return {apply,recover,status:()=>status,finished:()=>completion}
}

export function updateServer(updater){
  const server=createServer({requestTimeout:5000,headersTimeout:5000,maxHeaderSize:4096},async(req,res)=>{
    function send(code,body={}){
      res.writeHead(code,{"Content-Type":"application/json","Cache-Control":"no-store",Connection:"close"})
      res.end(JSON.stringify(body))
    }
    try{
      if(req.method==="GET"&&req.url==="/status")return send(200,updater.status())
      if(req.method!=="POST"||req.url!=="/apply")return send(404)
      if(!/^application\/json(?:\s*;\s*charset=utf-8)?$/i.test(req.headers["content-type"]??"")||
         req.headers["content-encoding"])return send(415)
      if(Number(req.headers["content-length"])>maxBody)return send(413)
      const chunks=[]
      let size=0
      for await(const chunk of req.iterator({destroyOnReturn:false})){
        if((size+=chunk.length)>maxBody)return send(413)
        chunks.push(chunk)
      }
      const target=parseTarget(Buffer.concat(chunks).toString("utf8"))
      const disconnected=new AbortController()
      res.once("close",()=>disconnected.abort())
      const signal=AbortSignal.any([AbortSignal.timeout(3500),disconnected.signal])
      const accepted=await updater.apply(target,signal)
      send(202,accepted)
    }catch(error){send(error instanceof Rejected?error.code:503)}
  })
  server.maxConnections=16
  server.setTimeout(5000,socket=>socket.destroy())
  return server
}

async function main(){
  if(process.platform!=="linux"||[0,1000].includes(process.getuid()))throw Error("Dedicated host account required")
  const path=process.env.RS_UPDATE_SOCKET||"/run/relayscope-update/update.sock"
  if(!isAbsolute(path)||Buffer.byteLength(path)>107)throw Error("Invalid socket path")
  const dir=await lstat(dirname(path))
  if(!dir.isDirectory()||dir.uid!==process.getuid()||(dir.mode&0o022))throw Error("Unsafe socket directory")
  const old=await lstat(path).catch(error=>{if(error.code!=="ENOENT")throw error})
  if(old){
    if(!old.isSocket()||old.uid!==process.getuid())throw Error("Unexpected path")
    const probe=createConnection(path)
    try{await once(probe,"connect");throw Error("Already running")}
    catch(error){if(error.code!=="ECONNREFUSED")throw error}
    finally{probe.destroy()}
    await unlink(path)
  }
  process.umask(0o077)
  const {DB_CLIENT,IMAGE_TAG}=parseEnv(await readFile(".env","utf8"))
  const channel=process.env.RS_UPDATE_CHANNEL||"manual"
  if(channel==="official"&&IMAGE_TAG!=="managed")throw Error("Unexpected managed image tag")
  const updater=createUpdater({driver:DB_CLIENT||"mysql",channel})
  const server=updateServer(updater)
  server.listen(path)
  await once(server,"listening")
  try{
    await chmod(path,0o600)
    // StateDirectory and mkdtemp are private. Keep source files readable by
    // the unprivileged node user after Docker COPY.
    process.umask(0o022)
    await updater.recover()
    await command("setfacl",["-m","u:1000:rw-",path])
  }catch(error){server.close();throw error}
  process.once("SIGTERM",()=>server.close())
}
if(import.meta.main)await main()
