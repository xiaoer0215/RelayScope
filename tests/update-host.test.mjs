import test from "node:test"
import assert from "node:assert/strict"
import {createHash,randomUUID} from "node:crypto"
import {once} from "node:events"
import {mkdir,mkdtemp,readFile,readdir,rm,writeFile} from "node:fs/promises"
import {request} from "node:http"
import {join,resolve} from "node:path"
import {createUpdater,updateServer} from "../scripts/update-host.mjs"
import {loadUbuntuRelease,verifyDeployment} from "../scripts/ubuntu-release.mjs"

const target={version:"0.0.10",commit:"a".repeat(40)}
const release={tag_name:"v"+target.version,draft:false,prerelease:false,published_at:"2026-12-22T08:30:00Z"}
const oldImage="sha256:"+"1".repeat(64),newImage="sha256:"+"2".repeat(64)
const oldTag="rollback-"+oldImage.slice(7),nextTag="update-"+target.commit
const manifest=version=>JSON.stringify({name:"relayscope",version})
const compose=["compose","-f","compose.yaml","-f","deploy/compose.update.yaml"]
const tree="e".repeat(40)
const archive=Buffer.from("test release for the host updater")
const arch=process.arch==="arm64"?"arm64":"amd64"
const project={services:{app:{environment:{DB_CLIENT:"mysql",MYSQL_DATABASE:"relayscope"},
  volumes:[{source:"app_data",target:"/app/.runtime",type:"volume"},{source:"mysql_socket",target:"/var/run/mysqld",type:"volume"}]}},
  volumes:{app_data:{name:"existing_app"},mysql_socket:{name:"existing_socket"}}}
const container={Config:{Env:["DB_CLIENT=mysql","MYSQL_DATABASE=relayscope"]},Mounts:[
  {Type:"volume",Name:"existing_app",Destination:"/app/.runtime"},{Type:"volume",Name:"existing_socket",Destination:"/var/run/mysqld"}
]}
function packageFor(cpu){
  const name="relayscope-v"+target.version+"-ubuntu-"+cpu+".tar.gz"
  return {name,state:"uploaded",size:archive.length,digest:"sha256:"+createHash("sha256").update(archive).digest("hex"),
    browser_download_url:"https://github.com/xiaoer0215/RelayScope/releases/download/v"+target.version+"/"+name}
}

async function fixture(t,overrides={}){
  const base=resolve(".runtime")
  await mkdir(base,{recursive:true})
  const workspace=await mkdtemp(join(base,"host-test-"))
  t.after(()=>rm(workspace,{recursive:true,force:true}))
  const calls=[],events=[]
  let active={version:"0.0.9",image:oldImage,id:"3".repeat(64),health:"healthy",...overrides.active}
  const run=async(binary,args,{cwd,tag}={})=>{
    calls.push({binary,args,cwd,tag})
    if(binary==="git"){
      if(args.includes("init")||args.includes("fetch"))return ""
      if(args.includes("rev-parse"))return overrides.commit??target.commit
      if(args.includes("ls-tree"))return overrides.modes??"100644\n100755"
      if(args.includes("checkout")){
        await mkdir(join(cwd,".git"))
        await mkdir(join(cwd,"src"))
        await writeFile(join(cwd,"VERSION"),overrides.version??target.version)
        await writeFile(join(cwd,"package.json"),manifest(overrides.manifest??target.version))
        await writeFile(join(cwd,"src/version.ts"),'export const appVersion="'+(overrides.source??target.version)+'"\nexport const applicationRepository="xiaoer0215/RelayScope"\n')
        return ""
      }
    }
    if(binary==="docker"){
      if(args.includes("ps"))return active.id
      if(args.includes("config"))return JSON.stringify(project)
      if(args[0]==="container"&&args.includes("{{json .}}"))return JSON.stringify(overrides.container??container)
      if(args[0]==="container")return active.image+" "+active.health
      if(args[0]==="exec")return manifest(active.version)
      if(args[0]==="build"){
        if(overrides.buildError)throw Error("local sensitive failure information")
        if((await readdir(cwd)).includes(".git"))throw Error("Git data included")
        if(overrides.changed)active.id="6".repeat(64)
        return ""
      }
      if(args[0]==="image"&&args[1]==="load"){
        assert.deepEqual(await readFile(args.at(-1)),archive)
        return "Loaded image: "+(overrides.fullyQualified?"docker.io/library/":"")+"relayscope:release-"+(overrides.loaded??tree)
      }
      if(args[0]==="image"&&args[1]==="inspect"){
        if(!args.includes("{{json .}}"))return newImage
        return JSON.stringify({Id:newImage,Os:"linux",Architecture:overrides.arch??arch,Config:{Labels:{
          "io.relayscope.source-tree":overrides.tree??tree,"org.opencontainers.image.version":overrides.version??target.version}}})
      }
      if(args[0]==="image"&&args[1]==="tag")return ""
      if(args.includes("up")){
        if(tag===nextTag)active={id:"4".repeat(64),version:target.version,image:newImage,health:"healthy",...overrides.next}
        else if(tag===oldTag)active={id:"5".repeat(64),version:"0.0.9",image:oldImage,health:"healthy",...overrides.restored}
        else throw Error("Invalid tag")
        if(overrides.waitError&&tag===nextTag)throw Error("local sensitive failure information")
        return ""
      }
    }
    throw Error("Unexpected simulated command")
  }
  const fetcher=async(url,options)=>{
    calls.push({url,options})
    if(overrides.pause)await overrides.pause
    if(url.endsWith("/releases/latest"))return Response.json({...release,assets:[packageFor(arch)],...overrides.release},{status:overrides.http??200})
    if(url.endsWith("/git/ref/tags/v"+target.version))return Response.json({object:{type:"commit",sha:overrides.commit??target.commit}})
    if(url.endsWith("/git/commits/"+target.commit))return Response.json({sha:target.commit,tree:{sha:tree}})
    if(url===packageFor(overrides.arch??arch).browser_download_url){
      if(overrides.redirect)return new Response(null,{status:302,headers:{location:overrides.redirect}})
      return new Response(overrides.body??archive)
    }
    if(url==="https://release-assets.githubusercontent.com/github-production-release-asset/fixture")return new Response(archive)
    throw Error("Unexpected download URL")
  }
  const config={run,fetcher,workspace,channel:overrides.channel,driver:overrides.driver,authorize:overrides.authorize??(async()=>true),log:(...args)=>events.push(args)}
  const updater=createUpdater(config)
  const server=updateServer(updater)
  const socketPath=process.platform==="win32"?"\\\\.\\pipe\\relayscope-"+randomUUID():join(workspace,"test.sock")
  server.listen(socketPath)
  await once(server,"listening")
  t.after(async()=>{
    server.close()
    await updater.finished()
  })
  async function send(body,path=body?"/apply":"/status",contentType="application/json"){
    const method=body===undefined?"GET":"POST"
    const req=request({socketPath,path,method,agent:false,headers:{"Content-Type":contentType}})
    const response=once(req,"response")
    if(Array.isArray(body)){
      for(const chunk of body)req.write(chunk)
      req.end()
    }else req.end(typeof body==="string"?body:JSON.stringify(body))
    const [res]=await response
    const chunks=[]
    for await(const chunk of res)chunks.push(chunk)
    return {code:res.statusCode,data:JSON.parse(Buffer.concat(chunks).toString())}
  }
  return {config,workspace,updater,calls,events,send,switches:()=>calls.filter(c=>c.args?.includes("up"))}
}

test("官方通道按服务器架构下载，核对正式版与镜像后同步持久标签，失败恢复旧镜像",async t=>{
  for(const waitError of [false,true]){
    const {updater,send,calls,workspace,switches}=await fixture(t,{channel:"official",waitError,fullyQualified:waitError,
      authorize:async()=>false,redirect:"https://release-assets.githubusercontent.com/github-production-release-asset/fixture"})
    assert.equal((await send(target)).code,202)
    await updater.finished()
    assert.equal((await send()).data.state,waitError?"rolled-back":"succeeded")
    assert.deepEqual(switches().map(c=>c.tag),waitError?[nextTag,oldTag]:[nextTag])
    assert.ok(calls.some(c=>c.url===packageFor(arch).browser_download_url))
    assert.equal(calls.some(c=>c.binary==="git"||c.args?.includes("build")),false)
    assert.deepEqual(calls.findLast(c=>c.args?.at(-1)==="relayscope:managed")?.args,
      ["image","tag",waitError?oldImage:newImage,"relayscope:managed"])
    assert.equal((await readdir(workspace)).some(name=>name.startsWith("release-")),false)
  }
})

test("接入和切换前核实实际挂载、数据库驱动及 MySQL 库名，配置漂移不替换应用",async t=>{
  verifyDeployment(project,container)
  for(const value of [
    {...container,Mounts:[]},
    {...container,Mounts:[{...container.Mounts[0],Name:"other"},container.Mounts[1]]},
    {...container,Mounts:[container.Mounts[0],{...container.Mounts[1],Name:"other"}]},
    {...container,Config:{Env:["DB_CLIENT=sqlite"]}},
    {...container,Config:{Env:["DB_CLIENT=mysql","MYSQL_DATABASE=other"]}}
  ]){
    assert.throws(()=>verifyDeployment(project,value))
    const {updater,send,switches}=await fixture(t,{channel:"official",container:value})
    assert.equal((await send(target)).code,202)
    await updater.finished()
    assert.equal((await send()).data.state,"failed")
    assert.deepEqual(switches(),[])
  }
})

test("官方包区分 amd64 和 arm64，禁止不支持的架构",async t=>{
  const release={assets:[packageFor("amd64"),packageFor("arm64")]}
  for(const [host,cpu] of [["x64","amd64"],["arm64","arm64"]]){
    const {config,calls}=await fixture(t,{arch:cpu})
    const result=await loadUbuntuRelease({...config,release,target,arch:host})
    assert.equal(result.image,newImage)
    assert.ok(calls.some(c=>c.url===packageFor(cpu).browser_download_url))
  }
  await assert.rejects(loadUbuntuRelease({release,target,arch:"ia32"}),/Unsupported host/)
  assert.throws(()=>createUpdater({channel:"custom"}),/Unsupported update policy/)
})

test("正式版来源、标签、摘要、长度、架构或版本不匹配时，当前服务不被替换",async t=>{
  const asset=packageFor(arch)
  for(const override of [
    {release:{assets:[]}},{release:{assets:[asset,asset]}},{release:{assets:[{...asset,state:"incomplete"}]}},
    {release:{assets:[{...asset,browser_download_url:"https://untrusted.example/package.tar.gz"}]}},
    {release:{assets:[{...asset,size:2**31}]}},{release:{assets:[{...asset,digest:"sha256:"+"0".repeat(64)}]}},
    {release:{draft:true}},{release:{prerelease:true}},{redirect:"https://untrusted.example/file"},
    {redirect:"http://release-assets.githubusercontent.com/file"},{commit:"c".repeat(40)},
    {body:archive.subarray(1)},{body:Buffer.concat([archive,Buffer.from("!")])},
    {tree:"1".repeat(40)},{loaded:"2".repeat(40)},{version:"0.0.9"}
  ]){
    const {updater,send,switches,calls}=await fixture(t,{channel:"official",...override})
    assert.equal((await send(target)).code,202)
    await updater.finished()
    assert.equal((await send()).data.state,"failed")
    assert.deepEqual(switches(),[])
    assert.equal(calls.some(c=>c.url?.includes("untrusted.example")||c.args?.includes("tag")),false)
    if(!override.tree&&!override.loaded&&!override.version)assert.equal(calls.some(c=>c.args?.includes("load")),false)
  }
})

test("宿主机只受理小型且字段严格的 JSON，非法请求不触发外部命令",async t=>{
  const {send,calls}=await fixture(t)
  assert.deepEqual(await send(),{code:200,data:{state:"idle"}})
  assert.equal((await send(target,"/apply?file=other")).code,404)
  assert.equal((await send(target,"/apply","text/plain")).code,415)
  assert.equal((await send("{")).code,400)
  assert.equal((await send("x".repeat(513))).code,413)
  assert.equal((await send(["x".repeat(300),"y".repeat(300)])).code,413)
  for(const body of [{...target,repository:"other"},JSON.stringify([target]),{commit:target.commit},
    {...target,version:"01.2.3"},{...target,version:"1.2.3-beta"},{...target,version:"1.2.3\n"},
    {...target,commit:target.commit.toUpperCase()},{...target,commit:"--help"},{...target,commit:"a".repeat(41)},
    '{"version":"1.0.0",'+JSON.stringify(target).slice(1)])
    assert.equal((await send(body)).code,422)
  assert.deepEqual(calls,[])
})

test("宿主机先独立核准版本和当前镜像，拒绝未批准、重复或降级请求",async t=>{
  const denied=await fixture(t,{authorize:async()=>false})
  assert.equal((await denied.send(target)).code,403)
  assert.deepEqual(denied.calls,[])
  const {send,calls}=await fixture(t)
  for(const version of ["0.0.9","0.0.8"])assert.equal((await send({...target,version})).code,422)
  assert.ok(!calls.some(c=>c.url||c.binary==="git"||c.args.includes("up")))
  const broken=await fixture(t,{active:{health:"unhealthy"}})
  assert.equal((await broken.send(target)).code,503)
  assert.deepEqual(broken.switches(),[])
})

test("版本按数字比较，忙时拒绝第二次更新，干净构建后只替换原应用并保存状态",async t=>{
  const {promise,resolve:resume}=Promise.withResolvers()
  const {config,send,calls,switches,updater,workspace}=await fixture(t,{pause:promise})
  try{
    const accepted=await send(JSON.stringify(target,null,2),"/apply","application/json; charset=utf-8")
    assert.equal(accepted.code,202)
    assert.ok(Number.isSafeInteger(accepted.data.updatedAt))
    assert.deepEqual(accepted.data,{state:"running",...target,updatedAt:accepted.data.updatedAt})
    assert.deepEqual((await send()).data,accepted.data)
    assert.equal((await send(target)).code,409)
    assert.equal(calls.filter(c=>c.url).length,1)
  }finally{resume()}
  await updater.finished()
  const status=(await send()).data
  assert.deepEqual(status,{state:"succeeded",...target,updatedAt:status.updatedAt})
  const github=calls.find(c=>c.url)
  assert.equal(github.url,"https://api.github.com/repos/xiaoer0215/RelayScope/releases/latest")
  assert.equal(github.options.redirect,"error")
  const fetch=calls.find(c=>c.args?.includes("fetch"))
  assert.deepEqual(fetch.args.slice(-2),["https://github.com/xiaoer0215/RelayScope.git","refs/tags/v"+target.version])
  assert.ok(fetch.args.includes("http.followRedirects=false"))
  const build=calls.find(c=>c.args?.includes("build"))
  assert.equal(build.cwd,fetch.cwd)
  assert.ok(build.cwd.startsWith(join(workspace,"build-")))
  assert.deepEqual(build.args,["build","--tag","relayscope:"+nextTag,"."])
  assert.ok(calls.some(c=>c.args?.join(" ")==="image tag "+oldImage+" relayscope:"+oldTag))
  assert.equal(switches().length,1)
  assert.equal(switches()[0].tag,nextTag)
  assert.deepEqual(switches()[0].args,[...compose,"up","-d","--no-deps","--no-build","--pull","never","--wait","--wait-timeout","1050","app"])
  assert.ok(!(await readdir(workspace)).some(s=>s.startsWith("build-")))
  const restarted=createUpdater(config)
  await restarted.recover()
  assert.deepEqual(restarted.status(),status)
  assert.equal((await send(target)).code,422)
})

test("SQLite 更新和回退沿用原部署的覆盖文件，不引入 MySQL 密钥或依赖",async t=>{
  const {updater,send,calls,switches}=await fixture(t,{driver:"sqlite",waitError:true})
  assert.equal((await send(target)).code,202)
  await updater.finished()
  assert.equal((await send()).data.state,"rolled-back")
  assert.deepEqual(switches().map(call=>call.tag),[nextTag,oldTag])
  const expected=["compose","-f","compose.yaml","-f","compose.sqlite.yaml","-f","deploy/compose.update.yaml"]
  for(const {args} of calls.filter(call=>call.args?.[0]==="compose")){
    assert.deepEqual(args.slice(0,expected.length),expected)
    if(args.includes("up"))assert.ok(args.includes("--no-deps"))
  }
  assert.throws(()=>createUpdater({driver:"other"}),/Unsupported deployment database/)
})

test("远端非正式发布、标签移动、不安全文件及三处版本声明不符时停止构建",async t=>{
  for(const override of [
    {release:{draft:true}},{release:{prerelease:true}},{release:{tag_name:"v0.0.11"}},
    {release:{published_at:null}},{http:302},{commit:"b".repeat(40)},
    {modes:"100644\n120000"},{modes:"160000"},{version:"0.0.1"},{manifest:"0.0.2"},{source:"0.0.3"}
  ]){
    const {updater,calls,send,switches}=await fixture(t,override)
    assert.equal((await send(target)).code,202)
    await updater.finished()
    assert.equal((await send()).data.state,"failed")
    assert.ok(!calls.some(c=>c.args?.includes("build")))
    assert.deepEqual(switches(),[])
  }
})

test("构建异常、批准撤回或容器发生变化时保留当前部署",async t=>{
  let attempts=0
  for(const override of [{buildError:true},{changed:true},{authorize:async()=>++attempts<3}]){
    const {updater,send,switches,events}=await fixture(t,override)
    assert.equal((await send(target)).code,202)
    await updater.finished()
    const status=(await send()).data
    assert.equal(status.state,"failed")
    assert.deepEqual(switches(),[])
    assert.ok(!JSON.stringify([status,events]).includes("sensitive"))
  }
})

test("替换后核对健康、版本和镜像，只有旧镜像也通过复查才报告已回退",async t=>{
  for(const override of [
    {waitError:true},{next:{health:"unhealthy"}},{next:{version:"0.0.1"}},
    {next:{image:oldImage}},{waitError:true,restored:{health:"unhealthy"}}
  ]){
    const {updater,send,switches}=await fixture(t,override)
    assert.equal((await send(target)).code,202)
    await updater.finished()
    assert.deepEqual(switches().map(c=>c.tag),[nextTag,oldTag])
    assert.equal((await send()).data.state,override.restored?"failed":"rolled-back")
  }
})

test("执行器重启后只在已开始替换容器的情况下恢复旧镜像",async t=>{
  for(const previous of [undefined,{image:oldImage,version:"0.0.9"}]){
    const {config,workspace,switches}=await fixture(t)
    const journal=join(workspace,"status.json")
    await writeFile(journal,JSON.stringify({state:"running",...target,updatedAt:Date.now(),previous}))
    const restarted=createUpdater(config)
    await restarted.recover()
    assert.deepEqual(switches().map(c=>c.tag),previous?[oldTag]:[])
    assert.equal(restarted.status().state,previous?"rolled-back":"failed")
    assert.deepEqual(JSON.parse(await readFile(journal,"utf8")),restarted.status())
  }
})
