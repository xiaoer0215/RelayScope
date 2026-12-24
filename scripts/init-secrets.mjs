import {randomBytes} from "node:crypto"
import {mkdirSync,writeFileSync,chmodSync,lstatSync,readFileSync} from "node:fs"
import {resolve} from "node:path"
const applicationSecrets=["session_key","supplier_key","collector_key","offer_key","company_key","auth_key","visit_key","payment_key","legacy_key"]
export function initializeSecrets(directory=resolve(".secrets"),driver="mysql",{managed=false}={}){
  if(!["sqlite","mysql"].includes(driver))throw Error("密钥初始化仅接受 SQLite 或 MySQL。")
  const folder=lstatSync(directory,{throwIfNoEntry:false})
  if(folder){
    const info=folder
    if(!info.isDirectory()||info.isSymbolicLink())throw Error("密钥目录必须是普通目录。")
  }else mkdirSync(directory,{recursive:true,mode:0o700})
  if(process.platform!=="win32"&&!managed)chmodSync(directory,0o700)
  let created=0
  for(const name of [...(driver==="mysql"?["mysql_root","mysql_app"]:[]),...applicationSecrets]){
    const path=resolve(directory,name)
    const info=lstatSync(path,{throwIfNoEntry:false})
    if(info){
      if(!info.isFile()||info.isSymbolicLink()||info.size>4096||readFileSync(path,"utf8").trim().length<32)
        throw Error("已有密钥文件无效，请从备份恢复 "+name+"。")
    }else{
      // The private parent directory protects read-only files mounted for the app UID.
      writeFileSync(path,randomBytes(32).toString("hex"),{flag:"wx",mode:0o444})
      created++
    }
    if(process.platform!=="win32")chmodSync(path,0o444)
  }
  return created
}
if(import.meta.main){
  if(process.argv.length!==2)throw Error("用法：node scripts/init-secrets.mjs")
  console.log("已补齐 "+initializeSecrets(resolve(".secrets"),"mysql")+" 个独立密钥，已有密钥保持不变。")
  console.log("首次安装无需授权码。请从部署主机或指定的管理员 IP 完成初始化。")
}
