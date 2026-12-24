import {existsSync} from "node:fs"
import {DatabaseSync} from "node:sqlite"
import {openDatabase} from "../server/database.ts"
import {inspectDatabaseEncoding} from "../server/database-encoding.ts"
import {installedEnvironment,sqlitePath} from "../server/install-config.ts"

const service=process.argv[2]
if(process.argv.length>3||service&&!/^[a-z0-9][a-z0-9_-]{0,49}$/.test(service)){
  console.error("Usage: node scripts/check-encoding.mjs [service-id]")
  process.exitCode=1
}else{
  let db
  try{
    const env=installedEnvironment(process.env)
    if(env.DB_CLIENT==="mysql")db=await openDatabase(env)
    else{
      const file=sqlitePath(env)
      if(!existsSync(file))throw Error("Database unavailable")
      const connection=new DatabaseSync(file,{readOnly:true})
      db={driver:"sqlite",rows:async(sql,args=[])=>connection.prepare(sql).all(...args),close:async()=>connection.close()}
    }
    const result=await inspectDatabaseEncoding(db,service)
    console.log(JSON.stringify(result,null,2))
    if(!result.roundtrip||!result.sessionUtf8||result.incompatibleColumns.length||
       result.profile&&(!result.profile.found||!result.profile.validJson||result.profile.suspectedFields.length))process.exitCode=2
  }catch{
    // Driver errors may contain a database host, user or filesystem path.
    console.error("Encoding check failed. Verify the deployment database configuration and read permission.")
    process.exitCode=1
  }finally{await db?.close()}
}
