import {statSync,realpathSync,existsSync,writeFileSync,readFileSync,mkdirSync,chmodSync,lstatSync} from "node:fs"
import {execFileSync} from "node:child_process"
import {resolve,dirname} from "node:path"
import {randomBytes} from "node:crypto"
import {openDatabase} from "../server/database.ts"
import {installedEnvironment} from "../server/install-config.ts"
import {migrate} from "../server/schema.ts"
import {importDirectory} from "../server/legacy/import.ts"

function protectLocalKey(path){
  if(!lstatSync(path).isFile()||statSync(path).nlink!==1)throw Error("key")
  if(process.platform!=="win32"){chmodSync(path,0o600);return}
  const system=resolve(process.env.SystemRoot,"System32")
  const identity=execFileSync(resolve(system,"whoami.exe"),["/user","/fo","csv","/nh"],{windowsHide:true,encoding:"utf8"})
  const sid=identity.match(/"(S-1-\d+(?:-\d+)+)"\s*$/)?.[1]
  if(!sid)throw Error("key")
  execFileSync(resolve(system,"icacls.exe"),[path,"/inheritance:r","/grant:r","*"+sid+":(F)","*S-1-5-18:(F)"],{windowsHide:true,stdio:"ignore"})
}

async function main(){
  const env=installedEnvironment(process.env)
  const source=process.argv[2],target=env.SQLITE_PATH
  const mysql=env.DB_CLIENT==="mysql"
  if(!source||!statSync(source).isFile()||process.argv.length!==3)throw Error("source")
  if(!mysql&&(!target||!statSync(target).isFile()||realpathSync(source)===realpathSync(target)||statSync(source).ino===statSync(target).ino&&statSync(source).dev===statSync(target).dev))throw Error("target")
  const path=process.env.LEGACY_KEY_FILE??resolve(".runtime/local-legacy.key")
  const db=await openDatabase(env)
  try{
    const [cfg]=await db.rows("SELECT mode_name FROM app_config WHERE config_id=1")
    if(cfg?.mode_name!=="live")throw Error("mode")
    await migrate(db)
    if(!existsSync(path)){
      if(mysql||process.env.LEGACY_KEY_FILE||(await db.rows("SELECT 1 FROM legacy_records LIMIT 1")).length)throw Error("key")
      mkdirSync(dirname(path),{recursive:true,mode:0o700})
      writeFileSync(path,"",{flag:"wx",mode:0o600})
      protectLocalKey(path)
      writeFileSync(path,randomBytes(32).toString("hex"),{flag:"r+"})
    }else if(!process.env.LEGACY_KEY_FILE){
      protectLocalKey(path)
    }
    const value=readFileSync(path,"utf8").trim()
    if(!/^[a-f0-9]{64}$/i.test(value))throw Error("key")
    const key=Buffer.from(value,"hex")
    try{
      const result=await importDirectory(db,source,key)
      console.log(JSON.stringify(result))
    }finally{key.fill(0)}
  }finally{await db.close()}
}
try{await main()}catch(error){
  const messages={source:"需要指定只读旧库",target:"需要指定独立且已初始化的目标库",key:"请检查独立归档密钥",mode:"仅允许已初始化的正式逻辑库"}
  const line=error.stack?.split("\n").find(v=>/\/(?:legacy\/[^:]+\.ts|import-legacy\.mjs):\d+/.test(v))?.match(/([^/]+):(\d+):\d+\)?$/)
  console.error("导入失败",Object.hasOwn(messages,error.message)?messages[error.message]:"请核对旧库结构、版本、域名与密钥",line?line[1]+" 第 "+line[2]+" 行":"")
  process.exitCode=1
}
