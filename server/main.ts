import {createApp} from "./app.ts"
const port=Number(process.env.PORT||18878)
const host=process.env.HOST||"127.0.0.1"
console.log("RelayScope 正在检查数据库结构与初始数据",process.env.DB_CLIENT==="mysql"?"MySQL":"SQLite")
// A secondary loopback preview shares the directory, but never starts another task scheduler.
const secondary=host==="127.0.0.1"&&process.env.RS_DEV_PREVIEW==="1"&&process.env.RS_SECONDARY_PREVIEW==="1"
const {app,db}=await createApp({worker:!secondary})
try{
  const url=await app.listen({port,host})
  console.log("RelayScope",url,db.driver,process.env.DATA_MODE||"live")
}catch(error){await app.close();throw error}
for(const signal of ["SIGTERM","SIGINT"] as const)process.once(signal,()=>{void app.close()})
