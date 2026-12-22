import {refreshNotices} from "../server/directory-profile.ts"
import {openDatabase} from "../server/database.ts"
import {installedEnvironment} from "../server/install-config.ts"
import {migrate} from "../server/schema.ts"
import {configuration,saveService,getServices} from "../server/repository.ts"
import {installCatalogModels} from "../server/model-catalog.ts"
import {directoryProgress,runDirectory,scheduleDirectory} from "../server/directory-jobs.ts"
import {websiteRetryDelay} from "../server/probe/directory-web.ts"

const [action,site,order]=process.argv.slice(2)
if(!["models","profile","web","pin","status","resume","retry","timing","notices","missing-web"].includes(action))throw Error("Specify models, profile, web, pin, status, resume, retry, timing, notices or missing-web")
const db=await openDatabase(installedEnvironment(process.env))
try{
  if(action!=="status")await migrate(db)
  if((await configuration(db)).mode!=="live")throw Error("Expected a live directory")
  if(action==="notices"){
    const sites=(await getServices(db,false)).filter(s=>s.active&&!s.simulated&&(!site||s.id===site)&&(s.platform==="New API"||s.platform==="Sub2API"||site))
    let index=0
    const totals={sites:sites.length}
    async function consume(){
      while(index<sites.length){
        const s=sites[index++]
        try{
          const outcome=await refreshNotices(db,s.id)
          totals[outcome]=(totals[outcome]??0)+1
        }catch(error){
          console.error("notice refresh",s.id,error?.name)
          totals.failed=(totals.failed??0)+1
        }
      }
    }
    await Promise.all(Array.from({length:4},consume))
    console.log(totals)
    if(totals.failed)process.exitCode=1
  }
  if(action==="missing-web"){
    const rows=(await directoryProgress(db)).filter(r=>r.kind==="web"&&(!site||site===r.id)&&!r.busy&&
      (r.result?.outcome==="failed"||r.result?.status==="down"&&(r.result.checkedAt??r.result.time)<=Date.now()-websiteRetryDelay))
    for(const r of rows)await scheduleDirectory(db,"web","官网补测",r.id,true)
    for(const r of rows)await runDirectory(db,"web",new AbortController().signal,r.id,true)
    console.log("retried",rows.length)
  }
  if(action==="pin"){
    const position=Number(order)
    if(!site||!Number.isInteger(position)||position<0||position>999)throw Error("Expected service id and position")
    await db.transaction(async tx=>{
      const [entry]=await getServices(tx,false,site)
      if(!entry||entry.simulated)throw Error("Unknown public service")
      await saveService(tx,{...entry,pinOrder:position},"运营置顶")
    })
    console.log("pin",site,position)
  }
  if(action==="models"||action==="profile")console.log("models added",await installCatalogModels(db))
  if(action==="retry"||action==="timing"){
    const rows=await directoryProgress(db)
    for(const kind of (action==="timing"?["web"]:["profile","web"])){
      const incomplete=rows.filter(r=>r.kind===kind&&(!site||site===r.id)&&!r.busy&&
        (kind==="profile"?(!r.result?.groups||!r.result?.logo):action==="timing"?r.result?.code==="200"&&!r.result?.latencyMs:/^30[12378]$/.test(r.result?.code)))
      for(const r of incomplete)await scheduleDirectory(db,kind,"运营重试",r.id,true)
      console.log(kind,"rechecked",await runDirectory(db,kind,new AbortController().signal,site,true))
    }
  }
  if(action==="profile"||action==="web"||action==="resume"){
    const kind=action==="resume"?"profile":action
    if(action!=="resume")console.log("enqueued",kind,await scheduleDirectory(db,kind,"运营刷新",site,kind==="profile"))
    console.log("processed",await runDirectory(db,kind,new AbortController().signal,site))
  }
  if(action!=="models"){
    const rows=await directoryProgress(db)
    const profiles=rows.filter(r=>r.kind==="profile")
    const web=rows.filter(r=>r.kind==="web")
    const count=field=>profiles.filter(r=>r.result?.[field]).length
    console.log(JSON.stringify({profiles:profiles.length,pending:profiles.filter(r=>r.next>0).length,icons:count("logo"),groups:count("groups"),ratios:count("ratios"),failed:profiles.filter(r=>r.result?.outcome==="failed").length,
      web:web.length,webDone:web.filter(r=>r.completed).length,reachable:web.filter(r=>["normal","degraded"].includes(r.result?.status)).length}))
    if(site)console.log(rows.filter(r=>r.id===site))
  }
}finally{await db.close()}
