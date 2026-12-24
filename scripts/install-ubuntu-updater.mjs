// Run as the host administrator from the original Compose project directory.
import {execFileSync} from "node:child_process"
import {chownSync,existsSync,lstatSync,readFileSync,realpathSync,renameSync,unlinkSync,writeFileSync} from "node:fs"
import {join} from "node:path"
import {fileURLToPath} from "node:url"
import {parseEnv} from "node:util"
import {setTimeout as delay} from "node:timers/promises"
import {prepareDeployment} from "./deploy.mjs"
import {latestUbuntuRelease,loadUbuntuRelease,releaseCommit,verifyDeployment} from "./ubuntu-release.mjs"

const bundle=fileURLToPath(new URL("../",import.meta.url))
const account="relayscope-update"
const service=account+".service"
const program="/usr/local/lib/"+account
const runtime="/run/"+account
const socket=runtime+"/update.sock"
const serviceFile="/etc/systemd/system/"+service
const env={PATH:"/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin",HOME:"/root"}
function run(binary,args,{timeout=30000}={}){
  return execFileSync(binary,args,{env,encoding:"utf8",timeout,maxBuffer:1024*1024,
    stdio:["ignore","pipe","inherit"]}).trim()
}

export function managedSettings(source){
  const config=parseEnv(source)
  const driver=config.DB_CLIENT||"mysql"
  if(!["sqlite","mysql"].includes(driver))throw Error("不支持当前数据库。")
  const files=driver==="sqlite"?["compose.yaml","compose.sqlite.yaml"]:["compose.yaml"]
  const original=files.join(":")
  const managed=original+":deploy/compose.update.yaml"
  if((config.COMPOSE_PATH_SEPARATOR??":")!==":"||![undefined,original,managed].includes(config.COMPOSE_FILE)||
      (config.DATA_MODE??"live")!=="live")throw Error("仅支持标准单实例正式部署，请核对 Compose 配置。")
  const updates={IMAGE_TAG:"managed",COMPOSE_FILE:managed}
  const found=new Set()
  const eol=source.includes("\r\n")?"\r\n":"\n"
  let result=source.split(eol).map(line=>{
    if(!line.trim()||line.trimStart().startsWith("#"))return line
    const key=line.match(/^\s*(?:export\s+)?([A-Za-z_][A-Za-z_0-9]*)\s*=/)?.[1]
    if(!key||found.has(key))throw Error("请先检查 .env 中的重复项和多行设置。")
    found.add(key)
    return Object.hasOwn(updates,key)?key+"="+updates[key]:line
  }).join(eol)
  for(const [key,value] of Object.entries(updates)){
    if(!found.has(key))result+=(result&&!result.endsWith("\n")?eol:"")+key+"="+value+eol
  }
  const checked=parseEnv(result)
  if(checked.IMAGE_TAG!=="managed"||checked.COMPOSE_FILE!==managed||
      Object.keys(config).some(key=>!Object.hasOwn(updates,key)&&checked[key]!==config[key]))
    throw Error("无法安全更新 .env。")
  return {result,files,driver,enabled:config.IMAGE_TAG==="managed"&&config.COMPOSE_FILE===managed}
}

function trustedPath(path,directory=false){
  const info=lstatSync(path)
  if((directory?!info.isDirectory():!info.isFile())||info.mode&0o022||![0,Number(process.env.SUDO_UID)].includes(info.uid))
    throw Error("请先检查部署文件的类型和写入权限。")
}

function installService(directory){
  if(!readFileSync("/etc/passwd","utf8").split("\n").some(line=>line.startsWith(account+":")))
    run("useradd",["--system","--user-group","--home-dir","/var/lib/"+account,"--shell","/usr/sbin/nologin",account])
  const uid=Number(run("id",["-u",account]))
  if(!Number.isSafeInteger(uid)||uid<1||uid>=1000||run("id",["-gn",account])!==account)
    throw Error("更新服务需要独立的系统账号。")
  run("install",["-d","-m","0755","-o","root","-g","root",program])
  for(const file of ["update-host.mjs","ubuntu-release.mjs"])
    run("install",["-m","0644","-o","root","-g","root",join(bundle,"scripts",file),join(program,file)])
  const unit=readFileSync(join(bundle,"deploy",service),"utf8")
    .replace("ExecStart=/usr/bin/node /opt/relayscope/scripts/update-host.mjs",
      "Environment=RS_UPDATE_CHANNEL=official\nExecStart="+process.execPath+" "+program+"/update-host.mjs")
    .replaceAll("/opt/relayscope",directory)
  if(!unit.includes("Environment=RS_UPDATE_CHANNEL=official"))throw Error("服务单元不兼容。")
  const tmpfile="/etc/tmpfiles.d/"+account+".conf"
  writeFileSync(tmpfile,"d "+runtime+" 0711 "+account+" "+account+" -\n",{mode:0o644})
  run("systemd-tmpfiles",["--create",tmpfile])
  run("setfacl",["-m","u:"+account+":r--",".env"])
  run("setfacl",["-m","u:"+account+":--x",".secrets"])
  run("runuser",["-u",account,"--","test","-r",join(directory,".env")])
  writeFileSync(serviceFile,unit,{mode:0o644})
  run("systemctl",["daemon-reload"])
  run("systemctl",["enable",service])
  run("systemctl",["restart",service])
}

async function waitForService(){
  for(let i=0;i<40;i++){
    try{
      const state=JSON.parse(run("curl",["-fs","--max-time","2","--unix-socket",socket,"http://localhost/status"])).state
      if(state==="running")throw Error("已有更新任务正在执行。")
      if(["idle","succeeded","failed","rolled-back"].includes(state)&&
        run("getfacl",["-cn",socket]).includes("user:1000:rw-"))return
    }catch(error){if(!error.status)throw error}
    await delay(250)
  }
  throw Error("更新服务启动失败，请检查 journalctl -u relayscope-update。")
}

async function install(database){
  const directory=realpathSync(process.cwd())
  if(process.platform!=="linux"||process.getuid()!==0||!existsSync("/run/systemd/system"))
    throw Error("请在使用 systemd 的 Ubuntu 宿主机上通过 sudo 执行。")
  if(!/^\/(?:usr\/(?:local\/)?bin|opt\/[a-zA-Z0-9_./-]+\/bin)\/node$/.test(process.execPath)||
      !/^\/(?:opt|srv|var|www)\/[a-zA-Z0-9_./-]+$/.test(directory))
    throw Error("请使用系统级 Node.js，并在 /opt、/srv、/var 或 /www 下的部署目录执行。")
  if(!["x64","arm64"].includes(process.arch))throw Error("仅支持 amd64 和 arm64。")
  trustedPath(directory,true)
  for(const binary of ["setfacl","getfacl","curl","docker"])run(binary,["--version"])
  run("docker",["compose","version"])
  if(existsSync(serviceFile)){
    const installed=readFileSync(serviceFile,"utf8")
    if(!installed.includes("\nWorkingDirectory="+directory+"\n"))
      throw Error("已安装的更新服务指向其他部署目录。")
    if(existsSync(socket)){
      const state=JSON.parse(run("curl",["-fs","--max-time","3","--unix-socket",socket,"http://localhost/status"])).state
      if(state==="running")throw Error("请等待当前更新完成后再接入。")
    }
  }
  const pending=".env.updater-initializing"
  const retry=existsSync(pending)
  if(retry)trustedPath(pending)
  const fresh=retry||!existsSync(".env")
  let image
  if(fresh){
    if(!database||(!retry&&existsSync(".secrets"))||(retry&&readFileSync(pending,"utf8")!==database))
      throw Error("旧站请在包含 .env 的部署目录运行。新站请指定 --database sqlite 或 --database mysql。")
    const active=run("docker",["ps","-aq","--filter","label=com.docker.compose.project=relayscope"])
    const volumes=run("docker",["volume","ls","--format","{{.Name}}"]).split("\n")
    if(!retry&&(active||volumes.some(name=>["relayscope_live_app","relayscope_live_mysql"].includes(name))))
      throw Error("检测到现有项目或数据卷，请在原部署目录接入。")
    const release=await latestUbuntuRelease(fetch)
    const version=release.tag_name.slice(1)
    const target={version,commit:await releaseCommit(fetch,version)}
    image=(await loadUbuntuRelease({run,fetcher:fetch,workspace:"/var/tmp",release,target})).image
    if(!retry)writeFileSync(pending,database,{flag:"wx",mode:0o600})
    prepareDeployment(directory,database)
  }else if(database)throw Error("已有 .env 请省略 --database，沿用原配置。")
  trustedPath(".env")
  trustedPath(".secrets",true)
  const source=readFileSync(".env","utf8")
  const {files,result,enabled}=managedSettings(source)
  for(const file of files)trustedPath(file)
  const compose=["compose",...files.flatMap(file=>["-f",file])]
  const base=[...compose,...(enabled?["-f","deploy/compose.update.yaml"]:[])]
  const managed=[...compose,"-f","deploy/compose.update.yaml"]
  const up=["up","-d","--no-build","--wait","--wait-timeout","1050"]
  if(!fresh){
    const id=run("docker",[...base,"ps","--quiet","--no-trunc","app"])
    if(!/^[a-f0-9]{64}$/.test(id))throw Error("需要唯一且运行中的原应用容器。")
    const current=JSON.parse(run("docker",["container","inspect","--format","{{json .}}",id]))
    if(current.State?.Health?.Status!=="healthy"||current.Config?.Labels?.["com.docker.compose.project.working_dir"]!==directory||
      !/^sha256:[0-9a-f]{64}$/.test(current.Image))throw Error("现有应用不健康或所在目录不匹配。")
    image=current.Image
    const config=JSON.parse(run("docker",[...base,"config","--format","json"]))
    verifyDeployment(config,current)
    const configured=config.services.app.image
    if(!/^relayscope:[\w][\w.-]{0,127}$/.test(configured)||
      run("docker",["image","inspect","--format","{{.Id}}",configured])!==image)
      throw Error("当前镜像和 .env 的镜像标签不一致，请先核对。")
  }
  if(!existsSync("deploy/compose.update.yaml")){
    run("install",["-D","-m","0644",join(bundle,"deploy/compose.update.yaml"),"deploy/compose.update.yaml"])
  }
  trustedPath("deploy/compose.update.yaml")
  if(readFileSync("deploy/compose.update.yaml","utf8").replaceAll("\r\n","\n")!==readFileSync(join(bundle,"deploy/compose.update.yaml"),"utf8").replaceAll("\r\n","\n"))
    throw Error("更新服务覆盖文件已自定义，请先核对。")
  run("docker",[...managed,"config","--quiet"])
  run("docker",["image","tag",image,"relayscope:managed"])
  const backup=".env.before-updater-"+Date.now()
  const {uid,gid}=lstatSync(".env")
  writeFileSync(backup,source,{flag:"wx",mode:0o600,flush:true})
  chownSync(backup,uid,gid)
  const staged=backup+".next"
  writeFileSync(staged,result,{flag:"wx",mode:0o600,flush:true})
  chownSync(staged,uid,gid)
  let switching=false
  try{
    renameSync(staged,".env")
    installService(directory)
    await waitForService()
    switching=true
    run("docker",[...managed,...up,...(fresh?[]:["--no-deps","--pull","never"]),"app"],{timeout:1200000})
    const check='require("node:http").get({socketPath:process.env.RS_UPDATE_SOCKET,path:"/status"},r=>{r.resume();if(r.statusCode!==200)process.exit(1)})'
    run("docker",[...managed,"exec","-T","app","node","-e",check])
  }catch(error){
    renameSync(backup,".env")
    if(enabled)run("setfacl",["-m","u:"+account+":r--",".env"])
    else if(existsSync(serviceFile))run("systemctl",["disable","--now",service])
    if(switching&&!fresh)run("docker",[...base,...up,"--no-deps","--pull","never","app"],{timeout:1200000})
    throw error
  }
  if(fresh)unlinkSync(pending)
  console.log("更新服务已连接。请进入后台「系统 → 版本与更新」，检查新版本并确认安装。")
  console.log("原配置已备份到 "+backup)
}

if(import.meta.main){
  try{
    const args=process.argv.slice(2)
    if(args.length&&(args.length!==2||args[0]!=="--database"||!["sqlite","mysql"].includes(args[1])))
      throw Error("旧站接入无需参数。新站使用 --database sqlite 或 --database mysql。")
    await install(args[1])
  }catch(error){
    console.error(error.status?"宿主机命令执行失败，请检查上方日志。":error.message)
    process.exitCode=1
  }
}
