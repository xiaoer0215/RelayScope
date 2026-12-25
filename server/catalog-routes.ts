import type {FastifyInstance,FastifyReply,FastifyRequest} from "fastify"
import {appVersion} from "../src/version.ts"
import {encodeCatalogSummary} from "../src/catalog-codec.ts"
import type {Database,Executor} from "./database.ts"
import {content} from "./http-content.ts"
import {configuration,publicSnapshot,publicMeasurementsSnapshot,publicServiceDetail,publicSummarySnapshot,slotOf} from "./repository.ts"
import {AppError,serviceId} from "./validation.ts"

const full="/api/v1/catalog",summary=full+"/summary",history=full+"/measurements"
const detail=full+"/services/:id",siteHistory=detail+"/measurements"
export const publicCatalogPaths=new Set([full,summary,history,detail,siteHistory])
const directoryPolicy="public, max-age=30, stale-while-revalidate=300"
const detailPolicy="public, max-age=60, stale-while-revalidate=300"
type Entry={key:string,respond:ReturnType<typeof content>}

function siteId(req:FastifyRequest){
  const result=serviceId.safeParse((req.params as {id?:string}).id)
  if(!result.success)throw new AppError(404,"未找到服务商")
  return result.data
}

export function catalogRoutes(app:FastifyInstance,db:Database){
  const shared=new Map<string,Entry>()
  const sites=new Map<string,Entry>()
  const pending=new Map<string,Promise<Entry>>()
  const version="catalog-v20-"+appVersion
  const keyOf=(scope:string,config:Awaited<ReturnType<typeof configuration>>)=>
    '"'+[version,scope,config.mode,config.revision,config.mode==="demo"?0:slotOf(Date.now())].join("-")+'"'

  async function serve(req:FastifyRequest,reply:FastifyReply,scope:string,read:(tx:Executor)=>Promise<unknown>,policy=directoryPolicy){
    const cache=scope.includes("/")?sites:shared
    const key=keyOf(scope,await configuration(db))
    let entry=cache.get(scope)
    if(entry?.key!==key){
      let building=pending.get(key)
      if(!building){
        // Re-read the revision in the same snapshot as the payload in case
        // a probe or operator changed it while we waited for a connection.
        building=db.transaction(async tx=>{
          const tag=keyOf(scope,await configuration(tx))
          const value=await read(tx)
          if(value===undefined)throw new AppError(404,"未找到服务商")
          return {key:tag,value}
        }).then(({key,value})=>{
          const respond=content(Buffer.from(JSON.stringify(value)),"application/json; charset=utf-8")
          if(cache===sites&&sites.size>=64&&!sites.has(scope))sites.delete(sites.keys().next().value!)
          const result={key,respond}
          cache.set(scope,result)
          return result
        }).finally(()=>pending.delete(key))
        pending.set(key,building)
      }
      entry=await building
    }
    reply.header("ETag",entry.key).header("Cache-Control",policy).header("Vary","Accept-Encoding")
    if(req.headers["if-none-match"]===entry.key)return reply.code(304).send()
    return entry.respond(req,reply)
  }

  // Old clients can still read the original payload at its original address.
  app.get(full,(req,reply)=>serve(req,reply,"full",publicSnapshot,"public, max-age=15, stale-while-revalidate=30"))
  app.get(summary,(req,reply)=>{
    const compact=(req.query as {format?:string}).format==="compact"
    return serve(req,reply,compact?"compact":"summary",async tx=>{
      const index=await publicSummarySnapshot(tx)
      return compact?encodeCatalogSummary(index):index
    })
  })
  app.get(history,(req,reply)=>serve(req,reply,"measurements",publicMeasurementsSnapshot))
  app.get(detail,(req,reply)=>{
    const id=siteId(req)
    return serve(req,reply,"detail/"+id,tx=>publicServiceDetail(tx,id),detailPolicy)
  })
  app.get(siteHistory,(req,reply)=>{
    const id=siteId(req)
    return serve(req,reply,"measurements/"+id,tx=>publicMeasurementsSnapshot(tx,id))
  })
}
