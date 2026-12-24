import {createHash} from "node:crypto"
import type {GroupRecord,ServiceRecord} from "../src/contracts.ts"
import type {Detection} from "../src/community.ts"
import type {Executor} from "./database.ts"
import {group} from "./validation.ts"
import {planRoutes} from "./group-visibility.ts"
import {discoveredGroupId,type PublicDeclaration} from "./directory-identifiers.ts"

type Snapshot={domain:string,approved_models:string,unlinked:string|null,checked_at:number|null}
type Origin=Record<string,string>

// Approval covers the original model selection only. Rates, access, visibility
// and the rest of the merchant's configuration are never taken from this record.
function selection(g:GroupRecord){
  return createHash("sha256").update(JSON.stringify([g.id,g.protocol,g.name,g.modelIds])).digest("hex")
}

function retainedSelections(site:ServiceRecord,source?:Detection){
  const approved:Origin={}
  if(!source||source.domain!==site.domain||!Array.isArray(source.groups))return approved
  for(const g of site.groups){
    if(!/^grp-[0-9a-f]{12}$/.test(g.id))continue
    const detected=source.groups.find(raw=>raw.id===g.id)
    if(detected&&selection(detected)===selection(g))approved[g.id]=selection(g)
  }
  return approved
}

export async function recordApprovedSelections(tx:Executor,site:ServiceRecord,source?:Detection){
  const approved=retainedSelections(site,source)
  await tx.run("INSERT INTO directory_model_lists(service_id,domain,approved_models) VALUES(?,?,?)",[site.id,site.domain,JSON.stringify(approved)])
}

// Earlier approvals predate the origin record. Match the service identifier
// generated at approval as well as the domain and the intact model selection.
async function historicSelections(tx:Executor,site:ServiceRecord){
  if(!/^s-[0-9a-f]{8}-[0-9a-f]{3}$/.test(site.id))return {}
  const applications=await tx.rows<{application_id:string,profile:string}>("SELECT application_id,profile FROM applications WHERE domain=? AND stage='approved'",[site.domain])
  const match=applications.find(row=>"s-"+row.application_id.slice(0,12)===site.id)
  return match?retainedSelections(site,JSON.parse(match.profile).detected):{}
}

export async function supplementModels(tx:Executor,site:ServiceRecord,groups:GroupRecord[],locked:ReadonlySet<string>,data:Detection,declarations:PublicDeclaration[]|undefined,imported:Origin,automatic:Origin){
  const [previous]=await tx.rows<Snapshot>("SELECT domain,approved_models,unlinked,checked_at FROM directory_model_lists WHERE service_id=?"+(tx.driver==="mysql"?" FOR UPDATE":""),[site.id])
  const cached=previous?.domain===site.domain?previous:undefined
  const approved:Origin=cached?JSON.parse(cached.approved_models):await historicSelections(tx,site)
  const updated:Origin={}
  const now=data.checkedAt??Date.now()
  const stale=cached?.checked_at!=null&&cached.checked_at>now
  // Older directory imports have a full-profile fingerprint only. A manual
  // rate edit must not block models added to the catalog *after* the edit.
  // Never restore a previously deselected model or change an authorized route.
  const newModels=new Set<string>()
  if(!cached&&site.id.startsWith("legacy-")&&groups.some(g=>imported[g.id]&&!automatic[g.id])){
    const rows=await tx.rows<{model_id:string}>(
      "SELECT model_id FROM verification_suites WHERE version_num=1 AND created_at>(SELECT MAX(happened_at) FROM audit_events WHERE resource=? AND operation IN (?,?))",
      [site.id,"编辑服务商","新增服务商"])
    for(const row of rows)newModels.add(row.model_id)
  }
  const results=groups.map(g=>{
    if(automatic[g.id]){
      updated[g.id]=selection(g)
      return g
    }
    const approvedSelection=approved[g.id]===selection(g)
    if(approvedSelection)updated[g.id]=approved[g.id]
    if(stale||locked.has(g.id))return g
    const discovered=data.groups.find(raw=>raw.id===g.id&&raw.name===g.name&&raw.protocol===g.protocol)
    if(!discovered||!group.safeParse(discovered).success)return g
    if(!approvedSelection){
      if(!newModels.size||!imported[g.id])return g
      const label=g.name.endsWith(" · "+g.protocol)?g.name.slice(0,-(" · "+g.protocol).length):g.name
      if(discoveredGroupId(label,g.protocol)!==g.id||!g.modelIds.every(id=>discovered.modelIds.includes(id)))return g
      if(discovered.modelIds.some(id=>!g.modelIds.includes(id)&&!newModels.has(id)))return g
    }
    const ids=[...new Set([...g.modelIds,...discovered.modelIds])].slice(0,80)
    if(!approvedSelection)updated[g.id]=selection(g)
    if(ids.length===g.modelIds.length)return g
    const next={...g,modelIds:ids}
    updated[g.id]=selection(next)
    return next
  })
  const refresh=!stale&&declarations!==undefined
  const unlinked=refresh?JSON.stringify(declarations):cached?.unlinked??null
  const checked=refresh?now:cached?.checked_at??null
  const args=[site.domain,JSON.stringify(updated),unlinked,checked,site.id]
  if(previous)await tx.run("UPDATE directory_model_lists SET domain=?,approved_models=?,unlinked=?,checked_at=? WHERE service_id=?",args)
  else await tx.run("INSERT INTO directory_model_lists(domain,approved_models,unlinked,checked_at,service_id) VALUES(?,?,?,?,?)",args)
  return results
}

export async function ownerModelLists(tx:Executor,site:ServiceRecord){
  const [snapshot]=await tx.rows<Pick<Snapshot,"unlinked"|"checked_at">>("SELECT unlinked,checked_at FROM directory_model_lists WHERE service_id=? AND domain=?",[site.id,site.domain])
  return {
    revision:site.revision,checkedAt:snapshot?.checked_at??undefined,
    declarations:snapshot?.unlinked?(JSON.parse(snapshot.unlinked) as PublicDeclaration[]).map(({name,aliases})=>({name,aliases})):[],
    groups:planRoutes(site.groups,true).map(g=>({id:g.id,planId:g.planId,name:g.name,ratio:g.ratio,hidden:!!g.hidden,count:g.modelIds.length,protocol:g.protocol,modelIds:g.modelIds}))
  }
}
