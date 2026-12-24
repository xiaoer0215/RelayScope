import {randomUUID} from "node:crypto"
import {DatabaseSync} from "node:sqlite"
import {type Database,type SqlRow,batchInsert,type SqlValue} from "../database.ts"
import {configuration,getModels,recordChange} from "../repository.ts"
import {addNewGroupModels} from "../group-models.ts"
import {defaultSuite,getSuites} from "../suites.ts"
import {readRows,startArchive,historyTables} from "./archive.ts"
import {additions,convertService,listingFor,legacyTime,publicText,websiteOf} from "./listing.ts"

const hostKey=(domain:string)=>domain.toLowerCase().replace(/^www\./,"")
export async function importDirectory(target:Database,file:string,key:Buffer){
  const db=new DatabaseSync(file,{readOnly:true})
  try{
    db.exec("PRAGMA query_only=ON; BEGIN")
    if(db.prepare("PRAGMA quick_check").get()?.quick_check!=="ok")throw Error("源数据库未通过检查")
    const sites=readRows(db,"sites")
    const applications=readRows(db,"submissions")
    const plans=readRows(db,"site_price_groups")
    const prices=readRows(db,"model_prices")
    const byModel=new Map(prices.map(row=>[String(row.id),String(row.model_name)]))
    const bySite=new Map<number,SqlRow[]>()
    for(const plan of plans){
      const id=Number(plan.site_id)
      if(!bySite.has(id))bySite.set(id,[])
      bySite.get(id)!.push(plan)
    }
    return await target.transaction(async tx=>{
      if(tx.driver==="mysql")await tx.rows("SELECT config_id FROM app_config WHERE config_id=1 FOR UPDATE")
      if((await configuration(tx)).mode!=="live")throw Error("请在正式逻辑库中导入")
      const archive=await startArchive(db,tx,key)
      try{
        const now=Date.now()
        const catalog=await getModels(tx)
        const reserved=new Set((await getSuites(tx,catalog)).flatMap(s=>s.aliases??[]).map(a=>a.toLowerCase()))
        const initial=catalog.length
        for(const model of additions){
          if(catalog.some(m=>m.alias.toLowerCase()===model.alias)||reserved.has(model.alias))continue
          if(catalog.some(m=>m.id===model.id))throw Error("新增型号标识冲突")
          await tx.run("INSERT INTO catalog_models(model_id,position_num,profile) VALUES (?,?,?)",[model.id,catalog.length,JSON.stringify(model)])
          await tx.run("INSERT INTO verification_suites(model_id,version_num,created_at,profile) VALUES (?,?,?,?)",[model.id,1,now,JSON.stringify(defaultSuite(model))])
          catalog.push(model)
        }
        if(catalog.length>initial)await addNewGroupModels(tx,catalog.slice(initial),"系统")
        const current=await tx.rows<{service_id:string,domain:string,ordinal_num:number}>("SELECT service_id,domain,ordinal_num FROM services")
        const hosts=new Map(current.map(v=>[hostKey(v.domain),v]))
        const ids=new Set(current.map(v=>v.service_id))
        let ordinal=current.reduce((n,row)=>Math.max(n,row.ordinal_num),-1)+1
        const mapped=new Map<number,string>()
        const newServices:SqlValue[][]=[]
        let linked=0,plansShown=0,profilesWithPlans=0
        for(const row of sites){
          const {domain}=websiteOf(row.url)
          const ref=archive.existing.get("sites/"+row.id)
          const other=hosts.get(hostKey(domain))
          let service=ref?.service_id
          if(!service&&other){
            if(other.domain!==domain)throw Error("存在相似域名，未自动绑定")
            service=other.service_id
            linked++
          }
          if(!service){
            const listing=listingFor(row,bySite.get(Number(row.id))??[],catalog,byModel)
            const {groups,revision,active,...profile}=convertService(row,listing,ordinal++)
            const encoded=JSON.stringify(profile)
            if(Buffer.byteLength(encoded)>64000||ids.has(profile.id))throw Error("站点标识冲突或资料过大")
            newServices.push([profile.id,profile.index,domain,+active,revision,encoded])
            service=profile.id
            ids.add(service)
            hosts.set(hostKey(domain),{domain,service_id:service,ordinal_num:profile.index})
            plansShown+=listing.plans.length
            if(listing.plans.length)profilesWithPlans++
          }
          mapped.set(Number(row.id),service)
          archive.add("sites",row,{domain,service})
        }
        await batchInsert(tx,"INSERT INTO services(service_id,ordinal_num,domain,active,revision,profile)",newServices)
        const newApplications:SqlValue[][]=[]
        const pending:SqlValue[][]=[]
        for(const row of applications){
          const {domain}=websiteOf(row.site_url)
          const ref=archive.existing.get("submissions/"+row.id)
          const application=ref?.application_id??randomUUID()
          const service=mapped.get(Number(row.site_id))
          if(!ref){
            const stage=String(row.status)
            if(!["pending","approved","rejected"].includes(stage))throw Error("未知审核状态")
            const created=legacyTime(row.created_at)
            if(!created)throw Error("缺少申请日期")
            const name=publicText(row.site_name,80)||domain
            const summary=publicText(row.description,250)||name
            const data={name,domain,summary,applicantRole:"user",message:publicText(row.reason,1000),
              group:"待核对",ratio:null,modelIds:[],protocol:"openai",
              detected:{domain,name,summary,platform:"未识别",access:"https://"+domain,info:[],unmatched:[],groups:[]}}
            newApplications.push([application,domain,JSON.stringify(data),stage,publicText(row.admin_note,240),created,legacyTime(row.updated_at)??created])
            if(stage==="pending")pending.push([domain,application])
          }
          archive.add("submissions",row,{domain,service,application})
        }
        await batchInsert(tx,"INSERT INTO applications(application_id,domain,profile,stage,review_note,created_at,updated_at)",newApplications)
        await batchInsert(tx,"INSERT INTO pending_domains(domain,application_id)",pending)
        let unattached=0
        for(const kind of historyTables){
          const entries=kind==="site_price_groups"?plans:kind==="model_prices"?prices:readRows(db,kind)
          for(const row of entries){
            const service=mapped.get(Number(row.site_id))
            if(row.site_id&&!service)unattached++
            archive.add(kind,row,{service})
          }
        }
        const result=await archive.write()
        if(result.recordsAdded||catalog.length!==initial)await recordChange(tx,"本机迁移","导入旧站资料","旧站目录",
          newServices.length+" 家服务商，"+newApplications.length+" 份申请，"+result.accountsAdded+" 份加密账号",true)
        return {sites:sites.length,servicesAdded:newServices.length,linked,applicationsAdded:newApplications.length,
          pendingAdded:pending.length,modelsAdded:catalog.length-initial,plans:plans.length,plansShown,profilesWithPlans,unattached,...result}
      }finally{archive.clear()}
    })
  }finally{db.close()}
}
