import {spawn} from "node:child_process"
import {existsSync,lstatSync,readFileSync,writeFileSync,chmodSync} from "node:fs"
import {isIP} from "node:net"
import {resolve} from "node:path"
import {createInterface} from "node:readline/promises"
import {fileURLToPath} from "node:url"
import {initializeSecrets} from "./init-secrets.mjs"
import {join} from "node:path"

export function deploymentOptions(args){
  const options={check:false,build:true,help:false}
  for(let i=0;i<args.length;i++){
    const argument=args[i]
    if(argument==="--check")options.check=true
    else if(argument==="--no-build")options.build=false
    else if(argument==="--help"||argument==="-h")options.help=true
    else if(argument==="--database"||argument.startsWith("--database=")){
      const value=argument==="--database"?args[++i]:argument.slice(11)
      if(!["sqlite","mysql"].includes(value)||options.database)throw Error("--database 仅接受一次 sqlite 或 mysql。")
      options.database=value
    }else throw Error("未知参数。使用 bun run deploy --help 查看用法。")
  }
  return options
}

export function prepareDeployment(directory,database){
  const file=resolve(directory,".env")
  let source="",previous=false
  const existingFile=lstatSync(file,{throwIfNoEntry:false})
  if(existingFile){
    const info=existingFile
    if(!info.isFile()||info.isSymbolicLink())throw Error(".env 必须是普通文件。")
    source=readFileSync(file,"utf8")
    previous=true
  }
  const environment={}
  for(const line of source.split(/\r?\n/)){
    if(!line.trim()||line.trimStart().startsWith("#"))continue
    const match=line.match(/^\s*(?:export\s+)?([A-Za-z_][A-Za-z_0-9]*)\s*=\s*(.*?)\s*$/)
    if(!match)throw Error(".env 存在不支持的多行配置，请沿用原部署方式。")
    const [,key,raw]=match
    if(Object.hasOwn(environment,key))throw Error(".env 存在重复配置 "+key+"。")
    if(raw.startsWith('"')){
      if(!/^"(?:[^"\\]|\\.)*"\s*(?:#.*)?$/.test(raw))throw Error(".env 双引号配置无效。")
      const value=raw.match(/^"(?:[^"\\]|\\.)*"/)[0]
      try{environment[key]=JSON.parse(value)}catch{throw Error(".env 双引号配置无效。")}
    }else if(raw.startsWith("'")){
      const value=raw.match(/^'([^']*)'\s*(?:#.*)?$/)
      if(!value)throw Error(".env 单引号配置无效。")
      environment[key]=value[1]
    }else environment[key]=raw.replace(/\s+#.*$/,"").trimEnd()
  }
  const secrets=join(directory,".secrets")
  let existing=environment.DB_CLIENT
  if(!existing&&previous)existing="mysql"
  if(!existing&&!previous){
    const root=lstatSync(join(secrets,"mysql_root"),{throwIfNoEntry:false})
    const app=lstatSync(join(secrets,"mysql_app"),{throwIfNoEntry:false})
    if(root||app)existing="mysql"
  }
  const driver=database||existing
  if(!["sqlite","mysql"].includes(driver))throw Error("请选择 SQLite 或 MySQL + Redis，非交互环境请指定 --database。")
  if(existing&&driver!==existing)throw Error("已有部署的数据库类型保持不变。切换前请单独迁移和核对备份。")
  const files=driver==="sqlite"?["compose.yaml","compose.sqlite.yaml"]:["compose.yaml"]
  const managed=environment.IMAGE_TAG==="managed"&&environment.COMPOSE_FILE===files.join(":")+":deploy/compose.update.yaml"
  if(managed)files.push("deploy/compose.update.yaml")
  const defaults={
    APP_PORT:"18878",PUBLIC_ORIGIN:"http://127.0.0.1:"+(environment.APP_PORT||"18878"),TRUST_PROXY:"0",
    DB_CLIENT:driver,REDIS_URL:driver==="mysql"?"redis://redis:6379":"",
    RS_LOOPBACK_PUBLISH:"1",SETUP_ADMIN_IP:"",DATA_MODE:"live",SAMPLE_CATALOG:"0",
    MYSQL_VOLUME:"relayscope_live_mysql",APP_DATA_VOLUME:"relayscope_live_app",
    IMAGE_TAG:"local",COMPOSE_PATH_SEPARATOR:":",COMPOSE_FILE:files.join(":"),
    PROBE_WORKER:"0",PROBE_OPERATOR_TARGETS:"0",
    PROBE_ORIGINS:"",WEB_PROBE_ORIGINS:"",DIRECTORY_WEB_CHECKS:"1",
    RS_PUBLIC_DNS:"0",PROBE_CONCURRENCY:"6",PAYMENT_URL:""
  }
  const additions=[]
  for(const [key,value] of Object.entries(defaults)){
    if(Object.hasOwn(environment,key))continue
    environment[key]=value
    additions.push(key+"="+value)
  }
  if(environment.COMPOSE_PATH_SEPARATOR!==":"||environment.COMPOSE_FILE!==files.join(":"))
    throw Error("检测到自定义 Compose 配置，请沿用原部署方式，避免改变现有容器。")
  const port=Number(environment.APP_PORT)
  if(!/^\d+$/.test(environment.APP_PORT)||!Number.isInteger(port)||port<1||port>65535)
    throw Error("APP_PORT 需要是 1 到 65535 的整数。")
  let origin
  try{origin=new URL(environment.PUBLIC_ORIGIN)}catch{throw Error("PUBLIC_ORIGIN 需要是完整的 HTTP 或 HTTPS 来源。")}
  const local=origin.protocol==="http:"&&origin.hostname==="127.0.0.1"&&Number(origin.port||80)===port
  if(origin.username||origin.password||origin.pathname!=="/"||origin.search||origin.hash||
    origin.protocol!=="https:"&&!local)throw Error("PUBLIC_ORIGIN 需要使用 HTTPS，或与 APP_PORT 一致的 http://127.0.0.1 地址。")
  if(local&&environment.TRUST_PROXY!=="0")throw Error("回环初始化需要 TRUST_PROXY=0，防止转发头伪装来源。")
  if(!["0","1"].includes(environment.TRUST_PROXY)||environment.RS_LOOPBACK_PUBLISH!=="1")
    throw Error("自动部署仅支持绑定 127.0.0.1 的 Compose 配置。")
  if(environment.SETUP_ADMIN_IP&&!isIP(environment.SETUP_ADMIN_IP))throw Error("SETUP_ADMIN_IP 需要是单个有效 IP 地址。")
  if(!/^[\w][\w.-]{0,127}$/.test(environment.IMAGE_TAG))throw Error("IMAGE_TAG 无效。")
  if(environment.DATA_MODE!=="live")throw Error("一键部署仅用于 live 模式，请为演示环境沿用独立测试部署。")
  const createdSecrets=initializeSecrets(secrets,driver,{managed})
  if(additions.length)writeFileSync(file,source+(source&&!source.endsWith("\n")?"\n":"")+additions.join("\n")+"\n",{mode:0o600})
  // A managed deployment grants the dedicated updater read/traverse ACLs.
  // chmod 0600 on .env or 0700 on .secrets would silently disable those ACLs.
  if(process.platform!=="win32"&&!managed)chmodSync(file,0o600)
  return {driver,environment,files,local,createdSecrets,port,origin:origin.origin,managed}
}

function dockerCommand(args,{cwd,env,capture=false}){
  return new Promise((resolve,reject)=>{
    const child=spawn("docker",args,{cwd,env,shell:false,stdio:["inherit",capture?"pipe":"inherit","inherit"]})
    const chunks=[]
    let size=0
    child.stdout?.on("data",chunk=>{
      size+=chunk.length
      if(size>4*1024*1024)child.kill("SIGKILL")
      else chunks.push(chunk)
    })
    child.once("error",()=>reject(Error("无法执行 Docker，请安装并启动 Docker Engine 或 Docker Desktop。")))
    child.once("close",code=>code===0&&size<=4*1024*1024?resolve(Buffer.concat(chunks).toString("utf8")):reject(Error("Docker 命令未成功完成，请检查上方日志。已有卷与密钥均保留。")))
  })
}

function dockerEnvironment(){
  const safe=["PATH","SYSTEMROOT","WINDIR","COMSPEC","PATHEXT","HOME","USERPROFILE","DOCKER_HOST","DOCKER_CONFIG","DOCKER_TLS_VERIFY","DOCKER_CERT_PATH"]
  if(!process.env.DOCKER_HOST)safe.push("DOCKER_CONTEXT")
  return Object.fromEntries(safe.flatMap(name=>process.env[name]===undefined?[]:[[name,process.env[name]]]))
}

export async function runDeployment({directory,options,choose,run=dockerCommand,log=console.log}){
  const dockerEnv=dockerEnvironment()
  await run(["compose","version"],{cwd:directory,env:dockerEnv})
  let database=options.database
  if(!database&&!existsSync(resolve(directory,".env")))database=await choose()
  const deployment=prepareDeployment(directory,database)
  const {files,environment,driver}=deployment
  const settings={cwd:directory,env:dockerEnv}
  const compose=["compose",...files.flatMap(file=>["-f",file])]
  const rendered=JSON.parse(await run([...compose,"config","--format","json"],{...settings,capture:true}))
  const app=rendered.services?.app
  if(!app?.ports?.length||app.ports.some(port=>port.host_ip!=="127.0.0.1"||String(port.published)!==String(deployment.port))||
    app.environment?.RS_LOOPBACK_PUBLISH!=="1"||app.environment?.DB_CLIENT!==driver||
    app.environment?.TRUST_PROXY!==environment.TRUST_PROXY||app.environment?.PUBLIC_ORIGIN!==environment.PUBLIC_ORIGIN)
    throw Error("Compose 的端口或安装环境与安全配置不一致，已停止部署。")
  log("部署方案已核对："+(deployment.driver==="sqlite"?"SQLite":"MySQL 8.4 + Redis 7.4")+"。已有数据库卷和密钥保持不变。")
  if(options.check){
    log("检查完成，未构建或启动容器。")
    return deployment
  }
  const build=deployment.managed?["--no-build","--pull","never"]:options.build?["--build"]:["--no-build"]
  await run([...compose,"up","-d",...build,"--wait","--wait-timeout","1050","app"],settings)
  log("服务已启动。首次安装无需授权码或数据库账号密码。")
  log("安装入口 "+deployment.origin+"/setup")
  if(deployment.local)log("远程服务器请使用 SSH 转发 "+deployment.port+" 端口，再在本机浏览器打开上述地址。")
  else if(!environment.SETUP_ADMIN_IP)log("首次公网安装前请在 .env 设置 SETUP_ADMIN_IP，并配置可信的 HTTPS 反向代理。")
  return deployment
}

if(import.meta.main){
  try{
    const options=deploymentOptions(process.argv.slice(2))
    if(options.help)console.log("用法：bun run deploy [--database sqlite|mysql] [--check] [--no-build]\n不带参数时，首次部署只需选择数据库方案。--check 生成配置与缺失密钥并检查 Compose，不启动容器。")
    else await runDeployment({
      directory:fileURLToPath(new URL("../",import.meta.url)),options,
      async choose(){
        if(!process.stdin.isTTY)throw Error("非交互环境请指定 --database sqlite 或 --database mysql。")
        const reader=createInterface({input:process.stdin,output:process.stdout})
        try{
          for(;;){
            const value=(await reader.question("数据库方案 [1] SQLite（默认） [2] MySQL + Redis：")).trim()
            if(!value||value==="1")return "sqlite"
            if(value==="2")return "mysql"
            console.log("请输入 1 或 2。")
          }
        }finally{reader.close()}
      }
    })
  }catch(error){
    console.error(error instanceof Error?error.message:"部署未完成。")
    process.exitCode=1
  }
}
