import {randomBytes} from "node:crypto"
import {mkdirSync,writeFileSync,existsSync,chmodSync} from "node:fs"
import {resolve} from "node:path"
const directory=resolve(".secrets")
mkdirSync(directory,{recursive:true,mode:0o700})
if(process.platform!=="win32")chmodSync(directory,0o700)
for(const name of ["mysql_root","mysql_app","ops_setup","session_key","supplier_key","collector_key","offer_key","company_key","auth_key","visit_key","payment_key","legacy_key"]){
  const path=resolve(directory,name)
  if(existsSync(path))continue
  // The parent directory is private. Compose mounts individual files read-only for non-root containers.
  writeFileSync(path,randomBytes(32).toString("hex"),{flag:"wx",mode:0o444})
  if(process.platform!=="win32")chmodSync(path,0o444)
  console.log("已创建",path)
}
console.log("保留已有文件。首次初始化授权码请在部署主机上查看 .secrets/ops_setup。")
