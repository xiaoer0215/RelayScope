import {mkdirSync,existsSync,writeFileSync,readFileSync} from "node:fs"
import {fileURLToPath} from "node:url"
import {randomBytes} from "node:crypto"
import {resolve} from "node:path"

process.chdir(fileURLToPath(new URL("../",import.meta.url)))
const port=Number(process.env.RS_LOCAL_PORT||18878)
if(!Number.isInteger(port)||port<1024||port>65535)throw new Error("RS_LOCAL_PORT 必须在 1024 到 65535 之间")
const home=resolve(".runtime")
mkdirSync(home,{recursive:true,mode:0o700})
const key=resolve(home,"local-session.key")
if(!existsSync(key))writeFileSync(key,randomBytes(32).toString("hex"),{mode:0o600,flag:"wx"})
const localSecret=name=>{
  const path=resolve(home,"local-"+name.toLowerCase()+".key")
  if(!existsSync(path))writeFileSync(path,randomBytes(32).toString("hex"),{mode:0o600,flag:"wx"})
  return readFileSync(path,"utf8").trim()
}
// The Windows launcher defaults to SQLite and never imports deployment secrets.
for(const name of Object.keys(process.env))if(name.startsWith("MYSQL_"))delete process.env[name]
for(const name of ["VISIT_SECRET","OPS_SETUP_CODE","SUPPLIER_KEY","COMPANY_KEY","AUTH_KEY","OFFER_KEY","PAYMENT_SECRET","COLLECTOR_SECRET"]){
  delete process.env[name]
  delete process.env[name+"_FILE"]
}
Object.assign(process.env,{
  RS_PUBLIC_DNS:process.env.RS_PUBLIC_DNS??"1",DIRECTORY_WEB_CHECKS:process.env.DIRECTORY_WEB_CHECKS??"1",
  HOST:"127.0.0.1",PORT:String(port),DATA_MODE:"live",ALLOW_DEMO_PROMOTION:"1",SAMPLE_CATALOG:process.env.SAMPLE_CATALOG??"0",TRUST_PROXY:"0",DB_CLIENT:"sqlite",
  SQLITE_PATH:resolve(home,"relayscope.db"),SESSION_SECRET_FILE:key,
  VISIT_SECRET:localSecret("VISIT_SECRET"),SUPPLIER_KEY:localSecret("SUPPLIER_KEY"),AUTH_KEY:localSecret("AUTH_KEY"),
  COMPANY_KEY:localSecret("COMPANY_KEY"),OFFER_KEY:localSecret("OFFER_KEY"),COLLECTOR_SECRET:localSecret("COLLECTOR_SECRET"),PAYMENT_SECRET:localSecret("PAYMENT_SECRET"),
  PUBLIC_ORIGIN:"http://127.0.0.1:"+port,PROBE_WORKER:"1",PROBE_OPERATOR_TARGETS:"1",PROBE_SITE_GRANTS_ONLY:"1",
  PROBE_ORIGINS:"",WEB_PROBE_ORIGINS:"",PROBE_LINE:""
})
console.log("本机正式逻辑 · 本地服务商目录 · 真实用户与验真流程")
console.log("首页 "+process.env.PUBLIC_ORIGIN+"/  ·  运营后台 "+process.env.PUBLIC_ORIGIN+"/ops")
await import("../server/main.ts")
if(process.env.RS_DEV_PREVIEW==="1"&&(process.env.RS_SECONDARY_PREVIEW!=="1"||process.env.RS_WATCH_UI==="1"))(await import("./watch-ui.mjs")).watchUI()
