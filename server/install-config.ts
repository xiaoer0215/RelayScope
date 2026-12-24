import {existsSync,linkSync,mkdirSync,readFileSync,unlinkSync,writeFileSync} from "node:fs"
import {dirname,resolve} from "node:path"
import {randomUUID} from "node:crypto"
import {z} from "zod"
import {openAuthData,sealAuthData} from "./auth-settings.ts"

export const installationMode=z.enum(["live","demo"])
const mode=installationMode.optional()
export const databaseChoice=z.discriminatedUnion("driver",[
  z.object({driver:z.literal("sqlite"),mode}).strict(),
  z.object({driver:z.literal("mysql"),mode,connection:z.object({
    host:z.string().trim().min(1).max(253).regex(/^[\w.:-]+$/),
    port:z.number().int().min(1).max(65535),
    database:z.string().trim().min(1).max(64),
    user:z.string().trim().min(1).max(32),
    password:z.string().min(1).max(1024)
  }).strict().optional()}).strict()
])
export type DatabaseChoice=z.infer<typeof databaseChoice>

export const sqlitePath=(env:NodeJS.ProcessEnv)=>resolve(env.SQLITE_PATH||".runtime/relayscope.db")
export const installationFile=(env:NodeJS.ProcessEnv)=>sqlitePath(env)+".install.json"
const credentialPurpose="database/mysql/v1"
function credentialEnvironment(env:NodeJS.ProcessEnv){
  if(env.AUTH_KEY||env.AUTH_KEY_FILE||env.DB_CLIENT==="mysql")return env
  return {...env,AUTH_KEY_FILE:resolve(dirname(sqlitePath(env)),"local-auth_key.key")}
}
export function selectedEnvironment(env:NodeJS.ProcessEnv,choice:DatabaseChoice):NodeJS.ProcessEnv{
  if(choice.mode)env={...env,DATA_MODE:choice.mode}
  if(env.DATA_MODE==="demo")env={...env,PROBE_WORKER:"0",DIRECTORY_WEB_CHECKS:"0"}
  if(choice.driver==="sqlite")return {...env,DB_CLIENT:"sqlite",SQLITE_PATH:sqlitePath(env)}
  if(!choice.connection)return {...env,DB_CLIENT:"mysql"}
  const {host,port,user,database,password}=choice.connection
  return {...env,DB_CLIENT:"mysql",MYSQL_SOCKET:undefined,MYSQL_HOST:host,MYSQL_PORT:String(port),
    MYSQL_USER:user,MYSQL_DATABASE:database,MYSQL_PASSWORD_FILE:undefined,MYSQL_PASSWORD:password}
}

export function installedEnvironment(env:NodeJS.ProcessEnv){
  const path=installationFile(env)
  if(!existsSync(path))return env
  let choice:DatabaseChoice
  try{
    const data=JSON.parse(readFileSync(path,"utf8"))
    if(typeof data?.sealed==="string"){
      choice=databaseChoice.parse(openAuthData(credentialEnvironment(env),credentialPurpose,data.sealed))
    }else{
      choice=databaseChoice.parse(data)
      if(choice.driver==="mysql"&&choice.connection)throw Error("未加密的数据库凭据")
    }
  }
  catch{throw Error("无法读取安装配置，请从备份恢复 "+path)}
  return selectedEnvironment(env,choice)
}

// Publish the complete file atomically. A racing installation must never replace the winner.
export function saveInstallation(env:NodeJS.ProcessEnv,choice:DatabaseChoice){
  const file=installationFile(env)
  const temporary=file+"."+randomUUID()+".tmp"
  mkdirSync(dirname(file),{recursive:true,mode:0o700})
  const data=choice.driver==="mysql"&&choice.connection
    ?{sealed:sealAuthData(credentialEnvironment(env),credentialPurpose,choice)}:choice
  writeFileSync(temporary,JSON.stringify(data),{mode:0o600,flag:"wx",flush:true})
  try{linkSync(temporary,file)}finally{unlinkSync(temporary)}
}
