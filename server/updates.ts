import {request} from "node:http"
import type {FastifyInstance} from "fastify"
import {z} from "zod"
import {appVersion,applicationRepository,type ApplicationRelease,type UpdateStatus} from "../src/version.ts"
import {operator,rate} from "./auth.ts"
import type {Database} from "./database.ts"
import {readPublic} from "./detect.ts"
import {publicHost} from "./network.ts"
import {recordChange} from "./repository.ts"
import {AppError} from "./validation.ts"

const version=z.string().regex(/^(?:0|[1-9]\d{0,7})\.(?:0|[1-9]\d{0,7})\.(?:0|[1-9]\d{0,7})$/)
const commit=z.string().regex(/^[a-f0-9]{40}$/)
const candidate=z.object({version,commit}).strict()
const release=z.object({tag_name:z.string().startsWith("v"),draft:z.literal(false),prerelease:z.literal(false),published_at:z.iso.datetime()})
const updateStatus=z.object({
  state:z.enum(["local-preview","offline","idle","running","succeeded","rolled-back","failed"]),
  version:version.optional(),commit:commit.optional(),updatedAt:z.number().int().nonnegative().optional()
})
type Target=z.infer<typeof candidate>

async function latestRelease():Promise<ApplicationRelease>{
  const signal=AbortSignal.timeout(10000)
  try{
    const host=await publicHost("api.github.com",signal)
    const read=async(path:string)=>{
      const bytes=await readPublic(host,"/repos/"+applicationRepository+path,signal,512*1024)
      if(!bytes)throw Error("GitHub release unavailable")
      return JSON.parse(bytes.toString("utf8")) as unknown
    }
    const info=release.parse(await read("/releases/latest"))
    const latest=version.parse(info.tag_name.slice(1))
    const tag=z.object({object:z.object({type:z.enum(["commit","tag"]),sha:commit})})
    let ref=tag.parse(await read("/git/ref/tags/v"+latest)).object
    if(ref.type==="tag")ref=tag.parse(await read("/git/tags/"+ref.sha)).object
    if(ref.type!=="commit")throw Error("Unsupported tag")
    return {version:latest,commit:ref.sha,publishedAt:Date.parse(info.published_at),newer:latest.localeCompare(appVersion,"en",{numeric:true})>0}
  }catch{
    throw new AppError(502,"无法核实正式版本，请稍后重试。")
  }
}

// The optional host service owns the Docker deployment. It accepts a version and a commit only.
async function hostUpdate(socketPath:string,target?:Target):Promise<UpdateStatus>{
  return new Promise((resolve,reject)=>{
    const unavailable=()=>reject(new AppError(503,"更新服务未连接。"))
    const req=request({socketPath,path:target?"/apply":"/status",method:target?"POST":"GET",
      agent:false,signal:AbortSignal.timeout(5000),headers:{"Content-Type":"application/json"}},res=>{
      if(res.statusCode!==(target?202:200)){
        res.resume()
        if(res.statusCode===409)return reject(new AppError(409,"已有更新任务正在执行。"))
        if(res.statusCode===403||res.statusCode===422)return reject(new AppError(409,"部署主机未批准此版本。"))
        return unavailable()
      }
      const chunks:Buffer[]=[]
      let length=0
      res.on("data",(chunk:Buffer)=>{
        length+=chunk.length
        if(length>4096){res.destroy();unavailable();return}
        chunks.push(chunk)
      })
      res.on("error",unavailable)
      res.on("aborted",unavailable)
      res.on("end",()=>{
        try{
          const info=updateStatus.parse(JSON.parse(Buffer.concat(chunks).toString("utf8")))
          if(target&&(info.state!=="running"||target.commit!==info.commit||target.version!==info.version))return unavailable()
          resolve(info)
        }catch{unavailable()}
      })
    })
    req.on("error",unavailable)
    req.end(target?JSON.stringify(target):undefined)
  })
}

export function registerUpdates(app:FastifyInstance,db:Database,env:NodeJS.ProcessEnv){
  const path="/api/v1/ops/updates"
  const socket=env.RS_UPDATE_SOCKET
  let submitting=false
  app.get(path,{config:rate(45)},async():Promise<UpdateStatus>=>{
    if(env.RS_DEV_PREVIEW==="1")return {state:"local-preview"}
    if(!socket)return {state:"offline"}
    try{return await hostUpdate(socket)}catch{return {state:"offline"}}
  })
  app.post(path+"/check",{onRequest:app.csrfProtection,config:rate(6)},async req=>{
    z.object({}).strict().parse(req.body)
    return latestRelease()
  })
  app.post(path+"/apply",{onRequest:app.csrfProtection,config:rate(4)},async req=>{
    const actor=operator(req)
    const target=candidate.parse(req.body)
    if(!socket)throw new AppError(503,"更新服务未连接。")
    if(submitting)throw new AppError(409,"已有更新任务正在执行。")
    submitting=true
    try{
      const latest=await latestRelease()
      if(!latest.newer||latest.version!==target.version||latest.commit!==target.commit)
        throw new AppError(409,"版本已变更，请重新检查。")
      await recordChange(db,actor,"申请应用更新","v"+target.version,"v"+appVersion+" → v"+target.version+" · "+target.commit)
      return await hostUpdate(socket,target)
    }finally{submitting=false}
  })
}
