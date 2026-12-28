import type {FastifyInstance} from "fastify"
import type {accountPageOptions,publicPageOptions} from "../src/page-visibility.ts"
import type {Database} from "./database.ts"
import {configuration} from "./repository.ts"
import {AppError} from "./validation.ts"

type Page=keyof typeof accountPageOptions|keyof typeof publicPageOptions

// Use registered route templates, not raw request URLs. Several pages share
// the same operation, e.g. a redeemed voucher is also available in My benefits.
const routes:Record<string,Page[]>={
  announcements:["announcements"],"announcements/:id":["announcements"],
  applications:["submit"],detect:["submit"],"detect/account-groups":["submit"],"detect/account-models":["submit"],
  offers:["offers"],"account/redeem":["offers"],
  "account/voucher":["offers","account/benefits"],"account/trial":["offers","account/benefits"],
  "account/trial-token":["offers","account/benefits"],trial:["offers","account/benefits"],
  verification:["verify"],"verification/models":["verify"],"verification/plans":["verify"],
  "verification/home-plans":["verify"],"verification/home-jobs":["verify"],
  "verification/identity-reference":["verify"],"verification/library":["verify"],"verification/pelican":["verify"],
  "verification/custom":["verify"],"verification/public-reports":["verify"],"verification/progress/:id":["verify"],
  "verification/jobs":["verify"],"verification/jobs/:id":["verify"],"verification/jobs/:id/finish":["verify"],
  "verification/jobs/:id/cancel":["verify"],
  "my-checks":["account/verifications"],"verification/unshare":["account/verifications"],
  "account/profile":["account/profile"],"account/favorites":["account/favorites"],
  "account/orders":["account/wallet"],"account/convert":["account/wallet"],
  "account/email":["account/security"],"account/email/verify":["account/security"],"account/password":["account/security"],
  "account/oauth/links":["account/security"],"account/oauth/confirm":["account/security"],"account/oauth/unlink":["account/security"],
  "account/company":["account/company"],"account/company/preview":["account/company"],"account/company/withdraw":["account/company"],
  "account/messages":["account/messages"],"account/messages/summary":["account/messages"],"account/messages/read":["account/messages"],
  "account/support":["account/support"],"account/support/read":["account/support"],
  "account/support/:id":["account/support"],"account/support/reply":["account/support"],
  "account/merchant/open":["account/merchant"],"account/claims":["account/merchant"],"account/check-domain":["account/merchant"],
  "account/site-heat":["account/merchant"],"account/site-logo":["account/merchant"],"account/site-profile":["account/merchant"],
  "account/site-groups":["account/merchant","account/probe"],"account/site-reviews":["account/replies"],"account/site-reply":["account/replies"],
  "account/appeals":["account/merchant","account/reviews"],
  "account/offers":["account/publish"],"account/withdraw":["account/publish"],
  "account/grants":["account/probe"],"account/probe-options":["account/probe"],"account/pelican":["account/probe"],
  "account/grants/plans":["account/probe"],"account/grants/preset":["account/probe"],"account/grants/run":["account/probe"],
  "account/grants/test":["account/probe"],"account/grants/run-now":["account/probe"],
  "account/rotate-grant":["account/probe"],"account/revoke-grant":["account/probe"]
}

export async function requireVisiblePage(db:Database,...pages:Page[]){
  const {settings}=await configuration(db)
  if(pages.every(page=>settings.branding.hiddenPages.includes(page)))throw new AppError(404,"找不到该页面或接口")
}

export function installPageVisibility(app:FastifyInstance,db:Database){
  app.addHook("onRequest",async req=>{
    const url=req.routeOptions.url
    if(!url?.startsWith("/api/v1/"))return
    const path=url.slice("/api/v1/".length)
    if(path==="account/appeals"&&req.method==="POST")return requireVisiblePage(db,"account/merchant")
    if(Object.hasOwn(routes,path))return requireVisiblePage(db,...routes[path])
  })
  app.addHook("preHandler",async req=>{
    const path=req.routeOptions.url
    const body=req.body as {purpose?:unknown,intent?:unknown}|undefined
    // Login, registration and password recovery use the same routes as linking.
    if(path==="/api/v1/account/email/request"&&body?.purpose==="bind"||path==="/api/v1/account/oauth/start"&&(body?.intent==="link"||body?.intent==="confirm"))
      return requireVisiblePage(db,"account/security")
  })
}
