import {pathParts,publicPages} from "./public-paths.ts"

// Hiding a feature takes precedence over its normal access checks.
export const publicPageOptions={
  providers:publicPages.providers,models:publicPages.models,ranking:publicPages.ranking,
  verify:publicPages.verify,tools:publicPages.tools,status:publicPages.status,reports:publicPages.reports,
  offers:publicPages.offers,announcements:publicPages.announcements,guide:publicPages.guide,submit:publicPages.submit
} as const
export const accountPageOptions={
  "account/profile":"个人资料","account/wallet":"余额与积分","account/security":"账号安全","account/company":"企业认证",
  "account/favorites":"我的收藏","account/verifications":"我的验真","account/listings":"收录申请","account/reviews":"我的评价",
  "account/benefits":"领取记录","account/messages":"站内信","account/support":"联系我们","account/merchant":"站长中心",
  "account/publish":"发布福利","account/probe":"探测授权","account/replies":"评论回复","account/business":"商家中心"
} as const
export const configurablePages=[...Object.keys(publicPageOptions),...Object.keys(accountPageOptions)]
const allowed=new Set(configurablePages)

export function normalizeHiddenPages(value:unknown):string[]{
  return Array.isArray(value)?[...new Set(value.filter((key):key is string=>typeof key==="string"&&allowed.has(key)))]:[]
}

export function isPageHidden(target:string,hiddenPages:readonly string[]|undefined){
  if(!hiddenPages?.length)return false
  const [address,query]=target.replace(/^#\//,"").split("#",1)[0].split("?",2)
  const [page,section]=pathParts(address).path.split("/")
  if(page==="verify"&&hiddenPages.includes("account/verifications")&&new URLSearchParams(query).get("tab")==="mine")return true
  const key=page==="account"?"account/"+section:page==="saved"?"account/favorites":page==="report"?"reports":page==="model"?"models":page
  return allowed.has(key)&&hiddenPages.includes(key)
}
