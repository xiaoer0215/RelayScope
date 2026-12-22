import type {FastifyInstance,FastifyRequest} from "fastify"
import {z} from "zod"
import {randomUUID} from "node:crypto"
import {hasPermission,permissionKeys,type Access,type Permission} from "../src/access.ts"
import {AppError} from "./validation.ts"
import type {Database,Executor} from "./database.ts"
import type {ManagementIndex} from "../src/contracts.ts"
import {recordChange} from "./repository.ts"

declare module "fastify" {
  interface FastifyRequest {opsAccess?:Access,opsActor?:string}
  interface Session {operatorMember?:string,operatorEpoch?:number,operatorGrant?:string}
}
const routes:Record<string,Permission|"overview"|"access"|"owner">={
  dashboard:"overview",access:"access",auth:"owner",updates:"owner",members:"members",claims:"claims",companies:"companies",traffic:"traffic",
  review:"applications","application-account":"owner","application-token":"owner",service:"services","refresh-profile":"services",
  "directory-jobs":"services",models:"models","model-price":"models",suites:"models",fingerprints:"models",
  config:"settings",checks:"checks",publication:"checks",branding:"branding",messages:"messages",support:"support",
  "offer-review":"offers",appeals:"reviews","review-reply":"reviews","review-weight":"reviews",
  risk:"risk","review-flags":"risk","probe-account":"owner","probe-results":"grants",
  "probe-policy":"grants",grants:"grants",invites:"grants",revoke:"grants",run:"grants",pelican:"grants"
}
export const ownerAccess:Access={role:"owner",permissions:permissionKeys}
export function parseAccess(role:string,permissions:string):Access|undefined{
  if(role==="superadmin")return {role,permissions:permissionKeys}
  if(role!=="admin")return
  const saved:unknown=JSON.parse(permissions)
  if(!Array.isArray(saved))return
  return {role,permissions:permissionKeys.filter(k=>saved.includes(k))}
}
export async function memberAccess(tx:Executor,id:string,epoch?:number){
  const [row]=await tx.rows<{role_name:string,permissions:string,public_id:string,epoch:number,grant_key:string}>(
    "SELECT a.role_name,a.permissions,c.public_id,m.epoch,a.grant_key FROM member_access a JOIN members m ON m.member_id=a.member_id JOIN member_cards c ON c.member_id=m.member_id WHERE a.member_id=? AND m.enabled=1",[id])
  if(!row||epoch!==undefined&&Number(row.epoch)!==epoch)return
  const access=parseAccess(row.role_name,row.permissions)
  return access?{access,actor:row.public_id,epoch:Number(row.epoch),grant:row.grant_key}:undefined
}
export async function resolveAccess(tx:Executor,req:FastifyRequest){
  if(req.session.operator)return {access:ownerAccess,actor:req.session.operator}
  if(req.session.operatorMember&&req.session.operatorEpoch!==undefined&&req.session.operatorGrant){
    const current=await memberAccess(tx,req.session.operatorMember,req.session.operatorEpoch)
    if(current?.grant===req.session.operatorGrant)return current
  }
}
const grant=z.object({id:z.uuid(),role:z.enum(["member","admin","superadmin"]),
  permissions:z.array(z.enum(permissionKeys as [Permission,...Permission[]])).max(permissionKeys.length).default([])}).strict()

export function installAccess(app:FastifyInstance,db:Database){
  app.addHook("preHandler",async req=>{
    const path=req.routeOptions.url
    if(!path?.startsWith("/api/v1/ops/"))return
    const active=await resolveAccess(db,req)
    if(!active)throw new AppError(401,"请先登录管理工作台")
    const key=path.split("/")[4]
    const section=Object.hasOwn(routes,key)?routes[key]:undefined
    if(!section||!(section==="owner"?active.access.role==="owner":hasPermission(active.access,section)))
      throw new AppError(403,"你没有此版块的管理权限。")
    req.opsAccess=active.access
    req.opsActor=active.actor
  })
  app.post("/api/v1/ops/access",{onRequest:app.csrfProtection,config:{rateLimit:{max:30,timeWindow:60000}}},async req=>{
    const data=grant.parse(req.body)
    const actor=req.opsActor!,owner=req.opsAccess?.role==="owner"
    if(req.session.operatorMember===data.id)throw new AppError(403,"不能更改自己的管理权限。")
    if(data.role==="admin"&&!data.permissions.length)throw new AppError(400,"请选择至少一个管理版块。")
    return db.transaction(async tx=>{
      const lock=tx.driver==="mysql"?" FOR UPDATE":""
      const [target]=await tx.rows("SELECT m.enabled,c.public_id FROM members m JOIN member_cards c ON c.member_id=m.member_id WHERE m.member_id=?"+lock,[data.id])
      if(!target||!target.enabled&&data.role!=="member")throw new AppError(409,"用户不存在或已停用。")
      const [existing]=await tx.rows("SELECT role_name,grant_key FROM member_access WHERE member_id=?"+lock,[data.id])
      if(!owner&&(existing?.role_name==="superadmin"||data.role==="superadmin"))throw new AppError(403,"仅系统主可以调整超级管理员。")
      const selected=data.role==="admin"?permissionKeys.filter(k=>data.permissions.includes(k)):[]
      if(existing)await tx.run("DELETE FROM member_access WHERE member_id=?",[data.id])
      if(data.role!=="member")await tx.run("INSERT INTO member_access(member_id,role_name,permissions,changed_at,grant_key) VALUES(?,?,?,?,?)",
        [data.id,data.role,JSON.stringify(selected),Date.now(),existing?.role_name===data.role&&existing.grant_key||randomUUID()])
      await recordChange(tx,actor,"调整管理权限",String(target.public_id),data.role+" "+selected.join(","))
      return {ok:true}
    })
  })
}

// The dashboard is a shared endpoint. Its fields must obey the same permissions
// as each route, even when someone calls it outside the navigation.
export function scopedDashboard(data:ManagementIndex){
  const access=data.access
  if(access.role!=="admin")return data
  const can=(p:Permission)=>hasPermission(access,p)
  const community=data.community
  if(!can("members"))community.members=[]
  if(!can("claims"))community.claims=[]
  if(!can("reviews")&&!can("risk"))community.reviews=[]
  if(!can("orders"))community.orders=[]
  if(!can("offers"))community.offers=[]
  if(!can("audit"))data.audit=[]
  if(!can("applications"))data.applications=[]
  if(!can("models"))data.suites=[]
  if(!can("checks")){data.checks=[];data.checkTotals={all:0,public:0,private:0}}
  if(!can("grants")){
    data.grants=[];data.probeOrigins=[];data.operatorTargets=false;data.vaultEnabled=false
    data.policy={hours:0,revision:0}
  }
  if(!can("services")&&!can("applications"))data.archive={records:0,accounts:0,links:[]}
  if(!can("services")&&!can("grants")&&!can("applications"))
    data.services=data.services.filter(s=>s.active).map(s=>({...s,groups:s.groups.filter(g=>!g.hidden)}))
  return data
}
