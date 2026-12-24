export const permissions={
  traffic:"访问统计",services:"服务商",applications:"收录审核",models:"型号与方案",checks:"验真记录",grants:"探测与授权",
  settings:"排名规则",members:"用户管理",claims:"站长认证",companies:"企业认证",offers:"福利审核",reviews:"用户评价",
  risk:"风控中心",orders:"充值订单",branding:"网站与 SEO",messages:"公告与站内信",support:"工单管理",audit:"操作日志"
} as const
export type Permission=keyof typeof permissions
export type Access={role:"owner"|"superadmin"|"admin",permissions:Permission[]}
export const roleNames={owner:"系统主",superadmin:"超级管理员",admin:"版块管理员"} as const
export const permissionKeys=Object.keys(permissions) as Permission[]
export function hasPermission(access:Access|undefined,section:string){
  if(!access)return false
  if(section==="overview")return true
  if(section==="auth"||section==="updates")return access.role==="owner"
  if(section==="access")return access.role!=="admin"
  if(!Object.hasOwn(permissions,section))return false
  return access.role!=="admin"||access.permissions.includes(section as Permission)
}

export type ProfileSettings={
  nickname:string,signature:string,showNickname:boolean,showAvatar:boolean,showSignature:boolean,showJoined:boolean,showId:boolean
}
export const defaultProfile:ProfileSettings={nickname:"",signature:"",showNickname:true,showAvatar:true,showSignature:true,showJoined:false,showId:true}
export type ProfileCard={
  id?:string,nickname:string,avatarSeed?:number,avatar?:string,signature?:string,joinedAt?:number,
  official?:boolean,webmaster?:"active"|"verified",sites?:{name:string,domain:string,topics?:string[]}[],
  company?:string,merchant?:boolean,peer?:boolean
}
export type OwnProfile=ProfileSettings&{id:string,avatarSeed?:number,merchantNameLocked?:boolean,avatar?:string,card:ProfileCard,access?:Access}
export type Enterprise={id:string,name:string,kind:"enterprise"|"merchant",stage:"pending"|"approved"|"rejected"|"revoked",createdAt:number,note:string}
export type EnterpriseCase=Enterprise&{member:string,registration:string,expiresAt?:number}
export const documentFields={license:"营业执照副本",front:"经办人身份证人像面",back:"经办人身份证国徽面",authorization:"企业授权书"} as const
export type DocumentField=keyof typeof documentFields
export type CompanyMaterials={representative:string,agent:string,delegated:boolean,contact:string,evidence:string,
  license:string,front:string,back:string,authorization?:string,consentAt:number}
export type ReviewAction="normal"|"reduced"|"excluded"
export const actionLabels={normal:"正常计分",reduced:"降权计分（50%）",excluded:"不计入评分"} as const
export const ratingWeight=(value?:ReviewAction)=>value==="excluded"?0:value==="reduced" ? 0.5 : 1
export type ReviewViewer={mine:boolean,reported:boolean,appeal?:string}
export type ReviewReply={id:string,parent?:string,body:string,at:number,official:boolean,card:ProfileCard,viewer?:ReviewViewer}
export type RiskItem={id:string,member:string,total:number,streak:number,status:"open"|"closed",updatedAt:number,note:string}
type ReportDetails={id:string,review:string,version:number,service:string,member:string,author:string|null,reason:string,body:string,status:"open"|"closed",createdAt:number,note:string}
export type ReviewFlag=ReportDetails&({reply:null,stars:number,action:ReviewAction}|{reply:string,stars:null,action:null})
export type HeatReview={service:string,name:string,domain:string,heat:number,offenses:number,createdAt?:number,imposedAt?:number,reason?:string,alertId?:string,dayLabel?:string,beforeYesterday?:number,yesterday?:number,today?:number,penalty?:"first"|"repeat"|null}
